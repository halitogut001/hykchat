/* public/js/rtc.js — WebRTC sesli/görüntülü arama (ücretsiz, sunucu sadece sinyal taşır) */
const RTC = (() => {
  // STUN sunucuları: NAT arkasındaki cihazların birbirini bulmasını sağlar.
  // TURN sunucusu YOK — simetrik NAT / mobil şebeke arkasında bağlantı kurulamayabilir.
  const ICE = {
    iceServers: [
      { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
    ],
    iceCandidatePoolSize: 10,
  };

  let pc = null;
  let localStream = null;
  let current = null; // { peer, callId, media, incoming }
  let ringTimer = null;
  let pendingIce = [];   // pc hazir olmadan gelen ICE adayları
  const listeners = {};

  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, data) { (listeners[evt] || []).forEach((f) => { try { f(data); } catch (e) {} }); }

  const newId = () => "call_" + Math.random().toString(36).slice(2, 10);

  function cleanup() {
    if (ringTimer) clearInterval(ringTimer);
    ringTimer = null;
    pendingIce = [];
    if (pc) { try { pc.close(); } catch (e) {} pc = null; }
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
  }

  function createPeer(callId, peer, media) {
    pc = new RTCPeerConnection(ICE);
    pc.onicecandidate = (e) => {
      if (e.candidate) API.rtc({ to: peer, kind: "ice", data: e.candidate, callId }).catch(() => {});
    };
    pc.ontrack = (e) => {
      emit("stream", { stream: e.streams[0] });
    };
    pc.oniceconnectionstatechange = () => {
      console.log("[rtc] ICE:", pc ? pc.iceConnectionState : "-");
    };
    pc.onconnectionstatechange = () => {
      emit("state", { state: pc ? pc.connectionState : "closed", ice: pc ? pc.iceConnectionState : "-" });
      console.log("[rtc] bağlantı:", pc ? pc.connectionState : "-", "| ICE:", pc ? pc.iceConnectionState : "-");
      if (pc && (pc.connectionState === "failed" || pc.connectionState === "disconnected")) {
        setTimeout(() => { if (pc && pc.connectionState !== "connected") end("Bağlantı koptu"); }, 4000);
      }
    };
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
      // anlaşılır hata mesajları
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
    const callId = newId();
    current = { peer, callId, media: video ? "video" : "audio", incoming: false, started: Date.now() };
    emit("ringing", current);

    await getMedia(video);
    createPeer(callId, peer, current.media);
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await API.rtc({ to: peer, kind: "offer", data: offer, callId, media: current.media });

    // 45 sn cevapsızsa kapat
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

  /* ---- gelen cevap / ICE ---- */
  async function handleSignal(payload) {
    if (payload.kind === "answer") {
      if (!pc || !current || payload.callId !== current.callId) return;
      if (ringTimer) clearInterval(ringTimer);
      ringTimer = null;
      await pc.setRemoteDescription(new RTCSessionDescription(payload.data));
      await flushIce();
      emit("connected", current);
      return;
    }
    if (payload.kind === "ice") {
      if (!current || payload.callId !== current.callId) return;
      // pc henüz kurulmadıysa (arama ekranı açılmadan ICE gelmiş olabilir) kuyruğa al
      if (!pc) { pendingIce.push(payload.data); return; }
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
    const q = pendingIce; pendingIce = [];
    for (const c of q) {
      try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (e) {}
    }
  }

  function end(reason) {
    const c = current;
    if (!c) return;
    API.rtc({ to: c.peer, kind: "hangup", callId: c.callId }).catch(() => {});
    cleanup();
    current = null;
    emit("ended", Object.assign({}, c, { reason: reason || "" }));
  }

  function toggleMute() {
    if (!localStream) return false;
    const a = localStream.getAudioTracks()[0];
    if (!a) return false;
    a.enabled = !a.enabled;
    return !a.enabled; // true = susturuldu
  }

  function toggleCam() {
    if (!localStream) return false;
    const v = localStream.getVideoTracks()[0];
    if (!v) return false;
    v.enabled = !v.enabled;
    return !v.enabled; // true = kamera kapalı
  }

  async function shareScreen() {
    if (!pc) return;
    const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const track = s.getVideoTracks()[0];
    const sender = pc.getSenders().find((x) => x.track && x.track.kind === "video");
    if (sender) await sender.replaceTrack(track);
    else pc.addTrack(track, s);
    track.onended = () => { emit("screenend", {}); };
  }

  return { on, startCall, handleIncoming, handleSignal, accept, end, toggleMute, toggleCam, shareScreen, current: () => current, localStream: () => localStream, flushIce };
})();
