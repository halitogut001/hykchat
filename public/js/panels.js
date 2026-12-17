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

    /* ---- MOBİL: ＋ butonu → ekleme sayfası ---- */
    const pb = $("#btnPlus");
    const plusAc = (ac) => {
      const pn = $("#plusPanel");
      if (!pn) return;
      pn.hidden = !ac;
      // CSS özgüllüğüne güvenme: kapalıyken satır içi display ile de gizle
      pn.style.display = ac ? "" : "none";
    };
    if (pb) pb.onclick = (e) => {
      e.stopPropagation();
      const pn = $("#plusPanel");
      plusAc(!!(pn && pn.hidden));
    };
    const pp = $("#plusPanel");
    if (pp) pp.onclick = (e) => {
      const b = e.target.closest("[data-plus]");
      if (!b) return;
      pp.hidden = true;
      const t = b.dataset.plus;
      if (t === "attach") $("#btnAttach").click();
      else if (t === "emoji") $("#btnEmoji").click();
      else if (t === "gif") $("#btnGif").click();
      else if (t === "mic") $("#btnMic").click();
      else if (t === "location") $("#btnLocation").click();
    };

    $("#btnEmoji").onclick = () => toggle("emojiPanel");
    $("#btnGif").onclick = () => { toggle("gifPanel"); stickers(); };
    $("#btnAttach").onclick = () => toggle("attachPanel");

    document.querySelectorAll("[data-close-panel]").forEach((b) => {
      b.onclick = () => {
        if (b.dataset.closePanel === "plusPanel") return plusAc(false);
        const n = document.getElementById(b.dataset.closePanel); if (n) n.hidden = true;
      };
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
      if (e.target.closest(".panel") || e.target.closest("#btnEmoji") || e.target.closest("#btnGif") || e.target.closest("#btnAttach") || e.target.closest("#btnPlus")) return;
      ["emojiPanel", "gifPanel", "attachPanel"].forEach((p) => { const n = document.getElementById(p); if (n) n.hidden = true; });
      plusAc(false);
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
  /* Arama mantığı (tek yerde):
     - @ gerekmez, tek harf yeter
     - büyük/küçük harf ve Türkçe karakter farkı önemsiz (norm)
     - eşleşme: nick, kullanıcı adı veya ikisinin birleşimi */
  function norm(x) {
    return String(x || "").toLocaleLowerCase("tr")
      .replace(/ı/g, "i").replace(/İ/g, "i")
      .replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a")
      .replace(/^@+/, "").trim();
  }
  function eslesir(u, q) {
    const nq = norm(q);
    if (!nq) return true;
    return norm(u.nick).includes(nq) || norm(u.user).includes(nq) ||
           norm(u.nick + " " + u.user).includes(nq);
  }
  function kisiSatiri(u) {
    const av = `<span class="av" style="--av:32px;width:32px;height:32px;font-size:12px;background:${UI.colorFor(u.user)}">${esc(UI.initials(u.nick))}</span>`;
    return `<div class="sr-item" data-u="${esc(u.user)}">${av}
      <div><div>${esc(u.nick)}</div><div class="sr-sub">@${esc(u.user)}</div></div></div>`;
  }
  /* Kişiye tıklandığında: o kişiyle ZATEN bir sohbet varsa onu açar,
     yenisini oluşturmaz. Yoksa sunucudan ister (sunucu da mevcut olanı döndürür). */
  async function kisiAc(user) {
    try {
      const mevcut = (Store.chats || []).find(
        (c) => c.type === "dm" && (c.others || []).some((o) => o.user === user)
      );
      if (mevcut) { App.openChat(mevcut.id); return true; }
      const { chat } = await API.openChat(user);
      await App.loadChats();
      App.openChat(chat.id);
      return true;
    } catch (e) { toast(e.message, "err"); return false; }
  }

  function bindSearch() {
    /* ---- 1) Sol üstteki kutu: YALNIZ kişileri süzer (sohbet listesine dokunmaz) ---- */
    const inp = $("#searchInput"), box = $("#searchResults"), clear = $("#searchClear");
    if (inp) {
      const ciz = UI.debounce(async () => {
        const q = inp.value.trim();
        if (clear) clear.hidden = !q;
        if (!box) return;
        if (!q) { box.hidden = true; return; }
        try {
          const { users } = await API.search(q);
          // HERKES görünür (sohbeti olan da olmayan da); sadece kendini gizle
          const liste = (users || []).filter((u) => u.user !== Store.me.user && eslesir(u, q));
          if (!liste.length) { box.innerHTML = `<div class="sr-empty">Kişi bulunamadı</div>`; box.hidden = false; return; }
          box.innerHTML = '<div class="sr-head">Kişiler</div>' + liste.map(kisiSatiri).join("");
          box.hidden = false;
          box.querySelectorAll(".sr-item").forEach((it) => {
            it.onclick = async () => { if (await kisiAc(it.dataset.u)) { box.hidden = true; inp.value = ""; if (clear) clear.hidden = true; } };
          });
        } catch (e) { box.hidden = true; }
      }, 250);
      inp.oninput = ciz;
      inp.onkeydown = (e) => {
        if (e.key === "Escape") { inp.value = ""; if (clear) clear.hidden = true; if (box) box.hidden = true; }
        if (e.key === "Enter") { const f = box && !box.hidden ? box.querySelector(".sr-item") : null; if (f) f.click(); }
      };
      if (clear) clear.onclick = () => { inp.value = ""; clear.hidden = true; if (box) box.hidden = true; inp.focus(); };
      document.addEventListener("click", (e) => { if (!e.target.closest(".side-search") && box) box.hidden = true; });
    }

  }

  /* "Kişi ara" penceresi. HTML'de duran #personModal kullanılır.
     Görünürlük doğrudan hidden özniteliğiyle yönetilir (modal() gibi body'ye eklemez). */
  function kisiAraAc() {
    const pm = document.getElementById("personModal");
    if (!pm) { toast("Kişi ara penceresi bulunamadı", "err"); return; }

    const inp = document.getElementById("personSearch");
    const list = document.getElementById("personResults");
    const kapatBtn = document.getElementById("personModalClose");
    let kisiler = [];

    function ciz() {
      const q = inp ? inp.value.trim() : "";
      const l = kisiler.filter((u) => eslesir(u, q));
      if (!list) return;
      if (!l.length) { list.innerHTML = '<div class="sr-empty">' + (q ? "Kişi bulunamadı" : "Henüz kişi yok") + "</div>"; return; }
      list.innerHTML = l.map(kisiSatiri).join("");
      list.querySelectorAll(".sr-item").forEach((it) => {
        it.onclick = async () => { if (await kisiAc(it.dataset.u)) kapat(); };
      });
    }
    function kapat() { pm.hidden = true; pm.classList.remove("show"); }

    pm.hidden = false;
    pm.classList.add("show");
    if (kapatBtn) kapatBtn.onclick = kapat;
    pm.onclick = (e) => { if (e.target === pm) kapat(); };
    document.addEventListener("keydown", function escKisi(e) {
      if (e.key === "Escape" && !pm.hidden) { kapat(); document.removeEventListener("keydown", escKisi); }
    });
    if (inp) {
      inp.value = "";
      inp.oninput = ciz;
      inp.onkeydown = (e) => { if (e.key === "Enter") { const f = list && list.querySelector(".sr-item"); if (f) f.click(); } };
      inp.focus();
    }
    if (list) list.innerHTML = '<div class="sr-empty">Yükleniyor…</div>';

    (async () => {
      try {
        const r = await API.search("");
        kisiler = (r.users || []).filter((u) => u.user !== Store.me.user);
      } catch (e) {
        kisiler = Store.chats.map((c) => c.others[0]).filter(Boolean);
      }
      const varOlan = new Set(kisiler.map((u) => u.user));
      Store.chats.map((c) => c.others[0]).filter(Boolean).forEach((u) => {
        if (u.user && !varOlan.has(u.user)) { kisiler.push(u); varOlan.add(u.user); }
      });
      ciz();
    })();
  }
  window.Panels_AcKisiAra = kisiAraAc;


  function bindChatSearch() {
    /* ---- 3) Sohbet içi mesaj araması ---- */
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
    if (btn) btn.onclick = (e) => { e.stopPropagation(); const m = $("#mainMenu"); if (m) m.hidden = !m.hidden; };
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#mainMenu") && !e.target.closest("#btnMenu")) { const m = $("#mainMenu"); if (m) m.hidden = true; }
    });

    const mm = $("#mainMenu");
    if (mm) mm.onclick = (e) => {
      /* indirme / aydınlatma bağlantıları: menüyü kapat, bağlantı kendisi çalışsın */
      if (e.target.closest("a.menu-link")) { mm.hidden = true; return; }
      const b = e.target.closest("button");
      if (!b) return;
      mm.hidden = true;
      const a = b.dataset.menu;
      if (a === "newchat") { if (typeof window.Panels_AcKisiAra === "function") window.Panels_AcKisiAra(); else { const m2 = $("#searchModal"); if (m2) { m2.hidden = false; const q2 = $("#newChatSearch"); if (q2) q2.focus(); } } }
      else if (a === "profile") location.href = "/profile.html";
      else if (a === "settings") location.href = "/settings.html";
      else if (a === "starred") showStarred();
      else if (a === "archived") {
        App.S.listTab = "archived";
        const lt = $("#listTabs");
        if (lt) lt.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "archived"));
        App.renderChats();
      }
      else if (a === "accounts") accountsDlg();
      else if (a === "devices") devicesDlg();
      else if (a === "newgroup") newGroupDlg("group");
      else if (a === "logout") logout();
    };

    /* ---- sohbet başlığına tıkla → grup bilgisi ---- */
    const headInfo = $("#chatHeadInfo");
    if (headInfo) {
      headInfo.onclick = () => {
        if (!App.S.active) return;
        const pane = $("#infoPane");
        if (pane && !pane.hidden) { pane.hidden = true; return; }
        openInfo();
      };
    }

    /* ---- sohbet menüsü (⋮) ---- */
    const cmBtn = $("#btnChatInfo");
    const cmBox = $("#chatMenu");
    if (cmBtn && cmBox) {
      cmBtn.onclick = (e) => {
        e.stopPropagation();
        if (!App.S.active) return toast("Önce bir sohbet aç", "err");
        if (!cmBox.hidden) { cmBox.hidden = true; return; }
        fillChatMenu();
        cmBox.hidden = false;
      };
      cmBox.onclick = (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        cmBox.hidden = true;
        chatMenuAction(b.dataset.cm);
      };
      document.addEventListener("click", (e) => {
        if (!e.target.closest("#chatMenu") && !e.target.closest("#btnChatInfo")) cmBox.hidden = true;
      });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") cmBox.hidden = true; });
    }

    const bp = $("#btnProfile"); if (bp) bp.onclick = () => location.href = "/profile.html";
    const bs = $("#btnSettings"); if (bs) bs.onclick = () => location.href = "/settings.html";
    const openNew = () => { if (typeof window.Panels_AcKisiAra === "function") return window.Panels_AcKisiAra(); const m = $("#searchModal"); if (!m) return; m.hidden = false; const q = $("#newChatSearch"); if (q) q.focus(); };
    const n1 = $("#btnNewChat"); if (n1) n1.onclick = openNew;
    const n2 = $("#btnNewChat2"); if (n2) n2.onclick = openNew;
    const n4 = $("#btnNewChat4"); if (n4) n4.onclick = openNew;
    const n3 = $("#searchModalClose"); if (n3) n3.onclick = () => { $("#searchModal").hidden = true; };
    const sm = $("#searchModal"); if (sm) sm.onclick = (e) => { if (e.target.id === "searchModal") sm.hidden = true; };

    const g1 = $("#btnCreateGroup"); if (g1) g1.onclick = () => { $("#searchModal").hidden = true; newGroupDlg("group"); };
    const g2 = $("#btnCreateChannel"); if (g2) g2.onclick = () => { $("#searchModal").hidden = true; newGroupDlg("channel"); };
    const g3 = $("#btnJoinCode"); if (g3) g3.onclick = () => { $("#searchModal").hidden = true; joinDlg(); };

    // ---- sol alt hızlı kısayollar ----
    const qn = $("#btnQuickNew"); if (qn) qn.onclick = () => { if (typeof window.Panels_AcKisiAra === "function") window.Panels_AcKisiAra(); else openNew(); };
    const qp = $("#btnQuickPerson"); if (qp) qp.onclick = () => { if (typeof window.Panels_AcKisiAra === "function") window.Panels_AcKisiAra(); else openNew(); };
    const qg = $("#btnQuickGroup"); if (qg) qg.onclick = () => newGroupDlg("group");
    const qc = $("#btnQuickChannel"); if (qc) qc.onclick = () => newGroupDlg("channel");

    const nc = $("#newChatSearch");
    if (nc) nc.oninput = UI.debounce(async () => {
      const q = nc.value.trim();
      const box = $("#newChatResults");
      if (!q) { box.innerHTML = ""; return; }
      const { users } = await API.search(q);
      const list = (users || []).filter((u) => u.user !== Store.me.user && eslesir(u, q));
      box.innerHTML = list.length
        ? list.map((u) => `<div class="sr-item" data-u="${esc(u.user)}">
            <span class="av" style="width:30px;height:30px;font-size:12px;background:${UI.colorFor(u.user)}">${esc(UI.initials(u.nick))}</span>
            <div><div>${esc(u.nick)}</div><div class="sr-sub">@${esc(u.user)}</div></div></div>`).join("")
        : `<div class="sr-empty">Sonuç yok</div>`;
      box.querySelectorAll(".sr-item").forEach((it) => {
        it.onclick = async () => {
          $("#searchModal").hidden = true; nc.value = "";
          await kisiAc(it.dataset.u);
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

  /* ================= SOHBET MENÜSÜ (⋮) ================= */
  const activeChat = () => Store.chats.find((c) => c.id === App.S.active) || null;

  function fillChatMenu() {
    const c = activeChat() || {};
    const mt = $("#cmMuteLabel");
    if (mt) mt.textContent = c.muted ? "Bildirimleri aç" : "Bildirimleri sessize al";
    const fv = $("#cmFavLabel");
    if (fv) fv.textContent = c.pinned ? "Favoriler'den çıkar" : "Favoriler'e ekle";
  }

  async function chatMenuAction(a) {
    const c = activeChat();
    if (!c) return;
    const isGroup = c.type !== "dm";

    if (a === "addmember") {
      if (!isGroup) return toast("Kişisel sohbete üye eklenemez", "err");
      return addMemberDlg(c);
    }
    if (a === "groupinfo") return openInfo();
    // ---- MOBİL: başlıktaki 4 buton ⋮ menüsüne taşındı ----
    if (a === "m-call") { const x = $("#btnCallAudio"); if (x) x.click(); return; }
    if (a === "m-vcall") { const x = $("#btnCallVideo"); if (x) x.click(); return; }
    if (a === "m-calllog") { const x = $("#btnCallLog"); if (x) x.click(); return; }
    if (a === "m-search") { const x = $("#btnChatSearch"); if (x) x.click(); return; }
    if (a === "search") { const cs = $("#btnChatSearch"); if (cs) cs.click(); return; }
    if (a === "select") { toggleSelectMode(true); return; }
    if (a === "mute") {
      try { await API.chatPrefs(c.id, { muted: !c.muted }); c.muted = !c.muted; toast(c.muted ? "Sessize alındı" : "Bildirimler açıldı", "ok"); App.loadChats(); }
      catch (e) { toast(e.message, "err"); }
      return;
    }
    if (a === "timed") return timedDlg(c);
    if (a === "theme") return themeDlg(c);
    if (a === "favorite") {
      try { await API.chatPrefs(c.id, { pinned: !c.pinned }); c.pinned = !c.pinned; toast(c.pinned ? "Favorilere eklendi" : "Favorilerden çıkarıldı", "ok"); App.loadChats(); }
      catch (e) { toast(e.message, "err"); }
      return;
    }
    if (a === "list") return showFavList();
    if (a === "export") return exportDlg(c);
    if (a === "close") { App.closeChat(); return; }
    if (a === "clear") {
      if (!(await confirm("Bu sohbetteki tüm mesajlar sadece senin için silinsin mi? Karşı taraf görmeye devam eder.", "Temizle"))) return;
      try { const r = await API.clearChat(c.id); toast(r.cleared + " mesaj temizlendi", "ok"); if (App.S.active === c.id) App.openChat(c.id); }
      catch (e) { toast(e.message, "err"); }
      return;
    }
    if (a === "leave") {
      if (!(await confirm(isGroup ? "Bu gruptan çıkmak istiyor musun?" : "Bu sohbetten ayrılmak istiyor musun?", "Çık"))) return;
      try { await API.leaveChat(c.id); App.closeChat(); App.loadChats(); toast("Çıkıldı", "ok"); }
      catch (e) { toast(e.message, "err"); }
      return;
    }
  }

  /* ---- süreli mesajlar ---- */
  function timedDlg(c) {
    const cur = (c.chatPrefs && c.chatPrefs.timed) || 0;
    const opts = [[0, "Kapalı"], [3600e3, "1 saat"], [86400e3, "24 saat"], [7 * 86400e3, "7 gün"], [90 * 86400e3, "90 gün"]];
    modal({
      title: "Süreli mesajlar",
      body: `<div class="sr-empty" style="text-align:left;padding:0 0 12px">Yeni mesajlar bu süre sonunda otomatik silinir.</div>
        <div class="search-list" id="tdL">${opts.map(([v, l]) => `<div class="sr-item" data-v="${v}">${l}${cur === v ? ' <span class="sr-sub">✓ seçili</span>' : ""}</div>`).join("")}</div>`,
      footer: `<button class="btn ghost" data-no>Kapat</button>`,
      onMount(box, close) {
        box.querySelectorAll("#tdL .sr-item").forEach((it) => {
          it.onclick = async () => {
            const v = parseInt(it.dataset.v, 10);
            try { await API.chatPrefs(c.id, { timed: v }); toast(v ? "Süreli mesajlar açıldı" : "Kapatıldı", "ok"); close(); }
            catch (e) { toast(e.message, "err"); }
          };
        });
        const nb = $("[data-no]", box); if (nb) nb.onclick = close;
      },
    });
  }

  /* ---- sohbet teması ---- */
  function themeDlg(c) {
    const walls = [[null, "Varsayılan"], ["#0b1220", "Gece mavisi"], ["#101a12", "Orman"], ["#1a1020", "Mor"], ["#1f1410", "Kahve"]];
    modal({
      title: "Sohbet teması",
      body: `<div class="sr-empty" style="text-align:left;padding:0 0 12px">Sadece bu sohbetin arka planını değiştirir.</div>
        <div class="attach-grid" style="grid-template-columns:repeat(3,1fr)">
          ${walls.map(([v, l]) => `<button data-w="${v || ""}" style="${v ? `background:${v}` : ""}">${l}</button>`).join("")}
        </div>`,
      footer: `<button class="btn ghost" data-no>Kapat</button>`,
      onMount(box, close) {
        box.querySelectorAll("[data-w]").forEach((b) => {
          b.onclick = async () => {
            try { await API.chatPrefs(c.id, { wallpaper: b.dataset.w || null }); toast("Tema uygulandı", "ok"); close(); App.openChat(c.id); }
            catch (e) { toast(e.message, "err"); }
          };
        });
        const nb = $("[data-no]", box); if (nb) nb.onclick = close;
      },
    });
  }

  /* ================= GRUP BİLGİSİ (yeni panel) ================= */
  const SVG = {
    pencil: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 20h4L20 8l-4-4L4 16z"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 3h3l2 5-2.5 1.5a12 12 0 006 6L16 13l5 2v3a2 2 0 01-2.2 2A17 17 0 014 5.2 2 2 0 016 3z"/></svg>',
    video: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="M15.5 11l6-3.5v9L15.5 13z"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="M8.3 10.8l7.4-4.3M8.3 13.2l7.4 4.3"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/></svg>',
    users: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M17 5.2a3.2 3.2 0 010 6"/><path d="M18 14.4c2.2.7 3.5 2.6 3.5 5.1"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/></svg>',
    media: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="10" r="1.4"/><path d="M21 16l-4.5-4.5L7 20"/></svg>',
    star: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 3.5l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17.5 6.6 20.4l1-6.1L3.2 10l6.1-.9z"/></svg>',
    bell: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 9a6 6 0 1112 0c0 4 1.5 5.5 2.5 6.5H3.5C4.5 14.5 6 13 6 9z"/><path d="M9.5 19a2.6 2.6 0 005 0"/></svg>',
    theme: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 3a9 9 0 100 18c1.3 0 2-.8 2-1.8 0-1.5-1.4-1.9-1.4-3.2 0-1 .8-1.8 2-1.8h2.2A4.2 4.2 0 0021 10c0-4-4-7-9-7z"/></svg>',
    list: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9h8M8 13h5"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 3v11"/><path d="M8 10.5l4 4 4-4"/><path d="M4 17v2.5A1.5 1.5 0 005.5 21h13a1.5 1.5 0 001.5-1.5V17"/></svg>',
    minus: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>',
    out: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M14 4H6a2 2 0 00-2 2v12a2 2 0 002 2h8"/><path d="M17 8l4 4-4 4"/><path d="M21 12H10"/></svg>',
    flag: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 21V4h9l-1 3h6l-2 5 2 5h-6l1 4z"/></svg>',
    chev: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>',
  };

  // Kapatma tuşu (✕) — bir kez bağlanır
  function bindInfoClose() {
    const c = $("#infoClose");
    const pane = $("#infoPane");
    if (c && pane && !c.dataset.bound) {
      c.dataset.bound = "1";
      c.onclick = () => { pane.hidden = true; };
    }
  }

  async function openInfo() {
    const pane = $("#infoPane");
    if (!pane) return;
    bindInfoClose();
    if (!pane.hidden) { pane.hidden = true; return; }
    if (!App.S.active) return toast("Önce bir sohbet aç", "err");
    pane.hidden = false;
    const body = $("#infoBody");
    body.innerHTML = `<div class="sr-empty">Yükleniyor…</div>`;

    let chat, media = [];
    try {
      const r = await API.chatInfo(App.S.active);
      chat = r.chat;
      try { const g = await API.gallery(chat.id); media = (g && (g.items || g.media)) || []; } catch (e) {}
    } catch (e) {
      body.innerHTML = `<div class="sr-empty">${esc(e.message)}</div>`;
      return;
    }

    if (chat.type === "dm") return renderDmInfo(body, chat);
    renderGroupInfo(body, chat, media);
  }

  function renderDmInfo(body, chat) {
    const o = chat.others[0] || {};
    body.innerHTML = `
      <div class="gi-top">
        ${UI.avatar({ user: o.user, nick: o.nick, avatar: o.avatar }, 96).outerHTML}
        <div class="gi-name">${esc(o.nick || o.user)}</div>
        <div class="gi-sub">@${esc(o.user)} · ${Store.online[o.user] ? "Çevrimiçi" : "Çevrimdışı"}</div>
      </div>
      <div class="gi-actions">
        <button class="gi-action" data-i="call">${SVG.phone}Sesli</button>
        <button class="gi-action" data-i="vcall">${SVG.video}Görüntülü</button>
        <button class="gi-action" data-i="profile">${SVG.users}Profil</button>
      </div>
      <div class="gi-group-title">Ayarlar</div>
      <button class="gi-row" data-i="notif">${SVG.bell}Bildirim ayarları</button>
      <button class="gi-row" data-i="theme">${SVG.theme}Sohbet teması</button>
      <button class="gi-row" data-i="export">${SVG.down}Sohbeti dışa aktar</button>
      <button class="gi-row danger" data-i="block">${SVG.minus}Engelle</button>`;
    body.querySelectorAll("[data-i]").forEach((b) => {
      b.onclick = () => {
        const a = b.dataset.i;
        if (a === "profile") location.href = "/contact.html?u=" + encodeURIComponent(o.user);
        else if (a === "call") { const x = $("#btnCallAudio"); if (x) x.click(); }
        else if (a === "vcall") { const x = $("#btnCallVideo"); if (x) x.click(); }
        else if (a === "theme") themeDlg(activeChat() || chat);
        else if (a === "export") exportDlg(chat);
        else if (a === "notif") { const m = activeChat(); if (m) chatMenuAction("mute"); }
        else if (a === "block") blockUser(chat.others[0] || {});
      };
    });
  }

  function renderGroupInfo(body, chat, media) {
    const members = chat.members || [];
    const me = Store.me || {};
    const isOwner = members.some((m) => m.user === me.user && m.role === "owner");
    const cur = activeChat() || {};
    const imgs = (media || []).filter((x) => x.kind === "image" || (x.media && x.media.kind === "image")).slice(0, 6);

    body.innerHTML = `
      <div class="gi-top">
        <div class="gi-photo" id="giPhoto" style="background:${UI.colorFor(chat.id)}">
          ${chat.photo ? `<img src="${esc(chat.photo)}" alt="">` : esc(UI.initials(chat.name || "G"))}
        </div>
        <div class="gi-name-row">
          <span class="gi-name">${esc(chat.name || "Grup")}</span>
          <button class="gi-edit" id="giRename" title="Adı düzenle">${SVG.pencil}</button>
        </div>
        <div class="gi-sub">Grup · ${members.length} üye</div>
      </div>

      <div class="gi-actions">
        <button class="gi-action" data-g="call">${SVG.phone}Sesli</button>
        <button class="gi-action" data-g="vcall">${SVG.video}Görüntülü</button>
        <button class="gi-action" data-g="share">${SVG.share}Paylaş</button>
        <button class="gi-action" data-g="search">${SVG.search}Ara</button>
      </div>

      <div class="gi-desc">
        <span class="txt ${chat.desc ? "" : "empty"}" id="giDesc">${esc(chat.desc || "Grup açıklaması ekle")}</span>
        <button class="gi-edit" id="giDescEdit" title="Açıklamayı düzenle">${SVG.pencil}</button>
      </div>

      <div class="gi-sec-head"><h4>${members.length} üye</h4>
        <button id="giMemberSearch" title="Üye ara">${SVG.search}</button></div>
      <div id="giMembers">
        <button class="gi-add" id="giAddMember"><span class="ic">${SVG.users}</span>Üye ekle</button>
        ${members.map((m) => `
          <div class="gi-member" data-u="${esc(m.user)}">
            ${UI.avatar({ user: m.user, nick: m.nick, avatar: m.avatar }, 38).outerHTML}
            <span class="nm"><b>${esc(m.user === me.user ? "Siz" : m.nick)}</b>
              ${m.customStatus ? `<small>${esc(m.customStatus)}</small>` : ""}</span>
            ${m.role === "owner" ? '<span class="gi-badge owner">Grup Yöneticisi</span>' : m.role === "admin" ? '<span class="gi-badge">Yönetici</span>' : ""}
          </div>`).join("")}
      </div>

      <div class="gi-group-title">Medya</div>
      <button class="gi-row" data-g="gallery">${SVG.media}Medya, bağlantı ve belgeler<span class="cnt">${media.length || 0}</span></button>
      ${imgs.length ? `<div class="gi-thumbs">${imgs.map((x) => {
        const u = x.media ? x.media.url : x.url;
        return `<div class="gi-thumb" data-full="${esc(u)}"><img src="${esc(u)}" alt="" loading="lazy"></div>`;
      }).join("")}</div>` : ""}
      <button class="gi-row" data-g="starred">${SVG.star}Yıldızlı mesajlar</button>

      <div class="gi-group-title">Ayarlar</div>
      <button class="gi-row" data-g="notif">${SVG.bell}Bildirim ayarları</button>
      <button class="gi-row" data-g="theme">${SVG.theme}Sohbet teması</button>

      <div class="gi-group-title">Diğer</div>
      <button class="gi-row" data-g="list">${SVG.list}Listeye ekle</button>
      <button class="gi-row" data-g="export">${SVG.down}Sohbeti dışa aktar</button>
      <button class="gi-row danger" data-g="clear">${SVG.minus}Sohbeti temizle</button>
      <button class="gi-row danger" data-g="leave">${SVG.out}Gruptan çık</button>
      <button class="gi-row danger" data-g="report">${SVG.flag}Grubu şikayet et</button>

      <div class="gi-foot">
        Grubu oluşturan: <b>${esc(chat.ownerNick || chat.owner || "—")}</b><br>
        Oluşturma zamanı: ${chat.created ? new Date(chat.created).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "—"}
      </div>`;

    // ---- olaylar ----
    body.querySelectorAll("[data-g]").forEach((b) => {
      b.onclick = () => groupInfoAction(b.dataset.g, chat);
    });
    body.querySelectorAll(".gi-thumb").forEach((t) => {
      t.onclick = () => App.lightbox(t.dataset.full);
    });
    body.querySelectorAll(".gi-member").forEach((r) => {
      r.onclick = () => memberDlg(chat, members.find((m) => m.user === r.dataset.u));
    });
    const rn = $("#giRename"); if (rn) rn.onclick = () => renameGroup(chat);
    const de = $("#giDescEdit"); if (de) de.onclick = () => editDesc(chat);
    const dt = $("#giDesc"); if (dt && dt.classList.contains("empty")) dt.onclick = () => editDesc(chat);
    const am = $("#giAddMember"); if (am) am.onclick = () => addMemberDlg(chat);
    const ph = $("#giPhoto"); if (ph) ph.onclick = () => changeGroupPhoto(chat);
    const ms = $("#giMemberSearch"); if (ms) ms.onclick = () => {
      const q = (window.prompt("Üye ara") || "").toLowerCase();
      if (!q) return;
      body.querySelectorAll(".gi-member").forEach((r) => {
        const nm = (members.find((m) => m.user === r.dataset.u) || {}).nick || "";
        r.style.display = (nm.toLowerCase().includes(q) || r.dataset.u.includes(q)) ? "" : "none";
      });
    };
  }

  async function groupInfoAction(a, chat) {
    if (a === "call" || a === "vcall") {
      const x = $(a === "call" ? "#btnCallAudio" : "#btnCallVideo");
      if (x) x.click(); else toast("Arama desteklenmiyor", "err");
      return;
    }
    if (a === "share") {
      const url = location.origin + "/join.html?c=" + encodeURIComponent(chat.id);
      try { await navigator.clipboard.writeText(url); toast("Bağlantı kopyalandı", "ok"); }
      catch (e) { toast(url, "ok"); }
      return;
    }
    if (a === "search") { const cs = $("#btnChatSearch"); if (cs) cs.click(); return; }
    if (a === "gallery") return galleryDlg(chat);
    if (a === "starred") return showStarred();
    if (a === "notif") return chatMenuAction("mute");
    if (a === "theme") return themeDlg(chat);
    if (a === "list") return showFavList();
    if (a === "export") return exportDlg(chat);
    if (a === "clear") return chatMenuAction("clear");
    if (a === "leave") return chatMenuAction("leave");
    if (a === "report") {
      const reason = await prompt("Şikayet sebebi", "Spam, taciz, uygunsuz içerik…");
      if (reason) { try { await API.report(chat.id, reason); toast("Şikayetin alındı", "ok"); } catch (e) { toast(e.message, "err"); } }
    }
  }

  async function renameGroup(chat) {
    const name = await prompt("Grup adı", chat.name, chat.name);
    if (!name) return;
    try { await API.post("/api/chats/" + chat.id + "/settings", { name }); toast("Kaydedildi", "ok"); await App.loadChats(); App.renderHead(); openInfoRefresh(); }
    catch (e) { toast(e.message, "err"); }
  }

  async function editDesc(chat) {
    const d = await prompt("Grup açıklaması", "Bu grup hakkında…", chat.desc || "");
    if (d === null || d === undefined) return;
    try { await API.post("/api/chats/" + chat.id + "/settings", { desc: d }); toast("Kaydedildi", "ok"); openInfoRefresh(); }
    catch (e) { toast(e.message, "err"); }
  }

  function changeGroupPhoto(chat) {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const d = await Media.compressImage(f, 500, 0.85);
        await API.post("/api/chats/" + chat.id + "/settings", { photo: d });
        toast("Fotoğraf güncellendi", "ok"); await App.loadChats(); openInfoRefresh();
      } catch (e) { toast(e.message, "err"); }
    };
    inp.click();
  }

  /* ================= MESAJ SEÇME MODU ================= */
  let selectMode = false;
  const selected = new Set();

  function toggleSelectMode(on) {
    selectMode = on;
    selected.clear();
    const box = $("#messages");
    if (!box) return;
    box.classList.toggle("select-mode", on);
    let bar = $("#selectBar");
    if (on && !bar) {
      bar = document.createElement("div");
      bar.id = "selectBar";
      bar.className = "select-bar";
      bar.innerHTML = `<span class="cnt" id="selCount">0 seçili</span>
        <button class="btn sm ghost" id="selCancel">Vazgeç</button>
        <button class="btn sm" id="selCopy">Kopyala</button>
        <button class="btn sm danger" id="selDel">Sil</button>`;
      $("#chatView").appendChild(bar);
      $("#selCancel").onclick = () => toggleSelectMode(false);
      $("#selCopy").onclick = () => {
        if (!selected.size) return toast("Mesaj seç", "err");
        const txt = Store.messages.filter((m) => selected.has(m.id)).map((m) => (m.nick || "") + ": " + (m.text || "[medya]")).join("\n");
        copy(txt); toast(selected.size + " mesaj kopyalandı", "ok");
      };
      $("#selDel").onclick = async () => {
        if (!selected.size) return toast("Mesaj seç", "err");
        if (!(await confirm(selected.size + " mesaj silinsin mi? Herkesten silinecek.", "Sil"))) return;
        for (const id of [...selected]) {
          try { await API.delMsg(id, "all"); } catch (e) {}
        }
        toggleSelectMode(false);
        App.openChat(App.S.active);
        toast("Silindi", "ok");
      };
    }
    if (bar) bar.hidden = !on;
    box.querySelectorAll(".msg-row").forEach((r) => { r.classList.remove("sel"); });
    const c = $("#selCount"); if (c) c.textContent = "0 seçili";
    if (on) {
      box.onclick = (e) => {
        const row = e.target.closest(".msg-row");
        if (!row) return;
        e.preventDefault(); e.stopPropagation();
        const id = row.dataset.id;
        if (selected.has(id)) { selected.delete(id); row.classList.remove("sel"); }
        else { selected.add(id); row.classList.add("sel"); }
        const c2 = $("#selCount"); if (c2) c2.textContent = selected.size + " seçili";
      };
    } else {
      box.onclick = null;
      const bar2 = $("#selectBar"); if (bar2) bar2.remove();
      box.classList.remove("select-mode");
    }
  }

  /* ================= FAVORİ LİSTESİ ================= */
  function showFavList() {
    const favs = Store.chats.filter((c) => c.pinned);
    modal({
      title: "Listem",
      body: favs.length
        ? `<div class="search-list">${favs.map((c) => `
            <div class="sr-item" data-c="${esc(c.id)}">
              ${UI.avatar({ user: c.id, nick: c.name, avatar: c.photo }, 30).outerHTML}
              <span style="margin-left:9px">${esc(c.name)}</span>
            </div>`).join("")}</div>`
        : `<div class="sr-empty">Listende sohbet yok.<br><br>⋮ menüsünden <b>Favoriler'e ekle</b> ile sohbet ekleyebilirsin.</div>`,
      footer: `<button class="btn ghost" data-no>Kapat</button>`,
      onMount(box, close) {
        box.querySelectorAll("[data-c]").forEach((it) => {
          it.onclick = () => { close(); App.openChat(it.dataset.c); };
        });
        const nb = $("[data-no]", box); if (nb) nb.onclick = close;
      },
    });
  }

  async function blockUser(u) {
    if (!u || !u.user) return;
    if (!(await confirm((u.nick || u.user) + " engellensin mi?", "Engelle"))) return;
    try { await API.block(u.user, true); toast("Engellendi", "ok"); } catch (e) { toast(e.message, "err"); }
  }

  async function openInfoRefresh() {
    const pane = $("#infoPane");
    if (pane && !pane.hidden) { pane.hidden = true; await openInfo(); }
  }

  function memberDlg(chat, m) {
    if (!m) return;
    const me = Store.me || {};
    const mine = m.user === me.user;
    modal({
      title: m.nick || m.user,
      body: `<div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:6px 0 14px">
          ${UI.avatar({ user: m.user, nick: m.nick, avatar: m.avatar }, 76).outerHTML}
          <div style="font-size:15px;font-weight:700">${esc(m.nick || m.user)}</div>
          <div style="font-size:12.5px;color:var(--accent)">@${esc(m.user)}</div>
          <div style="font-size:12px;color:var(--dim)">${m.role === "owner" ? "Grup Yöneticisi" : m.role === "admin" ? "Yönetici" : "Üye"} · ${m.online ? "Çevrimiçi" : "Çevrimdışı"}</div>
        </div>`,
      footer: mine
        ? `<button class="btn ghost" data-no>Kapat</button>`
        : `<button class="btn ghost" data-no>Kapat</button>
           <button class="btn danger" data-rm>Gruptan çıkar</button>`,
      onMount(box, close) {
        const nb = $("[data-no]", box); if (nb) nb.onclick = close;
        const rb = $("[data-rm]", box);
        if (rb) rb.onclick = async () => {
          try { await API.members(chat.id, { action: "remove", user: m.user }); toast("Çıkarıldı", "ok"); close(); openInfoRefresh(); }
          catch (e) { toast(e.message, "err"); }
        };
      },
    });
  }

  return { bind, bindSearch, bindChatSearch, bindMenu, openInfo, showStarred, toggle, logout, devicesDlg, inviteDlg, galleryDlg, exportDlg, summaryDlg, privacyDlg, toggleSelectMode, showFavList };
})();
