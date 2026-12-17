// lib/routes/bakim.cjs — Bakım uçları (yalnızca admin).
//  GET  /api/admin/bakim/durum      → özet sayılar
//  POST /api/admin/bakim/onizle     → { tur: "supurme" | "hesaplar" }  (HİÇBİR ŞEY YAZMAZ)
//  POST /api/admin/bakim/uygula     → { tur, onay: "ONAYLA" }
const { json, readBody } = require("../http.cjs");
const A = require("../auth.cjs");
const DB = require("../db.cjs");
const BK = require("../bakim.cjs");

function adminMi(req, db) {
  const me = A.authUser(req, db);
  if (!me) return { hata: [401, { error: "Oturum yok." }] };
  if (me.admin !== true) return { hata: [403, { error: "Bu işlem yalnızca yöneticiye açık." }] };
  return { me };
}

async function handle(req, res, p) {
  if (!p.startsWith("/api/admin/bakim/")) return null;
  // Bellek eskiyse tazele; "boşsa" kuralı burada UYGULANMAZ (kullanıcılar bilerek 0 olabilir
  // ve her istekte buluta gitmek yazma kuyruğuyla çakışıp yeni oturumları kaybettiriyordu).
  const eski = !DB.loadedAt() || Date.now() - DB.loadedAt() > DB.TAZE_MS;
  if (eski) await DB.ensureFresh(true);
  const db = DB.load();
  const g = adminMi(req, db);
  if (g.hata) return json(res, g.hata[0], g.hata[1]);

  if (p === "/api/admin/bakim/durum" && req.method === "GET") {
    return json(res, 200, {
      ok: true,
      sayilar: BK.bosDb(db),
      supurme: BK.supurmeOnizle(db),
      hesaplar: (() => { const h = BK.hesapOnizle(db); return { silinecekSayi: h.silinecekSayi, korunanSayi: h.korunanSayi, korumaGun: h.korumaGun }; })(),
      dbHatasi: DB.getLastError ? DB.getLastError() : null,
    });
  }

  if (p === "/api/admin/bakim/onizle" && req.method === "POST") {
    const b = await readBody(req);
    const tur = String(b.tur || "");
    if (tur === "supurme") return json(res, 200, { ok: true, onizleme: BK.supurmeOnizle(db) });
    if (tur === "hesaplar") return json(res, 200, { ok: true, onizleme: BK.hesapOnizle(db) });
    return json(res, 400, { error: "Bilinmeyen tür." });
  }

  if (p === "/api/admin/bakim/uygula" && req.method === "POST") {
    const b = await readBody(req);
    const tur = String(b.tur || "");
    if (String(b.onay || "") !== "ONAYLA") return json(res, 400, { error: "Onay gerekli: onay alanına ONAYLA yaz." });
    if (tur !== "supurme" && tur !== "hesaplar") return json(res, 400, { error: "Bilinmeyen tür." });

    // önce yedek
    let yedek = null;
    try { yedek = BK.yedekAl(db, tur); } catch (e) {
      return json(res, 500, { error: "Yedek alınamadı, işlem yapılmadı: " + e.message });
    }

    const rapor = tur === "supurme" ? BK.supurmeUygula(db) : BK.hesapUygula(db);
    DB.save(db);
    await DB.flushAsync();

    const hata = DB.getLastError ? DB.getLastError() : null;
    return json(res, hata ? 500 : 200, {
      ok: !hata,
      tur,
      yedek,
      rapor,
      kalan: BK.bosDb(db),
      hata: hata || null,
      not: hata ? "Buluta yazılamadı; yerel önbellek yedeğe döndürülüyor." : "Buluta yazıldı.",
    });
  }

  return json(res, 404, { error: "Bilinmeyen bakım ucu: " + p });
}

module.exports = { handle };
