/* public/js/panels.js — emoji/GIF/ekle panelleri, arama, menü, sohbet bilgisi, modallar */
const Panels = (() => {
  const { $, el, esc, toast, modal, confirm, prompt, copy } = UI;

  /* ================= PANELLER ================= */
  function bind() {
    const tabs = $("#emojiTabs");
    EmojiData.groups.forEach((g, i) => {
      const b = el("button", "ptab" + (i === 0 ? " active" : ""), g.name);
      b.onclick = () => {
        tabs.querySelectorAll(".ptab").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        emojiGroup(g);
      };
      tabs.appendChild(b);
    });
    emojiGroup(EmojiData.groups[0]);

    $("#btnEmoji").onclick = () => toggle("emojiPanel");
    $("#btnGif").onclick = () => { toggle("gifPanel"); stickers(); };
    $("#btnAttach").onclick = () => toggle("attachPanel");

    document.querySelectorAll("[data-close-panel]").forEach((b) => {
      b.onclick = () => { const n = document.getElementById(b.dataset.closePanel); if (n) n.hidden = true; };
    });

    const grid = document.querySelector(".attach-grid");
    if (grid) grid.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      $("#attachPanel").hidden = true;
      const t = b.dataset.attach;
      if (t === "image") $("#fileImage").click();
      else if (t === "video") $("#fileVideo").click();
      else if (t === "file") $("#fileAny").click();
      else if (t === "location") Composer.shareLocation();
      else if (t === "poll") Composer.pollDialog();
      else if (t === "contact") contactDlg();
    };

    const gt = $("#gifTabs");
    if (gt) gt.onclick = (e) => {
      const b = e.target.closest(".ptab");
      if (!b) return;
      gt.querySelectorAll(".ptab").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      if (b.dataset.gif === "gifs") { $("#gifSearchWrap").hidden = false; gifsHint(); }
      else { $("#gifSearchWrap").hidden = true; stickers(); }
    };

    const gs = $("#gifSearchInput");
    if (gs) gs.oninput = UI.debounce(async (e) => {
      const q = e.target.value.trim();
      const box = $("#gifBody");
      if (q.length < 2) return gifsHint();
      box.innerHTML = `<div class="sr-empty">Aranıyor…</div>`;
      const res = await searchGifs(q);
      const items = (res && res.items) || [];
      if (!items.length) {
        box.innerHTML = `<div class="sr-empty">${esc((res && res.error) || "Sonuç yok")}</div>`;
        return;
      }
      box.innerHTML = `<div class="gif-grid">${items.map((g) => `<img src="${esc(g.preview)}" data-full="${esc(g.full)}" alt="${esc(g.title || "")}" loading="lazy">`).join("")}</div>`;
      box.querySelectorAll(".gif-grid img").forEach((im) => { im.onclick = () => sendGif(im.dataset.full); });
    }, 400);

    document.addEventListener("click", (e) => {
      if (e.target.closest(".panel") || e.target.closest("#btnEmoji") || e.target.closest("#btnGif") || e.target.closest("#btnAttach")) return;
      ["emojiPanel", "gifPanel", "attachPanel"].forEach((p) => { const n = document.getElementById(p); if (n) n.hidden = true; });
    });
  }

  function toggle(id) {
    ["emojiPanel", "gifPanel", "attachPanel"].forEach((p) => {
      const n = document.getElementById(p);
      if (!n) return;
      if (p === id) n.hidden = !n.hidden;
      else n.hidden = true;
    });
  }

  function emojiGroup(g) {
    const box = $("#emojiBody");
    box.innerHTML = `<div class="emoji-grid">${g.list.map((e) => `<button data-e="${e}">${e}</button>`).join("")}</div>`;
    box.querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        const ta = $("#msgInput");
        const s = ta.selectionStart, e = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + b.dataset.e + ta.value.slice(e);
        ta.setSelectionRange(s + b.dataset.e.length, s + b.dataset.e.length);
        ta.focus(); Composer.autoGrow();
      };
    });
  }

  function stickers() {
    const box = $("#gifBody");
    box.innerHTML = StickerData.packs.map((p) => `
      <div style="margin-bottom:10px">
        <div style="font-size:11px;color:var(--dim2);text-transform:uppercase;letter-spacing:.6px;margin:4px 0 6px">${esc(p.name)}</div>
        <div class="sticker-grid">${p.items.map((s) => `<button data-s="${s}">${s}</button>`).join("")}</div>
      </div>`).join("");
    box.querySelectorAll("[data-s]").forEach((b) => {
      b.onclick = () => {
        $("#gifPanel").hidden = true;
        const ta = $("#msgInput");
        ta.value += b.dataset.s;
        ta.focus(); Composer.autoGrow();
      };
    });
  }

  function gifsHint() { $("#gifBody").innerHTML = `<div class="sr-empty">GIF aramak için yaz…</div>`; }

  async function sendGif(url) {
    $("#gifPanel").hidden = true;
    if (!App.S.active) return;
    try { await API.send(App.S.active, { text: "", type: "image", media: { url, name: "gif.gif", kind: "image", size: 0 } }); }
    catch (e) { toast(e.message, "err"); }
  }

  function contactDlg() {
    const users = Store.chats.map((c) => c.others[0]).filter(Boolean);
    if (!users.length) return toast("Kişi yok", "err");
    modal({
      title: "Kişi paylaş",
      body: `<div class="search-list" id="cL">${users.map((u) => `<div class="sr-item" data-n="${esc(u.nick)}" data-u="${esc(u.user)}">${esc(u.nick)} <span class="sr-sub">@${esc(u.user)}</span></div>`).join("")}</div>`,
      onMount(box, close) {
        box.querySelectorAll("#cL .sr-item").forEach((it) => {
          it.onclick = async () => {
            close();
            try { await API.send(App.S.active, { text: "👤 " + it.dataset.n + " (@" + it.dataset.u + ")" }); } catch (e) {}
          };
        });
      },
    });
  }

  /* ================= ARAMA ================= */
  function bindSearch() {
    const inp = $("#searchInput"), box = $("#searchResults");
    if (!inp) return;

    inp.oninput = UI.debounce(async () => {
      const q = inp.value.trim();
      if (q.length < 2) { box.hidden = true; return; }
      try {
        const { users } = await API.search(q);
        if (!users.length) { box.innerHTML = `<div class="sr-empty">Sonuç yok</div>`; box.hidden = false; return; }
        box.innerHTML = users.map((u) => `<div class="sr-item" data-u="${esc(u.user)}">
          <span class="av" style="width:28px;height:28px;font-size:11px;background:${UI.colorFor(u.user)}">${esc(UI.initials(u.nick))}</span>
          <div><div>${esc(u.nick)}</div><div class="sr-sub">@${esc(u.user)}</div></div></div>`).join("");
        box.hidden = false;
        box.querySelectorAll(".sr-item").forEach((it) => {
          it.onclick = async () => {
            box.hidden = true; inp.value = "";
            try {
              const { chat } = await API.openChat(it.dataset.u);
              await App.loadChats();
              App.openChat(chat.id);
            } catch (e) { toast(e.message, "err"); }
          };
        });
      } catch (e) { box.hidden = true; }
    }, 350);

    document.addEventListener("click", (e) => { if (!e.target.closest(".side-search")) box.hidden = true; });

    const cs = $("#btnChatSearch");
    if (cs) cs.onclick = () => {
      const bar = $("#chatSearchBar");
      bar.hidden = !bar.hidden;
      if (!bar.hidden) $("#chatSearchInput").focus();
      else { $("#chatSearchInput").value = ""; App.S.chatSearch = ""; App.renderMessages(); }
    };
    const cc = $("#chatSearchClose");
    if (cc) cc.onclick = () => {
      $("#chatSearchBar").hidden = true;
      $("#chatSearchInput").value = "";
      App.S.chatSearch = "";
      App.renderMessages();
    };
    const ci = $("#chatSearchInput");
    if (ci) ci.oninput = UI.debounce((e) => { App.S.chatSearch = e.target.value.trim().toLowerCase(); App.renderMessages(); }, 250);
  }

  /* ================= MENÜ ================= */
  function bindMenu() {
    const btn = $("#btnMenu");
    if (btn) btn.onclick = (e) => { e.stopPropagation(); const m = $("#mainMenu"); m.hidden = !m.hidden; };
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#mainMenu") && !e.target.closest("#btnMenu")) { const m = $("#mainMenu"); if (m) m.hidden = true; }
    });

    const mm = $("#mainMenu");
    if (mm) mm.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      mm.hidden = true;
      const a = b.dataset.menu;
      if (a === "profile") location.href = "/profile.html";
      else if (a === "settings") location.href = "/settings.html";
      else if (a === "starred") showStarred();
      else if (a === "archived") { App.S.listTab = "archived"; $("#listTabs").querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "archived")); App.renderChats(); }
      else if (a === "accounts") accountsDlg();
      else if (a === "devices") devicesDlg();
      else if (a === "newgroup") newGroupDlg("group");
      else if (a === "logout") logout();
    };

    const bp = $("#btnProfile"); if (bp) bp.onclick = () => location.href = "/profile.html";
    const bs = $("#btnSettings"); if (bs) bs.onclick = () => location.href = "/settings.html";
    const n1 = $("#btnNewChat"); if (n1) n1.onclick = () => { $("#searchModal").hidden = false; $("#newChatSearch").focus(); };
    const n2 = $("#btnNewChat2"); if (n2) n2.onclick = () => { $("#searchModal").hidden = false; $("#newChatSearch").focus(); };
    const n3 = $("#searchModalClose"); if (n3) n3.onclick = () => { $("#searchModal").hidden = true; };
    const sm = $("#searchModal"); if (sm) sm.onclick = (e) => { if (e.target.id === "searchModal") sm.hidden = true; };

    const g1 = $("#btnCreateGroup"); if (g1) g1.onclick = () => { $("#searchModal").hidden = true; newGroupDlg("group"); };
    const g2 = $("#btnCreateChannel"); if (g2) g2.onclick = () => { $("#searchModal").hidden = true; newGroupDlg("channel"); };
    const g3 = $("#btnJoinCode"); if (g3) g3.onclick = () => { $("#searchModal").hidden = true; joinDlg(); };

    const nc = $("#newChatSearch");
    if (nc) nc.oninput = UI.debounce(async () => {
      const q = nc.value.trim();
      const box = $("#newChatResults");
      if (q.length < 2) { box.innerHTML = ""; return; }
      const { users } = await API.search(q);
      const list = users.filter((u) => u.user !== Store.me.user);
      box.innerHTML = list.length
        ? list.map((u) => `<div class="sr-item" data-u="${esc(u.user)}">
            <span class="av" style="width:30px;height:30px;font-size:12px;background:${UI.colorFor(u.user)}">${esc(UI.initials(u.nick))}</span>
            <div><div>${esc(u.nick)}</div><div class="sr-sub">@${esc(u.user)}</div></div></div>`).join("")
        : `<div class="sr-empty">Sonuç yok</div>`;
      box.querySelectorAll(".sr-item").forEach((it) => {
        it.onclick = async () => {
          $("#searchModal").hidden = true; nc.value = "";
          try {
            const { chat } = await API.openChat(it.dataset.u);
            await App.loadChats();
            App.openChat(chat.id);
          } catch (e) { toast(e.message, "err"); }
        };
      });
    }, 350);
  }

  function newGroupDlg(type) {
    modal({
      title: type === "channel" ? "Kanal oluştur" : "Grup oluştur",
      body: `<input class="inp" id="gName" placeholder="${type === "channel" ? "Kanal adı" : "Grup adı"}">
        <input class="inp" id="gMem" placeholder="Üyeler (virgülle): @ali, @veli">
        <input class="inp" id="gPass" placeholder="Oda şifresi (isteğe bağlı)">`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Oluştur</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        $("[data-yes]", box).onclick = async () => {
          const name = $("#gName", box).value.trim();
          const members = $("#gMem", box).value.split(",").map((s) => s.trim().replace("@", "")).filter(Boolean);
          const password = $("#gPass", box).value.trim();
          if (!name) return toast("Ad gerekli", "err");
          try {
            const { chat } = await API.createChat({ type, name, members, password: password || null });
            close();
            await App.loadChats();
            App.openChat(chat.id);
          } catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  function joinDlg() {
    modal({
      title: "Davet koduna katıl",
      body: `<input class="inp" id="jC" placeholder="Davet kodu"><input class="inp" id="jP" placeholder="Oda şifresi (varsa)">`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Katıl</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        $("[data-yes]", box).onclick = async () => {
          try {
            const { chat } = await API.join($("#jC", box).value.trim(), $("#jP", box).value.trim());
            close();
            await App.loadChats();
            App.openChat(chat.id);
          } catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  function accountsDlg() {
    modal({
      title: "Hesap değiştir",
      body: `<div class="sr-item" style="background:var(--panel3);border-radius:9px">
          <span class="av" style="width:30px;height:30px;font-size:12px;background:${UI.colorFor(Store.me.user)}">${esc(UI.initials(Store.me.nick))}</span>
          <div><div>${esc(Store.me.nick)} <span style="color:var(--ok);font-size:11px">● aktif</span></div><div class="sr-sub">@${esc(Store.me.user)}</div></div>
        </div>
        <button class="btn ghost full" id="addAcc">＋ Başka hesap ekle</button>`,
      onMount(box) {
        $("#addAcc", box).onclick = () => { API.setToken(null); location.href = "/login.html"; };
      },
    });
  }

  async function devicesDlg() {
    try {
      const { sessions } = await API.sessions();
      modal({
        title: "Oturum cihazları",
        body: `<div style="display:flex;flex-direction:column;gap:6px">${sessions.map((s) => `
          <div class="sr-item" style="justify-content:space-between">
            <div>
              <div>💻 ${esc(s.device)} ${s.current ? '<span style="color:var(--ok);font-size:11px">● bu cihaz</span>' : ""}</div>
              <div class="sr-sub">${new Date(s.created).toLocaleString("tr-TR")}</div>
            </div>
            ${s.current ? "" : `<button class="btn sm danger" data-rev="${esc(s.id)}">Kapat</button>`}
          </div>`).join("")}</div>`,
        onMount(box) {
          box.querySelectorAll("[data-rev]").forEach((b) => {
            b.onclick = async () => {
              try { await API.revokeSession(b.dataset.rev); const r = b.closest(".sr-item"); if (r) r.remove(); toast("Kapatıldı", "ok"); }
              catch (e) { toast(e.message, "err"); }
            };
          });
        },
      });
    } catch (e) { toast(e.message, "err"); }
  }

  async function logout() {
    if (!(await confirm("Çıkış yapmak istiyor musun?", "Çıkış"))) return;
    try { await API.logout(); } catch (e) {}
    Live.disconnect();
    API.setToken(null);
    location.href = "/login.html";
  }

  /* ================= SOHBET BİLGİSİ ================= */
  async function openInfo() {
    const pane = $("#infoPane");
    if (!pane) return;
    if (!pane.hidden) { pane.hidden = true; return; }
    pane.hidden = false;
    const body = $("#infoBody");
    body.innerHTML = `<div class="sr-empty">Yükleniyor…</div>`;

    try {
      const { chat } = await API.chatInfo(App.S.active);
      const other = chat.others[0] || {};
      let h = "";

      if (chat.type === "dm") {
        h += `<div class="info-hero">
          ${UI.avatar({ user: other.user, nick: other.nick, avatar: other.avatar }, 88).outerHTML}
          <h2>${esc(other.nick)}</h2>
          <div class="handle">@${esc(other.user)}</div>
          <div class="bio">${esc(other.bio || "Biyografi yok")}</div>
        </div>
        <div class="info-sec">
          <div class="info-row"><span class="k">Kullanıcı adı</span><span class="v">@${esc(other.user)}</span></div>
          <div class="info-row"><span class="k">Durum</span><span class="v">${Store.online[other.user] ? "Çevrimiçi" : "Çevrimdışı"}</span></div>
        </div>
        <div class="info-act">
          <button data-i="profile">👤 Profilini aç</button>
          <button data-i="export">⬇ Sohbeti dışa aktar</button>
          <button data-i="gallery">🖼 Medya galerisi</button>
          <button data-i="summary">💡 Sohbeti özetle</button>
          <button data-i="privacy">🔒 Gizlilik / kopyalama koruması</button>
          <button data-i="block" class="danger">🚫 Engelle</button>
          <button data-i="report" class="danger">⚠ Şikayet et</button>
        </div>`;
      } else {
        h += `<div class="info-hero">
          ${UI.avatar({ user: chat.id, nick: chat.name, avatar: chat.photo }, 88).outerHTML}
          <h2>${esc(chat.name)}</h2>
          <div class="handle">${chat.memberCount} üye · ${chat.type === "channel" ? "kanal" : "grup"}</div>
        </div>
        <div class="info-sec"><h4>Üyeler</h4>`;
        (chat.members || []).forEach((m) => {
          h += `<div class="member-row">
            <span class="av" style="width:30px;height:30px;font-size:12px;background:${UI.colorFor(m.user)}">${esc(UI.initials(m.nick))}</span>
            <span class="m-name">${esc(m.nick)}</span>
            ${m.role === "owner" ? '<span class="m-role">kurucu</span>' : m.role === "admin" ? '<span class="m-role">yönetici</span>' : ""}
          </div>`;
        });
        h += `</div><div class="info-act">
          <button data-i="invite">🔗 Davet linki / QR</button>
          <button data-i="rename">✎ Grubu düzenle</button>
          <button data-i="addmember">➕ Üye ekle</button>
          <button data-i="gallery">🖼 Medya galerisi</button>
          <button data-i="export">⬇ Sohbeti dışa aktar</button>
          <button data-i="webhook">🔔 Bot / Webhook</button>
          <button data-i="summary">💡 Sohbeti özetle</button>
          <button data-i="privacy">🔒 Gizlilik / kopyalama koruması</button>
          <button data-i="leave" class="danger">🚪 Ayrıl</button>
        </div>`;
      }
      body.innerHTML = h;
      body.querySelectorAll("[data-i]").forEach((b) => { b.onclick = () => infoAction(b.dataset.i, chat); });
    } catch (e) {
      body.innerHTML = `<div class="sr-empty">${esc(e.message)}</div>`;
    }
  }

  async function infoAction(act, chat) {
    const other = chat.others[0] || {};
    if (act === "profile") return (location.href = "/contact.html?u=" + encodeURIComponent(other.user));
    if (act === "export") return exportDlg(chat);
    if (act === "gallery") return galleryDlg(chat);
    if (act === "block") {
      if (await confirm(other.nick + " engellensin mi?", "Engelle")) {
        try { await API.block(other.user, true); toast("Engellendi", "ok"); } catch (e) { toast(e.message, "err"); }
      }
      return;
    }
    if (act === "report") {
      const reason = await prompt("Şikayet sebebi", "Spam, taciz, uygunsuz içerik…");
      if (reason) { try { await API.report(other.user, reason); toast("Şikayetin alındı", "ok"); } catch (e) { toast(e.message, "err"); } }
      return;
    }
    if (act === "invite") return inviteDlg(chat);
    if (act === "rename") {
      const name = await prompt("Grup adı", chat.name, chat.name);
      if (name) {
        try { await API.post("/api/chats/" + chat.id + "/settings", { name }); toast("Kaydedildi", "ok"); App.loadChats(); }
        catch (e) { toast(e.message, "err"); }
      }
      return;
    }
    if (act === "addmember") return addMemberDlg(chat);
    if (act === "webhook") return webhookDlg(chat);
    if (act === "summary") return summaryDlg(chat);
    if (act === "privacy") return privacyDlg(chat);
    if (act === "leave") {
      if (await confirm("Bu sohbetten ayrılmak istiyor musun?", "Ayrıl")) {
        try { await API.leaveChat(chat.id); App.closeChat(); App.loadChats(); } catch (e) { toast(e.message, "err"); }
      }
    }
  }

  /* ---- sohbet özeti ---- */
  function summaryDlg(chat) {
    modal({
      title: "Sohbeti özetle",
      body: `<div class="field"><label>Kaç cümle?</label>
          <select class="inp" id="sumN"><option value="2">2 cümle</option><option value="3" selected>3 cümle</option><option value="5">5 cümle</option></select></div>
        <div class="summary-meta">Son 120 mesaj yerel olarak özetlenir; dış servise veri gitmez.</div>
        <div id="sumOut" style="margin-top:10px"><div class="sr-empty">Özetleniyor…</div></div>`,
      footer: `<button class="btn ghost" data-no>Kapat</button><button class="btn" data-yes>Yeniden özetle</button>`,
      onMount(body, close) {
        const out = $("#sumOut", body);
        const run = async () => {
          out.innerHTML = `<div class="sr-empty">Özetleniyor…</div>`;
          try {
            const r = await API.summary(chat.id, parseInt($("#sumN", body).value, 10));
            out.innerHTML = `<div class="summary-box">${esc(r.summary)}</div>
              <div class="summary-meta">${r.messages} mesajdan ${r.kept}/${r.sentences} cümle seçildi · ${esc(r.method)}</div>`;
          } catch (e) { out.innerHTML = `<div class="sr-empty">${esc(e.message)}</div>`; }
        };
        $("[data-no]", body).onclick = close;
        $("[data-yes]", body).onclick = run;
        run();
      },
    });
  }

  /* ---- gizlilik / kopyalama koruması + şifreli oda ---- */
  function privacyDlg(chat) {
    const locked = !!chat.copyProtected;
    modal({
      title: "Gizlilik",
      body: `<label class="switch-row"><span>🔒 Kopyalamayı engelle</span><input type="checkbox" id="pLock" ${locked ? "checked" : ""}></label>
        <div class="summary-meta">Açıkken bu sohbette metin seçilemez, kopyalama uyarı verir. (İstemci tarafı önlemdir.)</div>
        <div class="field" style="margin-top:14px"><label>Oda şifresi ${chat.hasPassword ? "(ayarlı)" : "(yok)"}</label>
          <input class="inp" id="pPass" type="password" placeholder="${chat.hasPassword ? "Değiştirmek için yeni şifre" : "Şifre belirle (isteğe bağlı)"}"></div>
        <div class="summary-meta">Şifreli odaya yalnızca şifreyi bilenler davet linkinden katılabilir.</div>`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Kaydet</button>`,
      onMount(body, close) {
        $("[data-no]", body).onclick = close;
        $("[data-yes]", body).onclick = async () => {
          const b = { copyProtected: $("#pLock", body).checked };
          const pw = $("#pPass", body).value;
          if (pw) b.password = pw;
          try {
            await API.chatSettings(chat.id, b);
            close();
            toast("Gizlilik ayarları kaydedildi", "ok");
            await App.loadChats();
            App.applyCopyLock();
          } catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  function inviteDlg(chat) {
    (async () => {
      try {
        const { link } = await API.invite(chat.id);
        const full = location.origin + link;
        const qr = "https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=" + encodeURIComponent(full);
        modal({
          title: "Davet linki",
          body: `<div style="display:flex;flex-direction:column;align-items:center;gap:12px">
              <img src="${qr}" alt="QR" style="width:180px;height:180px;border-radius:10px;background:#fff;padding:6px">
              <input class="inp" value="${esc(full)}" readonly style="font-size:12px">
            </div>`,
          footer: `<button class="btn ghost" data-no>Kapat</button><button class="btn" data-copy>Kopyala</button>`,
          onMount(box, close) {
            $("[data-no]", box).onclick = close;
            $("[data-copy]", box).onclick = () => copy(full);
          },
        });
      } catch (e) { toast(e.message, "err"); }
    })();
  }

  function addMemberDlg(chat) {
    modal({
      title: "Üye ekle",
      body: `<input class="inp" id="addU" placeholder="Kullanıcı adı (@halit1202)">`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Ekle</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        $("[data-yes]", box).onclick = async () => {
          const u = $("#addU", box).value.replace("@", "").trim();
          if (!u) return;
          try { await API.members(chat.id, { action: "add", user: u }); toast("Eklendi", "ok"); close(); openInfo(); }
          catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  async function galleryDlg(chat) {
    try {
      const { items } = await API.gallery(chat.id);
      const media = items.filter((x) => x.media.kind === "image" || x.media.kind === "video");
      const files = items.filter((x) => x.media.kind === "file" || x.media.kind === "audio");
      modal({
        title: "Medya galerisi",
        wide: true,
        body: `${media.length ? `<div class="media-grid">${media.map((x) => x.media.kind === "image"
            ? `<img src="${x.media.url}" data-full="${x.media.url}" alt="">`
            : `<video src="${x.media.url}" preload="metadata"></video>`).join("")}</div>`
          : `<div class="sr-empty">Medya yok</div>`}
          ${files.length ? `<h4 style="font-size:11px;color:var(--dim2);margin-top:12px;text-transform:uppercase">Dosyalar</h4>` +
            files.map((x) => `<div class="sr-item"><span>${Render.fileIcon(x.media.name)}</span><div><div>${esc(x.media.name)}</div><div class="sr-sub">${UI.bytes(x.media.size)}</div></div></div>`).join("") : ""}`,
        onMount(box) {
          box.querySelectorAll(".media-grid img").forEach((im) => { im.onclick = () => App.lightbox(im.dataset.full); });
        },
      });
    } catch (e) { toast(e.message, "err"); }
  }

  function webhookDlg(chat) {
    modal({
      title: "Bot / Webhook",
      body: `<label style="font-size:12px;color:var(--dim)">Hoş geldin mesajı</label>
        <input class="inp" id="whW" placeholder="Gruba katılana otomatik mesaj">
        <label style="font-size:12px;color:var(--dim)">Giden webhook (yeni mesajda POST edilir)</label>
        <input class="inp" id="whU" placeholder="https://ornek.com/hook">
        <div class="summary-meta" style="margin-top:6px">Gelen webhook: <code>POST /api/webhook</code> · gövde <code>{chat, token, text, name}</code></div>
        <div id="whIn" style="margin-top:8px"></div>
        <label style="font-size:12px;color:var(--dim);display:block;margin-top:10px">Bot olarak mesaj gönder</label>
        <input class="inp" id="whBot" placeholder="Sohbete HYK Bot adına yaz…">
        <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost" data-botsend>🤖 Gönder</button></div>`,
      footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Kaydet</button>`,
      onMount(box, close) {
        $("[data-no]", box).onclick = close;
        $("[data-botsend]", box).onclick = async () => {
          const t = $("#whBot", box).value.trim();
          if (!t) return;
          try { await API.botSend(chat.id, t); $("#whBot", box).value = ""; toast("Bot mesajı gönderildi", "ok"); }
          catch (e) { toast(e.message, "err"); }
        };
        $("[data-yes]", box).onclick = async () => {
          try {
            await API.bot(chat.id, $("#whW", box).value);
            const r = await API.webhook(chat.id, $("#whU", box).value);
            if (r && r.token) {
              $("#whIn", box).innerHTML = `<div class="summary-box" style="font-size:11.5px">Gelen webhook token'ı:<br><code>${esc(r.token)}</code></div>`;
              copy(r.token);
              toast("Kaydedildi — gelen webhook token'ı kopyalandı", "ok");
            } else {
              toast("Kaydedildi", "ok");
              close();
            }
          } catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  function exportDlg(chat) {
    const m = modal({
      title: "Dışa aktar",
      body: `<p style="color:var(--dim);font-size:13px;line-height:1.6">Sohbet geçmişini indir.</p>`,
      footer: `<button class="btn ghost" data-txt>TXT indir</button><button class="btn" data-json>JSON indir</button>`,
      onMount(box, close) {
        const dl = async (fmt) => {
          try {
            const res = await API.raw("/api/chats/" + chat.id + "/export?format=" + fmt);
            const blob = await res.blob();
            const a = el("a");
            a.href = URL.createObjectURL(blob);
            a.download = "hyk-" + (chat.name || chat.id) + "." + fmt;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 3000);
            toast("İndirildi", "ok");
            close();
          } catch (e) { toast(e.message, "err"); }
        };
        $("[data-txt]", box).onclick = () => dl("txt");
        $("[data-json]", box).onclick = () => dl("json");
      },
    });
    return m;
  }

  function showStarred() {
    const list = Store.starred || [];
    modal({
      title: "⭐ Yıldızlı mesajlar",
      wide: true,
      body: list.length
        ? `<div style="display:flex;flex-direction:column;gap:8px">${list.map((m) => `
            <div class="sr-item" style="align-items:flex-start;flex-direction:column;gap:3px;padding:10px">
              <div style="font-size:11.5px;color:var(--dim)">${esc(m.nick)} · ${UI.relTime(m.ts)}</div>
              <div style="font-size:13px">${esc((m.text || "[medya]").slice(0, 160))}</div>
            </div>`).join("")}</div>`
        : `<div class="sr-empty">Yıldızlı mesaj yok</div>`,
    });
  }

  return { bind, bindSearch, bindMenu, openInfo, showStarred, toggle, logout, devicesDlg, inviteDlg, galleryDlg, exportDlg, summaryDlg, privacyDlg };
})();
