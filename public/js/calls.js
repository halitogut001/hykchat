/* public/js/calls.js — arama arayüzü (WebRTC) */
const Calls = (() => {
  const { $, toast } = UI;
  let timer = null, start = 0;

  function bind() {
    const a = $("#btnCallAudio"); if (a) a.onclick = () => startCall(false);
    const v = $("#btnCallVideo"); if (v) v.onclick = () => startCall(true);

    RTC.on("incoming", (c) => showUI(c, true));
    RTC.on("connected", () => {
      const s = $("#callStatus"); if (s) s.textContent = "Bağlandı";
      const inc = $("#callIncoming"); if (inc) inc.hidden = true;
      startTimer();
    });
    RTC.on("stream", ({ stream }) => {
      const rv = $("#remoteVideo");
      if (!rv) return;
      rv.srcObject = stream;
      rv.play().catch(() => {});
      rv.style.display = "block";
    });
    RTC.on("state", ({ state, ice }) => {
      const s = $("#callStatus");
      if (!s) return;
      if (state === "failed") s.textContent = "Bağlantı kurulamadı — ağ engelliyor olabilir";
      else if (state === "connected") s.textContent = "Bağlandı";
      else if (state === "connecting" && ice === "checking") s.textContent = "Bağlanıyor…";
    });
    RTC.on("ended", (c) => {
      const s = $("#callStatus");
      if (s && c && c.reason) { s.textContent = c.reason; setTimeout(hideUI, 1400); return; }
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
    const e6 = $("#callScreen"); if (e6) e6.onclick = () => RTC.shareScreen().catch((err) => toast(err.message, "err"));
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
    $("#callStatus").textContent = incoming
      ? "Gelen " + (c.media === "video" ? "görüntülü" : "sesli") + " arama…"
      : "Aranıyor…";
    $("#callIncoming").hidden = !incoming;
    $("#callTimer").textContent = "";
    $("#localVideo").style.display = c.media === "video" ? "" : "none";
    $("#remoteVideo").style.display = c.media === "video" ? "" : "none";

    const local = RTC.localStream();
    if (local) {
      const lv = $("#localVideo");
      lv.srcObject = local;
      lv.play().catch(() => {});
    }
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
    const rv = $("#remoteVideo"); if (rv) rv.srcObject = null;
    const lv = $("#localVideo"); if (lv) lv.srcObject = null;
  }

  function onSignal(payload) {
    if (!payload) return;
    if (payload.kind === "offer") {
      RTC.handleIncoming(payload);
      if (Store.prefs.soundOn) UI.beep(880, 0.25);
      return;
    }
    if (payload.kind === "reject" || payload.kind === "hangup") {
      try { RTC.handleSignal(payload); } catch (e) {}
      const s = $("#callStatus");
      if (s && !$("#callOverlay").hidden) s.textContent = payload.kind === "reject" ? "Reddedildi" : "Arama bitti";
      setTimeout(hideUI, 1200);
      return;
    }
    try { RTC.handleSignal(payload); } catch (e) {}
  }

  return { bind, startCall, onSignal, hideUI };
})();
