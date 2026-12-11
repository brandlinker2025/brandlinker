"use strict";

const { isPlainObject } = require("./text");

const DEFAULT_LIMIT = 20000;

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(payload);
}

function header(req, name) {
  if (!req.headers) return "";
  const lower = name.toLowerCase();
  if (typeof req.headers.get === "function") {
    return String(req.headers.get(name) || req.headers.get(lower) || "");
  }
  return String(req.headers[lower] || req.headers[name] || "");
}

function readStream(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (code) => {
      if (settled) return;
      settled = true;
      const err = new Error(code);
      err.code = code;
      reject(err);
    };

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        fail("too_large");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => fail("invalid_json"));
  });
}

async function readJson(req, limit) {
  const max = limit || DEFAULT_LIMIT;
  const contentType = header(req, "content-type").toLowerCase();
  if (!contentType.includes("application/json")) {
    const err = new Error("expected_json");
    err.code = "expected_json";
    throw err;
  }

  let parsed;
  if (req.body != null && req.body !== "") {
    if (isPlainObject(req.body)) {
      const raw = JSON.stringify(req.body);
      if (Buffer.byteLength(raw) > max) {
        const err = new Error("too_large");
        err.code = "too_large";
        throw err;
      }
      parsed = req.body;
    } else if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
      const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : req.body;
      if (Buffer.byteLength(raw) > max) {
        const err = new Error("too_large");
        err.code = "too_large";
        throw err;
      }
      parsed = raw ? JSON.parse(raw) : {};
    } else {
      const err = new Error("invalid_json");
      err.code = "invalid_json";
      throw err;
    }
  } else {
    const raw = await readStream(req, max);
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch (cause) {
      const err = new Error("invalid_json");
      err.code = "invalid_json";
      err.cause = cause;
      throw err;
    }
  }

  if (!isPlainObject(parsed)) {
    const err = new Error("invalid_json");
    err.code = "invalid_json";
    throw err;
  }
  return parsed;
}

function jsonError(code) {
  if (code === "too_large") {
    return { status: 413, body: { ok: false, error: "That submission is too large." } };
  }
  if (code === "expected_json") {
    return { status: 415, body: { ok: false, error: "Send a JSON body." } };
  }
  return { status: 400, body: { ok: false, error: "The JSON body could not be read." } };
}

module.exports = {
  sendJson,
  readJson,
  jsonError,
  DEFAULT_LIMIT,
};
