/*
 * HYK — indirilebilir dosyaları hazırlar.
 *
 * GitHub API tek bir blob'da ~25 MB'tan büyük dosya kabul etmiyor.
 * Bu yüzden HYK-Setup.exe (81,9 MB) 24 MB'lık parçalar hâlinde depoda duruyor:
 *   HYK-Setup.exe.part00 … .part03
 *
 * Sunucu açılırken bu betik çalışır:
 *   - parçalar varsa ve birleşik dosya yoksa/eksikse → birleştirir
 *   - birleşik dosya zaten tamamsa → hiçbir şey yapmaz
 *
 * Kullanım:  node public/indir/birlestir.cjs
 * Programatik: require("./birlestir.cjs")()  → { birlestirildi, atlandi, hata }
 */
"use strict";

const fs = require("fs");
const path = require("path");

const KLASOR = __dirname;
const HEDEF = path.join(KLASOR, "HYK-Setup.exe");
const PARCA_RE = /^HYK-Setup\.exe\.part\d+$/;
const MIN_BOYUT = 70 * 1024 * 1024; // 70 MB altındaysa eksik say

/** Parça dosyalarını ada göre sıralı döndürür. */
function parcalar() {
  if (!fs.existsSync(KLASOR)) return [];
  return fs
    .readdirSync(KLASOR)
    .filter((ad) => PARCA_RE.test(ad))
    .sort()
    .map((ad) => path.join(KLASOR, ad));
}

/** Hedef dosya zaten tamam mı? */
function tamamMi() {
  try {
    return fs.statSync(HEDEF).size >= MIN_BOYUT;
  } catch {
    return false;
  }
}

function birlestir() {
  const liste = parcalar();

  if (liste.length === 0) {
    return { birlestirildi: false, atlandi: true, sebep: "parça yok" };
  }
  if (tamamMi()) {
    return { birlestirildi: false, atlandi: true, sebep: "dosya zaten tamam" };
  }

  // Geçici dosyaya yaz, sonra yerine taşı (yarım kalan dosya kalmasın)
  const gecici = HEDEF + ".tmp";
  const fd = fs.openSync(gecici, "w");
  let toplam = 0;

  try {
    for (const p of liste) {
      const buf = fs.readFileSync(p);
      fs.writeSync(fd, buf);
      toplam += buf.length;
    }
  } finally {
    fs.closeSync(fd);
  }

  fs.renameSync(gecici, HEDEF);

  // Windows'ta çalıştırılabilir izni gerekmez; Linux/mac için garanti
  try {
    fs.chmodSync(HEDEF, 0o644);
  } catch {
    /* yoksay */
  }

  return {
    birlestirildi: true,
    atlandi: false,
    parca: liste.length,
    boyut: toplam,
  };
}

module.exports = birlestir;

// Doğrudan çalıştırıldıysa
if (require.main === module) {
  const s = birlestir();
  if (s.birlestirildi) {
    console.log(
      "[indir] HYK-Setup.exe birleştirildi: " +
        s.parca +
        " parça, " +
        (s.boyut / 1048576).toFixed(1) +
        " MB"
    );
  } else {
    console.log("[indir] atlandı (" + s.sebep + ")");
  }
}
