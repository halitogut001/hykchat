// lib/admin.cjs — Yönetici (admin) ve ban yardımcıları
// ------------------------------------------------------------------
// admin: kullanıcı hesabında users[].admin === true
// ban:   users[].banned = { by, reason, ts, until }  (until: 0 → kalıcı)
//
// Koruma kuralları:
//  • kimse kendini banlayamaz
//  • son admin banlanamaz
//  • botlar (db.bots) banlanamaz, sadece kullanıcılar

/* ---------- admin ---------- */
function isAdmin(u) {
  return !!(u && u.admin === true);
}

function adminCount(db) {
  return (db.users || []).filter((u) => u.admin === true).length;
}

/* ---------- ban ---------- */
function isBanned(u) {
  if (!u || !u.banned) return false;
  const b = u.banned;
  // süreli ban bittiyse ban yok say
  if (b.until && b.until > 0 && b.until < Date.now()) return false;
  return true;
}

// Ban bilgisini insan okur hale getir
function banInfo(u) {
  if (!isBanned(u)) return null;
  const b = u.banned;
  return {
    by: b.by || "",
    reason: b.reason || "",
    ts: b.ts || 0,
    until: b.until || 0,
    permanent: !b.until,
  };
}

function ban(db, user, opts) {
  const u = (db.users || []).find((x) => x.user === user);
  if (!u) return { error: "Kullanıcı yok." };
  if (u.banned && isBanned(u)) return { error: "Bu kullanıcı zaten banlı." };
  u.banned = {
    by: opts.by || "",
    reason: String(opts.reason || "").slice(0, 300),
    ts: Date.now(),
    until: Number(opts.until || 0) || 0,
  };
  // açık oturumları düşür
  const before = (db.sessions || []).length;
  db.sessions = (db.sessions || []).filter((s) => s.user !== user);
  return { ok: true, killedSessions: before - db.sessions.length };
}

function unban(db, user) {
  const u = (db.users || []).find((x) => x.user === user);
  if (!u) return { error: "Kullanıcı yok." };
  if (!u.banned) return { error: "Bu kullanıcı banlı değil." };
  u.banned = null;
  return { ok: true };
}

// Ban süresi: "1d" | "7d" | "30d" | "permanent" | saat sayısı
function untilFromDuration(dur) {
  const d = String(dur || "").trim().toLowerCase();
  if (!d || d === "permanent" || d === "kalici" || d === "0") return 0;
  const m = d.match(/^(\d+)\s*(h|saat|d|gun|g|m|ay)$/);
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  const unit = m[2];
  if (unit === "h" || unit === "saat") return Date.now() + n * 3600e3;
  if (unit === "d" || unit === "gun" || unit === "g") return Date.now() + n * 864e5;
  if (unit === "m" || unit === "ay") return Date.now() + n * 30 * 864e5;
  return 0;
}

// Süresi dolmuş banları temizle (yazma sırasında çağrılır)
function cleanupExpired(db) {
  let n = 0;
  (db.users || []).forEach((u) => {
    if (u.banned && u.banned.until && u.banned.until > 0 && u.banned.until < Date.now()) {
      u.banned = null;
      n++;
    }
  });
  return n;
}

module.exports = { isAdmin, adminCount, isBanned, banInfo, ban, unban, untilFromDuration, cleanupExpired };
