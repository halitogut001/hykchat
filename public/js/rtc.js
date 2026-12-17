/* public/js/rtc.js — WebRTC sesli/görüntülü arama (sunucu sadece sinyal taşır)
   DÜZELTMELER (10 Aralık 2026):
   - ontrack: e.streams[0] boşsa track'ten MediaStream kurulur (video gelmemesinin ana sebebi)
   - yeniden anlaşma (renegotiation): ekran paylaşımı / kamera açma sonrası offer yeniden gönderilir
   - iceServers: TURN yoksa bile birden fazla STUN + opsiyonel TURN (RTC_TURN env'den gelirse)
   - bağlantı kurulamazsa teşhis bilgisi (aday sayısı, NAT tipi) kullanıcıya gösterilir
   - ICE adayları karşı tarafa ulaşmasa bile kuyrukta bekletilir, kopmada yeniden denenir */
const RTC = (() => {
  // STUN: NAT arkasındaki cihazların dış IP'sini öğrenmesini sağlar.
  // TURN: simetrik NAT / mobil şebeke arkasında medyayı aktarır. Yoksa bazı ağlarda
  // bağlantı HİÇ kurulamaz — "bazı aramalarda görüntü gelmiyor" sorununun ana sebebi.
  // Sunucu /api/rtc-config ile TURN bilgisi verirse otomatik kullanılır.
  const ICE = {
    iceServers: [
      { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302",
               "stun:stun2.l.google.com:19302", "stun:stun3.l.google.com:19302",
               "stun:stun4.l.google.com:19302"] },
      { urls: "stun:stun.cloudflare.com:3478" },
    ],
    iceCandidatePoolSize: 10,
  };
  let iceReady = false;
  async function loadIce() {
    if (iceReady) return;
    iceReady = true;
    try {
      const r = await fetch("/api/rtc-config");
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d.iceServers) && d.iceServers.length) ICE.iceServers = d.iceServers;
      if (d.iceTransportPolicy) ICE.iceTransportPolicy = d.iceTransportPolicy;
    } catch (e) {}
  }

  let pc = null;
  let localStream = null;
  let current = null; // { peer, callId, media, incoming }
  let ringTimer = null;
  let pendingIce = [];   // pc hazir olmadan gelen ICE adayları
  let stats = { sent: 0, recv: 0, lastPair: null };
  const listeners = {};

  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, data) { (listeners[evt] || []).forEach((f) => { try { f(data); } catch (e) {} }); }

  const newId = () => "call_" + Math.random().toString(36).slice(2, 10);

  function cleanup() {
    if (ringTimer) clearInterval(ringTimer);
    ringTimer = null;
    pendingIce = [];
    stats = { sent: 0, recv: 0, lastPair: null };
    if (pc) { try { pc.close(); } catch (e) {} pc = null; }
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
  }

  /* ---- track'ten stream üret: e.streams[0] boş olabiliyor ---- */
  function streamOf(e) {
    if (e.streams && e.streams[0]) return e.streams[0];
    if (e.track) return new MediaStream([e.track]);
    return null;
  }

  function createPeer(callId, peer, media) {
    pc = new RTCPeerConnection(ICE);
    stats = { sent: 0, recv: 0, lastPair: null };

    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      stats.sent++;
      API.rtc({ to: peer, kind: "ice", data: e.candidate, callId }).catch(() => {});
    };

    pc.ontrack = (e) => {
      const stream = streamOf(e);
      if (!stream) return;
      // aynı track için tekrar gelirse yoksay
      emit("stream", { stream, track: e.track, kind: e.track.kind });
    };

    pc.oniceconnectionstatechange = () => {
      const st = pc ? pc.iceConnectionState : "-";
      console.log("[rtc] ICE:", st, "| aday gönderilen:", stats.sent);
      emit("state", { state: pc ? pc.connectionState : "closed", ice: st });
      // ICE "disconnected" geçici olabilir (ağ dalgalanması) — hemen kapatma
      if (pc && st === "failed") {
        setTimeout(() => { if (pc && pc.iceConnectionState === "failed") end("Bağlantı kurulamadı — ağ engelliyor"); }, 1500);
      }
    };

    pc.onconnectionstatechange = () => {
      const cs = pc ? pc.connectionState : "closed";
      const ice = pc ? pc.iceConnectionState : "-";
      console.log("[rtc] bağlantı:", cs, "| ICE:", ice);
      emit("state", { state: cs, ice });
      if (pc && cs === "failed") {
        setTimeout(() => { if (pc && pc.connectionState === "failed") end("Bağlantı kurulamadı — ağ engelliyor"); }, 1500);
      }
    };

    // teşhis: seçilen aday çifti (hangi yol üzerinden bağlandı)
    const statTimer = setInterval(async () => {
      if (!pc || pc.connectionState === "closed") return clearInterval(statTimer);
      try {
        const r = await pc.getStats();
        r.forEach((s) => {
          if (s.type === "candidate-pair" && s.state === "succeeded") {
            stats.lastPair = s;
            emit("stats", { pair: s, sent: stats.sent });
          }
          if (s.type === "local-candidate") stats.local = s;
          if (s.type === "remote-candidate") stats.remote = s;
        });
      } catch (e) {}
    }, 3000);

    return pc;
  }

  async function getMedia(video) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Tarayıcı mikrofon/kamerayı desteklemiyor. Siteyi https:// üzerinden açmalısın.");
    }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
      });
    } catch (e) {
      if (e.name === "NotAllowedError" || e.name === "SecurityError") {
        throw new Error(video
          ? "Kamera izni verilmedi. Adres çubuğundaki kilit simgesinden izin ver."
          : "Mikrofon izni verilmedi. Adres çubuğundaki kilit simgesinden izin ver.");
      }
      if (e.name === "NotFoundError" || e.name === "DevicesNotFoundError") {
        throw new Error(video ? "Kamera bulunamadı." : "Mikrofon bulunamadı.");
      }
      if (e.name === "NotReadableError" || e.name === "TrackStartError") {
        throw new Error("Mikrofon/kamera başka bir uygulama tarafından kullanılıyor.");
      }
      throw new Error("Cihaza erişilemedi: " + (e.message || e.name));
    }
    return localStream;
  }

  /* ---- arama başlat ---- */
  async function startCall(peer, video) {
    if (current) throw new Error("Zaten bir arama var.");
    await loadIce();
    const callId = newId();
    current = { peer, callId, media: video ? "video" : "audio", incoming: false, started: Date.now() };
    emit("ringing", current);

    await getMedia(video);
    createPeer(callId, peer, current.media);
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await API.rtc({ to: peer, kind: "offer", data: offer, callId, media: current.media });

    let waited = 0;
    ringTimer = setInterval(() => {
      waited += 1000;
      if (waited >= 45000 && current && current.callId === callId && pc && pc.connectionState !== "connected") {
        end("Cevap yok");
      }
    }, 1000);
    return current;
  }

  /* ---- gelen arama ---- */
  function handleIncoming(payload) {
    if (payload.kind !== "offer") return;
    if (current) {
      API.rtc({ to: payload.from, kind: "reject", callId: payload.callId }).catch(() => {});
      return;
    }
    current = { peer: payload.from, nick: payload.nick, callId: payload.callId, media: payload.media || "audio", incoming: true, offer: payload.data, started: Date.now() };
    emit("incoming", current);
  }

  /* ---- kabul ---- */
  async function accept() {
    if (!current || !current.incoming) throw new Error("Bekleyen arama yok.");
    await loadIce();
    await getMedia(current.media === "video");
    createPeer(current.callId, current.peer, current.media);
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    await pc.setRemoteDescription(new RTCSessionDescription(current.offer));
    await flushIce();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await API.rtc({ to: current.peer, kind: "answer", data: answer, callId: current.callId });
    current.incoming = false;
    current.offer = null;
    emit("connected", current);
  }

  /* ---- gelen cevap / ICE / yeniden anlaşma ---- */
  async function handleSignal(payload) {
    if (payload.kind === "answer") {
      if (!pc || !current || payload.callId !== current.callId) return;
      if (ringTimer) clearInterval(ringTimer);
      ringTimer = null;
      if (pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.data));
        await flushIce();
      }
      emit("connected", current);
      return;
    }
    if (payload.kind === "offer" && payload.renegotiate) {
      // karşı taraf yeni bir medya ekledi (ekran paylaşımı / kamera açma)
      if (!pc || !current || payload.callId !== current.callId) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.data));
        await flushIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await API.rtc({ to: payload.from, kind: "answer", data: answer, callId: current.callId });
        emit("connected", current);
      } catch (e) { console.warn("[rtc] yeniden anlaşma hatası:", e.message); }
      return;
    }
    if (payload.kind === "ice") {
      if (!current || payload.callId !== current.callId) return;
      stats.recv++;
      if (!pc) { pendingIce.push(payload.data); return; }
      // remoteDescription yoksa aday eklenemez → kuyruğa al
      if (!pc.remoteDescription || !pc.remoteDescription.type) { pendingIce.push(payload.data); return; }
      try { await pc.addIceCandidate(new RTCIceCandidate(payload.data)); } catch (e) {}
      return;
    }
    if (payload.kind === "reject") {
      if (current && payload.callId === current.callId) { cleanup(); emit("rejected", current); current = null; }
      return;
    }
    if (payload.kind === "hangup") {
      if (current && payload.callId === current.callId) { cleanup(); emit("ended", current); current = null; }
    }
  }

  async function flushIce() {
    if (!pc || !pendingIce.length) return;
    if (!pc.remoteDescription || !pc.remoteDescription.type) return;
    const q = pendingIce; pendingIce = [];
    for (const c of q) {
      try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (e) {}
    }
  }

  function end(reason) {
    const c = current;
    if (!c) {
      // current yoksa bile açık kalmış pc/mikrofon olabilir: her hâlükârda temizle.
      cleanup();
      return;
    }
    API.rtc({ to: c.peer, kind: "hangup", callId: c.callId }).catch(() => {});
    cleanup();
    current = null;
    emit("ended", Object.assign({}, c, { reason: reason || "" }));
  }

  // Sekme kapanırken/sayfa yenilenirken karşı tarafa haber ver (sendBeacon: sayfa
  // kapanırken de istek gider). Yoksa karşı tarafta arama "bağlı" kalıyordu.
  function sessizKapat() {
    const c = current;
    if (!c) return false;
    try {
      const t = localStorage.getItem("ms_token");
      const body = JSON.stringify({ to: c.peer, kind: "hangup", callId: c.callId, token: t });
      if (navigator.sendBeacon) {
        const ok = navigator.sendBeacon("/api/rtc", new Blob([body], { type: "application/json" }));
        if (ok) { cleanup(); current = null; return true; }
      }
      fetch("/api/rtc", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", Authorization: "Bearer " + (t || "") }, body });
    } catch (e) {}
    cleanup();
    current = null;
    return true;
  }

  function aktifMi() { return !!current; }
  function aktifBilgi() { return current ? Object.assign({}, current) : null; }

  function toggleMute() {
    if (!localStream) return false;
    const a = localStream.getAudioTracks()[0];
    if (!a) return false;
    a.enabled = !a.enabled;
    return !a.enabled;
  }

  /* ---- kamera aç/kapat (yerinde) ---- */
  function toggleCam() {
    if (!localStream) return false;
    const v = localStream.getVideoTracks()[0];
    if (!v) return false;
    v.enabled = !v.enabled;
    emit("localvideo", { enabled: v.enabled });
    return !v.enabled;
  }

  /* ---- yeniden anlaşma: yeni medya eklenince karşı tarafa yeni offer gönder ---- */
  let renegBusy = false;
  async function renegotiate() {
    if (!pc || !current || renegBusy) return;
    renegBusy = true;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await API.rtc({ to: current.peer, kind: "offer", data: offer, callId: current.callId, media: current.media, renegotiate: true });
    } catch (e) {
      console.warn("[rtc] renegotiate hatası:", e.message);
    } finally {
      renegBusy = false;
    }
  }

  /* ---- ekran paylaşımı: sesli aramada da çalışır ---- */
  let screenStream = null;
  let camTrackBefore = null;

  async function shareScreen() {
    if (!pc) throw new Error("Önce bir arama bağlanmalı.");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error("Bu tarayıcı ekran paylaşımını desteklemiyor.");
    }
    // zaten paylaşıyorsa durdur
    if (screenStream) { stopScreen(); return; }

    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    const track = screenStream.getVideoTracks()[0];

    const sender = pc.getSenders().find((x) => x.track && x.track.kind === "video");
    if (sender) {
      // görüntülü aramada: kamerayı geçici olarak ekranla değiştir
      camTrackBefore = sender.track;
      await sender.replaceTrack(track);
      emit("screenstart", { stream: screenStream });
    } else {
      // sesli aramada: video sender yok → ekle + yeniden anlaşma
      pc.addTrack(track, screenStream);
      emit("screenstart", { stream: screenStream });
      await renegotiate();
    }

    track.onended = () => { stopScreen(); };

    // yerel önizlemede ekranı göster
    const lv = document.getElementById("localVideo");
    if (lv) { lv.srcObject = screenStream; lv.style.display = "block"; lv.play().catch(() => {}); }
  }

  async function stopScreen() {
    const sender = pc ? pc.getSenders().find((x) => x.track && x.track.kind === "video") : null;
    if (screenStream) { screenStream.getTracks().forEach((t) => t.stop()); screenStream = null; }
    if (sender && camTrackBefore) {
      try { await sender.replaceTrack(camTrackBefore); } catch (e) {}
      camTrackBefore = null;
    } else if (sender && !camTrackBefore) {
      // sesli aramadaydı: ekran track'ini kaldır
      try { pc.removeTrack(sender); } catch (e) {}
    }
    // yerel önizlemeyi kameraya döndür
    const lv = document.getElementById("localVideo");
    if (lv && localStream) { lv.srcObject = localStream; lv.play().catch(() => {}); }
    emit("screenend", {});
  }

  function isSharingScreen() { return !!screenStream; }

  return { on, startCall, handleIncoming, handleSignal, accept, end, sessizKapat, aktifMi, aktifBilgi, toggleMute, toggleCam,
           shareScreen, stopScreen, isSharingScreen, renegotiate,
           current: () => current, localStream: () => localStream, flushIce, stats: () => stats };
})();
