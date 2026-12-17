/* HYK yerel köprü (Windows uygulaması)
   Sayfa normal tarayıcıda açıldığında window.HYKNative yoktur; bu betik sessizce atlar.
   Uygulamada: görev çubuğu rozeti, masaüstü bildirimi, gelen arama penceresi,
   ayrı sohbet penceresi, odak modu. */
(function () {
  let N = window.HYKNative;
  if (!N) return;
  window.HYK_PLATFORM = (typeof N.platform === "function" ? N.platform() : N.platform) || "windows";

  /* ---- Android: Java köprüsü Promise döndürmez, biz sararız ---- */
  if (window.HYK_PLATFORM === "android") {
    const javaFcm = N.fcmToken ? N.fcmToken.bind(N) : null;
    const javaSurum = N.surum ? N.surum.bind(N) : null;
    const javaKopru = N;
    N = {
      platform: "android",
      surum: function () {
        return Promise.resolve(javaSurum ? javaSurum() : "1.0.0");
      },
      fcmToken: function () {
        return new Promise(function (coz) {
          if (!javaFcm) return coz("");
          window.__hykFcmToken = function (t) { delete window.__hykFcmToken; coz(t || ""); };
          try { javaFcm(); } catch (e) { coz(""); }
          setTimeout(function () {
            if (window.__hykFcmToken) { delete window.__hykFcmToken; coz(""); }
          }, 8000);
        });
      },
      rozet: function (n) { try { if (javaKopru.rozet) javaKopru.rozet(n); } catch (e) {} },
    };
    window.HYKNative = N;
  }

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
        var tok = localStorage.getItem("ms_token");
        var bas = { "Content-Type": "application/json" };
        if (tok) bas.Authorization = "Bearer " + tok;
        fetch("/api/push/fcm", {
          method: "POST", headers: bas,
          body: JSON.stringify({ token: t, platform: "android" })
        }).then(function (r) {
          console.log("[HYK] FCM belirteç kaydı:", r.status);
        }).catch(function (e) { console.log("[HYK] FCM kayıt hatası:", e.message); });
      } catch (e) {}
    }).catch(function () {});
  }
})();
