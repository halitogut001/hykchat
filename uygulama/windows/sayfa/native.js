/* HYK yerel köprü (Windows uygulaması)
   Sayfa normal tarayıcıda açıldığında window.HYKNative yoktur; bu betik sessizce atlar.
   Uygulamada: görev çubuğu rozeti, masaüstü bildirimi, gelen arama penceresi,
   ayrı sohbet penceresi, odak modu. */
(function () {
  const N = window.HYKNative;
  if (!N) return;
  window.HYK_PLATFORM = N.platform || "windows";

  /* ---- rozet: mevcut PWA.rozet'i yerel rozete bağla ---- */
  const eskiRozet = (window.PWA && PWA.rozet) || function () {};
  if (window.PWA) {
    PWA.rozet = function (n) {
      try { eskiRozet(n); } catch (e) {}
      try { N.rozet(n || 0); } catch (e) {}
    };
  }

  /* ---- masaüstü bildirimi: Notification yerine yerel bildirim (hızlı yanıt için) ---- */
  const YerelBildirim = function (title, opts) {
    const o = opts || {};
    try { N.bildirim(title, o.body || "", (o.data && o.data.chat) || null); } catch (e) {}
    this.onclick = null;
    this.close = function () {};
  };

  /* ---- gelen arama: uygulama öne gelsin + arama ekranı ---- */
  const eskiGelen = window.Calls && Calls.gelenArama;
  if (window.Calls) {
    Calls.gelenArama = function (d) {
      try { N.gelenArama(d || {}); } catch (e) {}
      if (typeof eskiGelen === "function") return eskiGelen.call(Calls, d);
    };
  }

  /* ---- ayrı sohbet penceresi (sağ tık menüsünde) ---- */
  window.HYK_ayriPencere = function (chatId) {
    try { return N.sohbetPenceresi(chatId); } catch (e) {}
  };

  /* ---- odak modu ---- */
  window.HYK_odakModu = function (acik) {
    try { return N.odakModu(acik); } catch (e) {}
  };

  /* ---- sürüm bilgisi ---- */
  N.surum && N.surum().then((v) => { window.HYK_SURUM = v; }).catch(() => {});

  /* ---- Android: FCM belirtecini sunucuya kaydet ---- */
  if (N.fcmToken) {
    N.fcmToken().then(function (t) {
      if (!t) return;
      try {
        fetch("/api/push/fcm", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: t, platform: "android" })
        });
      } catch (e) {}
    }).catch(function () {});
  }
})();
