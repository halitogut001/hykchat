/* public/js/calls.js — arama arayüzü (WebRTC)
   DÜZELTMELER:
   10 Aralık 2026 — ontrack stream düzeltmesi, ekran paylaşımı, TURN yapılandırması
   16 Aralık 2026 — "bazen onunki görünüyor benimki görünmüyor" hatası:
     - yerel görüntü KENDİ track'inden ayrıca bağlanır (localStream null olsa da video görünür)
     - video görünürlüğü track'in canlılığına bağlandı (kamera kapalıyken siyah kutu kalmaz)
     - iki taraf da iki videoyu görür: kendi küçük pencerede, karşı taraf büyük */
const Calls = (() => {
  const { $, toast } = UI;
  let timer = null, start = 0;
  let localAttached = false;

  /* ---- yerel videoyu kendi stream'ine bağla (idempotent) ---- */
  function attachLocal() {
    const lv = $("#localVideo");
    if (!lv) return;
    const s = RTC.localStream();
    if (!s) { lv.style.display = "none"; return; }
    const hasVideo = s.getVideoTracks().some((t) => t.readyState === "live");
    if (lv.srcObject !== s) lv.srcObject = s;
    if (hasVideo) {
      lv.style.display = "";
      lv.play().catch(() => {});
    } else {
      lv.style.display = "none";
    }
    localAttached = true;
  }

  /* ---- uzak videoyu bağla ---- */
  function attachRemote(stream, kind) {
    const rv = $("#remoteVideo");
    if (!rv || !stream) return;
    if (rv.srcObject !== stream) rv.srcObject = stream;

    const vids = stream.getVideoTracks();
    const auds = stream.getAudioTracks();
    if (vids.length || kind === "video") {
      rv.style.display = "block";
      rv.classList.remove("off");
      const av = $("#callAvatar"); if (av) av.style.display = "none";
    } else {
      rv.classList.add("off");
    }
    if (auds.length) rv.muted = false;

    rv.play().catch((err) => {
      if (err.name === "NotAllowedError") {
        rv.muted = true;
        rv.play().catch(() => {});
        toast("Tarayıcı otomatik oynatmayı engelledi — ekrana bir kez dokun", "err");
      }
    });
  }

  function bind() {
    const a = $("#btnCallAudio"); if (a) a.onclick = () => startCall(false);
    const v = $("#btnCallVideo"); if (v) v.onclick = () => startCall(true);

    RTC.on("incoming", (c) => showUI(c, true));

    RTC.on("connected", () => {
      UI.stopRing();
      const s = $("#callStatus"); if (s) s.textContent = "Bağlandı";
      const inc = $("#callIncoming"); if (inc) inc.hidden = true;
      attachLocal();          // kendi görüntümüz
      startTimer();
    });

    RTC.on("stream", ({ stream, kind }) => {
      attachRemote(stream, kind);
      attachLocal();          // karşı taraf görüntü aldığında kendi penceremizi de tazele
    });

    /* kamera aç/kapat → yerel pencere görünürlüğünü güncelle */
    RTC.on("localvideo", () => attachLocal());

    RTC.on("state", ({ state, ice }) => {
      const s = $("#callStatus");
      if (!s) return;
      if (state === "failed") s.textContent = "Bağlantı kurulamadı — ağ engelliyor olabilir";
      else if (state === "connected") s.textContent = "Bağlandı";
      else if (state === "connecting" && ice === "checking") s.textContent = "Bağlanıyor…";
      else if (ice === "checking") s.textContent = "Ağ yolu aranıyor…";
    });

    RTC.on("screenstart", () => {
      const b = $("#callScreen");
      if (b) { b.classList.add("active"); b.textContent = "🛑"; b.title = "Ekran paylaşımını durdur"; }
    });
    RTC.on("screenend", () => {
      const b = $("#callScreen");
      if (b) { b.classList.remove("active"); b.textContent = "🖥"; b.title = "Ekran paylaş"; }
      attachLocal();
    });

    RTC.on("ended", (c) => {
      UI.stopRing();
      const s = $("#callStatus");
      if (s && c && c.reason) { s.textContent = c.reason; setTimeout(hideUI, 1800); return; }
      hideUI();
    });
    RTC.on("rejected", () => {
      const s = $("#callStatus"); if (s) s.textContent = "Reddedildi";
      setTimeout(hideUI, 1200);
    });

    const e1 = $("#callEnd"); if (e1) e1.onclick = () => RTC.end();
    const e2 = $("#callAccept"); if (e2) e2.onclick = async () => {
      UI.stopRing();
      try { await RTC.accept(); } catch (err) { toast(err.message, "err"); hideUI(); }
    };
    const e3 = $("#callReject"); if (e3) e3.onclick = () => { UI.stopRing(); RTC.end(); hideUI(); };
    const e4 = $("#callMute"); if (e4) e4.onclick = (ev) => {
      const off = RTC.toggleMute();
      ev.currentTarget.classList.toggle("off", off);
      ev.currentTarget.textContent = off ? "🔇" : "🎙";
    };
    const e5 = $("#callCam"); if (e5) e5.onclick = (ev) => {
      const off = RTC.toggleCam();
      ev.currentTarget.classList.toggle("off", off);
      // kamera kapandıysa kendi penceremizi gizle, açıldıysa göster
      const lv = $("#localVideo");
      if (lv) {
        if (off) lv.style.display = "none";
        else attachLocal();
      }
    };
    const e6 = $("#callScreen"); if (e6) e6.onclick = () => {
      RTC.shareScreen().catch((err) => toast(err.message, "err"));
    };

    // kullanıcı sekmeye döndüğünde videoları yeniden oynat (tarayıcı duraklatmış olabilir)
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      const ov = $("#callOverlay");
      if (!ov || ov.hidden) return;
      const rv = $("#remoteVideo"); if (rv && rv.srcObject) rv.play().catch(() => {});
      const lv = $("#localVideo"); if (lv && lv.srcObject) lv.play().catch(() => {});
    });
  }

  async function startCall(video) {
    if (!App.S.active) return;
    const chat = Store.chats.find((c) => c.id === App.S.active);
    if (!chat || chat.type !== "dm") return toast("Arama sadece kişilerle yapılır", "err");
    const peer = chat.others[0];
    showUI({ peer: peer.user, nick: peer.nick, media: video ? "video" : "audio", incoming: false }, false);
    try { UI.audio(); } catch (e) {}
    try {
      await RTC.startCall(peer.user, video);
      attachLocal();          // kendi görüntümüz hemen görünsün
      const s = $("#callStatus"); if (s) s.textContent = "Aranıyor…";
    } catch (e) {
      toast(e.message, "err");
      hideUI();
    }
  }

  function showUI(c, incoming) {
    const ov = $("#callOverlay");
    if (!ov) return;
    ov.hidden = false;
    $("#callName").textContent = c.nick || c.peer;
    const av = $("#callAvatar");
    av.textContent = UI.initials(c.nick || c.peer);
    av.style.background = UI.colorFor(c.peer);
    av.style.display = c.media === "video" ? "none" : "";
    $("#callStatus").textContent = incoming
      ? "Gelen " + (c.media === "video" ? "görüntülü" : "sesli") + " arama…"
      : "Aranıyor…";
    $("#callIncoming").hidden = !incoming;
    $("#callTimer").textContent = "";

    const rv = $("#remoteVideo");
    const lv = $("#localVideo");
    if (rv) { rv.srcObject = null; rv.classList.add("off"); rv.style.display = c.media === "video" ? "block" : "none"; }
    if (lv) { lv.srcObject = null; lv.style.display = c.media === "video" ? "" : "none"; }

    // görüntülü aramada kendi kameramızı hemen göster
    if (c.media === "video") attachLocal();

    const sb = $("#callScreen");
    if (sb) { sb.classList.remove("active"); sb.textContent = "🖥"; sb.title = "Ekran paylaş"; }
  }

  function startTimer() {
    start = Date.now();
    clearInterval(timer);
    timer = setInterval(() => {
      const s = Math.floor((Date.now() - start) / 1000);
      const t = $("#callTimer");
      if (t) t.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    }, 1000);
  }

  function hideUI() {
    UI.stopRing();
    clearInterval(timer);
    const ov = $("#callOverlay");
    if (ov) ov.hidden = true;
    const rv = $("#remoteVideo"); if (rv) { rv.srcObject = null; rv.classList.remove("off"); rv.style.display = ""; }
    const lv = $("#localVideo"); if (lv) { lv.srcObject = null; lv.style.display = ""; }
    const av = $("#callAvatar"); if (av) av.style.display = "";
    localAttached = false;
  }

  function onSignal(payload) {
    if (!payload) return;
    if (payload.kind === "offer" && !payload.renegotiate) {
      RTC.handleIncoming(payload);
      // Karşı tarafın haberi olsun: telefon zili gibi çal (2 sn çal / 1 sn sus)
      if (Store.prefs.soundOn !== false) UI.startRing();
      return;
    }
    if (payload.kind === "reject" || payload.kind === "hangup") {
      UI.stopRing();
      try { RTC.handleSignal(payload); } catch (e) {}
      const s = $("#callStatus");
      const ov = $("#callOverlay");
      if (s && ov && !ov.hidden) s.textContent = payload.kind === "reject" ? "Reddedildi" : "Arama bitti";
      setTimeout(hideUI, 1200);
      return;
    }
    try { RTC.handleSignal(payload); } catch (e) {}
  }

  return { bind, startCall, onSignal, hideUI, attachLocal };
})();
