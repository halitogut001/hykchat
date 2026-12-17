// lib/routes/admin.cjs — Yönetim (sadece admin)
// GET  /api/admin/me      → admin miyim?
// GET  /api/admin/users   → kullanıcı listesi + ban durumu
// POST /api/admin/ban     → { user, reason, duration }  (1d|7d|30d|permanent)
// POST /api/admin/unban   → { user }
const fs = require("fs");
const path = require("path");
const { json, readBody } = require("../http.cjs");
const SPAM = require("../spam.cjs");
const A = require("../auth.cjs");
const ADM = require("../admin.cjs");
const { load, save } = require("../db.cjs");
// saveMediaAsync chat.cjs'te export edilmiyor → geç yükle (döngüsel require da önlensin)
const chatRoutes = () => require("./chat.cjs");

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
  // NOT: burada ensureFresh/loadRemote ÇAĞRILMAZ. Buluttan yükleme belleği değiştirir ve
  // o an eklenen yeni oturum kaybolur ("giriş yapıldı ama /api/sessions 401").
  // Tazeleme yalnızca lib/routes/auth.cjs içinde, kayıt eklemeyen yollarda yapılır.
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
    // botlar: sahibini banlamadan bot durdurulamaz (sahip token'la geri açar)
    const botRec = (db.bots || []).find((x) => x.id === target);
    if (String(target).startsWith("bot_") || botRec) {
      const owner = botRec ? String(botRec.owner || "").trim() : "";
      if (!owner) return json(res, 400, { error: "Bu botun sahibi yok, banlanamaz." });
      if (owner === me.user) return json(res, 400, { error: "Kendi botunu banlayamazsın." });
      if (b.botOnly === true) {
        if (botRec) botRec.revoked = true;
        save(db);
        return json(res, 200, { ok: true, bot: target, botOnly: true, user: owner });
      }
      const ou = (db.users || []).find((x) => x.user === owner);
      if (!ou) return json(res, 400, { error: "Botun sahibi (" + owner + ") bulunamadı." });
      if (ADM.isAdmin(ou) && ADM.adminCount(db) <= 1) return json(res, 400, { error: "Son yönetici banlanamaz." });
      const until0 = ADM.untilFromDuration(b.duration);
      const out0 = ADM.ban(db, owner, { by: me.user, reason: "Botu üzerinden: " + (b.reason || ""), until: until0 });
      if (out0.error) return json(res, 400, out0);
      if (botRec) botRec.revoked = true;
      save(db);
      return json(res, 200, { ok: true, user: owner, bot: target, until: until0, killedSessions: out0.killedSessions });
    }
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    // son admin koruması
    if (ADM.isAdmin(u) && ADM.adminCount(db) <= 1) {
      return json(res, 400, { error: "Son yönetici banlanamaz." });
    }

    const until = ADM.untilFromDuration(b.duration);
    const out = ADM.ban(db, target, { by: me.user, reason: b.reason, until });
    if (out.error) return json(res, 400, out);
    // sahibi banlanan kullanıcının botları da dursun
    (db.bots || []).forEach((x) => { if (x.owner === target) x.revoked = true; });
    save(db);
    return json(res, 200, { ok: true, user: target, until, killedSessions: out.killedSessions });
  }

  /* ---------- sohbetten çıkar (kurucu olsa bile) ---------- */
  if (p.startsWith("/api/admin/chats/") && p.endsWith("/kick") && req.method === "POST") {
    const id = p.split("/")[4];
    const chat = (db.chats || []).find((c) => c.id === id);
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    const b = await readBody(req);
    const who = String(b.user || "").trim();
    if (!who) return json(res, 400, { error: "Kullanıcı gerekli." });
    if (!(chat.members || []).some((m) => m.user === who)) return json(res, 400, { error: "Bu kişi sohbette değil." });

    chat.members = (chat.members || []).filter((m) => m.user !== who);
    if (chat.owner === who) {
      // kurucu giderse grup sahipsiz kalmasın: sıradaki üye kurucu olur
      const next = chat.members.find((m) => !String(m.user).startsWith("bot_"));
      if (next) { chat.owner = next.user; next.role = "owner"; }
      else chat.owner = "";
    }
    try {
      const R = require("../realtime.cjs");
      R.sendTo(who, "chat:removed", { chat: id, by: me.user });
    } catch (e) {}
    save(db);
    return json(res, 200, { ok: true, chat: id, user: who, owner: chat.owner });
  }

  /* ---------- banı kaldır ---------- */
  /* ---------- hesabı tamamen sil (hiç oluşturulmamış gibi) ---------- */
  if (p.startsWith("/api/admin/users/") && p.endsWith("/delete") && req.method === "POST") {
    const target = decodeURIComponent(p.split("/")[4] || "").trim();
    if (!target) return json(res, 400, { error: "Kullanıcı adı gerekli." });
    if (target === me.user) return json(res, 400, { error: "Kendi hesabını silemezsin." });

    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });

    // son admin koruması
    if (ADM.isAdmin(u) && ADM.adminCount(db) <= 1) {
      return json(res, 400, { error: "Son yönetici silinemez." });
    }

    const b = await readBody(req);
    const onay = String(b.confirm || "").trim();
    if (onay !== target) return json(res, 400, { error: "Onay için kullanıcı adını tam yaz: " + target });

    // ---- 1) bu kullanıcının mesajlarını bul + medyasını Storage'dan sil ----
    const msgs = (db.messages || []).filter((m) => m.from === target);
    const medyaAdlari = [];
    msgs.forEach((m) => {
      if (m.media) {
        if (m.media.storageName) medyaAdlari.push(m.media.storageName);
        else if (m.media.url) {
          const mm = String(m.media.url).match(/\/([^/]+)$/);
          if (mm) medyaAdlari.push(decodeURIComponent(mm[1]));
        }
      }
    });
    let medyaSilinen = 0;
    try {
      const CR = chatRoutes();
      if (CR.deleteFromStorage) {
        for (const n of medyaAdlari) {
          const ok = await CR.deleteFromStorage(n);
          if (ok) medyaSilinen++;
        }
      }
    } catch (e) { console.error("[admin/delete] medya silme:", e.message); }

    // ---- 2) JSON yedeği al ----
    const yedek = {
      silindi: new Date().toISOString(),
      silen: me.user,
      kullanici: u,
      mesajlar: msgs,
      botlar: (db.bots || []).filter((x) => x.owner === target),
      oturumlar: (db.sessions || []).filter((s) => s.user === target),
    };
    try {
      const yDir = path.join(process.env.DATA_DIR || path.join(__dirname, "..", "..", "data"), "silinen");
      if (!fs.existsSync(yDir)) fs.mkdirSync(yDir, { recursive: true });
      fs.writeFileSync(path.join(yDir, target + "-" + Date.now() + ".json"), JSON.stringify(yedek, null, 1));
    } catch (e) { console.error("[admin/delete] yedek yazılamadı:", e.message); }

    // ---- 3) DM'leri bul: tamamen silinecek ----
    const dmSil = new Set();
    (db.chats || []).forEach((c) => {
      const uyeler = (c.members || []).map((m) => m.user);
      if (uyeler.includes(target) && uyeler.length <= 2 && c.type !== "group" && c.type !== "channel") dmSil.add(c.id);
    });

    // ---- 4) 11 yerde iz temizliği ----
    const onceki = { users: (db.users || []).length, msgs: (db.messages || []).length };
    db.users = (db.users || []).filter((x) => x.user !== target);
    db.sessions = (db.sessions || []).filter((s) => s.user !== target && s.user !== (u.user));
    db.messages = (db.messages || []).filter((m) => m.from !== target && !dmSil.has(m.chat));
    db.reads = (db.reads || []).filter((r) => r.user !== target && !dmSil.has(r.chat));

    // ---- 4b) TOMBSTONE: mergeDb silinenleri geri getirmesin (kalıcı silme) ----
    // KRİTİK 1: keyOf kullanıcıda `user` + `created` varsa "session:<ad>:<created>" üretiyor
    //   (oturum kuralı önce çalışıyor). Bu yüzden kullanıcının KENDİ anahtarı yazılmalı.
    // KRİTİK 2: keyOf oturumda `token` varsa "token:<token>" üretiyor → token anahtarı da yazılır.
    // KRİTİK 3: diziler silinmeden ÖNCE kopyalanmalı (sonra forEach boş dizi gezer).
    const DB = require("../db.cjs");
    const silinecekBots = (db.bots || []).filter((x) => x.owner === target || x.id === target);
    const silinecekSessions = (db.sessions || []).filter((s) => s.user === target);
    const silinecekReads = (db.reads || []).filter((r) => r.user === target || dmSil.has(r.chat));
    const silinecekMsgs = (db.messages || []).filter((m) => m.from === target || dmSil.has(m.chat));

    // kullanıcının gerçek anahtarı ("session:<ad>:<created>" olabilir) + güvenli yedekler
    const uAnahtar = DB.keyOf ? DB.keyOf(u) : "user:" + target;
    DB.markDeleted(db, "users", uAnahtar);
    DB.markDeleted(db, "users", "user:" + target);
    DB.markDeleted(db, "users", "session:" + target + ":" + (u.created || 0));
    DB.markDeleted(db, "users", target);
    DB.markDeleted(db, "bots", "id:" + target);
    DB.markDeleted(db, "bots", target);
    silinecekBots.forEach((x) => { DB.markDeleted(db, "bots", "id:" + x.id); DB.markDeleted(db, "bots", x.id); });
    db.chats.forEach((c) => { if (dmSil.has(c.id)) DB.markDeleted(db, "chats", "id:" + c.id); });
    silinecekMsgs.forEach((m) => { DB.markDeleted(db, "messages", "id:" + m.id); DB.markDeleted(db, "messages", m.id); });
    silinecekSessions.forEach((s) => {
      DB.markDeleted(db, "sessions", "token:" + s.token);
      DB.markDeleted(db, "sessions", String(s.token));
      DB.markDeleted(db, "sessions", s.user + ":" + (s.created || 0));
    });
    silinecekReads.forEach((r) => DB.markDeleted(db, "reads", "read:" + r.chat + ":" + r.user));
    if (db.readsBy) Object.keys(db.readsBy).forEach((k) => { if (Array.isArray(db.readsBy[k])) db.readsBy[k] = db.readsBy[k].filter((x) => x !== target); });
    db.bots = (db.bots || []).filter((x) => x.owner !== target && x.id !== target);
    db.apiTokens = (db.apiTokens || []).filter((x) => x.user !== target);
    db.resetCodes = (db.resetCodes || []).filter((x) => x.user !== target && x.mail !== u.mail);
    db.stars = (db.stars || []).filter((x) => x.user !== target);
    db.blocks = (db.blocks || []).filter((x) => x.user !== target && x.by !== target && x.target !== target);
    db.reports = (db.reports || []).filter((x) => x.by !== target && x.target !== target);
    if (db.presence) delete db.presence[target];
    if (db.pendingUsers) db.pendingUsers = db.pendingUsers.filter((x) => x.user !== target && x.mail !== u.mail);
    if (db.regAttempts) db.regAttempts = db.regAttempts.filter((x) => x.mail !== u.mail);

    // ---- 5) sohbetler: DM sil, grupta üyeliği çıkar ----
    db.chats = (db.chats || []).filter((c) => !dmSil.has(c.id));
    (db.chats || []).forEach((c) => {
      if (!(c.members || []).some((m) => m.user === target)) return;
      c.members = c.members.filter((m) => m.user !== target);
      if (c.owner === target) {
        const next = c.members.find((m) => !String(m.user).startsWith("bot_"));
        c.owner = next ? next.user : "";
        if (next) next.role = "owner";
      }
    });

    // Silme kalıcı olsun: 120 ms'lik gecikmeli yazmayı beklemeden HEMEN buluta yaz.
    // Aksi hâlde arada gelen bir okuma/yazma eski kopyayı birleştirip kaydı geri getirebiliyor.
    try {
      await DB.saveNowAsync(db);
    } catch (e) {
      console.error("[admin/delete] anında yazma hatası:", e.message);
    }

    try { require("../realtime.cjs").sendTo(target, "account:deleted", { by: me.user }); } catch (e) {}
    try { SPAM.coz(target); } catch (e) {}

    return json(res, 200, {
      ok: true,
      user: target,
      silinenMesaj: onceki.msgs - (db.messages || []).length,
      silinenMedya: medyaSilinen,
      silinenDm: dmSil.size,
      kalanKullanici: (db.users || []).length,
    });
  }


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

  /* ---------- kullanıcı detayı ---------- */
  if (/^\/api\/admin\/users\/[^/]+\/detail$/.test(p) && req.method === "GET") {
    const target = decodeURIComponent(p.split("/")[4]);
    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    const b = ADM.banInfo(u);
    const sessions = (db.sessions || []).filter((x) => x.user === target);
    const isBot = (db.bots || []).some((x) => x.id === target);
    const msgCount = (db.messages || []).filter((m) => m.user === target).length;
    const chatCount = (db.chats || []).filter((c) => (c.members || []).some((m) => m.user === target)).length;
    return json(res, 200, {
      user: Object.assign(userRow(db, u), { online: require("../realtime.cjs").isOnline(target) }),
      bio: u.bio || "",
      phone: u.phone || "",
      location: u.location || "",
      created: u.created || 0,
      isBot,
      ban: b,
      // Şifreler salt+scrypt hash'iyle saklanır; düz metin geri çevrilemez.
      // Panelde sadece "şifre var mı" bilgisi ve hash öneki gösterilir.
      hasPassword: !!(u.hash && u.salt),
      hashHint: u.hash ? String(u.hash).slice(0, 8) + "…" : "",
      sessions: sessions.map((x) => ({ token: String(x.token).slice(0, 8) + "…", created: x.created || 0, device: x.device || "", ip: x.ip || "" })),
      sessionCount: sessions.length,
      msgCount,
      chatCount,
      adminCount: ADM.adminCount(db),
    });
  }

  /* ---------- kullanıcının şifresini belirle ---------- */
  if (/^\/api\/admin\/users\/[^/]+\/password$/.test(p) && req.method === "POST") {
    const target = decodeURIComponent(p.split("/")[4]);
    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    const b = await readBody(req);
    const next = String(b.password || "");
    if (next.length < 6) return json(res, 400, { error: "Yeni şifre en az 6 karakter olmalı." });
    const h = A.hashPass(next);
    u.salt = h.salt;
    u.hash = h.hash;
    // şifre değişince o kullanıcının açık oturumları düşsün
    const killed = (db.sessions || []).filter((x) => x.user === target).length;
    db.sessions = (db.sessions || []).filter((x) => x.user !== target);
    const DBp = require("../db.cjs");
    (db.sessions || []).forEach((x) => { if (x.user === target) DBp.markDeleted(db, "sessions", x.user + ":" + (x.created || 0)); });
    try { require("../realtime.cjs").sendTo(target, "session:end", { reason: "Sifre yonetici tarafindan degistirildi" }); } catch (e) {}
    save(db);
    return json(res, 200, { ok: true, user: target, killedSessions: killed });
  }

  /* ---------- kullanıcının tüm oturumlarını kapat ---------- */
  if (/^\/api\/admin\/users\/[^/]+\/logout-all$/.test(p) && req.method === "POST") {
    const target = decodeURIComponent(p.split("/")[4]);
    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    const killed = (db.sessions || []).filter((x) => x.user === target).length;
    // TOMBSTONE: mergeDb kapattığımız oturumları geri getirmesin.
    // keyOf bir oturumda `token` görünce "token:<token>" üretir → token anahtarı yazılmalı.
    const DBl = require("../db.cjs");
    const kesilecek = (db.sessions || []).filter((x) => x.user === target);
    kesilecek.forEach((x) => {
      DBl.markDeleted(db, "sessions", "token:" + x.token);
      DBl.markDeleted(db, "sessions", String(x.token));
      DBl.markDeleted(db, "sessions", x.user + ":" + (x.created || 0));
    });
    db.sessions = (db.sessions || []).filter((x) => x.user !== target);
    try { require("../realtime.cjs").sendTo(target, "session:end", { reason: "Yonetici oturumu kapatti" }); } catch (e) {}
    // Hemen yaz: gecikmeli yazma sırasında tazeleme oturumları geri getirebiliyordu.
    await DBl.saveNowAsync(db);
    return json(res, 200, { ok: true, user: target, killedSessions: killed });
  }

  /* ---------- kullanıcının profil fotoğrafını değiştir ---------- */
  if (/^\/api\/admin\/users\/[^/]+\/avatar$/.test(p) && req.method === "POST") {
    const target = decodeURIComponent(p.split("/")[4]);
    const u = (db.users || []).find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    const b = await readBody(req);
    // dataUrl null/"" → fotoğrafı kaldır
    if (!b.avatar) {
      u.avatar = null;
      save(db);
      return json(res, 200, { ok: true, user: target, avatar: null });
    }
    const sv = await chatRoutes().saveMediaAsync(String(b.avatar), "avatar-" + target + ".jpg");
    if (!sv || !sv.url) return json(res, 400, { error: "Fotoğraf yüklenemedi." });
    u.avatar = sv.url;
    save(db);
    return json(res, 200, { ok: true, user: target, avatar: u.avatar });
  }

  return null;
}

module.exports = { handle };
