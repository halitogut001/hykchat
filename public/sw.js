/* HYK service worker — çevrimdışı kabuk, push bildirimi, bildirime tıklama
   Mevcut sayfa akışını DEĞİŞTİRMEZ: yalnızca /api/* dışındaki statikleri önbelleğe alır. */
const SURUM = "hyk-v10";
const KABUK = ["/", "/index.html", "/login.html", "/css/app.css?v=20261218q",
  "/js/app.js", "/js/api.js", "/js/ui.js", "/js/store.js", "/js/events.js",
  "/js/render.js", "/js/composer.js", "/js/panels.js", "/js/calls.js",
  "/js/rtc.js", "/js/media.js", "/js/emoji.js", "/js/native.js", "/img/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SURUM).then((c) => c.addAll(KABUK).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SURUM).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) return;
  // API, canlı akış ve WebRTC ASLA önbelleğe alınmaz
  if (u.pathname.startsWith("/api/")) return;
  // sw.js ve manifest asla önbelleğe alınmaz (güncelleme kendini kilitlemesin)
  if (u.pathname === "/sw.js" || u.pathname === "/manifest.webmanifest") return;

  // gezinme: ağ önce, çevrimdışıysa kabuk
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(() => caches.match("/index.html")));
    return;
  }
  // statik: önbellek önce, arkada tazele
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((res) => {
      if (res && res.ok) caches.open(SURUM).then((c) => c.put(req, res.clone())).catch(() => {});
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});

/* ---------- PUSH: yeni mesaj / gelen arama ---------- */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: "HYK", body: e.data && e.data.text() }; }
  const arama = d.kind === "call";
  const baslik = d.title || (arama ? "Gelen arama" : "HYK");
  const govde = d.body || "";
  const sec = {
    body: govde,
    icon: d.icon || "/img/icon-256.png",
    image: d.image || "/img/icon-512.png",
    badge: "/img/icon-192.png",
    tag: d.tag || (arama ? "call-" + (d.callId || "") : "msg-" + (d.chat || "") + "-" + Date.now()),
    renotify: true,
    requireInteraction: !!arama,
    silent: !!d.silent,
    data: { url: d.url || "/", chat: d.chat || null, kind: d.kind || "msg", callId: d.callId || null },
    actions: arama
      ? [{ action: "answer", title: "Cevapla" }, { action: "reject", title: "Reddet" }]
      : [{ action: "reply", title: "Yanıtla" }, { action: "open", title: "Aç" }],
    vibrate: arama ? [400, 200, 400, 200, 400] : [80, 40, 80]
  };
  if (arama) {
    // kilit ekranında tam ekran arama bildirimi
    sec.actions = [{ action: "answer", title: "Cevapla" }, { action: "reject", title: "Reddet" }];
  }
  e.waitUntil(self.registration.showNotification(baslik, sec).catch((err) => {
    // Bildirim gosterilemezse (izin yok, tarayici engelledi) en azindan logla ve
    // izin varsa basit bir bildirim dene.
    console.error("[sw] showNotification hatasi:", err && err.message);
    return self.registration.showNotification(baslik, { body: govde, icon: "/img/icon-256.png", badge: "/img/icon-192.png" });
  }));
});

/* ---------- bildirime tıklama ---------- */
self.addEventListener("notificationclick", (e) => {
  const d = e.notification.data || {};
  e.notification.close();

  if (e.action === "reject") {
    e.waitUntil(fetch("/api/call/hangup", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId: d.callId, reason: "rejected" })
    }).catch(() => {}));
    return;
  }

  const hedef = d.kind === "call" ? "/?call=" + encodeURIComponent(d.callId || "") : (d.chat ? "/?chat=" + encodeURIComponent(d.chat) : "/");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) {
      if (new URL(c.url).origin === location.origin) {
        c.postMessage({ tip: "bildirim", data: d, action: e.action || "open" });
        return c.focus();
      }
    }
    return self.clients.openWindow(hedef);
  }));
});

/* Sayfaya cevap yolla: e.source bazen null olur, o yuzden tum pencerelere de yolla */
function geriYolla(mesaj) {
  try { if (typeof e !== "undefined") {} } catch (x) {}
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    cs.forEach((c) => { try { c.postMessage(mesaj); } catch (x) {} });
  });
}

/* ---------- sayfadan gelen mesajlar (abonelik yenileme vb.) ---------- */
self.addEventListener("message", (e) => {
  if (e.data && e.data.tip === "atla-bekleme") self.skipWaiting();
  // Sayfadan "yerel bildirim testi": push olayi gelmeden showNotification'in
  // calisip calismadigini olcer ve sonucu sayfaya geri yollar.
  if (e.data && e.data.tip === "yerel-test") {
    console.log("[sw] yerel-test alindi");
    const kaynak = e.source;
    e.waitUntil(self.registration.showNotification("HYK — yerel test", {
      body: "Service worker bildirimi gosterebiliyor.",
      icon: "/img/icon-256.png",
      badge: "/img/icon-192.png",
      tag: "hyk-yerel-test-" + Date.now(),
      renotify: true
    }).then(() => geriYolla({ tip: "yerel-test-sonuc", ok: true }))
      .catch((err) => geriYolla({ tip: "yerel-test-sonuc", ok: false, hata: String(err && err.message || err) })));
  }
});
