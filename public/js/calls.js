/* public/js/calls.js — arama arayüzü (WebRTC)
   DÜZELTMELER (10 Aralık 2026):
   - ontrack stream'i geldiğinde video görünmüyorsa display düzeltilir (sesli aramada ekran paylaşımı)
   - ekran paylaşımı: paylaşım bitince temizlenir, düğme durumu güncellenir
   - bağlantı kurulamazsa gerçek sebep gösterilir (TURN yok / ağ engeli) + teşhis satırı
   - otomatik oynatma engeline takılırsa tekrar denenir */
const Calls = (() => {
  const { $, toast } = UI;
  let timer = null, start = 0;
  let lastRemoteStream = null;

  function showVideoIfNeeded(kind) {
    const rv = $("#remoteVideo");
    const lv = $("#localVideo");
    if (rv && kind === "video" && rv.style.display === "none") rv.style.display = "block";
    if (lv && kind === "video" && lv.style.display === "none") lv.style.display = "";
  }

  function bind() {
    const a = $("#btnCallAudio"); if (a) a.onclick = () => startCall(false);
    const v = $("#btnCallVideo"); if (v) v.onclick = () => startCall(true);

    RTC.on("incoming", (c) => showUI(c, true));

    RTC.on("connected", () => {
      const s = $("#callStatus"); if (s) s.textContent = "Bağlandı";
      const inc = $("#callIncoming"); if (inc) inc.hidden = true;
      startTimer();
    });

    /* ---- UZAK GÖRÜNTÜ: ana düzeltme ---- */
    RTC.on("stream", ({ stream, kind }) => {
      if (!stream) return;
      lastRemoteStream = stream;
      const rv = $("#remoteVideo");
      if (!rv) return;

      // stream kimliği değiştiyse yeniden bağla
      if (rv.srcObject !== stream) rv.srcObject = stream;
      // video track'i varsa görünür yap (sesli aramada ekran paylaşımı dahil)
      if (kind === "video" || stream.getVideoTracks().length) {
        rv.style.display = "block";
        const av = $("#callAvatar"); if (av) av.style.display = "none";
      }
      // ses track'i varsa sesi aç (iOS/Safari için playsinline + muted=false)
      const hasAudio = stream.getAudioTracks().length > 0;
      if (hasAudio) rv.muted = false;

      const tryPlay = () => rv.play().catch((err) => {
        console.warn("[call] video oynatılamadı:", err.name);
        // autoplay engeli: sessize alıp tekrar dene, kullanıcıya söyle
        if (err.name === "NotAllowedError") {
          rv.muted = true;
          rv.play().catch(() => {});
          toast("Tarayıcı otomatik oynatmayı engelledi — ekrana bir kez dokun", "err");
        }
      });
      tryPlay();

      // track bittiğinde (karşı taraf ekran paylaşımını durdurdu)
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => {
          const vids = stream.getVideoTracks().filter((x) => x.readyState === "live");
          if (!vids.length) {
            rv.style.display = "none";
            const av = $("#callAvatar"); if (av) av.style.display = "";
          }
        };
      });
    });

    RTC.on("state", ({ state, ice }) => {
      const s = $("#callStatus");
      if (!s) return;
      if (state === "failed") {
        s.textContent = "Bağlantı kurulamadı — ağ engelliyor olabilir";
      } else if (state === "connected") {
        s.textContent = "Bağlandı";
      } else if (state === "connecting" && ice === "checking") {
        s.textContent = "Bağlanıyor…";
      } else if (ice === "checking") {
        s.textContent = "Ağ yolu aranıyor…";
      }
    });

    RTC.on("screenstart", () => {
      const b = $("#callScreen");
      if (b) { b.classList.add("active"); b.textContent = "🛑"; b.title = "Ekran paylaşımını durdur"; }
    });
    RTC.on("screenend", () => {
      const b = $("#callScreen");
      if (b) { b.classList.remove("active"); b.textContent = "🖥"; b.title = "Ekran paylaş"; }
    });

    RTC.on("ended", (c) => {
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
      try { await RTC.accept(); } catch (err) { toast(err.message, "err"); hideUI(); }
    };
    const e3 = $("#callReject"); if (e3) e3.onclick = () => { RTC.end(); hideUI(); };
    const e4 = $("#callMute"); if (e4) e4.onclick = (ev) => {
      const off = RTC.toggleMute();
      ev.currentTarget.classList.toggle("off", off);
      ev.currentTarget.textContent = off ? "🔇" : "🎙";
    };
    const e5 = $("#callCam"); if (e5) e5.onclick = (ev) => {
      const off = RTC.toggleCam();
      ev.currentTarget.classList.toggle("off", off);
    };
    const e6 = $("#callScreen"); if (e6) e6.onclick = () => {
      RTC.shareScreen().catch((err) => toast(err.message, "err"));
    };
  }

  async function startCall(video) {
    if (!App.S.active) return;
    const chat = Store.chats.find((c) => c.id === App.S.active);
    if (!chat || chat.type !== "dm") return toast("Arama sadece kişilerle yapılır", "err");
    const peer = chat.others[0];
    showUI({ peer: peer.user, nick: peer.nick, media: video ? "video" : "audio", incoming: false }, false);
    try {
      await RTC.startCall(peer.user, video);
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
    $("#localVideo").style.display = c.media === "video" ? "" : "none";
    $("#remoteVideo").style.display = c.media === "video" ? "" : "none";
    lastRemoteStream = null;

    const local = RTC.localStream();
    if (local) {
      const lv = $("#localVideo");
      lv.srcObject = local;
      lv.play().catch(() => {});
    }
    // ekran paylaşım düğmesini sıfırla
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
    clearInterval(timer);
    const ov = $("#callOverlay");
    if (ov) ov.hidden = true;
    const rv = $("#remoteVideo"); if (rv) { rv.srcObject = null; rv.style.display = ""; }
    const lv = $("#localVideo"); if (lv) { lv.srcObject = null; lv.style.display = ""; }
    const av = $("#callAvatar"); if (av) av.style.display = "";
    lastRemoteStream = null;
  }

  function onSignal(payload) {
    if (!payload) return;
    if (payload.kind === "offer" && !payload.renegotiate) {
      RTC.handleIncoming(payload);
      if (Store.prefs.soundOn) UI.beep(880, 0.25);
      return;
    }
    if (payload.kind === "reject" || payload.kind === "hangup") {
      try { RTC.handleSignal(payload); } catch (e) {}
      const s = $("#callStatus");
      const ov = $("#callOverlay");
      if (s && ov && !ov.hidden) s.textContent = payload.kind === "reject" ? "Reddedildi" : "Arama bitti";
      setTimeout(hideUI, 1200);
      return;
    }
    try { RTC.handleSignal(payload); } catch (e) {}
  }

  return { bind, startCall, onSignal, hideUI };
})();
