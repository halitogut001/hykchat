// lib/db.cjs — dosya tabanlı veritabanı, atomik yazma, basit indeksler
const fs = require("fs");
const path = require("path");

// DATA_DIR env ile dışarıdan verilebilir (Render disk gibi)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const EMPTY = {
  version: 2,
  users: [],
  sessions: [],
  resetCodes: [],
  chats: [],
  messages: [],
  reads: [],
  presence: {},
  blocks: [],
  reports: [],
  stars: [],
  settings: {},
};

let _cache = null;
let _dirty = false;
let _timer = null;

function load() {
  if (_cache) return _cache;
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    _cache = Object.assign({}, EMPTY, raw);
    // eski şemadan gelen kayıtları tamamla
    Object.keys(EMPTY).forEach((k) => {
      if (_cache[k] === undefined || _cache[k] === null) _cache[k] = EMPTY[k];
    });
  } catch (e) {
    _cache = JSON.parse(JSON.stringify(EMPTY));
  }
  return _cache;
}

function flush() {
  if (!_dirty || !_cache) return;
  _dirty = false;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(_cache, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function save(db) {
  _cache = db;
  _dirty = true;
  if (_timer) return;
  _timer = setTimeout(() => {
    _timer = null;
    try { flush(); } catch (e) { console.error("DB yazma hatası:", e.message); }
  }, 120);
}

function saveNow(db) {
  if (db) _cache = db;
  _dirty = true;
  flush();
}

// Kapanışta yaz
process.on("exit", () => { try { flush(); } catch (e) {} });
process.on("SIGINT", () => { try { flush(); } catch (e) {} process.exit(0); });

/* ---------- yardımcılar ---------- */
const uid = (p) => (p || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function findUser(db, key) {
  if (!key) return null;
  const k = String(key).toLowerCase();
  return db.users.find((u) => u.user === k || u.mail === k) || null;
}

function publicUser(u, viewer) {
  if (!u) return null;
  const base = {
    user: u.user,
    nick: u.nick,
    avatar: u.avatar || null,
    bio: u.bio || "",
    status: u.status || "online",
    customStatus: u.customStatus || "",
    cover: u.cover || null,
    accent: u.accent || "#6c8cff",
    created: u.created,
  };
  if (!viewer || viewer.user === u.user) {
    // kendi hesabı: özel alanlar
    Object.assign(base, {
      mail: u.mail,
      phone: u.phone || "",
      birthday: u.birthday || "",
      location: u.location || "",
      theme: u.theme || "dark",
      language: u.language || "tr",
      notif: u.notif || { messages: true, sounds: true, previews: true, mentions: true },
      privacy: u.privacy || { lastSeen: "everyone", readReceipts: true, profilePhoto: "everyone" },
      chatPrefs: u.chatPrefs || {},
    });
  } else {
    // başkası: sadece herkese açık alanlar (telefon/e-posta/doğum tarihi ASLA)
    const pr = u.privacy || {};
    base.lastSeen = pr.lastSeen === "nobody" ? null : (u.lastSeen || null);
  }
  return base;
}

module.exports = { load, save, saveNow, flush, uid, findUser, publicUser, DB_FILE, DATA_DIR };
