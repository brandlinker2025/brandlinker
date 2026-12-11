"use strict";

const { directUgc } = require("../lib/ugc/director");
const { sendJson, readJson, jsonError } = require("../lib/ugc/http");

/**
 * POST /api/ugc-director
 * Server-only env: ABACUS_ROUTELLM_API_KEY
 * Missing key or upstream failure returns HTTP 200 with mode "fallback".
 */
module.exports = async function ugcDirector(req, res) {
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
    const result = await directUgc(body, process.env);
    sendJson(res, result.status, result.body);
  } catch (err) {
    console.error(JSON.stringify({ event: "ugc_director_handler_error" }));
    const result = await directUgc(body, { ABACUS_ROUTELLM_API_KEY: "" });
    sendJson(res, result.status, result.body);
  }
};
