/* public/js/render.js — mesaj ve sohbet listesi HTML üretimi */
const Render = (() => {
  const { esc } = UI;

  /* ---- linkleri tıklanabilir yap ---- */
  function linkify(text) {
    const safe = esc(text);
    return safe.replace(/(https?:\/\/[^\s<]+)/g, (m) => {
      const clean = m.replace(/[.,;:!?)]+$/, "");
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`;
    });
  }

  /* ---- @bahsetme vurgusu ---- */
  function mentionify(html) {
    return html.replace(/(^|[\s>])@([\p{L}\p{N}_.\-]{3,20})/gu, (m, pre, u) => `${pre}<span class="mention">@${u}</span>`);
  }

  /* ---- zengin metin: **kalın**, *italik*, `kod`, ```blok```, - liste ---- */
  function richText(text) {
    if (!text) return "";
    let out = "";
    const codeBlocks = [];
    let src = String(text);

    // ```kod blokları```
    src = src.replace(/```([\s\S]*?)```/g, (m, code) => {
      const id = "CB" + codeBlocks.length;
      codeBlocks.push(code.replace(/^\n+|\n+$/g, ""));
      return "\u0000" + id + "\u0000";
    });

    // satır satır işle (liste desteği)
    const lines = src.split("\n");
    let inList = false;
    const parts = [];
    lines.forEach((line) => {
      const isItem = /^\s*[-*•]\s+/.test(line);
      if (isItem) {
        if (!inList) { parts.push("<ul>"); inList = true; }
        parts.push("<li>" + inline(line.replace(/^\s*[-*•]\s+/, "")) + "</li>");
      } else {
        if (inList) { parts.push("</ul>"); inList = false; }
        parts.push("<div>" + inline(line) + "</div>");
      }
    });
    if (inList) parts.push("</ul>");
    out = parts.join("");

    // kod bloklarını geri koy
    codeBlocks.forEach((code, i) => {
      const safeCode = esc(code);
      out = out.replace(
        new RegExp("\\u0000CB" + i + "\\u0000", "g"),
        `<div class="code-block"><div class="code-head"><span>kod</span><button class="code-copy" data-code="${esc(code).replace(/"/g, "&quot;")}">Kopyala</button></div><pre><code>${safeCode}</code></pre></div>`
      );
    });
    return out;
  }

  function inline(str) {
    let s = esc(str);
    // `satır içi kod`
    s = s.replace(/`([^`\n]+)`/g, (m, c) => `<code class="inline-code">${c}</code>`);
    // **kalın**
    s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    // *italik* ve _italik_
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    s = s.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");
    // ~~üstü çizili~~
    s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    // linkler
    s = s.replace(/(https?:\/\/[^\s<]+)/g, (m) => {
      const clean = m.replace(/[.,;:!?)]+$/, "");
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`;
    });
    // bahsetme
    s = s.replace(/(^|[\s>])@([\p{L}\p{N}_.\-]{3,20})/gu, (m, pre, u) => `${pre}<span class="mention">@${u}</span>`);
    return s;
  }

  /* ---- tek mesaj ---- */
  function message(m, meUser, opts) {
    opts = opts || {};
    const me = meUser && meUser.user ? meUser.user : meUser;
    const mine = m.from === me;
    const wrap = document.createElement("div");
    wrap.className = "msg-row" + (mine ? " mine" : "") + (m.deleted ? " deleted" : "");
    wrap.dataset.id = m.id;
    wrap.dataset.from = m.from;
    wrap.dataset.ts = m.ts;

    if (opts.showAvatar !== false) {
      if (!mine) wrap.appendChild(UI.avatar({ user: m.from, nick: m.nick, avatar: m.avatar }, 32));
      else wrap.appendChild(document.createElement("div")).className = "av-spacer";
    }

    const col = document.createElement("div");
    col.className = "msg-col";

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    /* --- alıntı --- */
    if (m.reply) {
      const q = document.createElement("div");
      q.className = "quote";
      q.innerHTML = `<b>${esc(m.reply.nick || "")}</b><span>${esc((m.reply.text || "").slice(0, 120) || "[medya]")}</span>`;
      bubble.appendChild(q);
    }

    /* --- iletildi --- */
    if (m.forwardOf) {
      const f = document.createElement("div");
      f.className = "fwd";
      f.innerHTML = `↱ <b>${esc(m.forwardOf.nick || "")}</b> kişisinden iletildi`;
      bubble.appendChild(f);
    }

    /* --- içerik --- */
    // "herkesten sil" → mesaj listede hiç görünmez (yer tutucu yok)
    if (m.deleted) return null;
    if (false) {
      const d = document.createElement("div");
      d.className = "msg-text deleted-text";
      d.innerHTML = `<i>Bu mesaj silindi</i>`;
      bubble.appendChild(d);
    } else if (m.type === "poll" && m.poll) {
      bubble.appendChild(pollEl(m));
    } else if (m.type === "call") {
      bubble.appendChild(callEl(m));
    } else if (m.location) {
      bubble.appendChild(locationEl(m));
    } else if (m.media) {
      bubble.appendChild(mediaEl(m));
    }

    if (m.text && !m.deleted && m.type !== "poll") {
      const t = document.createElement("div");
      t.className = "msg-text";
      t.innerHTML = richText(m.text);
      bubble.appendChild(t);
    }

    /* --- link önizleme --- */
    if (m.preview && m.preview.title && !m.media) {
      const p = document.createElement("a");
      p.className = "preview";
      p.href = m.preview.url;
      p.target = "_blank";
      p.rel = "noopener noreferrer";
      p.innerHTML = `
        ${m.preview.image ? `<img src="${esc(m.preview.image)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
        <div class="preview-body">
          <div class="preview-site">${esc(m.preview.site || "")}</div>
          <div class="preview-title">${esc(m.preview.title)}</div>
          ${m.preview.description ? `<div class="preview-desc">${esc(m.preview.description)}</div>` : ""}
        </div>`;
      bubble.appendChild(p);
    }

    /* --- alt bilgi --- */
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    let html = `<span class="t">${UI.timeHM(m.ts)}</span>`;
    if (m.edited) html += `<span class="edited">düzenlendi</span>`;
    if (mine && !m.deleted) {
      const read = (m.readBy || []).some((u) => u !== me);
      const deliv = m.delivered !== false;
      html += `<span class="ticks ${read ? "read" : deliv ? "deliv" : ""}">${read ? "✓✓" : deliv ? "✓✓" : "✓"}</span>`;
    }
    meta.innerHTML = html;
    bubble.appendChild(meta);

    /* --- tepkiler --- */
    const rx = m.reactions || {};
    if (Object.keys(rx).length) {
      const bar = document.createElement("div");
      bar.className = "reactions";
      Object.keys(rx).forEach((e) => {
        const users = rx[e] || [];
        if (!users.length) return;
        const chip = document.createElement("button");
        chip.className = "reaction" + (users.includes(me) ? " mine" : "");
        chip.dataset.emoji = e;
        chip.innerHTML = `${e}<span>${users.length}</span>`;
        chip.title = users.join(", ");
        bar.appendChild(chip);
      });
      col.appendChild(bar);
    }

    col.appendChild(bubble);

    /* --- eylem çubuğu --- */
    if (!m.deleted) {
      const act = document.createElement("div");
      act.className = "msg-actions";
      act.innerHTML = `
        <button data-act="react" title="Tepki">😊</button>
        <button data-act="reply" title="Yanıtla">↩</button>
        <button data-act="star" title="Yıldızla">⭐</button>
        <button data-act="forward" title="İlet">↱</button>
        ${mine ? '<button data-act="edit" title="Düzenle">✎</button>' : ""}
        ${mine ? '<button data-act="delete" title="Sil">🗑</button>' : ""}
        <button data-act="copy" title="Kopyala">⧉</button>`;
      col.appendChild(act);
    }

    wrap.appendChild(col);
    return wrap;
  }

  /* ---- ses oynatıcı (tarayıcının <audio controls>'u güvenilmez, kendimiz çiziyoruz) ---- */
  function audioPlayer(md) {
    const wrap = document.createElement("div");
    wrap.className = "ap";

    // gizli gerçek audio nesnesi — çalmayı biz yönetiyoruz
    const a = document.createElement("audio");
    a.src = md.url;
    a.preload = "metadata";
    a.style.display = "none";
    wrap.appendChild(a);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ap-btn";
    btn.textContent = "▶";
    btn.title = "Dinle";

    const mid = document.createElement("div");
    mid.className = "ap-mid";

    const bars = document.createElement("div");
    bars.className = "ap-bars";
    // 26 çubuk: dinlenme halinde hepsi kısa
    for (let i = 0; i < 26; i++) {
      const b = document.createElement("i");
      b.style.height = (25 + Math.round(Math.random() * 35)) + "%";
      bars.appendChild(b);
    }

    const meta = document.createElement("div");
    meta.className = "ap-meta";
    meta.textContent = md.duration ? fmtDur(md.duration) : "0:00";

    mid.appendChild(bars);
    mid.appendChild(meta);

    const dl = document.createElement("a");
    dl.className = "ap-dl";
    dl.href = md.url;
    dl.download = md.name || "sesli-mesaj";
    dl.target = "_blank";
    dl.rel = "noopener";
    dl.textContent = "⬇";
    dl.title = "İndir";

    wrap.appendChild(btn);
    wrap.appendChild(mid);
    wrap.appendChild(dl);

    let playing = false;
    const setMeta = (t) => {
      if (!t || !isFinite(t)) return;
      const cur = a.currentTime || 0;
      meta.textContent = fmtDur(Math.floor(cur)) + " / " + fmtDur(Math.floor(t));
    };

    btn.onclick = () => {
      if (playing) { try { a.pause(); } catch (e) {} return; }
      // çalmayı dene; olmazsa indirmeye yönlendir
      const p = a.play();
      if (p && p.catch) {
        p.catch(() => {
          wrap.classList.add("ap-fail");
          meta.textContent = "Çalınamadı — indir";
        });
      }
    };

    a.onloadedmetadata = () => { setMeta(a.duration); };
    a.onplay = () => { playing = true; btn.textContent = "⏸"; wrap.classList.add("playing"); };
    a.onpause = () => { playing = false; btn.textContent = "▶"; wrap.classList.remove("playing"); };
    a.onended = () => { playing = false; btn.textContent = "▶"; wrap.classList.remove("playing"); a.currentTime = 0; setMeta(a.duration); };
    a.ontimeupdate = () => { setMeta(a.duration); };
    a.onerror = () => {
      wrap.classList.add("ap-fail");
      meta.textContent = "Çalınamadı — indir";
    };

    return wrap;
  }

  /* ---- medya ---- */
  function mediaEl(m) {
    const md = m.media;
    const box = document.createElement("div");
    box.className = "media " + (md.kind || "file");

    if (md.kind === "image") {
      const img = document.createElement("img");
      img.src = md.url;
      img.alt = md.name || "görsel";
      img.loading = "lazy";
      img.className = "media-img";
      box.appendChild(img);
    } else if (md.kind === "video") {
      const v = document.createElement("video");
      v.src = md.url;
      v.controls = true;
      v.preload = "metadata";
      v.className = "media-video";
      if (md.thumb) v.poster = md.thumb;
      box.appendChild(v);
    } else if (md.kind === "audio") {
      box.appendChild(audioPlayer(md));
    } else {
      const a = document.createElement("a");
      a.className = "file-card";
      a.href = md.url;
      a.download = md.name || "dosya";
      a.innerHTML = `<div class="file-ico">${fileIcon(md.name || "")}</div>
        <div class="file-info"><b>${esc(md.name || "dosya")}</b><span>${UI.bytes(md.size)}</span></div>
        <div class="file-dl">⬇</div>`;
      box.appendChild(a);
    }
    return box;
  }

  function fileIcon(name) {
    const e = (name.split(".").pop() || "").toLowerCase();
    if (["pdf"].includes(e)) return "📕";
    if (["zip", "rar", "7z"].includes(e)) return "🗜";
    if (["doc", "docx"].includes(e)) return "📘";
    if (["xls", "xlsx", "csv"].includes(e)) return "📗";
    if (["ppt", "pptx"].includes(e)) return "📙";
    if (["txt", "md"].includes(e)) return "📄";
    return "📎";
  }

  function fmtDur(sec) {
    const s = Math.round(sec || 0);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  /* ---- anket ---- */
  function pollEl(m) {
    const box = document.createElement("div");
    box.className = "poll";
    const total = m.poll.options.reduce((a, o) => a + (o.votes || []).length, 0);
    const meId = Store.me && Store.me.user ? Store.me.user : "";
    const voted = m.poll.options.some((o) => (o.votes || []).includes(meId));
    box.innerHTML = `<div class="poll-q">${esc(m.poll.question)}</div>`;
    m.poll.options.forEach((o, i) => {
      const n = (o.votes || []).length;
      const pct = total ? Math.round((n / total) * 100) : 0;
      const mine = (o.votes || []).includes(meId);
      const row = document.createElement("button");
      row.className = "poll-opt" + (mine ? " mine" : "") + (voted ? " voted" : "");
      row.dataset.option = i;
      row.innerHTML = `<div class="poll-fill" style="width:${voted ? pct : 0}%"></div>
        <span class="poll-label">${mine ? "✓ " : ""}${esc(o.text)}</span>
        ${voted ? `<span class="poll-pct">${pct}%</span>` : ""}`;
      box.appendChild(row);
    });
    box.insertAdjacentHTML("beforeend", `<div class="poll-total">${total} oy</div>`);
    return box;
  }

  /* ---- arama kaydı balonu (cevapsız çağrı vb.) ---- */
  function callEl(m) {
    const c = m.call || {};
    const cevapsiz = c.durum === "missed";
    const ikon = cevapsiz ? "📵" : c.durum === "in" ? "📥" : "📤";
    const etiket = cevapsiz ? "Cevapsız arama" : c.durum === "in" ? "Gelen arama" : "Giden arama";
    const tur = c.media === "video" ? "görüntülü" : "sesli";
    const box = document.createElement("div");
    box.className = "call-card" + (cevapsiz ? " missed" : "");
    box.innerHTML = `<span class="call-ico">${ikon}</span>
      <div class="call-txt"><b>${etiket}</b><span>${tur} arama</span></div>`;
    return box;
  }

  /* ---- konum ---- */
  function locationEl(m) {
    const loc = m.location;
    const box = document.createElement("a");
    box.className = "location-card";
    // Konum her zaman GOOGLE MAPS'te açılsın (başka harita sitesine gitmesin).
    box.href = `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`;
    box.target = "_blank";
    box.rel = "noopener noreferrer";
    // Önizleme: başka bir harita servisinin gömülü çerçevesi/API'si kullanılmıyor.
    // (Google statik harita API anahtarı istiyor; OSM'e bağımlılık da kaldırıldı.)
    // Kart doğrudan Google Maps'te açılır.
    const pin = "M12 2C8.1 2 5 5.1 5 9c0 5.2 7 13 7 13s7-7.8 7-13c0-3.9-3.1-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z";
    box.innerHTML = `
      <div class="loc-preview" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="34" height="34" fill="#ff5a5f"><path d="${pin}"/></svg>
        <span class="loc-pin-dot"></span>
      </div>
      <div class="loc-info"><b>📍 Konum</b><span>${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}${loc.acc ? " · ±" + loc.acc + " m" : ""}</span><span class="loc-open">Google Maps'te aç ↗</span></div>`;
    return box;
  }

  /* ---- sohbet listesi satırı ---- */
  function chatRow(c, me) {
    const row = document.createElement("div");
    row.className = "chat-row" + (c.unread ? " unread" : "") + (c.pinned ? " pinned" : "");
    row.dataset.id = c.id;

    const other = c.others[0] || { user: c.id, nick: c.name };
    const av = UI.avatar({ user: other.user, nick: c.name, avatar: c.photo || other.avatar }, 48);
    if (c.type !== "dm") {
      av.style.background = "linear-gradient(135deg,#6c8cff,#a06cff)";
      av.innerHTML = "";
      av.textContent = c.type === "channel" ? "📢" : UI.initials(c.name);
    }
    row.appendChild(av);

    const mid = document.createElement("div");
    mid.className = "chat-mid";
    const lm = c.lastMessage;
    let preview = "";
    if (lm) {
      const body = lm.deleted ? "Bu mesaj silindi" : lm.text || (lm.media ? (lm.media.kind === "image" ? "📷 Fotoğraf" : lm.media.kind === "video" ? "🎬 Video" : lm.media.kind === "audio" ? "🎤 Sesli mesaj" : "📎 Dosya") : lm.type === "poll" ? "📊 Anket" : lm.type === "call" ? (lm.call && lm.call.durum === "missed" ? "📵 Cevapsız arama" : lm.call && lm.call.durum === "in" ? "📥 Gelen arama" : "📤 Giden arama") : lm.location ? "📍 Konum" : "");
      preview = (c.type === "dm" ? "" : (lm.nick || "") + ": ") + body;
    }
    mid.innerHTML = `
      <div class="chat-top">
        <span class="chat-name">${esc(c.name)}${c.type === "channel" ? ' <i class="badge-ch">kanal</i>' : ""}</span>
        <span class="chat-time">${lm ? UI.listTime(lm.ts) : ""}</span>
      </div>
      <div class="chat-bottom">
        <span class="chat-preview">${esc(preview || "Henüz mesaj yok")}</span>
        <span class="chat-badges">
          ${c.muted ? '<span class="mute-ico">🔕</span>' : ""}
          ${c.unread ? `<span class="unread-badge">${c.unread > 99 ? "99+" : c.unread}</span>` : ""}
        </span>
      </div>`;
    row.appendChild(mid);
    return row;
  }

  return { message, chatRow, richText, linkify, mentionify, mediaEl, pollEl, locationEl, callEl, fmtDur, fileIcon };
})();
