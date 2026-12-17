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
  let baglandi = false;   // bu arama gerçekten bağlandı mı (cevapsız ayrımı için)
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

  /* ---- arama geçmişi paneli ---- */
  function gecmisAc() {
    const eski = document.getElementById("callLogDlg");
    if (eski) eski.remove();
    const arr = logListe();
    const dlg = document.createElement("div");
    dlg.id = "callLogDlg";
    dlg.className = "modal-back show";
    dlg.style.zIndex = "9999";
    const satirlar = arr.length
      ? arr.map((x, i) => {
          const ikon = x.durum === "missed" ? "📵" : x.durum === "in" ? "📥" : "📤";
          const etiket = x.durum === "missed" ? "Cevapsız" : x.durum === "in" ? "Gelen" : "Giden";
          const renk = x.durum === "missed" ? "var(--err)" : "var(--dim)";
          const t = new Date(x.ts);
          const zaman = t.toLocaleDateString("tr-TR") + " " + t.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
          return `<div style="display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid rgba(255,255,255,.05)">
            <span style="font-size:16px">${ikon}</span>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px">${UI.esc(x.nick || x.peer)} <span style="color:${renk};font-size:11px">· ${etiket}</span></div>
              <div style="color:var(--dim);font-size:11px">${zaman} · ${x.media === "video" ? "görüntülü" : "sesli"}</div>
            </div>
            <button class="btn sm ghost" data-ara="${i}">${x.media === "video" ? "🎥 Geri ara" : "📞 Geri ara"}</button>
          </div>`;
        }).join("")
      : '<div style="color:var(--dim);font-size:13px;padding:18px 0">Henüz arama yok.</div>';
    dlg.innerHTML = `<div class="modal" style="max-width:460px">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.07)">
        <h3 style="margin:0;font-size:15px">📋 Arama geçmişi</h3>
        <button class="icon-btn" id="clX" aria-label="Kapat">✕</button>
      </div>
      <div style="padding:6px 16px 16px;max-height:60vh;overflow:auto">${satirlar}</div>
    </div>`;
    document.body.appendChild(dlg);
    const kapat = () => dlg.remove();
    dlg.querySelector("#clX").onclick = kapat;
    dlg.onclick = (ev) => { if (ev.target === dlg) kapat(); };
    dlg.querySelectorAll("[data-ara]").forEach((b) => {
      b.onclick = () => {
        const x = arr[Number(b.dataset.ara)];
        kapat();
        if (x) geriAra(x.peer, x.nick, x.media);
      };
    });
  }

  /* ---- arama kaydı (cevapsız / gelen / giden) ---- */
  // Kalıcı: localStorage'da tutulur, sayfa yenilenince kaybolmaz.
  const LOG_KEY = "hyk_calllog";
  function logOku() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY) || "[]"); } catch (e) { return []; }
  }
  function logYaz(arr) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(arr.slice(0, 100))); } catch (e) {}
    Store.callLog = arr.slice(0, 100);
  }
  // durum: "missed" (cevapsız/gelen-reddedilen), "in" (gelen-cevaplanan), "out" (giden)
  function logEkle(peer, nick, media, durum) {
    if (!peer) return;
    const arr = logOku();
    arr.unshift({ peer, nick: nick || peer, media: media || "audio", durum, ts: Date.now() });
    logYaz(arr);
  }
  function logListe() { return logOku(); }

  /* ---- arama durumu / çift kayıt koruması ---- */
  let aramaSuruyor = false;          // şu an bir arama açık mı (yeni arama engeli)
  const yazilanlar = new Set();      // bu callId için kayıt düştü mü
  function kayitYazildi(id) { return yazilanlar.has(id); }
  function kayitYazildiIsaretle(id) { if (id) yazilanlar.add(id); if (yazilanlar.size > 200) yazilanlar.clear(); }
  function aramaBasladi() { aramaSuruyor = true; }
  function aramaBitti() { aramaSuruyor = false; }

  /* ---- sohbete arama kaydı mesajı düş (cevapsız çağrı vb.) ---- */
  // Sunucuya type:"call" + call:{durum,media} gönderilir; sohbet listesinde ve
  // sohbette görünür, böylece karşı taraf da görür.
  async function sohbeteYaz(peer, media, durum) {
    try {
      const chat = (Store.chats || []).find((c) => c.type === "dm" && c.others && c.others[0] && c.others[0].user === peer);
      if (!chat) return;
      const etiket = durum === "missed" ? "📵 Cevapsız " : durum === "in" ? "📥 Gelen " : "📤 Giden ";
      const tur = media === "video" ? "görüntülü arama" : "sesli arama";
      await API.send(chat.id, { text: etiket + tur, type: "call", call: { durum, media, ts: Date.now() } });
    } catch (e) {}
  }

  /* ---- geri ara ---- */
  async function geriAra(peer, nick, media) {
    if (aramaSuruyor || (typeof RTC !== 'undefined' && RTC.aktifMi && RTC.aktifMi())) return toast("Zaten bir arama var — önce onu kapat", "err");
    aramaBasladi();
    if (!peer) return;
    showUI({ peer, nick: nick || peer, media: media || "audio", incoming: false }, false);
    try { UI.audio(); } catch (e) {}
    try {
      await RTC.startCall(peer, media === "video");
      attachLocal();
      const s = $("#callStatus"); if (s) s.textContent = "Aranıyor…";
    } catch (e) {
      toast(e.message, "err");
      hideUI();
    }
  }

  function bind() {
    const cl = $("#btnCallLog"); if (cl) cl.onclick = gecmisAc;
    const a = $("#btnCallAudio"); if (a) a.onclick = () => startCall(false);
    const v = $("#btnCallVideo"); if (v) v.onclick = () => startCall(true);

    RTC.on("incoming", (c) => showUI(c, true));

    RTC.on("connected", () => {
      baglandi = true;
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
      // Arama bittiyse kaydı düş: bağlanmadıysa cevapsız, bağlandıysa gelen/giden.
      try {
        // Aynı arama için iki kez kayıt düşmesin (ended + reject üst üste gelebiliyor).
        if (c && c.peer && !kayitYazildi(c.callId)) {
          kayitYazildiIsaretle(c.callId);
          const durum = baglandi ? (c.incoming ? "in" : "out") : "missed";
          logEkle(c.peer, c.nick, c.media, durum);
          sohbeteYaz(c.peer, c.media, durum);
        }
      } catch (e) {}
      baglandi = false;
      aramaBitti();
      const s = $("#callStatus");
      if (s && c && c.reason) { s.textContent = c.reason; setTimeout(hideUI, 1800); return; }
      hideUI();
    });
    RTC.on("rejected", (c) => {
      try {
        if (c && c.peer && !kayitYazildi(c.callId)) {
          kayitYazildiIsaretle(c.callId);
          logEkle(c.peer, c.nick, c.media, "missed");
          sohbeteYaz(c.peer, c.media, "missed");
        }
      } catch (e) {}
      baglandi = false;
      aramaBitti();
      const s = $("#callStatus"); if (s) s.textContent = "Reddedildi";
      setTimeout(hideUI, 1200);
    });

    const e1 = $("#callEnd"); if (e1) e1.onclick = () => { UI.stopRing(); RTC.end(); hideUI(); };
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

    // Sayfa kapanırken / yenilenirken aramayı kapat: yoksa karşı tarafta "bağlı" kalıyordu.
    if (!window.__hykUnloadBagli) {
      window.__hykUnloadBagli = true;
      window.addEventListener("pagehide", () => { try { RTC.sessizKapat(); } catch (e) {} });
      window.addEventListener("beforeunload", () => { try { RTC.sessizKapat(); } catch (e) {} });
    }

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
    if (aramaSuruyor || (typeof RTC !== 'undefined' && RTC.aktifMi && RTC.aktifMi())) return toast("Zaten bir arama var — önce onu kapat", "err");
    aramaBasladi();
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
      aramaBitti();
      hideUI();
    }
  }

  function showUI(c, incoming) {
    const ov = $("#callOverlay");
    if (!ov) return;
    aramaSuruyor = true;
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
    aramaBitti();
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

  return { bind, startCall, onSignal, hideUI, attachLocal, logListe, geriAra, logEkle, gecmisAc };
})();
