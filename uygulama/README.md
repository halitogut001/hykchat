# HYK — Windows (.exe) ve Android (.apk) uygulamaları

Bu klasör, HYK web sitesini (`https://hyk.onrender.com`) Windows ve Android için
**gerçek yerel uygulamalara** çeviren kaynak kodu içerir.

Web sitesi, Windows uygulaması ve Android uygulaması **aynı sunucuyu, aynı veritabanını
ve aynı hesapları** kullanır. Birinden gönderilen mesaj diğerlerinde anında görünür.

---

## 1. Klasör yapısı

```
uygulama/
├── windows/           → Electron (Windows .exe)
│   ├── main.cjs       → tepsi, bildirim, gelen arama, kısayol, güncelleme
│   ├── preload.cjs    → güvenli köprü (HYKNative)
│   ├── sayfa/native.js→ sayfa tarafı köprü
│   ├── build/icon.ico → uygulama simgesi
│   └── package.json   → electron-builder yapılandırması
├── android/           → Gradle projesi (Android .apk)
│   └── app/src/main/
│       ├── AndroidManifest.xml
│       ├── java/com/hyk/messaging/*.java
│       └── res/…
└── README.md
```

---

## 2. Windows uygulamasını derlemek

Gereken: **Node.js 18+** (https://nodejs.org)

```bash
cd uygulama/windows
npm install
npm run build
```

Çıktı: `uygulama/windows/dist/HYK-Setup.exe`

> **Önemli:** `npm install` ~400 MB indirir (Electron + electron-builder).
> Bu derleme **internet erişimi ve Node.js** gerektirir; bu klasörün hazırlandığı
> ortamda Node.js yok, bu yüzden `.exe` burada üretilemedi.

Hızlı deneme (paketlemeden): `npm start`

---

## 3. Android uygulamasını derlemek

Gereken: **JDK 17**, **Android SDK (API 34)**, **Gradle 8+**
(en kolayı: Android Studio)

```bash
cd uygulama/android
gradle assembleRelease
```

Çıktı: `uygulama/android/app/build/outputs/apk/release/app-release.apk`
→ adını `HYK.apk` yapıp `public/indir/HYK.apk` konumuna kopyalayın.

### İmzalama anahtarı (zorunlu)

```bash
keytool -genkey -v -keystore anahtar.jks -keyalg RSA -keysize 2048 \
        -validity 10000 -alias hyk
```

Ortam değişkenleri:

```bash
export HYK_KEYSTORE=anahtar.jks
export HYK_KEYSTORE_PASS=********
export HYK_KEY_ALIAS=hyk
export HYK_KEY_PASS=********
```

### Firebase (push bildirimleri)

1. https://console.firebase.google.com → yeni proje: **hyk-messaging**
2. Android uygulaması ekle: paket adı `com.hyk.messaging`
3. `google-services.json` indir → `uygulama/android/app/google-services.json`
4. `app/build.gradle` içine ekle:
   ```gradle
   plugins { id "com.google.gms.google-services" }
   ```
   ve kök `build.gradle`:
   ```gradle
   plugins { id "com.google.gms.google-services" version "4.4.2" apply false }
   ```
5. Sunucu tarafı: FCM gönderimi için servis hesabı anahtarı gerekir
   (`FCM_SERVICE_ACCOUNT` ortam değişkeni). **Bu adım yapılmadı** — aşağıya bakın.

---

## 4. Sunucu tarafı (bu depoda HAZIR)

| Uç | Açıklama |
|---|---|
| `GET /api/push/key` | VAPID genel anahtarı |
| `POST /api/push/subscribe` | Web Push aboneliği kaydet |
| `POST /api/push/unsubscribe` | Aboneliği sil |
| `POST /api/push/fcm` | Android FCM belirteci kaydet |
| `POST /api/push/test` | Test bildirimi gönder |
| `GET /api/devices` | Aktif cihazları listele |
| `POST /api/devices/remove` | Cihazı kaldır |
| `GET /api/download/all` | İndirme bilgisi (exe/apk hazır mı) |
| `GET /indir/HYK-Setup.exe` | Windows kurulum dosyası |
| `GET /indir/HYK.apk` | Android kurulum dosyası |

Web Push (VAPID + AES128GCM) **bağımlılıksız** uygulandı: `lib/push.cjs`.
Harici `web-push` paketi gerekmez.

---

## 5. Özellik durumu (dürüst tablo)

### Windows
| Özellik | Durum |
|---|---|
| Sistem tepsisinde çalışma | ✅ kod hazır (`main.cjs`) — derleme gerekli |
| Windows açılışında başlama | ✅ `setLoginItemSettings` |
| Tepsi menüsünden açma | ✅ |
| Masaüstü bildirimi (gönderen + ön izleme) | ✅ |
| Bildirime tıklayınca sohbet açma | ✅ |
| Hızlı yanıt | ✅ bildirim tıklaması → sohbet; **tam satır içi yanıt alanı Windows'ta desteklenmiyor** (Windows bildirim API'si metin kutusu vermiyor) |
| Görev çubuğu okunmamış sayacı | ✅ `setOverlayIcon` + `setBadgeCount` |
| Gelen arama penceresi | ✅ |
| Cevapsız arama bildirimi | ✅ |
| Ctrl+K sohbet arama | ✅ (`Ctrl+Alt+K` global, `Ctrl+K` sayfa içi) |
| Ctrl+Enter gönderme | ✅ mevcut sitede zaten var |
| Birden fazla sohbet penceresi | ✅ `HYK_ayriPencere(chatId)` |
| Odak modu | ⚠️ kayıt defteri anahtarıyla deneniyor; Windows sürümüne göre değişir |
| Otomatik güncelleme kontrolü | ⚠️ sürüm karşılaştırma + indirme bağlantısı (sessiz kurulum yok) |

### Android
| Özellik | Durum |
|---|---|
| Anlık bildirim | ⚠️ kod hazır, **FCM sunucu anahtarı olmadan çalışmaz** |
| Bildirimden hızlı yanıt | ✅ `RemoteInput` |
| Simgede okunmamış sayısı | ✅ |
| Kilit ekranı tam ekran arama | ✅ `showOnLockScreen` + `setFullScreenIntent` |
| Arama cevapla/reddet | ✅ |
| Baloncuk sohbet | ✅ `BaloncukServisi` (izin gerekir) |
| Ana ekran widget'ı | ✅ |
| Hızlı ayarlar kutucuğu | ✅ |
| Ana ekrana kısayol | ✅ (Android'in kendi kısayol özelliği) |
| Galeriden paylaş | ✅ `PaylasActivity` |
| Biyometrik kilit | ✅ `BiometricPrompt` |
| Kişiye özel bildirim/titreşim | ⚠️ kanal bazlı (kişi bazlı değil) |
| Kulağa götürünce ahize | ❌ Android sensör API'si + WebRTC yönlendirmesi gerekir; **yapılmadı** |
| Çevrimdışı mesaj kuyruğu | ⚠️ site tarafında yok; **yapılmadı** |

---

## 6. Yapılamayanlar ve nedenleri

1. **`.exe` ve `.apk` dosyaları bu ortamda üretilemedi.**
   Bu makinede Node.js, JDK, Android SDK ve Gradle yok. Derleme komutları yukarıda;
   bir kez çalıştırıldığında dosyalar `public/indir/` klasörüne konur ve
   indirme düğmeleri otomatik görünür.

2. **FCM gönderimi sunucuda yok.**
   Android bildirimi için Firebase servis hesabı gerekir. `google-services.json` ve
   servis hesabı anahtarı olmadan Android push çalışmaz. Web Push (tarayıcı + kurulu
   PWA) **çalışır** ve Android'de de bildirim düşürür.

3. **Windows'ta bildirim içinde metin kutusu (satır içi yanıt) yok.**
   Windows bildirim API'si bunu desteklemiyor. Bildirime tıklayınca sohbet açılır.

4. **Kulağa götürünce ahizeye geçiş yok.**
   `SensorManager` + WebRTC ses yönlendirmesi gerekir; eklenmedi.

---

## 7. Kurulum (kullanıcı için)

**Windows:** `HYK-Setup.exe` → çalıştır → kur → aç. Kapatınca tepsiye küçülür.
Tepsi simgesine tıkla → aç. Sağ tık → "Çıkış" ile tamamen kapanır.

**Android:** `HYK.apk` → indir → "Bilinmeyen kaynaklara izin ver" → kur → aç.
İlk açılışta bildirim izni istenir. Kilit ekranı araması için
Ayarlar → Uygulamalar → HYK → "Diğer uygulamaların üzerinde göster" + "Tam ekran bildirimler" açılmalı.
