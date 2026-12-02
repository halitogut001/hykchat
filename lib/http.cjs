// lib/http.cjs — json cevap, gövde okuma, statik dosya, CORS
const fs = require("fs");
const path = require("path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body) }, CORS));
  res.end(body);
}

function text(res, status, body, type) {
  res.writeHead(status, Object.assign({ "Content-Type": type || "text/plain; charset=utf-8" }, CORS));
  res.end(body);
}

function readBody(req, limitBytes) {
  const max = limitBytes || 12 * 1024 * 1024; // 12 MB
  return new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > max) {
        reject(new Error("İstek gövdesi çok büyük (limit " + Math.round(max / 1048576) + " MB)"));
        req.destroy();
        return;
      }
      raw += c;
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch (e) { resolve({}); }
    });
    req.on("error", reject);
  });
}

function serveStatic(root, urlPath, res) {
  let rel = urlPath.split("?")[0];
  if (rel === "/" || rel === "") rel = "/login.html";
  const safe = path.normalize(rel).replace(/^(\.\.[\/\\])+/, "").replace(/^[\/\\]+/, "");
  const full = path.join(root, safe);
  if (!full.startsWith(root)) { text(res, 403, "Yasak"); return; }
  fs.readFile(full, (err, data) => {
    if (err) { text(res, 404, "Bulunamadı"); return; }
    const type = MIME[path.extname(full).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, Object.assign({ "Content-Type": type, "Cache-Control": "no-cache" }, CORS));
    res.end(data);
  });
}

module.exports = { json, text, readBody, serveStatic, CORS, MIME };
