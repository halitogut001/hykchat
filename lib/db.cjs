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
  version: 4,
  users: [],
  sessions: [],
  bots: [],
  apiTokens: [],
  resetCodes: [],
  chats: [],
  messages: [],
  reads: [],
  readsBy: {},
  bugReports: [],
  presence: {},
  blocks: [],
  reports: [],
  stars: [],
  settings: {},
  // Silinen kayıtların kimlikleri. mergeDb diskteki eski hâli geri getirmesin diye
  // silme işlemi burada iz bırakır; birleştirmeden sonra bu id'ler tekrar çıkarılır.
  deleted: {},
};

let _cache = null;
let _dirty = false;
let _timer = null;
let _pool = null;
let _writing = false;
let _lastError = null;
let _loadedAt = 0; // son başarılı bulut okumasının zamanı
let _refreshing = null; // aynı anda tek tazeleme

// Bellekteki veri ne kadar süre sonra "eskimiş" sayılır (ms).
// Sunucu uykuya dalıp uyanınca ya da başka bir örnek yazınca bellek geride kalıyordu;
// bu süre geçince kimlik uçları veriyi buluttan tazeler.
const TAZE_MS = Number(process.env.DB_TAZE_MS || 45000);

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
    if (db[k] === undefined || db[k] === null) {
      const def = EMPTY[k];
      db[k] = typeof def === "object" ? JSON.parse(JSON.stringify(def)) : def;
    }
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

/* ---------------- tazeleme ---------------- */
// Bellekteki veri eskiyse (ya da hiç yüklenmediyse) buluttan yeniden okur.
// Kurallar:
//  • Yazma sırası beklense bile OKUMA yapar; yazma kuyruğuna dokunmaz.
//  • Bulut okuması başarısız olursa mevcut bellekle devam eder (veri kaybı yok).
//  • Aynı anda tek tazeleme çalışır; gelen istekler aynı promise'i bekler.
//  • force=true: süreye bakmadan tazele (kritik uçlarda kullanılır).
async function ensureFresh(force) {
  if (!USE_PG) return _cache || load();
  const bos = !_cache || !Array.isArray(_cache.users) || _cache.users.length === 0;
  const eski = !_loadedAt || Date.now() - _loadedAt > TAZE_MS;
  if (!force && !bos && !eski) return _cache;
  if (_refreshing) return _refreshing;
  _refreshing = (async () => {
    try {
      await loadRemote();
    } catch (e) {
      _lastError = e.message;
      console.error("[db] tazeleme hatası:", e.message);
    } finally {
      _refreshing = null;
    }
    return _cache || load();
  })();
  return _refreshing;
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
    _loadedAt = Date.now();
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

// Sunucu içi (tek örnek) yazma: sıralı ve atomik.
// - Aynı anda tek yazma yapılır (kuyruk), böylece eski bir anlık görüntü yenisini ezmez.
// - UPDATE sırasında satır kilitlenir; kilit alındıktan sonra diskteki son hâl birleştirilir.
// - updated_at'e dokunulmaz; başka bir örnek satırı değiştirdiyse kilit açılınca görülür.
let _queue = Promise.resolve();

async function writeRemoteSafe() {
  const run = async () => {
    const client = await pool().connect();
    try {
      await client.query("begin");
      // row_security=off: Supabase RLS açıksa kilitli satır "görünmez" olup
      // sessizce hiçbir şey güncellenmemesine yol açıyordu.
      await client.query("set local row_security = off");
      const r = await client.query("select value from hyk_data where key=$1 for update", [ROW_KEY]);
      if (r.rows.length) {
        let disk = r.rows[0].value;
        if (typeof disk === "string" || Buffer.isBuffer(disk)) {
          try { disk = JSON.parse(disk.toString()); } catch (e) { disk = null; }
        }
        if (disk && typeof disk === "object") {
          _cache = mergeDb(disk, _cache);
          _lastError = null;
        }
        await client.query("update hyk_data set value=$1::jsonb where key=$2", [JSON.stringify(_cache), ROW_KEY]);
      } else {
        await client.query("insert into hyk_data(key, value) values ($1, $2::jsonb)", [ROW_KEY, JSON.stringify(_cache)]);
      }
      await client.query("commit");
    } catch (e) {
      try { await client.query("rollback"); } catch (e2) {}
      _lastError = e.message;
      console.error("[db] Supabase'e yazma HATASI:", e.message);
    } finally {
      client.release();
    }
  };
  // kuyruğa ekle: bir önceki bitmeden başlamaz
  const next = _queue.then(run, run);
  _queue = next.catch(() => {});
  return next;
}

// İki veritabanı anlık görüntüsünü birleştir.
// Diziler (users, chats, messages, sessions, bots, apiTokens, bugReports …) id'ye göre birleşir;
// kayıtlar tek tek alan bazında birleştirilir → aynı anda yazan iki örnek birbirini ezmez.
const ARRAY_KEYS = new Set(["users", "sessions", "bots", "apiTokens", "resetCodes", "chats", "messages", "reads", "blocks", "reports", "stars", "bugReports"]);
const ID_FIELDS = ["id", "user", "token"];

function keyOf(item) {
  if (!item || typeof item !== "object") return null;
  // reads: {chat, user, ts} — id alanı yok, sohbet+kullanıcı bileşik anahtar şart
  if (item.chat !== undefined && item.user !== undefined) {
    return "read:" + item.chat + ":" + item.user;
  }
  // oturumlar: id/token yoksa kullanıcı + oluşturma zamanı ile ayırt et
  if (item.user !== undefined && item.created !== undefined && item.id === undefined && item.token === undefined) {
    return "session:" + item.user + ":" + item.created;
  }
  for (const f of ID_FIELDS) if (item[f] !== undefined) return f + ":" + item[f];
  return null;
}

function mergeArrayItem(k, prev, x) {
  if (!prev) return Object.assign({}, x);
  const merged = Object.assign({}, prev, x);
  // Okuma zamanı asla geriye gitmemeli
  if (k === "reads" || (prev.chat !== undefined && prev.user !== undefined)) {
    merged.ts = Math.max(prev.ts || 0, x.ts || 0);
  }
  return merged;
}

function mergeDb(oldDb, newDb) {
  const out = Object.assign({}, oldDb, newDb);
  Object.keys(newDb || {}).forEach((k) => {
    const a = oldDb ? oldDb[k] : undefined;
    const b = newDb[k];
    if (ARRAY_KEYS.has(k) && Array.isArray(a) && Array.isArray(b)) {
      const map = new Map();
      a.forEach((x) => {
        const key = keyOf(x);
        if (key) map.set(key, mergeArrayItem(k, map.get(key), x));
      });
      b.forEach((x) => {
        const key = keyOf(x);
        if (key) map.set(key, mergeArrayItem(k, map.get(key), x));
      });
      // sıralama: eski dizide olanların sırası korunur (tekrarsız), yeniler sona eklenir
      const order = Array.from(new Set(a.map(keyOf).filter(Boolean)));
      const extra = Array.from(map.keys()).filter((k2) => !order.includes(k2));
      out[k] = order.concat(extra).map((k2) => map.get(k2));
    } else if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      out[k] = mergeDict(a, b);
    }
  });
  // Okundu bilgisi anahtar bazında birleşmeli. Aksi hâlde istek anındaki eski önbellek
  // diskteki yeni okuma kayıtlarını eziyor ve "okunmadı" rozeti hiç sıfırlanmıyordu.
  if (oldDb && newDb && oldDb.readsBy && newDb.readsBy) {
    out.readsBy = mergeReadsBy(oldDb.readsBy, newDb.readsBy);
  }
  // SİLME: birleştirme silinen kayıtları geri getiriyordu (hata kaydı silinmiyordu).
  // Tombstone'lar iki taraftan toplanır ve birleşmiş dizilerden çıkarılır.
  applyDeletions(out, oldDb, newDb);
  return out;
}

/* ---------------- silme izleri (tombstone) ---------------- */
const DEL_ARRAYS = new Set(["bugReports", "reports", "stars", "blocks", "messages", "chats", "bots", "apiTokens", "resetCodes", "users", "sessions", "reads"]);

function delList(db, k) {
  const d = db && db.deleted && db.deleted[k];
  return Array.isArray(d) ? d : [];
}

// Silinen kimliği kaydet: sonraki yazmalarda mergeDb bunu geri eklemesin.
function markDeleted(db, k, id) {
  if (!db.deleted || typeof db.deleted !== "object") db.deleted = {};
  if (!Array.isArray(db.deleted[k])) db.deleted[k] = [];
  if (id && !db.deleted[k].includes(id)) db.deleted[k].push(id);
  if (db.deleted[k].length > 50000) db.deleted[k] = db.deleted[k].slice(-50000);
}

// Tombstone listelerini iki taraftan birleştirip silinmiş kayıtları dizilerden çıkarır.
function applyDeletions(out, oldDb, newDb) {
  const merged = {};
  const all = Object.assign({}, (oldDb && oldDb.deleted) || {}, (newDb && newDb.deleted) || {});
  Object.keys(all).forEach((k) => {
    const set = new Set([].concat(delList(oldDb, k), delList(newDb, k)).filter(Boolean));
    if (set.size) merged[k] = Array.from(set);
  });
  out.deleted = merged;

  // TAM TEMİZLEME: deleted.all = zaman damgası. O andan eski her kayıt silinmiş sayılır
  // (2118 mesajın hepsini tek tek tombstone'a yazmak 2000 sınırına takılıyordu).
  const tamSil = all.all;
  if (tamSil) {
    const sinir = Number(tamSil) || 0;
    const zaman = (x) => Number(x && (x.ts || x.created || 0)) || 0;
    ARRAY_KEYS.forEach((k) => {
      if (!Array.isArray(out[k])) return;
      out[k] = out[k].filter((x) => zaman(x) >= sinir);
    });
    merged.all = [sinir];
  }

  Object.keys(merged).forEach((k) => {
    if (!DEL_ARRAYS.has(k) || !Array.isArray(out[k])) return;
    const dead = new Set(merged[k]);
    out[k] = out[k].filter((x) => {
      const key = keyOf(x);
      if (!key) return true;
      const val = key.slice(key.indexOf(":") + 1);
      // "session:user:created" → hem tam anahtar hem "user:created" eşleşmeli
      const kisa = key.split(":").slice(1).join(":");
      return !(dead.has(key) || dead.has(val) || dead.has(kisa));
    });
  });
}

/* Sözlük birleştirme: {anahtar: değer} yapılarında eski kayıt kaybolmasın.
   Dizi değerler birleştirilir (tekrarsız), iç içe sözlükler özyinelemeli birleşir. */
function mergeDict(a, b) {
  const out = Object.assign({}, a);
  Object.keys(b || {}).forEach((k) => {
    const av = out[k];
    const bv = b[k];
    if (Array.isArray(av) && Array.isArray(bv)) {
      out[k] = Array.from(new Set(av.concat(bv)));
    } else if (av && bv && typeof av === "object" && typeof bv === "object" && !Array.isArray(av) && !Array.isArray(bv)) {
      out[k] = mergeDict(av, bv);
    } else {
      out[k] = bv;
    }
  });
  return out;
}

/* readsBy: { mesajId: [kullanıcı...] } — hiçbir okuma kaydı düşmesin */
function mergeReadsBy(a, b) {
  const out = Object.assign({}, a);
  Object.keys(b || {}).forEach((k) => {
    const av = Array.isArray(out[k]) ? out[k] : [];
    const bv = Array.isArray(b[k]) ? b[k] : [];
    out[k] = bv.length ? Array.from(new Set(av.concat(bv))) : av;
  });
  return out;
}

async function writeRemote() {
  // güvenli (kilitli + birleştiren) sürüm kullanılıyor
  return writeRemoteSafe();
}

async function writeRemoteOld() {
  // yazma sürüyorsa isteği kaydet, bitince tekrar yaz (eskiden atılıyordu → veri kaybı)
  if (_writing) { _writeAgain = true; return; }
  _writing = true;
  try {
    // Kayıtları birleştir: iki örnek aynı satıra yazarsa veri kaybı olmasın.
    // (önce yazan kazanır mantığı yerine, dizi alanları birleştirilir)
    const r0 = await pool().query("select value from hyk_data where key=$1", [ROW_KEY]);
    let merged = _cache;
    if (r0.rows.length) {
      let old = r0.rows[0].value;
      if (typeof old === "string" || Buffer.isBuffer(old)) { try { old = JSON.parse(old.toString()); } catch (e) { old = null; } }
      if (old && typeof old === "object") merged = mergeDb(old, _cache);
    }
    _cache = merged;
    await pool().query(
      `insert into hyk_data(key, value, updated_at) values ($1, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [ROW_KEY, JSON.stringify(merged)]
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
  if (db) _cache = db;
  _dirty = true;
  if (_timer) return;
  _timer = setTimeout(() => {
    _timer = null;
    flush();
  }, 120);
}

// Bekleyen yazmayı HEMEN diske/buluta gönder ve bitmesini bekle.
// Silme, oturum kapatma gibi geri alınamaz işlemlerden sonra çağrılır:
// 120 ms'lik gecikmeli yazma sırasında gelen bir tazeleme (ensureFresh)
// belleği bulutla değiştirip silinen kaydı geri getirebiliyordu.
async function saveNowAsync(db) {
  if (db) _cache = db;
  _dirty = true;
  if (_timer) { clearTimeout(_timer); _timer = null; }
  try {
    await flushAsync();
  } catch (e) {
    _lastError = e.message;
    console.error("[db] anında yazma hatası:", e.message);
  }
  return _cache;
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
      admin: u.admin === true,   // istemci "admin muaf" kontrolleri için (yalnızca kendi profili)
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
  ensureFresh,
  loadedAt: () => _loadedAt,
  TAZE_MS,
  save,
  saveNow,
  saveNowAsync,
  flush,
  flushAsync,
  uid,
  findUser,
  publicUser,
  keyOf,
  DB_FILE,
  DATA_DIR,
  USE_PG,
  getLastError: () => _lastError,
  mergeDb,
  markDeleted,
  tamTemizle: (db, ts) => { if (!db.deleted || typeof db.deleted !== "object") db.deleted = {}; db.deleted.all = Number(ts) || Date.now(); },
  mergeReadsBy,
};
