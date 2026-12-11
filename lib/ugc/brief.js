"use strict";

const crypto = require("crypto");
const { cleanText } = require("./text");

const FORMATS = [
  "UGC Ad",
  "Product Showcase",
  "Short-Form Reel/TikTok/Shorts",
  "AI Script & Concept",
];

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function referenceDate(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type).value;
  return `${pick("year")}${pick("month")}${pick("day")}`;
}

function makeReferenceId(date, randomBytes) {
  const bytes = randomBytes(4);
  let suffix = "";
  for (let i = 0; i < 4; i += 1) suffix += ALPHABET[bytes[i] % ALPHABET.length];
  return `UGC-${referenceDate(date)}-${suffix}`;
}

function normalizeContact(value) {
  return cleanText(value, 120).replace(/^whatsapp[:\s-]*/i, "").trim();
}

function contactIsValid(contact) {
  if (!contact || contact.length > 120) return false;
  if (contact.includes("@")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact);
  }
  const digits = contact.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 && /^[+\d][\d\s().-]*$/.test(contact);
}

function validateBrief(body) {
  const source = body && typeof body === "object" ? body : {};
  const brief = {
    brandName: cleanText(source.brandName || source.brand_name, 120),
    contact: normalizeContact(source.contact),
    sectorProduct: cleanText(source.sectorProduct || source.sector_product, 200),
    goal: cleanText(source.goal, 400),
    format: cleanText(source.format, 80),
    notes: cleanText(source.notes, 2000, { newlines: true }),
  };
  const fields = {};
  if (brief.brandName.length < 2) fields.brandName = "Enter the brand name.";
  if (!contactIsValid(brief.contact)) {
    fields.contact = "Enter a valid email address or a WhatsApp number.";
  }
  if (brief.sectorProduct.length < 2) fields.sectorProduct = "Enter the sector or product.";
  if (brief.goal.length < 2) fields.goal = "Enter the goal of the film.";
  if (!FORMATS.includes(brief.format)) fields.format = "Choose a format.";
  return { brief, fields };
}

function httpsOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "https:") return "";
    if (url.username || url.password) return "";
    return url.origin;
  } catch {
    return "";
  }
}

async function persistSupabase(record, env, fetchImpl) {
  const origin = httpsOrigin(env.SUPABASE_URL);
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!origin || !key) return false;
  const response = await fetchImpl(`${origin}/rest/v1/ugc_briefs`, {
    method: "POST",
    redirect: "error",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      reference_id: record.referenceId,
      brand_name: record.brandName,
      contact: record.contact,
      sector_product: record.sectorProduct,
      goal: record.goal,
      format: record.format,
      notes: record.notes,
      created_at: record.createdAt,
    }),
  });
  if (!response.ok) {
    console.error(JSON.stringify({
      event: "ugc_brief_storage_error",
      storage: "supabase",
      status: response.status,
    }));
    return false;
  }
  return true;
}

async function persistBlob(record, env, fetchImpl) {
  const token = String(env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (!token) return false;
  const pathname = `ugc-briefs/${record.referenceId}.json`;
  const response = await fetchImpl(
    `https://vercel.com/api/blob/?pathname=${encodeURIComponent(pathname)}`,
    {
      method: "PUT",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-api-version": "12",
        "x-vercel-blob-access": "private",
        "x-content-type": "application/json",
        "x-add-random-suffix": "0",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(record),
    }
  );
  if (!response.ok) {
    console.error(JSON.stringify({
      event: "ugc_brief_storage_error",
      storage: "blob",
      status: response.status,
    }));
    return false;
  }
  return true;
}

function logBrief(record, storage) {
  console.log(JSON.stringify({
    event: "ugc_brief",
    storage,
    referenceId: record.referenceId,
    createdAt: record.createdAt,
    brandName: record.brandName,
    contact: record.contact,
    sectorProduct: record.sectorProduct,
    goal: record.goal,
    format: record.format,
    notes: record.notes,
  }));
}

async function submitBrief(body, env, deps) {
  const { brief, fields } = validateBrief(body);
  if (Object.keys(fields).length > 0) {
    return {
      status: 400,
      body: {
        ok: false,
        error: "Check the highlighted fields.",
        fields,
      },
    };
  }

  const sourceEnv = env || process.env;
  const fetchImpl = (deps && deps.fetchImpl) || globalThis.fetch;
  const now = deps && deps.now ? deps.now() : new Date();
  const randomBytes = deps && deps.randomBytes ? deps.randomBytes : (size) => crypto.randomBytes(size);
  const referenceId = makeReferenceId(now, randomBytes);
  const record = {
    referenceId,
    createdAt: now.toISOString(),
    brandName: brief.brandName,
    contact: brief.contact,
    sectorProduct: brief.sectorProduct,
    goal: brief.goal,
    format: brief.format,
    notes: brief.notes,
  };

  let storage = "log";
  if (String(sourceEnv.SUPABASE_URL || "").trim() && String(sourceEnv.SUPABASE_SERVICE_ROLE_KEY || "").trim()) {
    try {
      const saved = await persistSupabase(record, sourceEnv, fetchImpl);
      if (saved) storage = "supabase";
    } catch (err) {
      console.error(JSON.stringify({
        event: "ugc_brief_storage_error",
        storage: "supabase",
        reason: "request_failed",
      }));
    }
  }
  if (storage === "log" && String(sourceEnv.BLOB_READ_WRITE_TOKEN || "").trim()) {
    try {
      const saved = await persistBlob(record, sourceEnv, fetchImpl);
      if (saved) storage = "blob";
    } catch (err) {
      console.error(JSON.stringify({
        event: "ugc_brief_storage_error",
        storage: "blob",
        reason: "request_failed",
      }));
    }
  }

  if (storage === "log") logBrief(record, storage);
  else {
    console.log(JSON.stringify({
      event: "ugc_brief",
      storage,
      referenceId,
      createdAt: record.createdAt,
    }));
  }

  return {
    status: 200,
    body: {
      ok: true,
      referenceId,
      storage,
      message: "Brief received. Save your reference ID.",
    },
  };
}

module.exports = {
  submitBrief,
  validateBrief,
  makeReferenceId,
  contactIsValid,
  FORMATS,
};
