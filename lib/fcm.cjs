/*
 * HYK — Firebase Cloud Messaging (HTTP v1) gönderimi.
 * Bağımlılıksız: JWT imzalama Node'un kendi crypto modülüyle.
 *
 * Gerekli ortam değişkeni (Render → Environment):
 *   FCM_SERVIS_HESABI  = servis hesabı JSON'unun TAM içeriği (tek satır)
 *   veya FCM_SERVIS_HESABI_B64 = aynı JSON'un base64 hâli
 *
 * Kullanım:
 *   const F = require("./fcm.cjs");
 *   F.hazirMi()                        -> boolean
 *   await F.gonder(belirtec, veri)     -> { ok, status, hata }
 */
"use strict";

const crypto = require("crypto");

let onbellek = { anahtar: null, token: null, bitis: 0 };

/** Servis hesabı bilgisini ortamdan okur (her çağrıda taze — Render'da değişebilir). */
function hesap() {
  const b64 = process.env.FCM_SERVIS_HESABI_B64;
  const duz = process.env.FCM_SERVIS_HESABI;
  try {
    if (b64 && b64.trim()) {
      return JSON.parse(Buffer.from(b64.trim(), "base64").toString("utf8"));
    }
    if (duz && duz.trim()) return JSON.parse(duz);
  } catch (e) {
    console.error("[fcm] servis hesabı okunamadı:", e.message);
    return null;
  }
  return null;
}

function hazirMi() {
  const h = hesap();
  return !!(h && h.client_email && h.private_key && h.project_id);
}

/** Servis hesabıyla Google erişim belirteci alır (1 saat geçerli, önbellekli). */
async function erisimBelirteci() {
  const h = hesap();
  if (!h) throw new Error("FCM servis hesabı tanımlı değil (FCM_SERVIS_HESABI).");

  const simdi = Math.floor(Date.now() / 1000);
  if (onbellek.token && onbellek.bitis - 60 > simdi) return onbellek.token;

  const bas = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const govde = Buffer.from(JSON.stringify({
    iss: h.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: simdi,
    exp: simdi + 3600,
  })).toString("base64url");

  const imza = crypto
    .createSign("RSA-SHA256")
    .update(bas + "." + govde)
    .sign(h.private_key)
    .toString("base64url");

  const yanit = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: bas + "." + govde + "." + imza,
    }),
  });

  const j = await yanit.json().catch(() => ({}));
  if (!yanit.ok || !j.access_token) {
    throw new Error("Google token alınamadı: " + (j.error_description || j.error || yanit.status));
  }

  onbellek = { token: j.access_token, bitis: simdi + (j.expires_in || 3600) };
  return onbellek.token;
}

/**
 * Tek bir cihaza bildirim gönderir.
 * @param {string} belirtec  FCM kayıt belirteci
 * @param {object} veri      { title, body, kind:"msg"|"call", chat, url, ... }
 *                           veri içindeki her değer METİN olmalı (FCM kuralı).
 */
async function gonder(belirtec, veri) {
  const h = hesap();
  if (!h) return { ok: false, hata: "FCM yapılandırılmadı" };

  // FCM veri alanı yalnız metin kabul eder
  const data = {};
  for (const [k, v] of Object.entries(veri || {})) {
    if (v === null || v === undefined) continue;
    data[k] = typeof v === "string" ? v : JSON.stringify(v);
  }

  const arama = data.kind === "call";
  const baslik = data.title || (arama ? "Gelen arama" : "HYK");
  const govde = data.body || "";

  const mesaj = {
    message: {
      token: belirtec,
      // Arama (kind:"call") veri-odaklı olmalı; aksi halde uygulama kapalıyken onMessageReceived() çağrılmaz
      ...(arama ? {} : { notification: { title: baslik, body: govde } }),
      data,
      android: {
        priority: "HIGH",
        notification: {
          channel_id: arama ? "hyk_arama" : "hyk_mesaj",
          sound: "default",
          // arama ise tam ekran niyeti
          click_action: "OPEN_HYK",
          ...(arama ? { default_vibrate_timings: true } : {}),
        },
        ttl: arama ? "30s" : "86400s",
      },
    },
  };

  try {
    const tok = await erisimBelirteci();
    const yanit = await fetch(
      "https://fcm.googleapis.com/v1/projects/" + h.project_id + "/messages:send",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + tok,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(mesaj),
      }
    );
    const j = await yanit.json().catch(() => ({}));
    if (yanit.ok) return { ok: true, status: 200 };
    return {
      ok: false,
      status: yanit.status,
      hata: (j.error && (j.error.message || j.error.status)) || "FCM hatası",
    };
  } catch (e) {
    return { ok: false, hata: e.message };
  }
}

module.exports = { gonder, hazirMi, erisimBelirteci };
