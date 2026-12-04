// lib/db.cjs — Supabase (Postgres) üzerinde tek satırlık JSON deposu.
// DATABASE_URL varsa buluta yazar; yoksa eskisi gibi yerel data/db.json dosyasına yazar.
const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

// Supabase bağlantısı (varsa)
const DATABASE_URL = process.env.DATABASE_URL || "";
const USE_PG = !!DATABASE_URL;
const ROW_KEY = process.env.DB_ROW_KEY || "main";

const EMPTY = {
  version: 2,
  users: [],
  sessions: [],
  bots: [],
  apiTokens: [],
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
let _pool = null;
let _writing = false;
let _lastError = null;

/* ---------------- Postgres havuzu ---------------- */
function pool() {
  if (_pool) return _pool;
  const { Pool } = require("pg");
  _pool = new Pool({
    connectionString: DATABASE_URL,
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    ssl: /\bsslmode=require\b/.test(DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  });
  _pool.on("error", (e) => {
    _lastError = e.message;
    console.error("[db] havuz hatası:", e.message);
  });
  return _pool;
}

/* ---------------- yükleme ---------------- */
function normalize(raw) {
  const db = Object.assign({}, EMPTY, raw || {});
  Object.keys(EMPTY).forEach((k) => {
    if (db[k] === undefined || db[k] === null) db[k] = EMPTY[k];
  });
  return db;
}

function loadLocal() {
  try {
    return normalize(JSON.parse(fs.readFileSync(DB_FILE, "utf8")));
  } catch (e) {
    return JSON.parse(JSON.stringify(EMPTY));
  }
}

function load() {
  if (_cache) return _cache;
  _cache = USE_PG ? JSON.parse(JSON.stringify(EMPTY)) : loadLocal();
  return _cache;
}

// Sunucu açılışında çağrılır: buluttan gerçek veriyi çeker.
async function loadRemote() {
  if (!USE_PG) return load();
  try {
    const r = await pool().query("select value from hyk_data where key = $1", [ROW_KEY]);
    if (r.rows.length && r.rows[0].value) {
      _cache = normalize(r.rows[0].value);
    } else {
      // satır yoksa boş şemayla oluştur
      _cache = JSON.parse(JSON.stringify(EMPTY));
      await pool().query(
        "insert into hyk_data(key, value) values ($1, $2::jsonb) on conflict (key) do nothing",
        [ROW_KEY, JSON.stringify(_cache)]
      );
    }
    console.log(`[db] Supabase'den yüklendi: ${_cache.users.length} kullanıcı, ${_cache.messages.length} mesaj`);
  } catch (e) {
    _lastError = e.message;
    console.error("[db] Supabase'den yükleme HATASI:", e.message);
    // Buluta ulaşamazsak yerel dosyaya düş (varsa)
    _cache = loadLocal();
  }
  return _cache;
}

/* ---------------- yazma ---------------- */
function writeLocal() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(_cache, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

let _writeAgain = false;

async function writeRemote() {
  // yazma sürüyorsa isteği kaydet, bitince tekrar yaz (eskiden atılıyordu → veri kaybı)
  if (_writing) { _writeAgain = true; return; }
  _writing = true;
  try {
    await pool().query(
      `insert into hyk_data(key, value, updated_at) values ($1, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [ROW_KEY, JSON.stringify(_cache)]
    );
  } catch (e) {
    _lastError = e.message;
    console.error("[db] Supabase'e yazma HATASI:", e.message);
  } finally {
    _writing = false;
  }
  if (_writeAgain) { _writeAgain = false; await writeRemote(); }
}

function flush() {
  if (!_dirty || !_cache) return;
  _dirty = false;
  try {
    if (USE_PG) writeRemote();
    else writeLocal();
  } catch (e) {
    console.error("[db] yazma hatası:", e.message);
  }
}

function save(db) {
  _cache = db;
  _dirty = true;
  if (_timer) return;
  _timer = setTimeout(() => {
    _timer = null;
    flush();
  }, 120);
}

function saveNow(db) {
  if (db) _cache = db;
  _dirty = true;
  flush();
}

// Bekleyen yazmayı garanti et (kapanışta)
async function flushAsync() {
  if (_timer) { clearTimeout(_timer); _timer = null; }
  if (!_dirty || !_cache) return;
  _dirty = false;
  if (USE_PG) await writeRemote();
  else writeLocal();
}

process.on("exit", () => { try { flush(); } catch (e) {} });
process.on("SIGINT", () => { try { flush(); } catch (e) {} process.exit(0); });

/* ---------- yardımcılar ---------- */
const uid = (p) => (p || "id") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function findUser(db, key) {
  if (!key) return null;
  const k = String(key).toLowerCase();
  const u = db.users.find((x) => x.user === k || x.mail === k);
  if (u) return u;
  // Botlar da bir "kullanıcı" gibi görünür: görünen adları ve avatarları vardır
  const b = (db.bots || []).find((x) => String(x.id).toLowerCase() === k);
  if (b) return { user: b.id, nick: b.nick || b.name || b.id, avatar: b.avatar || null, isBot: true };
  return null;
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
    const pr = u.privacy || {};
    base.lastSeen = pr.lastSeen === "nobody" ? null : (u.lastSeen || null);
  }
  return base;
}

module.exports = {
  load,
  loadRemote,
  save,
  saveNow,
  flush,
  flushAsync,
  uid,
  findUser,
  publicUser,
  DB_FILE,
  DATA_DIR,
  USE_PG,
  getLastError: () => _lastError,
};
