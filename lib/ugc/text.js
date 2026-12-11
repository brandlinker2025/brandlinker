"use strict";

/**
 * Server-side text cleanup for UGC inputs.
 * Strips tags and control characters. Does not invent content.
 */

function cleanText(value, max, options) {
  const keepNewlines = Boolean(options && options.newlines);
  let text = String(value == null ? "" : value);
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  text = text.replace(/[\u202A-\u202E\u2066-\u2069]/g, "");
  text = text.replace(/<[^>]*>/g, "");
  text = text.replace(/[<>]/g, "");
  if (keepNewlines) {
    text = text.replace(/\r\n/g, "\n");
    text = text.replace(/[^\S\n]+/g, " ");
    text = text.replace(/\n{3,}/g, "\n\n");
  } else {
    text = text.replace(/\s+/g, " ");
  }
  text = text.trim();
  if (text.length > max) text = text.slice(0, max).trim();
  return text;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

module.exports = {
  cleanText,
  isPlainObject,
};
