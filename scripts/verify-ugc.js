"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const { directUgc, prepareInput, DUBAI_BANNED } = require("../lib/ugc/director");
const { submitBrief, FORMATS } = require("../lib/ugc/brief");
const directorHandler = require("../api/ugc-director");
const briefHandler = require("../api/ugc-brief");

let failed = 0;

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`ok  ${name}`);
    })
    .catch((err) => {
      failed += 1;
      console.error(`FAIL ${name}`);
      console.error(err && err.stack ? err.stack : err);
    });
}

function later(name, fn) {
  return () => check(name, fn);
}

function hasBengali(text) {
  return /[\u0980-\u09FF]/.test(text);
}

function joined(result) {
  return [result.script_30s, result.brief_summary]
    .concat(result.hooks, result.shot_list)
    .join("\n");
}

const sectors = [
  { sector: "External client", brand: "North Studio", product: "a linen shirt", audience: "people shopping for work clothes" },
  { sector: "Cheap Ticket Finder", brand: "Cheap Ticket Finder", product: "a fare comparison", audience: "travellers in Bangladesh" },
  { sector: "BrandLinker Spark", brand: "BrandLinker Spark", product: "a luggage scale", audience: "people packing for a trip" },
  { sector: "SheRides", brand: "SheRides", product: "an evening ride home", audience: "women in Dhaka" },
  { sector: "BrandLinker Dubai", brand: "BrandLinker Dubai", product: "a short explanation of the work", audience: "readers of the brand site" },
  { sector: "HelmWash BD", brand: "HelmWash BD", product: "the product in the ad", audience: "people watching the ad" },
];

async function main() {
  const steps = [];

  steps.push(later("syntax", () => {
    const files = [
      "lib/ugc/text.js",
      "lib/ugc/http.js",
      "lib/ugc/director.js",
      "lib/ugc/brief.js",
      "api/ugc-director.js",
      "api/ugc-brief.js",
      "assets/js/ugc.js",
      "assets/js/app.js",
      "scripts/verify-ugc.js",
    ];
    files.forEach((file) => {
      execFileSync(process.execPath, ["--check", path.join(root, file)], { stdio: "pipe" });
    });
    execFileSync(process.execPath, ["--check", "--experimental-default-type=module", path.join(root, "middleware.js")], { stdio: "pipe" });
  }));

  for (const sample of sectors) {
    for (const language of ["English", "Bangla"]) {
      steps.push(later(`fallback ${sample.sector} ${language}`, async () => {
        let called = false;
        const result = await directUgc(
          { ...sample, language },
          {},
          { fetchImpl: () => { called = true; throw new Error("network"); } }
        );
        assert.equal(called, false);
        assert.equal(result.status, 200);
        assert.equal(result.body.ok, true);
        assert.equal(result.body.mode, "fallback");
        assert.equal(result.body.hooks.length, 3);
        assert.ok(result.body.script_30s.length > 40);
        assert.ok(result.body.shot_list.length >= 4);
        assert.ok(result.body.brief_summary.length > 20);
        const text = joined(result.body);
        if (language === "Bangla") assert.ok(hasBengali(text), "expected Bangla letters");
        if (language === "English") assert.equal(hasBengali(text), false);
        if (sample.sector === "BrandLinker Dubai") {
          assert.equal(DUBAI_BANNED.test(text), false, text);
        }
        assert.equal(/UGC-\d{8}-[A-Z0-9]{4}/.test(text), false);
        assert.equal(/\+\d{8,}/.test(text), false);
      }));
    }
  }

  steps.push(later("english fallback reads naturally", async () => {
    const result = await directUgc({
      sector: "External client",
      brand: "Northwind Coffee",
      product: "A cold brew",
      audience: "Young professionals who love coffee",
      language: "English",
    }, {});
    const text = joined(result.body);
    assert.equal(/If you are Young/i.test(text), false, text);
    assert.equal(/works in External/i.test(text), false, text);
    assert.equal(text.includes("External client"), false, text);
    assert.ok(text.includes("for young professionals who love coffee"), text);
    assert.ok(text.includes("A cold brew."));
  }));

  steps.push(later("dubai input is scrubbed", async () => {
    const prepared = prepareInput({
      sector: "BrandLinker Dubai",
      brand: "Licensed partner",
      product: "a guaranteed ROI apartment",
      audience: "property buyers",
      language: "English",
    });
    assert.equal(prepared.product, "");
    assert.equal(prepared.audience, "");
    const result = await directUgc({
      sector: "Dubai",
      brand: "BrandLinker Dubai",
      product: "guaranteed return villa",
      audience: "investors",
      language: "Bangla",
    }, {});
    assert.equal(DUBAI_BANNED.test(joined(result.body)), false);
    assert.equal(result.body.mode, "fallback");
    assert.ok(hasBengali(joined(result.body)));
  }));

  steps.push(later("live mode parses RouteLLM", async () => {
    const seen = {};
    const fetchImpl = async (url, options) => {
      seen.url = url;
      seen.auth = options.headers.Authorization;
      seen.body = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: "```json\n" + JSON.stringify({
                hooks: ["One", "Two", "Three"],
                script_30s: "A spoken script about the offer for the audience.",
                shot_list: ["Wide", "Close"],
                brief_summary: "A short summary of the film.",
              }) + "\n```",
            },
          }],
        }),
      };
    };
    const result = await directUgc(
      sectors[0],
      { ABACUS_ROUTELLM_API_KEY: "test-key-not-real" },
      { fetchImpl }
    );
    assert.equal(result.body.mode, "live");
    assert.deepEqual(result.body.hooks, ["One", "Two", "Three"]);
    assert.equal(seen.url, "https://routellm.abacus.ai/v1/chat/completions");
    assert.equal(seen.auth, "Bearer test-key-not-real");
    assert.equal(seen.body.model, "route-llm");
    assert.equal(JSON.stringify(result.body).includes("test-key-not-real"), false);
  }));

  steps.push(later("upstream failure falls back", async () => {
    const result = await directUgc(
      { ...sectors[2], language: "English" },
      { ABACUS_ROUTELLM_API_KEY: "test-key-not-real" },
      { fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) }
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.mode, "fallback");
    assert.equal(result.body.hooks.length, 3);
  }));

  steps.push(later("dubai live policy falls back", async () => {
    const result = await directUgc(
      { sector: "BrandLinker Dubai", brand: "BrandLinker Dubai", product: "the work", audience: "readers", language: "English" },
      { ABACUS_ROUTELLM_API_KEY: "test-key-not-real" },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  hooks: ["Buy this apartment", "Guaranteed return", "Licensed partner"],
                  script_30s: "A property listing with a guaranteed return.",
                  shot_list: ["Villa exterior", "Floor plan"],
                  brief_summary: "Off-plan property.",
                }),
              },
            }],
          }),
        }),
      }
    );
    assert.equal(result.body.mode, "fallback");
    assert.equal(DUBAI_BANNED.test(joined(result.body)), false);
  }));

  const validBrief = {
    brandName: "Harbor & Co",
    contact: "editor@example.com",
    sectorProduct: "Home fragrance",
    goal: "Explain the scent in one sitting",
    format: "UGC Ad",
    notes: "English voiceover.\nNo on-screen price.",
  };

  steps.push(later("brief validation", async () => {
    const missing = await submitBrief({ brandName: "A" }, {});
    assert.equal(missing.status, 400);
    assert.equal(missing.body.ok, false);
    assert.ok(missing.body.fields.contact);
    assert.ok(missing.body.fields.format);
    const badPhone = await submitBrief({ ...validBrief, contact: "12345" }, {});
    assert.equal(badPhone.status, 400);
    const phone = await submitBrief({ ...validBrief, contact: "WhatsApp: +8801700000000" }, {}, {
      now: () => new Date("2026-12-11T06:00:00Z"),
      randomBytes: () => Buffer.from([1, 2, 3, 4]),
      fetchImpl: async () => { throw new Error("should not fetch"); },
    });
    assert.equal(phone.status, 200);
    assert.equal(phone.body.contact, undefined);
    assert.match(phone.body.referenceId, /^UGC-20261211-[A-Z0-9]{4}$/);
  }));

  steps.push(later("brief log fallback strips html", async () => {
    const lines = [];
    const original = console.log;
    console.log = (line) => lines.push(line);
    try {
      const result = await submitBrief({
        ...validBrief,
        brandName: "<b>Harbor</b> <script>alert(1)</script>",
        notes: "Line\u0007 one",
      }, {}, {
        now: () => new Date("2026-12-11T06:00:00Z"),
        randomBytes: () => Buffer.from([8, 9, 10, 11]),
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.storage, "log");
      assert.match(result.body.referenceId, /^UGC-\d{8}-[A-Z0-9]{4}$/);
      const logged = JSON.parse(lines.find((line) => line.includes("ugc_brief")));
      assert.equal(logged.brandName.includes("<"), false);
      assert.equal(logged.brandName.includes("Harbor"), true);
      assert.equal(logged.storage, "log");
      assert.equal(JSON.stringify(logged).includes("SUPABASE"), false);
    } finally {
      console.log = original;
    }
  }));

  steps.push(later("supabase then blob fallback", async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      if (String(url).includes("supabase.co")) return { ok: false, status: 404 };
      return { ok: true, status: 200 };
    };
    const result = await submitBrief(validBrief, {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
      BLOB_READ_WRITE_TOKEN: "blob-test-token",
    }, { fetchImpl, now: () => new Date("2026-12-11T06:00:00Z"), randomBytes: () => Buffer.from([1, 1, 1, 1]) });
    assert.equal(result.body.storage, "blob");
    assert.equal(calls[0].url, "https://example.supabase.co/rest/v1/ugc_briefs");
    assert.equal(calls[0].options.headers.Authorization, "Bearer service-role-test");
    assert.ok(calls[1].url.startsWith("https://vercel.com/api/blob/?pathname=ugc-briefs%2F"));
    assert.equal(calls[1].options.headers.Authorization, "Bearer blob-test-token");
    assert.equal(calls[1].options.headers["x-vercel-blob-access"], "private");
    assert.equal(calls[1].options.headers["x-api-version"], "12");
    assert.equal(JSON.stringify(result.body).includes("blob-test-token"), false);
    assert.equal(JSON.stringify(result.body).includes("service-role-test"), false);
  }));

  steps.push(later("supabase success skips blob", async () => {
    let blobCalls = 0;
    const result = await submitBrief(validBrief, {
      SUPABASE_URL: "https://example.supabase.co/",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
      BLOB_READ_WRITE_TOKEN: "blob-test-token",
    }, {
      fetchImpl: async (url) => {
        if (String(url).includes("vercel.com")) blobCalls += 1;
        return { ok: true, status: 201 };
      },
    });
    assert.equal(result.body.storage, "supabase");
    assert.equal(blobCalls, 0);
  }));

  steps.push(later("storage errors still confirm", async () => {
    const result = await submitBrief(validBrief, {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test",
      BLOB_READ_WRITE_TOKEN: "blob-test-token",
    }, {
      fetchImpl: async () => { throw new Error("down"); },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.equal(result.body.storage, "log");
    assert.match(result.body.referenceId, /^UGC-\d{8}-[A-Z0-9]{4}$/);
  }));

  steps.push(later("formats are the four public labels", () => {
    assert.deepEqual(FORMATS, [
      "UGC Ad",
      "Product Showcase",
      "Short-Form Reel/TikTok/Shorts",
      "AI Script & Concept",
    ]);
  }));

  steps.push(later("pages and assets", () => {
    const ugc = fs.readFileSync(path.join(root, "ugc.html"), "utf8");
    const css = fs.readFileSync(path.join(root, "assets/css/ugc.css"), "utf8");
    const client = fs.readFileSync(path.join(root, "assets/js/ugc.js"), "utf8");
    const middleware = fs.readFileSync(path.join(root, "middleware.js"), "utf8");
    [
      "BrandLinker UGC",
      "Connect. Create. Convert.",
      "Content That Feels Human. Creative That Drives Growth.",
      "UGC Ads",
      "Product Showcase",
      "Short-Form Reels / TikTok / Shorts",
      "AI-Assisted Script",
      "HelmWash BD ad",
      "BrandLinker Spark",
      "Cheap Ticket Finder",
      "SheRides",
      "BrandLinker Dubai",
      "id=\"director\"",
      "id=\"brief\"",
      "Preview template mode",
    ].forEach((needle) => assert.ok(ugc.includes(needle), needle));
    assert.ok(client.includes("/api/ugc-director"));
    assert.ok(client.includes("/api/ugc-brief"));
    assert.ok(ugc.includes('placeholder="Email or WhatsApp number"'));
    assert.equal(ugc.includes("you@brand.com or your WhatsApp number"), false);
    ["-webkit-appearance: none", "appearance: none", "color-scheme: dark", "-webkit-text-fill-color: #f8fafc", "background-color: #080d19"].forEach((needle) => {
      assert.ok(css.includes(needle), needle);
    });
    assert.equal(ugc.includes("tel:"), false);
    assert.equal(ugc.includes("wa.me"), false);
    assert.equal(ugc.includes("process.env"), false);
    assert.equal(client.includes("process.env"), false);
    assert.equal(client.includes("ABACUS"), false);
    ["#080d19", "#3674ff", "#a78bfa", "#f8fafc"].forEach((color) => {
      assert.ok(css.toLowerCase().includes(color), color);
    });
    assert.ok(middleware.includes('matcher: ["/ugc/"]'));
    assert.ok(middleware.includes("status: 200"));

    const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
    [
      "Cheap Ticket Finder",
      "Brand Linker Dubai",
      "Brand Linker Spark",
      "SheRides",
      "Four Distinct Brands.",
      "Explore Our 4 Brands",
      "Open BrandLinker UGC",
      "ugc.html",
    ].forEach((needle) => assert.ok(index.includes(needle), needle));

    for (const page of ["index.html", "about.html", "brands.html", "contact.html"]) {
      const html = fs.readFileSync(path.join(root, page), "utf8");
      assert.ok(html.includes("nav-ugc.css"), page);
      assert.ok(html.includes(">UGC</a>"), page);
      assert.ok(html.includes("BrandLinker UGC"), page);
    }

    const removed = execFileSync("git", ["diff", "-U0", "main", "--", "index.html", "about.html", "brands.html", "contact.html", "assets/css/styles.css", "assets/js/app.js"], {
      cwd: root,
      encoding: "utf8",
    }).split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
    assert.deepEqual(removed, [], `existing lines removed:\n${removed.join("\n")}`);
  }));

  for (const step of steps) await step();

  await check("http handlers and routes", () => new Promise((resolve, reject) => {
    const previousKey = process.env.ABACUS_ROUTELLM_API_KEY;
    delete process.env.ABACUS_ROUTELLM_API_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.BLOB_READ_WRITE_TOKEN;

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        if (url.pathname === "/api/ugc-director") return directorHandler(req, res);
        if (url.pathname === "/api/ugc-brief") return briefHandler(req, res);
        let pathname = url.pathname;
        if (pathname === "/ugc" || pathname === "/ugc/" || pathname === "/ugc.html") pathname = "/ugc.html";
        const filePath = path.normalize(path.join(root, decodeURIComponent(pathname)));
        if (!filePath.startsWith(root)) {
          res.statusCode = 403;
          res.end("no");
          return;
        }
        const statPath = fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()
          ? path.join(filePath, "index.html")
          : filePath;
        if (!fs.existsSync(statPath) || fs.statSync(statPath).isDirectory()) {
          res.statusCode = 404;
          res.end("missing");
          return;
        }
        const ext = path.extname(statPath);
        const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };
        res.statusCode = 200;
        res.setHeader("Content-Type", types[ext] || "application/octet-stream");
        fs.createReadStream(statPath).pipe(res);
      } catch (err) {
        res.statusCode = 500;
        res.end("error");
      }
    });

    server.listen(0, "127.0.0.1", async () => {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      try {
        for (const route of ["/ugc", "/ugc/", "/ugc.html", "/index.html", "/about.html", "/brands.html", "/contact.html"]) {
          const response = await fetch(base + route);
          const html = await response.text();
          assert.equal(response.status, 200, route);
          if (route.startsWith("/ugc")) {
            assert.ok(html.includes("Content That Feels Human"));
            assert.ok(html.includes("assets/css/ugc.css") || html.includes("/assets/css/ugc.css"));
          }
        }
        const index = await (await fetch(base + "/index.html")).text();
        assert.ok(index.includes("Cheap Ticket Finder"));
        assert.ok(index.includes("Brand Linker Dubai"));
        assert.ok(index.includes("Brand Linker Spark"));
        assert.ok(index.includes(">SheRides</h3>") || index.includes("SheRides"));

        const english = await fetch(base + "/api/ugc-director", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...sectors[1], language: "English" }),
        });
        const englishBody = await english.json();
        assert.equal(english.status, 200);
        assert.equal(englishBody.mode, "fallback");
        assert.equal(hasBengali(joined(englishBody)), false);
        assert.equal(englishBody.hooks.length, 3);

        const bangla = await fetch(base + "/api/ugc-director", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sector: "SheRides", brand: "SheRides", product: "একটি শান্ত রাইড", audience: "ঢাকার নারী যাত্রী", language: "Bangla" }),
        });
        const banglaBody = await bangla.json();
        assert.equal(bangla.status, 200);
        assert.equal(banglaBody.mode, "fallback");
        assert.ok(hasBengali(joined(banglaBody)));
        assert.ok(joined(banglaBody).includes("SheRides"));

        const missingKey = await fetch(base + "/api/ugc-director", { method: "GET" });
        assert.equal(missingKey.status, 405);

        const badBrief = await fetch(base + "/api/ugc-brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brandName: "X" }),
        });
        assert.equal(badBrief.status, 400);

        const goodBrief = await fetch(base + "/api/ugc-brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(validBrief),
        });
        const saved = await goodBrief.json();
        assert.equal(goodBrief.status, 200);
        assert.equal(saved.ok, true);
        assert.equal(saved.storage, "log");
        assert.match(saved.referenceId, /^UGC-\d{8}-[A-Z0-9]{4}$/);

        const huge = await fetch(base + "/api/ugc-brief", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: "x".repeat(30000) }),
        });
        assert.equal(huge.status, 413);

        const css = await fetch(base + "/assets/css/ugc.css");
        assert.equal(css.status, 200);
        const js = await fetch(base + "/assets/js/ugc.js");
        assert.equal(js.status, 200);
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        if (previousKey === undefined) delete process.env.ABACUS_ROUTELLM_API_KEY;
        else process.env.ABACUS_ROUTELLM_API_KEY = previousKey;
        server.close();
      }
    });
  }));

  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll UGC checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
