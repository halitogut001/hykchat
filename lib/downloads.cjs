// lib/downloads.cjs — platforma göre indirme bilgisi
// Dosyalar public/indir/ altına konur; henüz derlenmemişse "hazır değil" döner.
const fs = require("fs");
const path = require("path");

const KLASOR = path.join(__dirname, "..", "public", "indir");

const KATALOG = {
  windows: {
    ad: "HYK Windows",
    dosya: "HYK-Setup.exe",
    surum: "1.0.0",
    boyut: null,
    platform: "windows",
    not: "Windows 10/11 (64-bit)",
    ozellikler: [
      "Sistem tepsisinde çalışma, Windows açılışında başlama",
      "Masaüstü bildirimi + hızlı yanıt",
      "Gelen arama penceresi (cevapla / reddet)",
      "Ctrl+K sohbet arama, Ctrl+Enter gönder",
      "Görev çubuğunda okunmamış sayacı"
    ]
  },
  android: {
    ad: "HYK Android",
    dosya: "HYK.apk",
    surum: "1.0.0",
    boyut: null,
    platform: "android",
    not: "Android 7.0 ve üzeri",
    ozellikler: [
      "Anlık bildirim + bildirimden hızlı yanıt",
      "Kilit ekranında tam ekran gelen arama",
      "Uygulama simgesinde okunmamış sayısı",
      "Baloncuk (bubble) sohbet ve ana ekran widget'ı",
      "Parmak izi / yüz ile uygulama kilidi",
      "Çevrimdışıyken mesaj kuyruğu"
    ]
  }
};

function bilgi(tur) {
  const k = KATALOG[tur];
  if (!k) return null;
  const tam = path.join(KLASOR, k.dosya);
  let var_mi = false, boyut = null, tarih = null;
  try {
    const st = fs.statSync(tam);
    var_mi = st.size > 1024; // 1KB'dan büyükse gerçek dosya
    boyut = st.size;
    tarih = st.mtimeMs;
  } catch (e) { var_mi = false; }
  return Object.assign({}, k, { hazir: var_mi, boyut, tarih, url: "/indir/" + k.dosya });
}

module.exports = { bilgi, KATALOG, KLASOR };
