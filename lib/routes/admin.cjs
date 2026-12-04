// lib/routes/admin.cjs — Yönetim (sadece admin)
// GET  /api/admin/me      → admin miyim?
// GET  /api/admin/users   → kullanıcı listesi + ban durumu
// POST /api/admin/ban     → { user, reason, duration }  (1d|7d|30d|permanent)
// POST /api/admin/unban   → { user }
const { json, readBody } = require("../http.cjs");
const A = require("../auth.cjs");
const ADM = require("../admin.cjs");
const { load, save } = require("../db.cjs");

function userRow(db, u) {
  const b = ADM.banInfo(u);
  return {
    user: u.user,
    nick: u.nick,
    mail: u.mail || "",
    avatar: u.avatar || null,
    admin: !!u.admin,
    banned: !!b,
    ban: b,
    created: u.created || 0,
    lastSeen: u.lastSeen || 0,
  };
}

async function handle(req, res, p, url) {
  const db = load();
  const me = A.authUser(req, db);
  if (!me) return null;

  /* ---------- admin miyim ---------- */
  if (p === "/api/admin/me" && req.method === "GET") {
    return json(res, 200, { admin: ADM.isAdmin(me) });
  }

  // buradan sonrası admin ister
  if (!p.startsWith("/api/admin/")) return null;
  if (!ADM.isAdmin(me)) return json(res, 403, { error: "Bu işlem için yönetici yetkisi gerekir." });

  /* ---------- kullanıcı listesi ---------- */
  if (p === "/api/admin/users" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").toLowerCase().trim();
    let list = (db.users || []).slice();
    if (q) list = list.filter((u) => u.user.toLowerCase().includes(q) || String(u.nick || "").toLowerCase().includes(q));
    list.sort((a, b) => {
      const ab = ADM.isBanned(a) ? 0 : 1;
      const bb = ADM.isBanned(b) ? 0 : 1;
      if (ab !== bb) return ab - bb;
      return (b.lastSeen || 0) - (a.lastSeen || 0);
    });
    const online = require("../realtime.cjs").onlineUsers();
    return json(res, 200, {
      users: list.map((u) => Object.assign(userRow(db, u), { online: online.includes(u.user) })),
      total: (db.users || []).length,
      bannedCount: (db.users || []).filter(ADM.isBanned).length,
      me: me.user,
    });
  }

  /* ---------- banla ---------- */
  if (p === "/api/admin/ban" && req.method === "POST") {
    const b = await readBody(req);
    const target = String(b.user || "").trim();
    if (!target) return json(res, 400, { error: "Kullanıcı adı gerekli." });
    if (target === me.user) return json(res, 400, { error: "Kendini banlayamazsın 🙂" });

    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    if (String(target).startsWith("bot_") || (db.bots || []).some((x) => x.id === target)) {
      return json(res, 400, { error: "Botlar banlanamaz." });
    }
    // son admin koruması
    if (ADM.isAdmin(u) && ADM.adminCount(db) <= 1) {
      return json(res, 400, { error: "Son yönetici banlanamaz." });
    }

    const until = ADM.untilFromDuration(b.duration);
    const out = ADM.ban(db, target, { by: me.user, reason: b.reason, until });
    if (out.error) return json(res, 400, out);
    save(db);
    return json(res, 200, { ok: true, user: target, until, killedSessions: out.killedSessions });
  }

  /* ---------- banı kaldır ---------- */
  if (p === "/api/admin/unban" && req.method === "POST") {
    const b = await readBody(req);
    const target = String(b.user || "").trim();
    if (!target) return json(res, 400, { error: "Kullanıcı adı gerekli." });
    const out = ADM.unban(db, target);
    if (out.error) return json(res, 400, out);
    save(db);
    return json(res, 200, { ok: true, user: target });
  }

  /* ---------- admin yetkisi ver / al ---------- */
  if (p === "/api/admin/grant" && req.method === "POST") {
    const b = await readBody(req);
    const target = String(b.user || "").trim();
    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    if (target === me.user) return json(res, 400, { error: "Kendi yetkini değiştiremezsin." });
    const on = b.on !== false;
    if (!on && ADM.adminCount(db) <= 1) return json(res, 400, { error: "Son yönetici yetkisi alınamaz." });
    u.admin = on;
    save(db);
    return json(res, 200, { ok: true, user: target, admin: u.admin });
  }

  return null;
}

module.exports = { handle };
