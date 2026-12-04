/* public/js/composer.js — yazma alanı, dosya, ses kaydı, konum, anket */
const Composer = (() => {
  const { $, el, toast, modal, prompt } = UI;

  function autoGrow() {
    const ta = $("#msgInput");
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 150) + "px";
  }

  function bind() {
    const ta = $("#msgInput");
    if (!ta) return;

    ta.addEventListener("input", () => {
      autoGrow();
      sendTyping();
      saveDraft();
    });

    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && Store.prefs.enterToSend) {
        e.preventDefault();
        send();
      }
    });

    $("#btnSend").onclick = () => send();

    $("#replyCancel").onclick = () => { App.S.replyTo = null; $("#replyBar").hidden = true; };
    $("#editCancel").onclick = () => {
      App.S.editing = null;
      $("#editBar").hidden = true;
      $("#msgInput").value = Store.drafts[App.S.active] || "";
      autoGrow();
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

  async function send() {
    const id = App.S.active;
    if (!id) return;
    const text = $("#msgInput").value.trim();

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
    App.S.attached = null;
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
      await send();
    } catch (e) { toast(e.message, "err"); }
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

  return { bind, send, handleFile, shareLocation, pollDialog, autoGrow, wrap, toggleRec, stopRec };
})();
