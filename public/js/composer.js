/* public/js/composer.js — yazma alanı, dosya, ses kaydı, konum, anket */
const Composer = (() => {
  const { $, el, toast, modal, prompt } = UI;

  /* ---- mesaj karakter sınırı (admin muaf) ---- */
  const SINIR = 50;
  // Admin miyim? Store.me.admin her zaman gelmeyebilir (eski oturum/eksik alan);
  // o yüzden bir kez sunucuya da sorulur ve sonuç önbelleğe alınır.
  let _adminCache = null;
  function adminMi() {
    if (_adminCache === true) return true;
    if (Store.me && Store.me.admin === true) return true;
    return false;
  }
  async function adminSor() {
    try {
      const r = await API.get("/api/admin/me");
      _adminCache = !!(r && r.admin === true);
    } catch (e) { _adminCache = false; }
    sinirUygula();
    return _adminCache;
  }
  function limit() { return adminMi() ? 0 : SINIR; }   // 0 = sınırsız
  function kirp(t) {
    const L = limit();
    if (!L) return t;
    return Array.from(t).slice(0, L).join("");
  }
  // Yazma alanına sınır uygula + sayaç göster
  function sinirUygula() {
    const ta = $("#msgInput");
    if (!ta) return;
    const L = limit();
    if (L) ta.setAttribute("maxlength", String(L));
    else ta.removeAttribute("maxlength");
    const n = Array.from(ta.value || "").length;
    let sayac = document.getElementById("msgSayac");
    if (!L) { if (sayac && sayac.parentNode) sayac.parentNode.removeChild(sayac); return; }
    if (!sayac) {
      sayac = document.createElement("span");
      sayac.id = "msgSayac";
      sayac.className = "msg-sayac";
      ta.parentNode.appendChild(sayac);
    }
    sayac.textContent = n + "/" + L;
    sayac.classList.toggle("dolu", n >= L);
    sayac.classList.toggle("yaklas", n >= L - 10 && n < L);
  }

  function autoGrow() {
    const ta = $("#msgInput");
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 150) + "px";
  }

  /* ============ @ ETİKET AÇILIR LİSTESİ ============
     "@" yazınca grup üyeleri çıkar; her harfte daralır.
     Ok tuşları + Enter/Tab ile seç, Escape ile kapat. */
  const Mention = (() => {
    let items = [], sel = 0, start = -1, box = null;

    function esc(t) { return String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

    function candidates() {
      const chat = (Store.chats || []).find((c) => c.id === App.S.active);
      if (!chat) return [];
      const me = (Store.me && Store.me.user) || "";
      const list = [];
      // grup üyeleri
      (chat.members || []).forEach((m) => {
        const u = m.user || m;
        if (u === me) return;
        list.push({ user: u, nick: m.nick || u });
      });
      // DM: karşı taraf
      (chat.others || []).forEach((o) => {
        if (o.user && o.user !== me && !list.some((x) => x.user === o.user)) list.push({ user: o.user, nick: o.nick || o.user });
      });
      return list;
    }

    function ensureBox() {
      if (box && document.body.contains(box)) return box;
      box = document.createElement("div");
      box.id = "mentionBox";
      box.className = "mention-box";
      box.hidden = true;
      document.body.appendChild(box);
      return box;
    }

    function close() {
      if (box) box.hidden = true;
      items = []; start = -1;
    }

    function check() {
      const ta = document.getElementById("msgInput");
      if (!ta || !App.S.active) return close();
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const m = /(^|[\s(])@([^\s@]{0,30})$/.exec(before);
      if (!m) return close();
      // m[2] = "@" işaretinden SONRAKİ harfler. Gerçek "@" konumu:
      start = pos - m[2].length - 1;
      const q = m[2].toLowerCase();
      const all = candidates();
      items = q ? all.filter((u) => (u.nick || "").toLowerCase().includes(q) || (u.user || "").toLowerCase().includes(q))
                : all;
      if (!items.length) { close(); return; }
      sel = 0;
      draw(ta);
      // üyeler sohbette yoksa sunucudan bir kez çek
      if (!all.length) loadMembers(ta);
    }

    let fetching = false;
    async function loadMembers(ta) {
      if (fetching) return;
      fetching = true;
      try {
        const r = await API.chatInfo(App.S.active);
        const list = (r.chat && r.chat.members) || [];
        const me = (Store.me && Store.me.user) || "";
        const chat = (Store.chats || []).find((c) => c.id === App.S.active);
        if (chat) chat.members = list.filter((m) => m.user !== me);
        fetching = false;
        check();
      } catch (e) { fetching = false; }
    }

    function draw(ta) {
      const b = ensureBox();
      b.innerHTML = items.slice(0, 8).map((u, i) => `
        <div class="mb-item${i === sel ? " on" : ""}" data-i="${i}">
          <span class="mb-av">${esc((u.nick || u.user || "?").slice(0, 1).toUpperCase())}</span>
          <span class="mb-nick">${esc(u.nick)}</span>
          <span class="mb-user">@${esc(u.user)}</span>
        </div>`).join("");
      const r = ta.getBoundingClientRect();
      b.hidden = false;
      b.style.left = Math.max(8, r.left) + "px";
      b.style.width = Math.min(320, r.width) + "px";
      b.style.bottom = (window.innerHeight - r.top + 8) + "px";
      b.querySelectorAll(".mb-item").forEach((el) => {
        el.onmousedown = (e) => { e.preventDefault(); sel = +el.dataset.i; pick(); };
        el.onmouseenter = () => { sel = +el.dataset.i; b.querySelectorAll(".mb-item").forEach((x, i) => x.classList.toggle("on", i === sel)); };
      });
    }

    // "Halit Bot" gibi boşluklu görünen adları "halit-bot" gibi tek kelimeye çevir
    function slug(nick, user) {
      const n = String(nick || "").trim();
      if (!n) return user;
      const s = n.toLowerCase()
        .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
        .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
        .replace(/[^\p{L}\p{N}_.\-]+/gu, "-").replace(/^-+|-+$/g, "");
      return s || user;
    }

    // "Halit Bot" gibi isimler etiketlenince kullanici adi olarak gorunur.
    // Ayni isimden birden fazla varsa sona kisa kimlik eki eklenir (Halit-Bot#2).
    function tokenFor(u) {
      const base = u.token || slug(u.nick, u.user);
      const same = items.filter((x) => (x.token || slug(x.nick, x.user)) === base);
      if (same.length < 2) return base;
      const idx = same.findIndex((x) => x.user === u.user) + 1;
      return base + "#" + idx;
    }

    function pick() {
      const ta = document.getElementById("msgInput");
      const u = items[sel];
      if (!ta || !u || start < 0) return close();
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(pos);
      const ins = "@" + tokenFor(u) + " ";
      ta.value = before + ins + after;
      const np = before.length + ins.length;
      ta.setSelectionRange(np, np);
      ta.focus();
      close();
      if (typeof autoGrow === "function") autoGrow();
    }

    function handleKey(e) {
      if (!box || box.hidden || !items.length) return false;
      if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.min(items.length, 8); draw(document.getElementById("msgInput")); return true; }
      if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + Math.min(items.length, 8)) % Math.min(items.length, 8); draw(document.getElementById("msgInput")); return true; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(); return true; }
      if (e.key === "Escape") { e.preventDefault(); close(); return true; }
      return false;
    }

    return { check, close, handleKey };
  })();

  function bind() {
    const ta = $("#msgInput");
    if (!ta) return;

    ta.addEventListener("input", () => {
      const L = limit();
      if (L) {
        const arr = Array.from(ta.value);
        if (arr.length > L) {
          // Fazlasını kes (yapıştırma / uzun yazma) — imleci sona al
          ta.value = arr.slice(0, L).join("");
        }
      }
      autoGrow();
      sinirUygula();
      sendTyping();
      saveDraft();
      Mention.check();
    });

    // yapıştırmada da kes
    ta.addEventListener("paste", () => setTimeout(() => { if (limit()) { const a = Array.from(ta.value); if (a.length > limit()) ta.value = a.slice(0, limit()).join(""); sinirUygula(); } }, 0));

    ta.addEventListener("keydown", (e) => {
      // @ listesi açıkken ok tuşları / Enter / Tab / Escape listeye gider
      if (Mention.handleKey(e)) return;
      if (e.key === "Enter" && !e.shiftKey && Store.prefs.enterToSend) {
        e.preventDefault();
        send();
      }
    });

    ta.addEventListener("blur", () => setTimeout(() => Mention.close(), 150));
    ta.addEventListener("click", () => Mention.check());
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#mentionBox") && e.target.id !== "msgInput") Mention.close();
    });

    sinirUygula();
    adminSor();   // admin miyim? (sınırsız yazabilsin)
    $("#btnSend").onclick = () => send();

    $("#replyCancel").onclick = () => { App.S.replyTo = null; $("#replyBar").hidden = true; };
    $("#editCancel").onclick = () => {
      App.S.editing = null;
      $("#editBar").hidden = true;
      $("#msgInput").value = Store.drafts[App.S.active] || "";
      autoGrow();
      sinirUygula();
    };

    $("#btnFormat").onclick = () => {
      const bar = $("#formatBar");
      bar.hidden = !bar.hidden;
      $("#btnFormat").classList.toggle("active", !bar.hidden);
    };

    $("#formatBar").onmousedown = (e) => {
      // tıklama anında yazma alanı odağı/seçimi kaybolmasın
      if (e.target.closest("button")) e.preventDefault();
    };
    $("#formatBar").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const f = b.dataset.fmt;
      const ta = $("#msgInput");
      if (f === "poll") return pollDialog();
      if (!ta) return;
      if (f === "list") return wrap("\n- ", "");
      if (f === "```") return wrap("\n```\n", "\n```\n");
      // seçim yoksa hiçbir işaret koyma: yıldız/tilde yazılmasın
      if (ta.selectionStart === ta.selectionEnd) {
        toast("Önce biçimlendirmek istediğin yazıyı seç", "err");
        ta.focus();
        return;
      }
      wrap(f, f);
    };

    $("#btnMic").onclick = toggleRec;
    $("#recCancel").onclick = () => { Media.cancelRecording(); endRecUI(); };
    $("#recSend").onclick = stopRec;

    $("#btnLocation").onclick = shareLocation;

    const ac = $("#attachCancel");
    if (ac) ac.onclick = () => clearAttach();

    $("#fileImage").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) handleFile(f); };
    $("#fileVideo").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) handleFile(f); };
    $("#fileAny").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) handleFile(f); };

    const box = $("#messages");
    ["dragenter", "dragover"].forEach((ev) => box.addEventListener(ev, (e) => {
      e.preventDefault(); box.style.outline = "2px dashed var(--accent)"; box.style.outlineOffset = "-6px";
    }));
    ["dragleave", "drop"].forEach((ev) => box.addEventListener(ev, (e) => {
      e.preventDefault(); box.style.outline = ""; box.style.outlineOffset = "";
    }));
    box.addEventListener("drop", (e) => {
      const f = e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    document.addEventListener("paste", (e) => {
      if (!App.S.active) return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type.indexOf("image/") === 0) {
          const f = it.getAsFile();
          if (f) { e.preventDefault(); handleFile(f); }
          break;
        }
      }
    });

    $("#scrollBottom").onclick = () => { App.scrollBottom(true); $("#scrollBottom").hidden = true; };
    $("#messages").addEventListener("scroll", () => {
      const b = $("#messages");
      if (b.scrollHeight - b.scrollTop - b.clientHeight < 120) $("#scrollBottom").hidden = true;
    });
  }

  function wrap(before, after) {
    const ta = $("#msgInput");
    if (!ta) return;
    const s = ta.selectionStart, e = ta.selectionEnd;
    const sel = ta.value.slice(s, e);
    // seçim yoksa yıldız/tilde gibi işaretler yazma — metni bozar
    if (!sel) {
      toast("Önce biçimlendirmek istediğin yazıyı seç", "err");
      ta.focus();
      return;
    }
    ta.value = ta.value.slice(0, s) + before + sel + after + ta.value.slice(e);
    const pos = s + before.length + sel.length;
    ta.setSelectionRange(pos, pos);
    ta.focus();
    autoGrow();
  }

  let typingOn = false, typingT = null, lastTyping = 0;
  function sendTyping() {
    const id = App.S.active;
    if (!id) return;
    const now = Date.now();
    if (!typingOn || now - lastTyping > 3000) {
      typingOn = true;
      lastTyping = now;
      API.typing(id, true).catch(() => {});
    }
    clearTimeout(typingT);
    typingT = setTimeout(() => { typingOn = false; API.typing(id, false).catch(() => {}); }, 2500);
  }

  let draftT = null;
  function saveDraft() {
    const id = App.S.active;
    if (!id) return;
    clearTimeout(draftT);
    draftT = setTimeout(() => {
      const text = $("#msgInput").value;
      Store.drafts[id] = text;
      API.saveDraft(id, text).catch(() => {});
    }, 700);
  }

  /* Gönderirken "@halit-bot" gibi etiketleri gerçek kullanıcı adına çevir.
     Sunucu sadece /@[a-z0-9_]{3,20}/ tanıyor; boşluklu ad etiketi bozuyordu. */
  function normalizeMentions(text) {
    const chat = (Store.chats || []).find((c) => c.id === App.S.active);
    if (!chat || !text.includes("@")) return text;
    const map = {};
    (chat.members || []).forEach((m) => {
      const u = m.user || m;
      if (!u) return;
      map[String(u).toLowerCase()] = u;
      const nk = String(m.nick || "").toLowerCase();
      if (nk) map[nk] = u;
      map[nk.replace(/[^\p{L}\p{N}_.\-]+/gu, "-").replace(/^-+|-+$/g, "")] = u;
      map[nk.replace(/[^\p{L}\p{N}_.\-]+/gu, "").replace(/^-+|-+$/g, "")] = u;
      map[nk.replace(/[^\p{L}\p{N}_.\-]+/gu, "-").replace(/^-+|-+$/g, "")] = u;
      map[nk.replace(/\s+/g, "")] = u;
    });
    (chat.others || []).forEach((o) => {
      if (o.user) { map[String(o.user).toLowerCase()] = o.user; if (o.nick) map[String(o.nick).toLowerCase()] = o.user; }
    });
    return text.replace(/@([^\s@]+)/g, (full, tok) => {
      const raw = tok.replace(/#\d+$/, "");          // "Halit-Bot#2" -> "Halit-Bot"
      const hit = map[tok.toLowerCase()] || map[raw.toLowerCase()];
      return hit ? "@" + hit : full;
    });
  }

  /* ---- spam koruması şeridi + geri sayım ---- */
  let _spamTimer = null;
  function spamBarGoster(kalanSn) {
    const bar = $("#spamBar");
    const sayac = $("#spamSayac");
    if (!bar || !sayac) return;
    let kalan = Math.max(1, Math.floor(kalanSn));
    const yaz = () => {
      const dk = Math.floor(kalan / 60);
      const sn = kalan % 60;
      sayac.textContent = dk > 0 ? dk + ":" + String(sn).padStart(2, "0") : sn + " sn";
    };
    bar.hidden = false;
    yaz();
    if (_spamTimer) clearInterval(_spamTimer);
    _spamTimer = setInterval(() => {
      kalan--;
      if (kalan <= 0) {
        clearInterval(_spamTimer);
        _spamTimer = null;
        bar.hidden = true;
        toast("Spam engeli kalktı, tekrar yazabilirsin", "ok");
        return;
      }
      yaz();
    }, 1000);
  }
  window.spamBarGoster = spamBarGoster;

  async function send() {
    const id = App.S.active;
    if (!id) return;
    const text = kirp(normalizeMentions($("#msgInput").value.trim()));
    if (!adminMi() && Array.from($("#msgInput").value.trim()).length > SINIR) {
      toast("En fazla " + SINIR + " karakter yazabilirsin.", "err");
    }

    if (App.S.editing) {
      if (!text) return;
      try {
        await API.editMsg(App.S.editing.id, text);
        App.S.editing = null;
        $("#editBar").hidden = true;
        $("#msgInput").value = "";
        autoGrow();
      } catch (e) { toast(e.message, "err"); }
      return;
    }

    const att = App.S.attached;
    if (!text && !att) return;

    const payload = { text };
    if (att) { payload.media = { dataUrl: att.dataUrl, name: att.name, mime: att.mime }; payload.type = att.kind; }
    if (App.S.replyTo) {
      const r = App.S.replyTo;
      payload.reply = { id: r.id, nick: r.nick, text: (r.text || "").slice(0, 120), from: r.from };
    }

    $("#msgInput").value = "";
    autoGrow();
    App.S.replyTo = null;
    clearAttach();
    $("#replyBar").hidden = true;
    Store.drafts[id] = "";
    API.saveDraft(id, "").catch(() => {});

    try {
      const { message } = await API.send(id, payload);
      if (!Store.messages[id]) Store.messages[id] = [];
      if (!Store.messages[id].some((m) => m.id === message.id)) {
        Store.messages[id].push(message);
        App.appendMsg(message);
      }
      const c = Store.chats.find((x) => x.id === id);
      if (c) { c.lastMessage = message; App.renderChats(); }
    } catch (e) {
      if (e && e.status === 429 && e.data && e.data.spam) {
        spamBarGoster(e.data.kalanSn || 300);
      }
      toast(e.message, "err");
      $("#msgInput").value = text;
      autoGrow();
    }
  }

  async function handleFile(file) {
    if (!App.S.active) return toast("Önce bir sohbet aç", "err");
    toast("Hazırlanıyor…", "", 1400);
    try {
      const prep = await Media.prepare(file);
      App.S.attached = prep;
      renderAttach();
      const ta = $("#msgInput");
      if (ta) ta.focus();
    } catch (e) { toast(e.message, "err"); }
  }

  /* ---- ek önizleme çubuğu ---- */
  function renderAttach() {
    const bar = $("#attachBar");
    if (!bar) return;
    const a = App.S.attached;
    if (!a) { bar.hidden = true; return; }
    bar.hidden = false;
    const thumb = $("#attachThumb");
    if (thumb) {
      const icon = a.kind === "image" ? "🖼" : a.kind === "video" ? "🎬" : a.kind === "audio" ? "🎵" : "📄";
      thumb.innerHTML = a.kind === "image" && a.dataUrl
        ? '<img src="' + a.dataUrl + '" alt="">'
        : icon;
    }
    const nm = $("#attachName");
    if (nm) nm.textContent = a.name || "Dosya";
  }

  function clearAttach() {
    App.S.attached = null;
    renderAttach();
  }

  /* ---- ses kaydı ---- */
  async function toggleRec() {
    if (App.S.recording) return stopRec();
    try {
      await Media.startRecording((sec) => {
        const el2 = $("#recTime");
        if (el2) el2.textContent = Math.floor(sec / 60) + ":" + String(Math.floor(sec % 60)).padStart(2, "0");
      });
      App.S.recording = true;
      $("#recordingBar").hidden = false;
      $("#btnMic").classList.add("active");
    } catch (e) { toast(e.message, "err"); }
  }

  async function stopRec() {
    if (!App.S.recording) return;
    App.S.recording = false;
    const res = await Media.stopRecording();
    endRecUI();
    if (!res) return toast("Kayıt boş", "err");
    if (res.error) return toast(res.error.message, "err");
    try {
      await API.send(App.S.active, { text: "", type: "audio", media: { dataUrl: res.dataUrl, name: res.name, mime: res.mime } });
    } catch (e) { toast(e.message, "err"); }
  }

  function endRecUI() {
    App.S.recording = false;
    $("#recordingBar").hidden = true;
    $("#btnMic").classList.remove("active");
    const t = $("#recTime");
    if (t) t.textContent = "0:00";
  }

  /* ---- konum ---- */
  async function shareLocation() {
    if (!App.S.active) return toast("Önce bir sohbet aç", "err");
    try {
      toast("Konum alınıyor…", "", 1600);
      const loc = await Media.locate();
      await API.send(App.S.active, { text: "", type: "location", location: loc });
    } catch (e) { toast(e.message, "err"); }
  }

  /* ---- anket ---- */
  function pollDialog() {
    modal({
      title: "Anket oluştur",
      body: `<input class="inp" id="pQ" placeholder="Soru">
        <input class="inp" id="p1" placeholder="Seçenek 1">
        <input class="inp" id="p2" placeholder="Seçenek 2">
        <input class="inp" id="p3" placeholder="Seçenek 3 (isteğe bağlı)">
        <input class="inp" id="p4" placeholder="Seçenek 4 (isteğe bağlı)">`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Oluştur</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        $("[data-yes]", box).onclick = async () => {
          const q = $("#pQ", box).value.trim();
          const opts = ["#p1", "#p2", "#p3", "#p4"].map((s) => $(s, box).value.trim()).filter(Boolean);
          if (!q || opts.length < 2) return toast("Soru ve en az 2 seçenek gerekli", "err");
          close();
          try {
            await API.send(App.S.active, { text: "", type: "poll", poll: { question: q, options: opts.map((t) => ({ text: t, votes: [] })) } });
          } catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  return { bind, send, handleFile, shareLocation, pollDialog, autoGrow, wrap, toggleRec, stopRec, clearAttach, renderAttach, sinirUygula, SINIR };
})();
