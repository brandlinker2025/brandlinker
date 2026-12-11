"use strict";

const crypto = require("crypto");
const { submitBrief, makeReferenceId } = require("../lib/ugc/brief");
const { sendJson, readJson, jsonError } = require("../lib/ugc/http");

/**
 * POST /api/ugc-brief
 *
 * Optional persistence (tried in order, never required):
 * - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY → table public.ugc_briefs
 * - BLOB_READ_WRITE_TOKEN → private Vercel Blob at ugc-briefs/<referenceId>.json
 * If neither is set, or a write fails, the brief is logged as structured JSON
 * and the request still returns HTTP 200 with a reference ID.
 *
 * Expected Supabase columns:
 * reference_id, brand_name, contact, sector_product, goal, format, notes, created_at
 * Enable RLS and add no anon policies. The service role bypasses RLS.
 */
module.exports = async function ugcBrief(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    sendJson(res, 405, { ok: false, error: "Method not allowed." });
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    const shaped = jsonError(err && err.code);
    sendJson(res, shaped.status, shaped.body);
    return;
  }

  try {
    const result = await submitBrief(body, process.env);
    sendJson(res, result.status, result.body);
  } catch (err) {
    const referenceId = makeReferenceId(new Date(), (size) => crypto.randomBytes(size));
    console.error(JSON.stringify({ event: "ugc_brief_handler_error", referenceId }));
    console.log(JSON.stringify({
      event: "ugc_brief",
      storage: "log",
      referenceId,
      createdAt: new Date().toISOString(),
    }));
    sendJson(res, 200, {
      ok: true,
      referenceId,
      storage: "log",
      message: "Brief received. Save your reference ID.",
    });
  }
};
