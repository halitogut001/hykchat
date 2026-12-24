// lib/routes/push.cjs — Web Push aboneliği, cihaz listesi, test bildirimi
const A = require("../auth.cjs");
const R = require("../realtime.cjs");
const { json, readBody } = require("../http.cjs");
const P = require("../push.cjs");

/* VAPID anahtarları: env varsa onu kullan, yoksa db'de sakla (kalıcı) */
function vapid(db) {
  if (process.env.VAPID_PUBLIC && process.env.VAPID_PRIVATE) {
    return { acik: process.env.VAPID_PUBLIC, ozel: process.env.VAPID_PRIVATE, konu: process.env.VAPID_SUBJECT || "mailto:admin@hyk.local" };
  }
  if (!db.vapid || !db.vapid.acik) {
    db.vapid = P.anahtarUret();
    db.vapid.konu = "mailto:admin@hyk.local";
    if (typeof db.__kaydet === "function") db.__kaydet();
  }
  return { acik: db.vapid.acik, ozel: db.vapid.ozel, konu: db.vapid.konu || "mailto:admin@hyk.local" };
}

/* db.pushSubs: [{ id, user, endpoint, keys:{p256dh,auth}, ua, platform, createdAt, lastOk }] */
function abonelikler(db, user) {
  if (!Array.isArray(db.pushSubs)) db.pushSubs = [];
  return db.pushSubs.filter((s) => s.user === user);
}

async function gonderKullanici(db, user, veri, save) {
  const v = vapid(db);
  const list = abonelikler(db, user);
  const sonuc = { gonderildi: 0, hata: 0, olu: 0, fcm: 0, fcmHata: 0 };

  /* ---- 1) FCM: Android uygulaması kapalıyken bile bildirir ---- */
  try {
    const F = require("../fcm.cjs");
    if (F.hazirMi() && Array.isArray(db.fcmTokens)) {
      const benim = db.fcmTokens.filter((x) => x.user === user);
      for (const t of benim) {
        const r = await F.gonder(t.token, veri);
        if (r.ok) sonuc.fcm++;
        else {
          sonuc.fcmHata++;
          // 404/UNREGISTERED/INVALID → belirteç ölmüş, temizle
          const h = String(r.hata || "").toUpperCase();
          if (r.status === 404 || h.includes("UNREGISTERED") || h.includes("INVALID")) {
            db.fcmTokens = db.fcmTokens.filter((x) => x.token !== t.token);
          }
        }
      }
    }
  } catch (e) {
    console.error("[push] FCM hatası:", e.message);
  }

  /* ---- 2) Web Push: tarayıcı / masaüstü ---- */
  for (const s of list) {
    try {
      const r = await P.gonder({ endpoint: s.endpoint, keys: s.keys }, veri, v);
      if (r.ok) { sonuc.gonderildi++; s.lastOk = Date.now(); }
      else {
        sonuc.hata++;
        // 404/410 → abonelik ölmüş, temizle
        if (r.status === 404 || r.status === 410) {
          db.pushSubs = db.pushSubs.filter((x) => x.endpoint !== s.endpoint);
          sonuc.olu++;
        }
      }
    } catch (e) { sonuc.hata++; }
  }
  if (save) save(db);
  return sonuc;
}

module.exports = function pushRoutes(p, req, res, ctx) {
  const { db, save, saveNowAsync } = ctx;

  /* ---- genel anahtar (tarayıcı abone olurken gerekir) ---- */
  if (p === "/api/push/key" && req.method === "GET") {
    const v = vapid(db);
    return json(res, 200, { key: v.acik });
  }

  /* ---- abonelik kaydet ---- */
  if (p === "/api/push/subscribe" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    return readBody(req).then(async (b) => {
      if (!b || !b.endpoint || !b.keys || !b.keys.p256dh || !b.keys.auth)
        return json(res, 400, { error: "Geçersiz abonelik." });
      if (!Array.isArray(db.pushSubs)) db.pushSubs = [];
      const var_olan = db.pushSubs.find((s) => s.endpoint === b.endpoint);
      const ua = String(req.headers["user-agent"] || "").slice(0, 200);
      const platform = /android/i.test(ua) ? "android" : /windows/i.test(ua) ? "windows" : /iphone|ipad/i.test(ua) ? "ios" : "web";
      if (var_olan) {
        var_olan.user = me.user; var_olan.keys = b.keys; var_olan.ua = ua; var_olan.platform = platform;
      } else {
        db.pushSubs.push({
          id: "ps_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          user: me.user, endpoint: b.endpoint, keys: b.keys, ua, platform, createdAt: Date.now()
        });
      }
      if (saveNowAsync) await saveNowAsync(db); else save(db);
      return json(res, 200, { ok: true, platform });
    }).catch(() => json(res, 400, { error: "Gövde okunamadı." }));
  }

  /* ---- abonelik sil ---- */
  if (p === "/api/push/unsubscribe" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    return readBody(req).then((b) => {
      if (!Array.isArray(db.pushSubs)) db.pushSubs = [];
      db.pushSubs = db.pushSubs.filter((s) => !(s.user === me.user && s.endpoint === (b && b.endpoint)));
      save(db);
      return json(res, 200, { ok: true });
    }).catch(() => json(res, 400, { error: "Gövde okunamadı." }));
  }

  /* ---- cihazlarım (hangi cihazda aktif) ---- */
  if (p === "/api/devices" && req.method === "GET") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const ua = String(req.headers["user-agent"] || "");
    const buUa = ua.slice(0, 200);
    const list = abonelikler(db, me.user).map((s) => ({
      id: s.id, platform: s.platform, ua: s.ua, createdAt: s.createdAt,
      sonAktif: s.lastOk || null,
      buCihaz: s.ua === buUa
    }));
    return json(res, 200, { devices: list, online: R.isOnline(me.user) });
  }

  /* ---- cihaz kaldır ---- */
  if (p === "/api/devices/remove" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    return readBody(req).then(async (b) => {
      db.pushSubs = (db.pushSubs || []).filter((s) => !(s.user === me.user && s.id === (b && b.id)));
      if (saveNowAsync) await saveNowAsync(db); else save(db);
      return json(res, 200, { ok: true });
    }).catch(() => json(res, 400, { error: "Gövde okunamadı." }));
  }

  /* ---- Android: FCM belirteci kaydet ---- */
  if (p === "/api/push/fcm" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    return readBody(req).then(async (b) => {
      const token = String((b && b.token) || "").trim();
      if (token.length < 20) return json(res, 400, { error: "Geçersiz belirteç." });
      if (!Array.isArray(db.fcmTokens)) db.fcmTokens = [];
      const var_olan = db.fcmTokens.find((x) => x.token === token);
      if (var_olan) { var_olan.user = me.user; var_olan.ts = Date.now(); }
      else db.fcmTokens.push({ token, user: me.user, platform: "android", ts: Date.now() });
      // aynı kullanıcının 10'dan fazla belirteci olmasın (eskiler gider)
      const benim = db.fcmTokens.filter((x) => x.user === me.user).sort((a, c) => c.ts - a.ts);
      if (benim.length > 10) {
        const at = new Set(benim.slice(10).map((x) => x.token));
        db.fcmTokens = db.fcmTokens.filter((x) => !at.has(x.token));
      }
      if (saveNowAsync) await saveNowAsync(db); else save(db);
      return json(res, 200, { ok: true });
    }).catch(() => json(res, 400, { error: "Gövde okunamadı." }));
  }

  /* ---- test bildirimi ----
     Normal kullanıcı 10 saniyede 1 test bildirimi gönderebilir; admin sınırsız. */
  if (p === "/api/push/test" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const uKayit = (db.users || []).find((x) => x.user === me.user);
    const adminMi = !!(uKayit && uKayit.admin);
    if (!adminMi) {
      if (!db.pushTestSon) db.pushTestSon = {};
      const son = db.pushTestSon[me.user] || 0;
      const kalan = 10000 - (Date.now() - son);
      if (kalan > 0) {
        return json(res, 429, { error: "Cok hizli — " + Math.ceil(kalan / 1000) + " saniye bekle.", bekle: Math.ceil(kalan / 1000) });
      }
      db.pushTestSon[me.user] = Date.now();
      if (save) save(db);
    }
    return gonderKullanici(db, me.user, {
      title: "HYK", body: "Bildirimler çalışıyor 🎉", kind: "msg", chat: null, url: "/"
    }, save).then((r) => json(res, 200, r));
  }

  return false;
};

module.exports.gonderKullanici = gonderKullanici;
