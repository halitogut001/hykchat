// lib/botauth.cjs — Bot token'ı VEYA kullanıcı oturumu kabul eden birleşik kimlik
// Amaç: bir AI ajanı ya "bot" kimliğiyle ya da kullanıcı adına işlem yapabilsin.
// Bot ise:      { bot, isBot: true,  db, scope: ["*"] }
// Kullanıcı ise:{ user, isBot: false, db, scope: token.scope || ["*"] }
const A = require("./auth.cjs");
const { load } = require("./db.cjs");

const BOT_PREFIX = "hykb_";

function resolveActor(req, db) {
  db = db || load();
  const h = req.headers["authorization"] || "";
  const tok = h.replace(/^Bearer\s+/i, "").trim();
  if (!tok) return null;

  // 1) bot token'ı
  if (tok.startsWith(BOT_PREFIX)) {
    const hash = A.sha(tok);
    const bot = (db.bots || []).find((b) => b.tokenHash === hash);
    if (!bot || bot.revoked) return null;
    if (bot.expires && bot.expires < Date.now()) return null;
    bot.lastUsed = Date.now();
    return { bot, isBot: true, db, scope: bot.scope || ["*"], tokenId: bot.id };
  }

  // 2) kişisel API token'ı (hyku_...) → kullanıcı adına
  if (tok.startsWith("hyku_")) {
    const hash = A.sha(tok);
    const rec = (db.apiTokens || []).find((t) => t.tokenHash === hash);
    if (!rec || rec.revoked) return null;
    if (rec.expires && rec.expires < Date.now()) return null;
    const u = (db.users || []).find((x) => x.user === rec.user);
    if (!u) return null;
    rec.lastUsed = Date.now();
    u._token = tok;
    return { user: u, isBot: false, db, scope: rec.scope || ["*"], tokenId: rec.id };
  }

  // 3) kullanıcı oturumu (scope kontrolü ile)
  const user = A.authUser(req, db);
  if (!user) return null;
  const s = (db.sessions || []).find((x) => x.token === tok);
  const scope = (s && s.scope) || ["*"];
  return { user, isBot: false, db, scope, tokenId: s && s.token ? s.token.slice(0, 12) : null };
}

// Bir ajanın belirli bir işlemi yapmaya yetkisi var mı?
// scope: ["*"] → hepsi, ["read"] → sadece okuma, ["write"] → mesaj atma, ["admin"] → üye/ayar
function can(actor, need) {
  if (!actor) return false;
  const sc = actor.scope || ["*"];
  if (sc.includes("*")) return true;
  if (need === "read") return sc.includes("read") || sc.includes("write") || sc.includes("admin");
  if (need === "write") return sc.includes("write") || sc.includes("admin");
  if (need === "admin") return sc.includes("admin");
  return false;
}

// Ajanın kullanıcı kimliği (sohbet üyeliği kontrolü için)
function actorId(actor) {
  if (!actor) return null;
  return actor.isBot ? actor.bot.id : actor.user.user;
}

// Ajanın görünen adı
function actorNick(actor) {
  if (!actor) return null;
  return actor.isBot ? (actor.bot.nick || actor.bot.name) : actor.user.nick;
}

module.exports = { resolveActor, can, actorId, actorNick, BOT_PREFIX };
