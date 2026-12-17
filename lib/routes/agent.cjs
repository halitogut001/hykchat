// lib/routes/agent.cjs — AI ajanı için birleşik API
// Hem BOT token'ı (hykb_...) hem de kullanıcı oturumu kabul edilir.
// Scope: read | write | admin | *  (token üretilirken seçilir)
const crypto = require("crypto");
const { json, readBody } = require("../http.cjs");
const A = require("../auth.cjs");
const { load, saveNow, publicUser } = require("../db.cjs");
const C = require("../chats.cjs");
const B = require("../botauth.cjs");

const MAX_BOTS_PER_USER = 20;
const BOT_PREFIX = "hykb_";
const USER_PREFIX = "hyku_";
const SCOPES = ["read", "write", "admin", "*"];

const uid = (p) => p + "_" + crypto.randomBytes(8).toString("hex");
const makeToken = (prefix) => prefix + crypto.randomBytes(24).toString("hex");

function findBot(db, id) {
  return (db.bots || []).find((b) => b.id === id) || null;
}

function publicBot(b) {
  if (!b) return null;
  return {
    id: b.id,
    name: b.name,
    nick: b.nick,
    avatar: b.avatar || null,
    bio: b.bio || "",
    owner: b.owner,
    created: b.created,
    scope: b.scope || ["*"],
    tokenPreview: b.tokenPreview || null,
    revoked: !!b.revoked,
    lastUsed: b.lastUsed || null,
    expires: b.expires || null,
    isBot: true,
  };
}

// Sohbet görünümü (ajanın görebileceği alanlar)
function chatView(c, db) {
  const last = C.lastMessage(db, c.id);
  return {
    id: c.id,
    name: c.name || (c.type === "direct" ? "Özel sohbet" : "Grup"),
    type: c.type,
    members: (c.members || []).length,
    lastMessage: last ? { from: last.from, nick: last.nick, text: (last.text || "").slice(0, 80), ts: last.ts } : null,
  };
}

// Mesaj görünümü (ajan için sade)
function msgView(m) {
  return {
    id: m.id,
    from: m.from,
    nick: m.nick,
    text: m.text || "",
    ts: m.ts,
    type: m.type,
    isBot: String(m.from || "").startsWith("bot_"),
    media: m.media ? { url: m.media.url, kind: m.media.kind, mime: m.media.mime } : null,
    reply: m.reply || null,
  };
}

async function handle(req, res, p, url) {
  const db = load();

  /* =========================================================
   *  KİMLİK DOĞRULAMA (hem bot hem kullanıcı token'ı)
   * ========================================================= */
  const actor = B.resolveActor(req, db);

  /* ---------- /api/agent/me : ajan kim olduğunu görsün ---------- */
  if (p === "/api/agent/me" && req.method === "GET") {
    if (!actor) return json(res, 401, { error: "Token geçersiz veya iptal edilmiş." });
    return json(res, 200, {
      ok: true,
      isBot: actor.isBot,
      id: B.actorId(actor),
      nick: B.actorNick(actor),
      scope: actor.scope,
      can: {
        read: B.can(actor, "read"),
        write: B.can(actor, "write"),
        admin: B.can(actor, "admin"),
      },
    });
  }

  /* ---------- /api/agent/chats : görebildiği sohbetler ---------- */
  if (p === "/api/agent/chats" && req.method === "GET") {
    if (!actor) return json(res, 401, { error: "Token geçersiz." });
    if (!B.can(actor, "read")) return json(res, 403, { error: "Bu token'ın okuma yetkisi yok." });
    const id = B.actorId(actor);
    const list = (db.chats || []).filter((c) => C.memberOf(c, id)).map((c) => chatView(c, db));
    return json(res, 200, { chats: list });
  }

  /* ---------- /api/agent/chats/:id/messages : mesajları oku ---------- */
  if (p.startsWith("/api/agent/chats/") && p.endsWith("/messages") && req.method === "GET") {
    if (!actor) return json(res, 401, { error: "Token geçersiz." });
    if (!B.can(actor, "read")) return json(res, 403, { error: "Okuma yetkisi yok." });
    const cid = p.split("/")[4];
    const chat = C.findChat(db, cid);
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    if (!C.memberOf(chat, B.actorId(actor))) return json(res, 403, { error: "Bu sohbetin üyesi değilsin." });

    const limit = Math.min(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 200);
    const since = parseInt(url.searchParams.get("since") || "0", 10) || 0;
    const msgs = (db.messages || [])
      .filter((m) => m.chat === cid && !m.deletedForAll && (!since || m.ts > since))
      .slice(-limit)
      .map(msgView);
    return json(res, 200, { chat: chatView(chat, db), messages: msgs });
  }

  /* ---------- /api/agent/send : mesaj gönder ---------- */
  if (p === "/api/agent/send" && req.method === "POST") {
    if (!actor) return json(res, 401, { error: "Token geçersiz." });
    if (!B.can(actor, "write")) return json(res, 403, { error: "Bu token'ın yazma yetkisi yok." });

    const b = await readBody(req);
    const chat = C.findChat(db, String(b.chat || ""));
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    const aid = B.actorId(actor);
    if (!C.memberOf(chat, aid)) return json(res, 403, { error: "Bu sohbetin üyesi değilsin." });
    if (!C.canPost(chat, aid)) return json(res, 403, { error: "Bu sohbete yazma yetkin yok." });

    const text = String(b.text || "").slice(0, 8000);
    if (!text) return json(res, 400, { error: "Mesaj boş." });

    // bahsetmeler
    const mentions = [];
    const rx = /@([\p{L}\p{N}_.\-]{3,20})/gu;
    let mm;
    while ((mm = rx.exec(text))) {
      const uname = mm[1].toLowerCase();
      if (C.chatMembers(db, chat).includes(uname)) mentions.push(uname);
    }

    const chatRoute = require("./chat.cjs");
    const msg = chatRoute.pushMessage(db, chat, aid, {
      text,
      type: b.type || "text",
      nick: B.actorNick(actor),
      avatar: actor.isBot ? actor.bot.avatar : actor.user.avatar,
      reply: b.reply || null,
      mentions,
    });
    saveNow(db);
    if (chatRoute.emitMessage) chatRoute.emitMessage(db, chat, msg);

    // bahsedilenlere bildirim
    const R = require("../realtime.cjs");
    mentions.forEach((u2) => {
      if (u2 !== aid) R.sendTo(u2, "mention", { chat: chat.id, from: aid, nick: B.actorNick(actor), text: text.slice(0, 120) });
    });

    return json(res, 200, { ok: true, message: msgView(msg) });
  }

  /* ---------- /api/agent/chats/:id/typing : "yazıyor" göstergesi ---------- */
  if (p.startsWith("/api/agent/chats/") && p.endsWith("/typing") && req.method === "POST") {
    if (!actor) return json(res, 401, { error: "Token geçersiz." });
    const cid = p.split("/")[4];
    const chat = C.findChat(db, cid);
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    const R = require("../realtime.cjs");
    (chat.members || []).forEach((m) => {
      if (m.user !== B.actorId(actor)) R.sendTo(m.user, "typing", { chat: cid, from: B.actorId(actor), nick: B.actorNick(actor) });
    });
    return json(res, 200, { ok: true });
  }

  /* =========================================================
   *  BOT YÖNETİMİ (kullanıcı oturumu gerekir)
   * ========================================================= */
  const me = A.authUser(req, db);

  /* ---------- bot oluştur ---------- */
  if (p === "/api/bots" && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const b = await readBody(req);
    const name = String(b.name || "").trim().slice(0, 40);
    if (!name) return json(res, 400, { error: "Bot adı gerekli." });

    const mine = (db.bots || []).filter((x) => x.owner === me.user);
    if (mine.length >= MAX_BOTS_PER_USER) return json(res, 400, { error: "En fazla " + MAX_BOTS_PER_USER + " bot." });

    let scope = Array.isArray(b.scope) ? b.scope.filter((s) => SCOPES.includes(s)) : ["*"];
    if (!scope.length) scope = ["*"];

    const tok = makeToken(BOT_PREFIX);
    const bot = {
      id: uid("bot"),
      name,
      nick: String(b.nick || name).trim().slice(0, 40) || name,
      bio: String(b.bio || "").slice(0, 200),
      avatar: b.avatar || null,
      owner: me.user,
      created: Date.now(),
      scope,
      tokenHash: A.sha(tok),
      tokenPreview: tok.slice(0, 14) + "…",
      expires: b.expires ? Number(b.expires) : null,
      revoked: false,
    };
    if (!db.bots) db.bots = [];
    db.bots.push(bot);
    saveNow(db);
    return json(res, 200, {
      ok: true,
      bot: publicBot(bot),
      token: tok,
      warning: "Bu token bir daha gösterilmeyecek. Şimdi kopyala.",
    });
  }

  /* ---------- botları listele ---------- */
  if (p === "/api/bots" && req.method === "GET") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const mine = (db.bots || []).filter((x) => x.owner === me.user).map(publicBot);
    return json(res, 200, { bots: mine });
  }

  /* ---------- bot sil ---------- */
  if (p.startsWith("/api/bots/") && p.split("/").length === 4 && req.method === "DELETE") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const id = p.split("/")[3];
    const bot = findBot(db, id);
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Bu bot senin değil." });
    (db.chats || []).forEach((c) => { c.members = (c.members || []).filter((m) => m.user !== bot.id); });
    db.bots = (db.bots || []).filter((x) => x.id !== bot.id);
    saveNow(db);
    return json(res, 200, { ok: true });
  }

  /* ---------- bot adını / görünen adını güncelle ---------- */
  if (p.startsWith("/api/bots/") && p.endsWith("/rename") && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const id = p.split("/")[3];
    const bot = findBot(db, id);
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Bu bot senin değil." });
    const b = await readBody(req);
    const name = String(b.name || "").trim().slice(0, 40);
    const nick = String(b.nick || "").trim().slice(0, 40);
    if (!name && !nick) return json(res, 400, { error: "Ad gerekli." });
    if (name) bot.name = name;
    if (nick) bot.nick = nick;
    // eski mesajların görünen adını da güncelle
    (db.messages || []).forEach((m) => { if (m.from === bot.id) m.nick = bot.nick; });
    saveNow(db);
    return json(res, 200, { ok: true, bot: publicBot(bot) });
  }

  /* ---------- bot token yenile ---------- */
  if (p.startsWith("/api/bots/") && p.endsWith("/token") && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const id = p.split("/")[3];
    const bot = findBot(db, id);
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Bu bot senin değil." });
    const tok = makeToken(BOT_PREFIX);
    bot.tokenHash = A.sha(tok);
    bot.tokenPreview = tok.slice(0, 14) + "…";
    bot.revoked = false;
    saveNow(db);
    return json(res, 200, { ok: true, token: tok, warning: "Eski token geçersiz oldu." });
  }

  /* ---------- bot token iptal ---------- */
  if (p.startsWith("/api/bots/") && p.endsWith("/revoke") && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const id = p.split("/")[3];
    const bot = findBot(db, id);
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Bu bot senin değil." });
    bot.revoked = true;
    bot.tokenHash = null;
    saveNow(db);
    return json(res, 200, { ok: true });
  }

  /* ---------- botu sohbete ekle ---------- */
  if (p.startsWith("/api/chats/") && p.endsWith("/bots") && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const chatId = p.split("/")[3];
    const chat = C.findChat(db, chatId);
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    if (!C.memberOf(chat, me.user)) return json(res, 403, { error: "Bu sohbette değilsin." });
    const b = await readBody(req);
    const bot = findBot(db, String(b.bot || ""));
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Sadece kendi botunu ekleyebilirsin." });

    if (!chat.members) chat.members = [];
    if (!C.memberOf(chat, bot.id)) {
      chat.members.push({ user: bot.id, role: "bot", joined: Date.now(), isBot: true });
      const chatRoute = require("./chat.cjs");
      const sys = chatRoute.pushMessage(db, chat, "system", {
        text: bot.name + " gruba eklendi",
        type: "system",
        nick: "Sistem",
      });
      saveNow(db);
      if (chatRoute.emitMessage) chatRoute.emitMessage(db, chat, sys);
    } else {
      saveNow(db);
    }
    return json(res, 200, { ok: true });
  }

  /* ---------- botu sohbetten çıkar ---------- */
  if (p.startsWith("/api/chats/") && p.endsWith("/bots/remove") && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const chatId = p.split("/")[3];
    const chat = C.findChat(db, chatId);
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    if (!C.memberOf(chat, me.user)) return json(res, 403, { error: "Bu sohbette değilsin." });
    const b = await readBody(req);
    const bot = findBot(db, String(b.bot || ""));
    if (!bot) return json(res, 404, { error: "Bot yok." });
    if (bot.owner !== me.user) return json(res, 403, { error: "Sadece kendi botunu çıkarabilirsin." });
    chat.members = (chat.members || []).filter((m) => m.user !== bot.id);
    saveNow(db);
    return json(res, 200, { ok: true });
  }

  /* =========================================================
   *  KİŞİSEL API TOKEN (kullanıcı adına işlem yapar — "A")
   * ========================================================= */
  if (p === "/api/tokens" && req.method === "POST") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const b = await readBody(req);
    const label = String(b.label || "API token").trim().slice(0, 40);
    let scope = Array.isArray(b.scope) ? b.scope.filter((s) => SCOPES.includes(s)) : ["*"];
    if (!scope.length) scope = ["*"];

    const tok = makeToken(USER_PREFIX);
    if (!db.apiTokens) db.apiTokens = [];
    const rec = {
      id: uid("tok"),
      user: me.user,
      label,
      scope,
      tokenHash: A.sha(tok),
      tokenPreview: tok.slice(0, 14) + "…",
      created: Date.now(),
      lastUsed: null,
      expires: b.expires ? Number(b.expires) : null,
      revoked: false,
    };
    db.apiTokens.push(rec);
    saveNow(db);
    return json(res, 200, { ok: true, token: tok, id: rec.id, label, scope, warning: "Bu token bir daha gösterilmeyecek." });
  }

  /* ---------- kişisel token listesi ---------- */
  if (p === "/api/tokens" && req.method === "GET") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const mine = (db.apiTokens || []).filter((t) => t.user === me.user).map((t) => ({
      id: t.id, label: t.label, scope: t.scope, tokenPreview: t.tokenPreview,
      created: t.created, lastUsed: t.lastUsed, revoked: t.revoked, expires: t.expires,
    }));
    return json(res, 200, { tokens: mine });
  }

  /* ---------- kişisel token iptal ---------- */
  if (p.startsWith("/api/tokens/") && req.method === "DELETE") {
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const id = p.split("/")[3];
    const rec = (db.apiTokens || []).find((t) => t.id === id);
    if (!rec) return json(res, 404, { error: "Token yok." });
    if (rec.user !== me.user) return json(res, 403, { error: "Bu token senin değil." });
    rec.revoked = true;
    rec.tokenHash = null;
    saveNow(db);
    return json(res, 200, { ok: true });
  }

  return null;
}

module.exports = { handle, findBot, publicBot, BOT_PREFIX, USER_PREFIX };
