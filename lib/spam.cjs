// lib/spam.cjs — mesaj spam koruması
// Kural: PENCERE_MS içinde en fazla LIMIT mesaj. Aşarsa BAN_MS engel.
// Muaf: sadece admin (u.admin === true). Botlar DAHİL.
// Kapsam: kullanıcının TÜM sohbetlerdeki mesajları birlikte sayılır.

const PENCERE_MS = 30 * 1000; // 30 saniye
const LIMIT = 5; // en fazla 5 mesaj
const BAN_MS = 5 * 60 * 1000; // 5 dakika engel

// user → { banUntil, sebep }
const _ban = new Map();

function _adminMi(u) {
  return !!(u && u.admin === true);
}

/** Engelli mi? { engelli, kalanMs, kalanSn, kalanYazi } döner. */
function durum(user) {
  const rec = _ban.get(String(user || ""));
  if (!rec) return { engelli: false, kalanMs: 0, kalanSn: 0, kalanYazi: "" };
  const kalanMs = rec.banUntil - Date.now();
  if (kalanMs <= 0) {
    _ban.delete(String(user));
    return { engelli: false, kalanMs: 0, kalanSn: 0, kalanYazi: "" };
  }
  return { engelli: true, kalanMs, kalanSn: Math.ceil(kalanMs / 1000), kalanYazi: yazi(kalanMs) };
}

function yazi(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const dk = Math.floor(t / 60);
  const sn = t % 60;
  if (dk <= 0) return sn + " sn";
  return dk + ":" + String(sn).padStart(2, "0");
}

/**
 * Mesaj göndermeden ÖNCE çağır.
 * @returns {{ ok: true } | { ok: false, error: string, kalanMs, kalanSn, kalanYazi, retryAfter }}
 */
function kontrol(db, user) {
  const u = (db.users || []).find((x) => x.user === user);
  if (_adminMi(u)) return { ok: true }; // admin muaf

  // 1) zaten engelli mi?
  const d = durum(user);
  if (d.engelli) {
    return {
      ok: false,
      error: "Spam koruması: çok hızlı mesaj gönderiyorsun. " + d.kalanYazi + " sonra tekrar dene.",
      kalanMs: d.kalanMs,
      kalanSn: d.kalanSn,
      kalanYazi: d.kalanYazi,
      retryAfter: d.kalanSn,
    };
  }

  // 2) son PENCERE_MS içindeki mesaj sayısı
  const simdi = Date.now();
  const baslangic = simdi - PENCERE_MS;
  const son = (db.messages || []).filter((m) => m.from === user && m.ts >= baslangic).length;

  if (son >= LIMIT) {
    _ban.set(String(user), { banUntil: simdi + BAN_MS, sebep: "spam", ts: simdi });
    const ky = yazi(BAN_MS);
    return {
      ok: false,
      error: "Spam koruması: 30 saniyede en fazla " + LIMIT + " mesaj gönderebilirsin. " + ky + " sonra tekrar dene.",
      kalanMs: BAN_MS,
      kalanSn: Math.ceil(BAN_MS / 1000),
      kalanYazi: ky,
      retryAfter: Math.ceil(BAN_MS / 1000),
    };
  }

  return { ok: true };
}

/** Engel kaldır (admin için / test için). */
function coz(user) {
  _ban.delete(String(user || ""));
}

/** Tüm engelleri listele (admin paneli için). */
function liste() {
  const simdi = Date.now();
  const out = [];
  _ban.forEach((v, k) => {
    const kalan = v.banUntil - simdi;
    if (kalan > 0) out.push({ user: k, kalanMs: kalan, kalanYazi: yazi(kalan) });
    else _ban.delete(k);
  });
  return out;
}

module.exports = { kontrol, durum, coz, liste, PENCERE_MS, LIMIT, BAN_MS };
