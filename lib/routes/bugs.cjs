// lib/routes/bugs.cjs — Hata kayıtları API'si (kredisiz, sadece bot sahibi)
// GET    /api/bugs              → kendi botlarının hata kayıtları
// POST   /api/bugs/:id/status   → durum değiştir (open | fixed | closed) + not
// DELETE /api/bugs/:id          → kaydı sil (yalnızca sahibi)
// GET    /api/bugs/count        → açık kayıt sayısı (rozet için)
const { json, readBody } = require("../http.cjs");
const A = require("../auth.cjs");
const { load, save, markDeleted } = require("../db.cjs");

const STATUSES = ["open", "fixed", "closed"];

function publicBug(r) {
  return {
    id: r.id,
    no: r.no,
    botId: r.botId,
    chat: r.chat,
    chatName: r.chatName || "",
    from: r.from,
    nick: r.nick || r.from,
    text: r.text,
    ts: r.ts,
    status: r.status || "open",
    issue: r.issue || null,
    note: r.note || "",
  };
}

async function handle(req, res, p, url) {
  const db = load();
  const me = A.authUser(req, db);
  if (!me) return null;

  const myBots = (db.bots || []).filter((b) => b.owner === me.user).map((b) => b.id);
  const mine = (r) => myBots.includes(r.botId);

  /* ---------- sayaç ---------- */
  if (p === "/api/bugs/count" && req.method === "GET") {
    const open = (db.bugReports || []).filter((r) => mine(r) && r.status === "open").length;
    return json(res, 200, { open });
  }

  /* ---------- liste ---------- */
  if (p === "/api/bugs" && req.method === "GET") {
    const status = url.searchParams.get("status") || "";
    const botId = url.searchParams.get("bot") || "";
    let list = (db.bugReports || []).filter(mine);
    if (status) list = list.filter((r) => (r.status || "open") === status);
    if (botId) list = list.filter((r) => r.botId === botId);
    list = list.slice().sort((a, b) => b.ts - a.ts).slice(0, 200).map(publicBug);
    const counts = { open: 0, fixed: 0, closed: 0 };
    (db.bugReports || []).filter(mine).forEach((r) => {
      const s = r.status || "open";
      if (counts[s] !== undefined) counts[s]++;
    });
    return json(res, 200, { reports: list, counts });
  }

  /* ---------- durum değiştir ---------- */
  if (p.startsWith("/api/bugs/") && p.endsWith("/status") && req.method === "POST") {
    const id = p.split("/")[3];
    const rec = (db.bugReports || []).find((r) => r.id === id);
    if (!rec) return json(res, 404, { error: "Kayıt yok." });
    if (!mine(rec)) return json(res, 403, { error: "Bu kayıt senin botuna ait değil." });
    const b = await readBody(req);
    const st = String(b.status || "").trim();
    if (!STATUSES.includes(st)) return json(res, 400, { error: "Geçersiz durum. open | fixed | closed" });
    rec.status = st;
    if (b.note !== undefined) rec.note = String(b.note).slice(0, 500);
    rec.updated = Date.now();
    save(db);
    return json(res, 200, { ok: true, report: publicBug(rec) });
  }

  /* ---------- sil ---------- */
  if (p.startsWith("/api/bugs/") && p.split("/").length === 4 && req.method === "DELETE") {
    const id = p.split("/")[3];
    const rec = (db.bugReports || []).find((r) => r.id === id);
    if (!rec) return json(res, 404, { error: "Kayıt yok." });
    if (!mine(rec)) return json(res, 403, { error: "Bu kayıt senin botuna ait değil." });
    db.bugReports = (db.bugReports || []).filter((r) => r.id !== id);
    // Silme izi bırak: yoksa mergeDb diskteki eski hâli geri getiriyor ve
    // kayıt sayfa yenilenince geri geliyordu.
    markDeleted(db, "bugReports", id);
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---------- bot hata modu aç/kapat ---------- */
  if (p.startsWith("/api/bots/") && p.endsWith("/bugmode") && req.method === "POST") {
    const id = p.split("/")[3];
    const bot = (db.bots || []).find((b) => b.id === id);
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Bu bot senin değil." });
    const b = await readBody(req);
    bot.bugMode = b.on !== false;
    save(db);
    return json(res, 200, { ok: true, bugMode: bot.bugMode });
  }

  return null;
}

module.exports = { handle, publicBug };
