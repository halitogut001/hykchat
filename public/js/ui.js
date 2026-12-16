/* public/js/ui.js — ortak yardımcılar: toast, modal, zaman, avatar, renk */
const UI = (() => {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  };
  const esc = (s) =>
    String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  /* ---- renk ---- */
  const COLORS = ["#4f7cff", "#b06cff", "#2fb47a", "#e0913a", "#e05c7c", "#3aa8b0", "#7c8cff", "#c45cd8"];
  function colorFor(str) {
    let h = 0;
    for (let i = 0; i < String(str).length; i++) h = (h * 31 + String(str).charCodeAt(i)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  function initials(name) {
    return String(name || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  }

  /* ---- avatar ---- */
  /* Avatar: fotoğraf ne kadar büyük olursa olsun kutu s px'te kalır.
     Boyut CSS değişkeniyle (--av) verilir; CSS'te inline-size + contain ile
     kilitlenir, böylece resim kutuyu asla büyütemez. */
  function avatar(user, size) {
    const s = Number(size) || 40;
    const n = el("div", "av");
    n.style.setProperty("--av", s + "px");
    n.style.width = n.style.height = s + "px";
    n.style.minWidth = n.style.maxWidth = s + "px";
    n.style.minHeight = n.style.maxHeight = s + "px";
    n.style.fontSize = Math.round(s * 0.36) + "px";
    n.style.background = colorFor(user.user || user.nick || "?");
    if (user.avatar) {
      const img = el("img");
      img.src = user.avatar;
      img.alt = "";
      // resim yüklenince boyutu sabit kalır (bozuk/çok büyük görselde de)
      img.style.width = img.style.height = "100%";
      img.style.objectFit = "cover";
      img.style.display = "block";
      n.appendChild(img);
    } else {
      n.textContent = initials(user.nick || user.user);
    }
    return n;
  }

  /* ---- zaman ---- */
  function timeHM(ts) {
    const d = new Date(ts);
    return d.getHours().toString().padStart(2, "0") + ":" + d.getMinutes().toString().padStart(2, "0");
  }
  function dayLabel(ts) {
    const d = new Date(ts);
    const today = new Date();
    const yest = new Date(Date.now() - 864e5);
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, today)) return "Bugün";
    if (same(d, yest)) return "Dün";
    return d.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: d.getFullYear() !== today.getFullYear() ? "numeric" : undefined });
  }
  function relTime(ts) {
    if (!ts) return "";
    const diff = Date.now() - ts;
    if (diff < 60000) return "az önce";
    if (diff < 3600000) return Math.floor(diff / 60000) + " dk önce";
    if (diff < 864e5) return Math.floor(diff / 3600000) + " sa önce";
    if (diff < 6048e5) return Math.floor(diff / 864e5) + " gün önce";
    return new Date(ts).toLocaleDateString("tr-TR");
  }
  function listTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const today = new Date();
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, today)) return timeHM(ts);
    if (same(d, new Date(Date.now() - 864e5))) return "Dün";
    return d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" });
  }

  /* ---- toast ---- */
  let toastWrap = null;
  function toast(msg, type, ms) {
    if (!toastWrap) {
      toastWrap = el("div", "toast-wrap");
      document.body.appendChild(toastWrap);
    }
    const t = el("div", "toast " + (type || ""));
    t.textContent = msg;
    toastWrap.appendChild(t);
    setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 260); }, ms || 2600);
  }

  /* ---- modal ---- */
  function modal(opts) {
    const back = el("div", "modal-back");
    const box = el("div", "modal" + (opts.wide ? " wide" : ""));
    box.innerHTML = `
      <div class="modal-head">
        <h3>${esc(opts.title || "")}</h3>
        <button class="icon-btn modal-x" aria-label="Kapat">✕</button>
      </div>
      <div class="modal-body">${opts.body || ""}</div>
      ${opts.footer ? `<div class="modal-foot">${opts.footer}</div>` : ""}`;
    back.appendChild(box);
    document.body.appendChild(back);
    requestAnimationFrame(() => back.classList.add("show"));

    const close = () => {
      back.classList.remove("show");
      setTimeout(() => back.remove(), 200);
      if (opts.onClose) opts.onClose();
    };
    $(".modal-x", box).onclick = close;
    back.onclick = (e) => { if (e.target === back) close(); };
    document.addEventListener("keydown", function esc2(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc2); }
    });
    if (opts.onMount) opts.onMount(box, close);
    return { box, close };
  }

  function confirm(msg, okText) {
    return new Promise((resolve) => {
      const m = modal({
        title: "Onay",
        body: `<p style="color:var(--dim);font-size:14px;line-height:1.6">${esc(msg)}</p>`,
        footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn danger" data-yes>${esc(okText || "Evet")}</button>`,
        onMount(box, close) {
          $("[data-no]", box).onclick = () => { close(); resolve(false); };
          $("[data-yes]", box).onclick = () => { close(); resolve(true); };
        },
      });
      return m;
    });
  }

  function prompt(title, placeholder, value) {
    return new Promise((resolve) => {
      modal({
        title,
        body: `<input class="inp" id="pmtInp" placeholder="${esc(placeholder || "")}" value="${esc(value || "")}">`,
        footer: `<button class="btn ghost" data-no>Vazgeç</button><button class="btn" data-yes>Tamam</button>`,
        onMount(box, close) {
          const inp = $("#pmtInp", box);
          inp.focus();
          inp.select();
          const ok = () => { const v = inp.value.trim(); close(); resolve(v || null); };
          $("[data-no]", box).onclick = () => { close(); resolve(null); };
          $("[data-yes]", box).onclick = ok;
          inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
        },
      });
    });
  }

  /* ---- pano ---- */
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Kopyalandı", "ok");
      return true;
    } catch (e) {
      const ta = el("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      toast("Kopyalandı", "ok");
      return true;
    }
  }

  /* ---- dosya boyutu ---- */
  function bytes(n) {
    if (!n) return "0 B";
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(0) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  /* ---- ses ---- */
  let audioCtx = null;
  function audio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    // Tarayıcı politikası: ilk kullanıcı hareketinden sonra resume() şart,
    // yoksa ses hiç çıkmıyordu.
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function beep(freq, dur) {
    try {
      audioCtx = audio();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.connect(g);
      g.connect(audioCtx.destination);
      o.frequency.value = freq || 660;
      o.type = "sine";
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + (dur || 0.16));
      o.start();
      o.stop(audioCtx.currentTime + (dur || 0.16));
    } catch (e) {}
  }

  /* ---- telefon zili: klasik 2 sn çal / 1 sn sus deseni ---- */
  let ringTimer = null, ringOn = false, ringStep = 0, titleTimer = null, baseTitle = document.title;

  function ringPattern(step) {
    // 2 sn çal (440+480 Hz çift ton), 1 sn sus
    const ctx = audio();
    const t0 = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(ctx.destination);
    // zarflar: yumuşak giriş/çıkış, kulağı tırmalamasın
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.05);
    g.gain.setValueAtTime(0.18, t0 + 1.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.0);
    [440, 480].forEach((f) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      o.connect(g);
      o.start(t0);
      o.stop(t0 + 2.0);
    });
  }

  function startRing() {
    if (ringOn) return;
    ringOn = true;
    ringStep = 0;
    baseTitle = document.title;
    const tick = () => {
      if (!ringOn) return;
      try { ringPattern(ringStep); } catch (e) {}
      // titreşim (mobil): zil deseniyle aynı
      if (navigator.vibrate) { try { navigator.vibrate([500, 200, 500, 200, 500]); } catch (e) {} }
      // sekme başlığı yanıp sönsün
      ringStep++;
      document.title = ringStep % 2 ? "📞 Gelen arama…" : baseTitle;
      ringTimer = setTimeout(tick, 3000);
    };
    tick();
  }

  function stopRing() {
    ringOn = false;
    if (ringTimer) clearTimeout(ringTimer);
    ringTimer = null;
    if (titleTimer) clearInterval(titleTimer);
    titleTimer = null;
    if (navigator.vibrate) { try { navigator.vibrate(0); } catch (e) {} }
    document.title = baseTitle;
  }

  function isRinging() { return ringOn; }

  /* ---- debounce ---- */
  function debounce(fn, ms) {
    let t;
    return function (...a) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, a), ms);
    };
  }

  return { $, $$, el, esc, colorFor, initials, avatar, timeHM, dayLabel, relTime, listTime, toast, modal, confirm, prompt, copy, bytes, beep, debounce, audio, startRing, stopRing, isRinging };
})();
