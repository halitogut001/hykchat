/* public/js/app.js — arayüzün beyni (bölüm 1: durum, başlat, sohbet listesi) */

/* ---- Uygulama (PWA) altyapısı: service worker + push aboneliği ----
   Web, Windows (kurulu uygulama) ve Android (kurulu uygulama) AYNI kodu kullanır.
   Tarayıcı desteklemiyorsa sessizce atlanır; mevcut akış bozulmaz. */
const PWA = (() => {
  let kayit = null;

  async function kaydet() {
    if (!("serviceWorker" in navigator)) return null;
    try {
      kayit = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      return kayit;
    } catch (e) { return null; }
  }

  /* VAPID anahtarını base64url -> Uint8Array */
  function anahtarCevir(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const s = (b64 + pad).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(s);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function destekliMi() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }

  /* Kullanıcı izin verdiyse push aboneliğini sunucuya yaz */
  async function aboneOl(sessizce) {
    if (!destekliMi()) return { ok: false, sebep: "desteklenmiyor" };
    try {
      const izin = Notification.permission === "granted"
        ? "granted"
        : (sessizce ? Notification.permission : await Notification.requestPermission());
      if (izin !== "granted") return { ok: false, sebep: "izin-yok" };

      const k = await API.pushKey();
      if (!k || !k.key) return { ok: false, sebep: "sunucu-anahtari-yok" };

      const reg = kayit || await kaydet();
      if (!reg) return { ok: false, sebep: "sw-yok" };
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: anahtarCevir(k.key)
        });
      }
      await API.pushSubscribe(sub.toJSON());
      return { ok: true };
    } catch (e) {
      return { ok: false, sebep: String(e && e.message || e) };
    }
  }

  async function abonelikSil() {
    try {
      const reg = kayit || await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await API.pushUnsubscribe(sub.endpoint); await sub.unsubscribe(); }
      return true;
    } catch (e) { return false; }
  }

  /* Uygulama simgesinde okunmamış sayısı (Badging API — Windows/Android) */
  function rozet(n) {
    try {
      if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n);
      else if (navigator.clearAppBadge) navigator.clearAppBadge();
    } catch (e) {}
    try { if (n > 0 && navigator.setClientBadge) navigator.setClientBadge(n); } catch (e) {}
  }

  /* SW'den gelen "bildirime tıklandı" mesajı */
  function dinle(openChat, startCall) {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.addEventListener("message", (e) => {
      const d = e.data && e.data.data;
      if (!d) return;
      if (d.kind === "call" && typeof startCall === "function") startCall(d);
      else if (d.chat && typeof openChat === "function") openChat(d.chat);
    });
  }

  return { kaydet, aboneOl, abonelikSil, rozet, dinle, destekliMi };
})();

const App = (() => {
  const { $, el, esc, toast, modal, confirm, prompt, copy } = UI;

  const S = {
    personQuery: "", // "Kişi ara" penceresindeki metin (yalnız kişi listesini süzer)
    active: null,
    replyTo: null,
    editing: null,
    attached: null,
    typingSent: false,
    typingTimer: null,
    draftTimer: null,
    listTab: "all",
    chatSearch: "",
    unread: 0,
    recording: false,
    callTimer: null,
    callStart: 0,
    panel: null,
  };

  /* ---------- BAŞLAT ---------- */
  async function boot() {
    Prefs.load();

    if (!API.getToken()) return (location.href = "/login.html");

    try {
      const { user } = await API.me();
      Store.me = user;
      // Karakter sınırı Store.me'ye bağlı: profil geldikten sonra yeniden uygula.
      try { if (window.Composer && Composer.sinirUygula) Composer.sinirUygula(); } catch (e) {}
    } catch (e) {
      // banlanmış hesap: sessizce login'e atma, sebebi göster
      if (e && e.status === 403) {
        API.setToken(null);
        try { sessionStorage.setItem("hyk_banned", JSON.stringify((e.data && e.data.ban) || {})); } catch (e2) {}
        return (location.href = "/login.html?banned=1");
      }
      API.setToken(null);
      return (location.href = "/login.html");
    }

    $("#app").hidden = false;
    const b = $("#boot");
    if (b) { b.classList.add("hide"); setTimeout(() => b.remove(), 400); }

    renderMe();
    // ——— bağlayıcılar ———
    // Not: sohbet listesi satırlarının tıklaması renderChats() içinde kurulur.
    /* Her bağlamayı ayrı dene: biri hata verse bile diğerleri çalışsın.
       Önceden tek bir hata bütün tuşları sessizce ölü bırakıyordu. */
    const bagla = (ad, fn) => {
      try { fn(); }
      catch (e) { console.error("[HYK] bağlama hatası:", ad, e); if (window.UI && UI.toast) UI.toast(ad + " bağlanamadı: " + e.message, "err"); }
    };
    bagla("Panels.bindSearch", () => Panels.bindSearch());
    bagla("Panels.bindChatSearch", () => { if (Panels.bindChatSearch) Panels.bindChatSearch(); });
    bagla("Panels.bindMenu", () => Panels.bindMenu());
    bagla("bindCopyGuard", () => bindCopyGuard());
    bagla("Composer.bind", () => Composer.bind());
    // Mobil: geri tuşu (masaüstünde .back-btn gizli olduğu için görünmez, etkisiz)
    try {
      const gb = $("#btnBack");
      if (gb) gb.onclick = () => { closeChat(); };
    } catch (e) {}
    /* NOT: ⋮ (btnMenu) toggle'ı panels.js bindMenu() içinde zaten bağlı.
       Burada İKİNCİ bir handler bağlanırsa menü açılıp aynı tıkta kapanır — bu yüzden yok. */
    bagla("Panels.bind", () => Panels.bind());
    bagla("Calls.bind", () => Calls.bind());
    console.log("[HYK] bağlamalar tamam — Kişi ara hazır:", typeof window.Panels_AcKisiAra === "function");

    Live.on("message", onMessage);
    Live.on("message:update", onUpdate);
    Live.on("typing", onTyping);
    Live.on("read", onRead);
    Live.on("presence", onPresence);
    Live.on("chat:removed", async (d) => {
      toast("Bir sohbetten çıkarıldın", "err");
      if (d && d.chat && S.active === d.chat) closeChat();
      loadChats();
    });
    Live.on("chat:new", loadChats);
    Live.on("chat:update", loadChats);
    Live.on("mention", onMention);
    Live.on("rtc", Calls.onSignal);   // önceden Calls.onRtc yazıyordu — öyle bir fonksiyon yok
    Live.connect();

    await loadChats();
    /* ---- Uygulama altyapısı: SW kaydı, push, rozet, bildirime tıklama ---- */
    try {
      PWA.kaydet().then(() => {
        PWA.dinle(openChat, (d) => { if (window.Calls && Calls.gelenArama) Calls.gelenArama(d); });
        // Masaüstü bildirimi açıksa push aboneliğini sessizce tazele
        if (Store.prefs.desktopNotif && Notification.permission === "granted") PWA.aboneOl(true);
      });
      PWA.rozet(S.unread || 0);
      /* ≡ menüsündeki indirme bağlantısı: platforma göre .exe / .apk */
      fetch("/api/download/all", { cache: "no-store" }).then((r) => r.json()).then((d) => {
        const a = document.getElementById("menuIndir");
        const ad = document.getElementById("menuIndirAd");
        if (!a) return;
        const mobil = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
        const k = mobil ? d.android : d.windows;
        if (k && k.hazir) {
          a.href = k.url;
          a.setAttribute("download", k.dosya);
          if (ad) ad.textContent = mobil ? "Android uygulamasını indir (.apk)" : "Windows uygulamasını indir (.exe)";
          a.hidden = false;
        }
      }).catch(() => {});
      // URL'den derin bağlantı: ?chat=... (bildirime tıklama, kısayol, Android app link)
      const q = new URLSearchParams(location.search);
      const hedefChat = q.get("chat");
      if (hedefChat) setTimeout(() => openChat(hedefChat), 400);
    } catch (e) {}
    API.drafts().then((d) => { Store.drafts = d.drafts || {}; }).catch(() => {});
    API.stars().then((d) => { Store.starred = d.messages || []; }).catch(() => {});
    setInterval(updateTitle, 3000);
    window.addEventListener("focus", () => { if (S.active) markRead(S.active); });
    window.addEventListener("beforeunload", () => Live.disconnect());
    /* Mobil: geri jesti / geri tuşu → sohbetten çık, sayfadan atma */
    window.addEventListener("popstate", () => {
      if (S._geriTus) { S._geriTus = false; return; }
      if (S.active) closeChat();
    });
  }

  /* ---------- BEN ---------- */
  function renderMe() {
    const me = Store.me;
    $("#myNick").textContent = me.nick;
    const av = $("#myAvatar");
    av.style.background = UI.colorFor(me.user);
    av.innerHTML = "";
    if (me.avatar) { const i = el("img"); i.src = me.avatar; av.appendChild(i); }
    else av.textContent = UI.initials(me.nick);
    const st = { online: "çevrimiçi", away: "uzakta", busy: "meşgul", dnd: "rahatsız etme", invisible: "gizli" };
    $("#myStatus").textContent = st[me.status] || "çevrimiçi";
  }

  /* ---------- SOHBET LİSTESİ ---------- */
  async function loadChats() {
    try {
      const { chats } = await API.chats();
      Store.chats = chats || [];
      renderChats();
      updateTitle();
      if (S.active) {
        const c = Store.chats.find((x) => x.id === S.active);
        if (c) renderHead(c);
        else closeChat();
      }
    } catch (e) { toast(e.message, "err"); }
  }

  /* Arama için normalleştirme: büyük/küçük harf ve Türkçe karakter farkı olmasın.
     "YİĞİT" ≈ "yigit" ≈ "yiğit" hepsi aynı sonucu verir. */
  function norm(x) {
    return String(x || "")
      .toLocaleLowerCase("tr")
      .replace(/ı/g, "i").replace(/İ/g, "i")
      .replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a")
      .replace(/\s+/g, " ")
      .trim();
  }

  function renderChats() {
    const box = $("#chatList");
    if (!box) return;
    box.innerHTML = "";
    let list = Store.chats.slice();
    if (S.listTab === "unread") list = list.filter((c) => c.unread > 0 && !c.archived);
    else if (S.listTab === "groups") list = list.filter((c) => c.type !== "dm" && !c.archived);
    else if (S.listTab === "archived") list = list.filter((c) => c.archived);
    else list = list.filter((c) => !c.archived);

    if (!list.length) {
      const msg = S.listTab === "archived" ? "Arşiv boş" : S.listTab === "unread" ? "Okunmamış yok" : "Henüz sohbet yok";
      box.innerHTML = `<div class="sr-empty">${msg}</div>`;
      return;
    }

    list.forEach((c) => {
      const row = Render.chatRow(c, Store.me.user);
      if (S.active === c.id) row.classList.add("active");
      row.onclick = () => openChat(c.id);
      row.oncontextmenu = (e) => { e.preventDefault(); contextMenu(c, e); };
      box.appendChild(row);
    });
  }

  function contextMenu(c, ev) {
    const back = el("div", "modal-back show");
    back.style.background = "transparent";
    const menu = el("div", "dropdown");
    menu.style.left = Math.min(ev.clientX, window.innerWidth - 240) + "px";
    menu.style.top = Math.min(ev.clientY, window.innerHeight - 270) + "px";
    menu.style.bottom = "auto";
    menu.innerHTML = `
      <button data-a="pin">${c.pinned ? "📌 Sabitlemeyi kaldır" : "📌 Sabitle"}</button>
      <button data-a="mute">${c.muted ? "🔔 Sesi aç" : "🔕 Sessize al"}</button>
      <button data-a="archive">${c.archived ? "📤 Arşivden çıkar" : "🗄 Arşivle"}</button>
      <button data-a="read">✅ Okundu say</button>
      <button data-a="leave" class="danger">${c.type === "dm" ? "🗑 Sohbeti sil" : "🚪 Ayrıl"}</button>`;
    back.appendChild(menu);
    document.body.appendChild(back);
    back.onclick = (e) => { if (e.target === back) back.remove(); };

    menu.onclick = async (e) => {
      const a = e.target.closest("button") && e.target.closest("button").dataset.a;
      if (!a) return;
      back.remove();
      try {
        if (a === "pin") await API.chatPrefs(c.id, { pinned: !c.pinned });
        if (a === "mute") await API.chatPrefs(c.id, { muted: !c.muted });
        if (a === "archive") { await API.chatPrefs(c.id, { archived: !c.archived }); if (S.active === c.id) closeChat(); }
        if (a === "read") await markRead(c.id, true);
        if (a === "leave") {
          const ok = await confirm(c.type === "dm" ? "Bu sohbeti listenden silinsin mi?" : "Sohbetten ayrılmak istiyor musun?", "Evet");
          if (ok) { await API.leaveChat(c.id); if (S.active === c.id) closeChat(); }
        }
        loadChats();
      } catch (err) { toast(err.message, "err"); }
    };
  }

  function updateTitle() {
    S.unread = Store.chats.reduce((a, c) => a + (c.archived || c.muted ? 0 : c.unread || 0), 0);
    const cur = S.active ? (Store.chats.find((c) => c.id === S.active) || {}).name : "";
    document.title = (S.unread ? "(" + S.unread + ") " : "") + (cur ? cur + " — " : "") + "HYK";
    /* Windows görev çubuğu / Android uygulama simgesi rozeti */
    try { PWA.rozet(S.unread); } catch (e) {}
  }

  /* ---------- SOHBET AÇ ---------- */
  async function openChat(id) {
    const chat = Store.chats.find((c) => c.id === id);
    if (!chat) return;

    S.active = id;
    Store.active = id;
    S.replyTo = null;
    S.editing = null;
    if (window.Composer && Composer.clearAttach) Composer.clearAttach();
    $("#replyBar").hidden = true;
    // başka sohbete geçilince seçim modu kapanır
    if (window.Panels && Panels.toggleSelectMode) {
      const sb = document.getElementById("selectBar");
      if (sb && !sb.hidden) Panels.toggleSelectMode(false);
    }
    $("#editBar").hidden = true;
    $("#emptyState").hidden = true;
    $("#chatView").hidden = false;
    $("#app").classList.add("chat-open");
    /* Mobil: sohbeti geçmişe yaz — yandan kaydırma (geri jesti) sayfadan atmasın, sohbeti kapatsın */
    try {
      if (!history.state || !history.state.chat) history.pushState({ chat: id }, "");
    } catch (e) {}
    $("#chatSearchBar").hidden = true;
    $("#chatSearchInput").value = "";
    S.chatSearch = "";

    renderHead(chat);
    renderChats();

    const box = $("#messages");
    box.innerHTML = `<div class="sr-empty" style="padding:30px">Yükleniyor…</div>`;
    try {
      const { messages } = await API.messages(id);
      Store.messages[id] = messages || [];
      renderMessages();
      markRead(id);
    } catch (e) { toast(e.message, "err"); }

    applyCopyLock();
    $("#msgInput").value = Store.drafts[id] || "";
    Composer.autoGrow();
    if (!$("#infoPane").hidden) Panels.openInfo();
    $("#msgInput").focus();
  }

  function closeChat() {
    /* Mobil: geçmişte bizim eklediğimiz durum varsa geri al (sayfa kapanmasın) */
    try {
      if (history.state && history.state.chat) { S._geriTus = true; history.back(); }
    } catch (e) {}
    S.active = null;
    Store.active = null;
    $("#chatView").hidden = true;
    $("#emptyState").hidden = false;
    $("#infoPane").hidden = true;
    $("#app").classList.remove("chat-open");
    renderChats();
    updateTitle();
  }

  function renderHead(chat) {
    const other = chat.others[0] || { user: chat.id, nick: chat.name };
    const av = $("#chatAvatar");
    av.style.width = av.style.height = "38px";
    av.style.fontSize = "14px";
    av.innerHTML = "";
    if (chat.type === "dm") {
      av.style.background = UI.colorFor(other.user);
      if (other.avatar) { const i = el("img"); i.src = other.avatar; av.appendChild(i); }
      else av.textContent = UI.initials(other.nick);
    } else {
      av.style.background = "linear-gradient(135deg,#6c8cff,#a06cff)";
      av.textContent = chat.type === "channel" ? "📢" : UI.initials(chat.name);
    }

    $("#chatName").textContent = chat.name;

    const sub = $("#chatSub");
    if (chat.type === "dm") {
      const on = Store.online[other.user];
      const ls = Store.lastSeen[other.user] || other.lastSeen;
      if (on) { sub.textContent = "çevrimiçi"; sub.className = "chat-head-sub online"; }
      else if (ls) { sub.textContent = "son görülme " + UI.relTime(ls); sub.className = "chat-head-sub"; }
      else { sub.textContent = "çevrimdışı"; sub.className = "chat-head-sub"; }
    } else {
      sub.textContent = chat.memberCount + " üye" + (chat.type === "channel" ? " · kanal" : "");
      sub.className = "chat-head-sub";
    }

    $("#btnCallAudio").style.display = chat.type === "dm" ? "" : "none";
    $("#btnCallVideo").style.display = chat.type === "dm" ? "" : "none";
  }

  /* ---------- MESAJLAR ---------- */
  function renderMessages() {
    const box = $("#messages");
    if (!S.active) return;
    const all = Store.messages[S.active] || [];
    const q = S.chatSearch;
    const list = q ? all.filter((m) => (m.text || "").toLowerCase().includes(q)) : all;
    box.innerHTML = "";

    if (!list.length) {
      box.innerHTML = `<div class="sr-empty" style="padding:40px">${q ? "Eşleşen mesaj yok" : "Henüz mesaj yok. İlk mesajı sen yaz!"}</div>`;
      return;
    }

    let day = "", from = "";
    list.forEach((m) => {
      if (m.deleted) return; // herkesten silinmiş: hiç gösterme
      const d = new Date(m.ts).toDateString();
      if (d !== day) { box.appendChild(el("div", "day-sep", UI.dayLabel(m.ts))); day = d; from = ""; }
      const node = Render.message(m, Store.me, { showAvatar: m.from !== from });
      if (!node) return;
      box.appendChild(node);
      from = m.from;
    });
    bindMsgActions();
    if (!q) scrollBottom(false);
  }

  function scrollBottom(smooth) {
    const box = $("#messages");
    if (!box) return;
    requestAnimationFrame(() => box.scrollTo({ top: box.scrollHeight, behavior: smooth ? "smooth" : "auto" }));
  }

  function appendMsg(m) {
    const box = $("#messages");
    if (!box) return;
    const rows = box.querySelectorAll(".msg-row");
    const lastFrom = rows.length ? rows[rows.length - 1].dataset.from : "";
    const lastTs = rows.length ? parseInt(rows[rows.length - 1].dataset.ts, 10) : 0;
    const day = new Date(m.ts).toDateString();
    if (lastTs && new Date(lastTs).toDateString() !== day) box.appendChild(el("div", "day-sep", UI.dayLabel(m.ts)));
    const node = Render.message(m, Store.me, { showAvatar: m.from !== lastFrom });
    if (!node) return; // silinmiş mesajı ekleme
    box.appendChild(node);
    bindMsgActions();
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 240;
    if (near || m.from === Store.me.user) scrollBottom(true);
    else $("#scrollBottom").hidden = false;
  }

  function bindMsgActions() {
    $("#messages").querySelectorAll(".msg-row").forEach((row) => {
      if (row.dataset.bound) return;
      row.dataset.bound = "1";
      const mid = row.dataset.id;

      row.querySelectorAll(".msg-actions button").forEach((b) => {
        b.onclick = (e) => { e.stopPropagation(); doAction(b.dataset.act, mid); };
      });
      row.querySelectorAll(".reaction").forEach((ch) => {
        ch.onclick = async () => { try { await API.react(mid, ch.dataset.emoji); } catch (e) { toast(e.message, "err"); } };
      });
      const img = row.querySelector(".media-img");
      if (img) img.onclick = () => lightbox(img.src);
      const poll = row.querySelector(".poll");
      if (poll) poll.querySelectorAll(".poll-opt").forEach((o) => {
        o.onclick = async () => { try { await API.vote(mid, parseInt(o.dataset.option, 10)); } catch (e) { toast(e.message, "err"); } };
      });
      row.querySelectorAll(".code-copy").forEach((b) => {
        b.onclick = (e) => { e.stopPropagation(); copy(b.dataset.code); };
      });
      row.ondblclick = () => doAction("reply", mid);
    });
  }

  function findMsg(mid) {
    for (const cid in Store.messages) {
      const m = (Store.messages[cid] || []).find((x) => x.id === mid);
      if (m) return m;
    }
    return null;
  }

  async function doAction(act, mid) {
    const m = findMsg(mid);
    if (!m) return;
    if (act === "reply") {
      S.replyTo = m; S.editing = null;
      $("#editBar").hidden = true;
      $("#replyBar").hidden = false;
      $("#replyNick").textContent = m.nick;
      $("#replyText").textContent = m.text ? m.text.slice(0, 90) : "[medya]";
      $("#msgInput").focus();
    } else if (act === "edit") {
      S.editing = m; S.replyTo = null;
      $("#replyBar").hidden = true;
      $("#editBar").hidden = false;
      $("#editPreview").textContent = (m.text || "").slice(0, 90);
      $("#msgInput").value = m.text || "";
      $("#msgInput").focus(); Composer.autoGrow();
    } else if (act === "delete") {
      deleteDialog(mid);
    }
    else if (act === "copy") {
      if (isCopyLocked()) return copyWarn();
      copy(m.text || "");
    }
    else if (act === "star") {
      try { const r = await API.star(mid); toast(r.starred ? "Yıldızlandı ⭐" : "Kaldırıldı", "ok"); API.stars().then((d) => { Store.starred = d.messages || []; }).catch(() => {}); }
      catch (e) { toast(e.message, "err"); }
    } else if (act === "forward") forwardDlg(m);
    else if (act === "react") reactDlg(mid);
  }

  /* ---------- mesaj silme: herkesten / kendinden ---------- */
  function deleteDialog(mid) {
    modal({
      title: "Mesajı sil",
      body: `<p style="color:var(--dim);font-size:13.5px;line-height:1.65;margin-bottom:4px">
               Nasıl silmek istersin?</p>
             <div class="del-opts">
               <button class="del-opt" data-mode="all">
                 <b>🗑 Herkesten sil</b>
                 <span>Mesaj herkes için kalkar, hiçbir şey görünmez</span>
               </button>
               <button class="del-opt" data-mode="me">
                 <b>🙈 Kendimden sil</b>
                 <span>Yalnızca sen görmezsin, diğerleri görmeye devam eder</span>
               </button>
             </div>`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        box.querySelectorAll("[data-mode]").forEach((b) => {
          b.onclick = async () => {
            const mode = b.dataset.mode;
            close();
            try {
              await API.delMsg(mid, mode);
              if (mode === "me") {
                // kendi listemizden hemen çıkar
                const list = Store.messages[S.active];
                if (list) Store.messages[S.active] = list.filter((x) => x.id !== mid);
                const row = document.querySelector(`.msg-row[data-id="${mid}"]`);
                if (row) row.remove();
              }
            } catch (e) { toast(e.message, "err"); }
          };
        });
      },
    });
  }

  /* ---------- kopyalama koruması ---------- */
  function isCopyLocked() {
    const c = Store.chats.find((x) => x.id === S.active);
    return !!(c && c.copyProtected);
  }

  let copyWarnT = null;
  function copyWarn() {
    let w = document.querySelector(".copy-warn");
    if (!w) { w = el("div", "copy-warn"); document.body.appendChild(w); }
    w.textContent = "🔒 Bu sohbet kopyalamaya karşı korumalı.";
    clearTimeout(copyWarnT);
    copyWarnT = setTimeout(() => w.remove(), 2200);
  }

  function applyCopyLock() {
    const box = $("#messages");
    if (!box) return;
    const locked = isCopyLocked();
    box.classList.toggle("copy-locked", locked);
    document.querySelectorAll(".copy-lock-badge").forEach((b) => b.remove());
    if (locked) {
      const badge = el("span", "copy-lock-badge", "🔒 korumalı");
      const sub = $("#chatSub");
      if (sub && sub.parentElement) sub.parentElement.appendChild(badge);
    }
  }

  function bindCopyGuard() {
    ["copy", "cut", "contextmenu", "dragstart"].forEach((ev) => {
      document.addEventListener(ev, (e) => {
        if (!isCopyLocked()) return;
        if (!e.target.closest || !e.target.closest("#messages")) return;
        // giriş alanları serbest
        if (e.target.closest("input, textarea")) return;
        e.preventDefault();
        if (ev === "copy" || ev === "cut" || ev === "contextmenu") copyWarn();
      }, true);
    });
  }

  function reactDlg(mid) {
    const em = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"];
    modal({
      title: "Tepki ver",
      body: `<div class="emoji-grid" id="qr" style="grid-template-columns:repeat(8,1fr)">${em.map((e) => `<button data-e="${e}" style="font-size:24px">${e}</button>`).join("")}</div>`,
      onMount(box, close) {
        box.querySelectorAll("#qr button").forEach((b) => {
          b.onclick = async () => { close(); try { await API.react(mid, b.dataset.e); } catch (e) { toast(e.message, "err"); } };
        });
      },
    });
  }

  function forwardDlg(m) {
    modal({
      title: "İlet",
      body: `<div class="search-list" id="fwd">${Store.chats.map((c) => `
        <div class="sr-item" data-id="${c.id}">
          <span class="av" style="width:30px;height:30px;font-size:12px;background:${UI.colorFor((c.others[0] || {}).user || c.id)}">${esc(UI.initials(c.name))}</span>
          <div><div>${esc(c.name)}</div><div class="sr-sub">${c.type === "dm" ? "kişi" : c.type === "channel" ? "kanal" : "grup"}</div></div>
        </div>`).join("")}</div>`,
      onMount(box, close) {
        box.querySelectorAll("#fwd .sr-item").forEach((it) => {
          it.onclick = async () => {
            close();
            try { await API.forward(m.id, it.dataset.id); toast("İletildi", "ok"); } catch (e) { toast(e.message, "err"); }
          };
        });
      },
    });
  }

  function lightbox(src) {
    const lb = el("div", "lightbox");
    lb.innerHTML = `<button class="lb-close">✕</button>`;
    const im = el("img"); im.src = src; lb.appendChild(im);
    lb.onclick = (e) => { if (e.target === lb || e.target.classList.contains("lb-close")) lb.remove(); };
    document.body.appendChild(lb);
  }

  async function markRead(chatId, force) {
    if (!chatId) return;
    if (!force && document.hidden) return;
    try {
      await API.read(chatId, Date.now());
      const c = Store.chats.find((x) => x.id === chatId);
      if (c) c.unread = 0;
      renderChats(); updateTitle();
    } catch (e) {}
  }

  /* ---------- CANLI ---------- */
  function onMessage({ chat, message }) {
    if (!Store.messages[chat]) Store.messages[chat] = [];
    if (!Store.messages[chat].some((m) => m.id === message.id)) Store.messages[chat].push(message);

    const c = Store.chats.find((x) => x.id === chat);
    if (c) {
      c.lastMessage = message;
      if (S.active === chat && !document.hidden) c.unread = 0;
      else if (message.from !== Store.me.user) c.unread = (c.unread || 0) + 1;
      Store.chats.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : (b.lastMessage ? b.lastMessage.ts : b.created) - (a.lastMessage ? a.lastMessage.ts : a.created)));
      renderChats(); updateTitle();
    } else loadChats();

    if (S.active === chat) {
      appendMsg(message);
      if (!document.hidden) markRead(chat);
    }

    if (message.from !== Store.me.user && (S.active !== chat || document.hidden)) {
      if (!(c && c.muted)) {
        if (Store.prefs.soundOn) UI.beep(760, 0.13);
        notify(c ? c.name : message.nick, message.text || "Yeni mesaj", message);
      }
    }
    clearTyping(chat, message.from);
  }

  function onUpdate({ chat, message }) {
    const list = Store.messages[chat];
    if (!list) return;
    const i = list.findIndex((m) => m.id === message.id);
    if (i >= 0) list[i] = message;
    if (S.active !== chat) return;
    const row = $('#messages .msg-row[data-id="' + message.id + '"]');
    // herkesten silindiyse satırı tamamen kaldır
    if (message.deleted) {
      if (row) row.remove();
      return;
    }
    const node = Render.message(message, Store.me, { showAvatar: true });
    if (!node) { if (row) row.remove(); return; }
    if (row) { row.replaceWith(node); bindMsgActions(); }
    else renderMessages();
  }

  function onTyping({ chat, user, nick, on }) {
    if (user === Store.me.user) return;
    Store.typing[chat] = Store.typing[chat] || {};
    if (on) Store.typing[chat][user] = { nick, until: Date.now() + 4000 };
    else delete Store.typing[chat][user];
    if (S.active === chat) renderTyping();
  }

  function renderTyping() {
    const box = $("#typingLine");
    if (!box) return;
    const t = Store.typing[S.active] || {};
    const names = Object.keys(t).filter((u) => t[u].until > Date.now()).map((u) => t[u].nick);
    const chat = Store.chats.find((c) => c.id === S.active);
    if (!names.length) {
      box.classList.remove("show"); box.hidden = true;
      if (chat) renderHead(chat);
      return;
    }
    box.hidden = false; box.classList.add("show");
    box.innerHTML = esc(names.join(", ")) + ' yazıyor<span class="typing-dots"><i></i><i></i><i></i></span>';
    if (chat) {
      const sub = $("#chatSub");
      sub.textContent = names.join(", ") + " yazıyor…";
      sub.className = "chat-head-sub typing";
    }
    setTimeout(() => { if (S.active) renderTyping(); }, 1200);
  }

  function clearTyping(chat, user) {
    if (Store.typing[chat]) delete Store.typing[chat][user];
    if (S.active === chat) renderTyping();
  }

  function onRead({ chat, by, upTo }) {
    const list = Store.messages[chat];
    if (!list) return;
    list.forEach((m) => {
      if (m.from === Store.me.user && m.ts <= upTo && !m.readBy.includes(by)) m.readBy.push(by);
    });
    if (S.active !== chat) return;
    list.forEach((m) => {
      if (m.from !== Store.me.user) return;
      const row = $('#messages .msg-row[data-id="' + m.id + '"]');
      if (!row) return;
      const tk = row.querySelector(".ticks");
      if (tk) { tk.classList.add("read"); tk.textContent = "✓✓"; }
    });
  }

  function onPresence({ user, online, lastSeen }) {
    Store.online[user] = online;
    if (lastSeen) Store.lastSeen[user] = lastSeen;
    const c = Store.chats.find((x) => x.id === S.active);
    if (c && c.others.some((o) => o.user === user)) renderHead(c);
    renderChats();
  }

  function onMention({ nick, text }) {
    if (Store.prefs.soundOn) UI.beep(980, 0.16);
    toast("@" + nick + " seni etiketledi: " + text, "ok", 4000);
    notify(nick + " seni etiketledi", text, null);
  }

  function notify(title, body, msg) {
    if (!Store.prefs.desktopNotif) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    if (!document.hidden) return;
    const n = new Notification(title, { body, tag: msg ? msg.id : undefined });
    n.onclick = () => { window.focus(); if (msg) openChat(msg.chat); };
  }

  return { S, boot, loadChats, openChat, closeChat, renderChats, renderHead, renderMe, renderMessages, appendMsg, bindMsgActions, markRead, scrollBottom, lightbox, updateTitle, notify, applyCopyLock, isCopyLocked, copyWarn };
})();
