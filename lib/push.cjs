// lib/push.cjs — bağımlılıksız Web Push (VAPID + AES128GCM)
// Node 18+ yerleşik crypto kullanır; harici paket GEREKMEZ.
const crypto = require("crypto");

/* ---------- VAPID anahtar çifti ---------- */
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDec(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  return Buffer.from((s + pad).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/* P-256 anahtar çifti üret (özel: 32B, açık: 65B uncompressed) */
function anahtarUret() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const priv = privateKey.export({ format: "jwk" });
  const pub = publicKey.export({ format: "jwk" });
  const privBuf = b64urlDec(priv.d);
  const x = b64urlDec(pub.x);
  const y = b64urlDec(pub.y);
  const pubBuf = Buffer.concat([Buffer.from([0x04]), x, y]);
  return { ozel: b64url(privBuf), acik: b64url(pubBuf) };
}

/* VAPID Authorization başlığı (ES256 JWT) */
function vapidBaslik(endpoint, acikAnahtar, ozelAnahtar, konu) {
  const url = new URL(endpoint);
  const aud = url.origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const hdr = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const pay = b64url(JSON.stringify({ aud, exp, sub: konu || "mailto:admin@hyk.local" }));
  const imzaGirdi = hdr + "." + pay;

  const privRaw = b64urlDec(ozelAnahtar);
  const pubRaw = b64urlDec(acikAnahtar); // 0x04 || X || Y
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(privRaw);
  const jwk = {
    kty: "EC", crv: "P-256",
    d: b64url(privRaw),
    x: b64url(pubRaw.subarray(1, 33)),
    y: b64url(pubRaw.subarray(33, 65))
  };
  const key = crypto.createPrivateKey({ key: jwk, format: "jwk" });
  const imza = crypto.sign("sha256", Buffer.from(imzaGirdi), { key, dsaEncoding: "ieee-p1363" });
  const jwt = imzaGirdi + "." + b64url(imza);
  return "vapid t=" + jwt + ", k=" + acikAnahtar;
}

/* ---------- AES128GCM gövde şifreleme (RFC 8188) ---------- */
function sifrele(plaintext, p256dhB64, authB64) {
  const uaPublic = b64urlDec(p256dhB64);       // 65B
  const authSecret = b64urlDec(authB64);       // 16B
  const asKeys = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const asPubJwk = asKeys.publicKey.export({ format: "jwk" });
  const asPub = Buffer.concat([Buffer.from([0x04]), b64urlDec(asPubJwk.x), b64urlDec(asPubJwk.y)]);

  // ECDH ortak sır
  const uaKey = crypto.createPublicKey({
    key: { kty: "EC", crv: "P-256", x: b64url(uaPublic.subarray(1, 33)), y: b64url(uaPublic.subarray(33, 65)) },
    format: "jwk"
  });
  const ecdh = crypto.createECDH("prime256v1");
  const asPriv = asKeys.privateKey.export({ format: "jwk" });
  ecdh.setPrivateKey(b64urlDec(asPriv.d));
  const ortak = ecdh.computeSecret(uaKey.export({ format: "jwk" }) && Buffer.concat([
    Buffer.from([0x04]), b64urlDec(uaKey.export({ format: "jwk" }).x), b64urlDec(uaKey.export({ format: "jwk" }).y)
  ]));

  // HKDF: auth_secret + ecdh -> PRK -> ikm
  const prkKey = crypto.createHmac("sha256", authSecret).update(ortak).digest();
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPub]);
  const ikm = crypto.createHmac("sha256", prkKey).update(Buffer.concat([keyInfo, Buffer.from([1])])).digest();

  const salt = crypto.randomBytes(16);
  const cekInfo = Buffer.from("Content-Encoding: aes128gcm\0");
  const nonceInfo = Buffer.from("Content-Encoding: nonce\0");
  const cek = crypto.createHmac("sha256", salt).update(Buffer.concat([ikm, Buffer.from([1])])).digest().subarray(0, 16);
  const nonce = crypto.createHmac("sha256", salt).update(Buffer.concat([ikm, nonceInfo, Buffer.from([1])])).digest().subarray(0, 12);

  const kayitBoy = 4096;
  const duz = Buffer.concat([Buffer.from(plaintext, "utf8"), Buffer.from([0x02])]); // son kayıt işareti
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const sifreli = Buffer.concat([cipher.update(duz), cipher.final(), cipher.getAuthTag()]);

  const baslik = Buffer.alloc(16 + 4 + 1 + 65);
  salt.copy(baslik, 0);
  baslik.writeUInt32BE(kayitBoy, 16);
  baslik.writeUInt8(65, 20);
  asPub.copy(baslik, 21);
  return Buffer.concat([baslik, sifreli]);
}

/* ---------- tek cihaza gönder ---------- */
async function gonder(sub, veri, vapid) {
  const govde = sifrele(JSON.stringify(veri), sub.keys.p256dh, sub.keys.auth);
  const r = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "aes128gcm",
      "TTL": "86400",
      "Urgency": veri && veri.kind === "call" ? "high" : "normal",
      "Authorization": vapidBaslik(sub.endpoint, vapid.acik, vapid.ozel, vapid.konu)
    },
    body: govde
  });
  return { ok: r.ok, status: r.status, metin: r.ok ? "" : (await r.text().catch(() => "")).slice(0, 200) };
}

module.exports = { anahtarUret, gonder, b64url, b64urlDec };
