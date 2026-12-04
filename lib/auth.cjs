// lib/auth.cjs — şifre hash, token, oturum yönetimi
const crypto = require("crypto");

function hashPass(pass, salt) {
  salt = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pass, salt, 64).toString("hex");
  return { salt, hash };
}

function checkPass(pass, salt, hash) {
  try {
    const h = crypto.scryptSync(pass, salt, 64).toString("hex");
    return crypto.timingSafeEqual(Buffer.from(h, "hex"), Buffer.from(hash, "hex"));
  } catch (e) {
    return false;
  }
}

const token = () => crypto.randomBytes(24).toString("hex");
const code6 = () => String(crypto.randomInt(100000, 999999));
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

const SESSION_DAYS = 30;

function createSession(db, user, meta) {
  const tok = token();
  db.sessions.push({
    token: tok,
    user: user.user,
    created: Date.now(),
    expires: Date.now() + SESSION_DAYS * 864e5,
    ua: (meta && meta.ua) || "",
    ip: (meta && meta.ip) || "",
    device: deviceFromUA((meta && meta.ua) || ""),
  });
  // eski süresi geçmiş oturumları temizle
  db.sessions = db.sessions.filter((s) => s.expires > Date.now());
  return tok;
}

function deviceFromUA(ua) {
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X/i.test(ua)) return "macOS";
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua)) return "iOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Bilinmeyen cihaz";
}

function authUser(req, db) {
  const h = req.headers["authorization"] || "";
  const tok = h.replace(/^Bearer\s+/i, "").trim();
  if (!tok) return null;
  const s = db.sessions.find((x) => x.token === tok);
  if (!s) return null;
  if (s.expires < Date.now()) return null;
  const u = db.users.find((x) => x.user === s.user);
  if (!u) return null;
  // banlı kullanıcı: oturumu geçersiz say (süreli ban bitmişse geçer)
  if (u.banned) {
    const b = u.banned;
    if (!b.until || b.until === 0 || b.until > Date.now()) {
      db.sessions = db.sessions.filter((x) => x.token !== tok);
      return null;
    }
    u.banned = null; // süresi doldu
  }
  u._token = tok;
  return u;
}

module.exports = { hashPass, checkPass, token, code6, sha, createSession, authUser, deviceFromUA, SESSION_DAYS };
