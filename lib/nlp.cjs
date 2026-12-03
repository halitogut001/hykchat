// lib/nlp.cjs — çeviri ve özet (ücretsiz, anahtarsız; dış servis yoksa yerel yedeğe düşer)
const https = require("https");

/* ---------- küçük HTTPS yardımcısı ---------- */
function get(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error("Geçersiz adres")); }
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; HYK/1.0)",
          Accept: "application/json,text/plain,*/*",
        },
      },
      (r) => {
        let d = "";
        r.setEncoding("utf8");
        r.on("data", (c) => (d += c));
        r.on("end", () => resolve({ status: r.statusCode, body: d }));
      }
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs || 8000, () => req.destroy(new Error("Zaman aşımı")));
    req.end();
  });
}

/* ---------- dil algılama (basit, harf/kelime tabanlı) ---------- */
const TR_HINTS = /\b(ve|bir|bu|şu|o|için|ile|çok|daha|ama|değil|var|yok|nasıl|ne|ben|sen|biz|siz|mi|mı|mu|mü|ki|gibi|kadar|sonra|önce|şey|evet|hayır|merhaba|teşekkür)\b/i;
const EN_HINTS = /\b(the|and|is|are|was|were|you|this|that|with|for|have|has|not|but|from|what|how|hello|thanks|please)\b/i;

function detectLang(text) {
  const t = String(text || "");
  if (/[ğĞışİŞ]/.test(t)) return "tr";
  const tr = (t.match(new RegExp(TR_HINTS.source, "gi")) || []).length;
  const en = (t.match(new RegExp(EN_HINTS.source, "gi")) || []).length;
  if (tr > en) return "tr";
  if (en > tr) return "en";
  return "";
}

/* ---------- çeviri: Google'ın anahtarsız gtx ucu ---------- */
/* 429 olunca 1 dakika boyunca yeniden denemeyelim (gereksiz istek atmayalım) */
let blockedUntil = 0;
let lastNote = "";

async function translateRemote(text, target) {
  if (Date.now() < blockedUntil) throw new Error(lastNote || "Çeviri servisi geçici olarak sınırlandı");
  const src = detectLang(text) || "auto";
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" +
    encodeURIComponent(src) +
    "&tl=" +
    encodeURIComponent(target) +
    "&q=" +
    encodeURIComponent(text.slice(0, 4000));
  const r = await get(url, 8000);
  if (r.status !== 200) {
    if (r.status === 429 || r.status === 403) {
      blockedUntil = Date.now() + 60000;
      lastNote = "Çeviri servisi istek sınırı (" + r.status + ")";
    }
    throw new Error("Çeviri servisi yanıt vermedi (" + r.status + ")");
  }
  const j = JSON.parse(r.body);
  const parts = (j && j[0]) || [];
  const out = parts.map((p) => (p && p[0]) || "").join("");
  if (!out.trim()) throw new Error("Çeviri boş döndü");
  return { text: out.trim(), from: (j && j[2]) || src || "", to: target };
}

/* ---------- yerel yedek: sözlük + işaretleme (dış servis yok) ---------- */
const MINI = {
  "merhaba": "hello", "selam": "hi", "teşekkürler": "thanks", "teşekkür": "thanks",
  "evet": "yes", "hayır": "no", "lütfen": "please", "günaydın": "good morning",
  "iyi geceler": "good night", "nasılsın": "how are you", "görüşürüz": "see you",
  "hello": "merhaba", "hi": "selam", "thanks": "teşekkürler", "thank you": "teşekkürler",
  "yes": "evet", "no": "hayır", "please": "lütfen", "good morning": "günaydın",
  "good night": "iyi geceler", "how are you": "nasılsın", "see you": "görüşürüz",
  "good": "iyi", "bad": "kötü", "ok": "tamam", "okay": "tamam", "message": "mesaj",
  "mesaj": "message", "arama": "call", "call": "arama", "bugün": "today", "today": "bugün",
  "yarın": "tomorrow", "tomorrow": "yarın", "dün": "yesterday", "yesterday": "dün",
};

function translateLocal(text, target) {
  const t = String(text || "");
  const lower = t.toLowerCase();
  const multi = Object.keys(MINI).filter((k) => k.includes(" ")).sort((a, b) => b.length - a.length);
  let out = lower;
  multi.forEach((k) => { out = out.split(k).join("\u0001" + MINI[k] + "\u0001"); });
  out = out.replace(/[a-zçğıöşü]+/gi, (w) => {
    const k = w.toLowerCase();
    return MINI[k] ? MINI[k] : w;
  });
  out = out.replace(/\u0001/g, "");
  return { text: out, from: detectLang(t) || "tr", to: target, local: true };
}

/* ---------- ikinci yedek: MyMemory (anahtarsız, günde ~5000 kelime) ---------- */
async function translateMyMemory(text, target) {
  const src = detectLang(text) || "en";
  if (src === target) return { text, from: src, to: target, same: true };
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text.slice(0, 500)) +
    "&langpair=" + encodeURIComponent(src) + "|" + encodeURIComponent(target);
  const r = await get(url, 9000);
  if (r.status !== 200) {
    if (r.status === 429) throw new Error("MyMemory istek sınırı (429)");
    throw new Error("MyMemory yanıt vermedi (" + r.status + ")");
  }
  const j = JSON.parse(r.body);
  const out = (j && j.responseData && j.responseData.translatedText) || "";
  if (!out.trim()) throw new Error("MyMemory boş döndü");
  if (/MYMEMORY WARNING|QUOTA|INVALID/i.test(out)) throw new Error("MyMemory kotası doldu");
  return { text: out.trim(), from: src, to: target };
}

/* ---------- üçüncü yedek: Google translate_a/t (farklı uç, farklı kota) ---------- */
async function translateGoogleAlt(text, target) {
  const src = detectLang(text) || "auto";
  const q = encodeURIComponent(text.slice(0, 1500));
  const t = encodeURIComponent(target);
  const s = encodeURIComponent(src);
  // 302 (clients5 → translate.googleapis) yüzünden doğrudan translate.googleapis kullanılır
  const urls = [
    "https://translate.googleapis.com/translate_a/t?client=gtx&sl=" + s + "&tl=" + t + "&q=" + q,
    "https://translate.googleapis.com/translate_a/t?client=dict-chrome-ex&sl=" + s + "&tl=" + t + "&q=" + q,
  ];
  let lastStatus = 0;
  for (const url of urls) {
    const r = await get(url, 9000);
    lastStatus = r.status;
    if (r.status !== 200) continue;
    let out = "";
    try {
      const j = JSON.parse(r.body);
      if (typeof j === "string") out = j;
      else if (Array.isArray(j)) {
        out = j.map((x) => (typeof x === "string" ? x : (Array.isArray(x) ? x[0] : (x && x[0]) || ""))).join("");
      }
    } catch (e) { continue; }
    if (out.trim()) return { text: out.trim(), from: src, to: target };
  }
  throw new Error("GoogleAlt yanıt vermedi (" + lastStatus + ")");
}

async function translate(text, target) {
  const tgt = String(target || "tr").slice(0, 5).toLowerCase();
  const clean = String(text || "").trim();
  if (!clean) throw new Error("Çevrilecek metin yok.");
  const errs = [];

  // 1) Google gtx  2) Google alternatif uç  3) MyMemory  4) yerel sözlük
  const chain = [
    ["gtx", translateRemote],
    ["google-alt", translateGoogleAlt],
    ["mymemory", translateMyMemory],
  ];
  for (const [name, fn] of chain) {
    try {
      const r = await fn(clean, tgt);
      if (r.from === tgt) return Object.assign(r, { same: true });
      return r;
    } catch (e) {
      errs.push(name + ": " + e.message);
    }
  }

  const r = translateLocal(clean, tgt);
  r.note = "Çevrimiçi çeviriye ulaşılamadı, sözlük yedeği kullanıldı.";
  r.reason = errs.join(" | ");
  return r;
}

/* ---------- özet: cümle puanlama (dış servis yok, dil bağımsız) ---------- */
const STOP = new Set([
  "ve", "bir", "bu", "şu", "o", "için", "ile", "çok", "daha", "ama", "değil", "var", "yok", "ki", "gibi", "kadar", "sonra", "önce", "şey", "da", "de", "mi", "mı", "mu", "mü", "ben", "sen", "biz", "siz", "onlar", "her", "hem", "ya", "veya", "ancak", "çünkü", "eğer", "ise",
  "the", "a", "an", "and", "or", "but", "is", "are", "was", "were", "to", "of", "in", "on", "for", "with", "as", "at", "by", "it", "this", "that", "be", "not", "from",
]);

function splitSentences(text) {
  return String(text || "")
    .split(/\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0)
    .reduce((acc, line) => {
      // her satır kendi başına bir birim (sohbet özetinde mesaj = cümle)
      const parts = line.split(/(?<=[.!?…])\s+/).map((x) => x.trim()).filter(Boolean);
      return acc.concat(parts.length ? parts : [line]);
    }, [])
    .filter((s) => s.length > 3);
}

function summarize(text, maxSentences) {
  const clean = String(text || "").trim();
  if (!clean) throw new Error("Özetlenecek metin yok.");
  const sents = splitSentences(clean);
  const max = Math.max(1, Math.min(maxSentences || 3, 6));
  if (sents.length <= max) return { summary: clean, sentences: sents.length, kept: sents.length, method: "hepsi" };

  // kelime frekansı
  const freq = {};
  clean.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).forEach((w) => {
    if (w.length < 3 || STOP.has(w)) return;
    freq[w] = (freq[w] || 0) + 1;
  });

  const scored = sents.map((s, i) => {
    const words = s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    let score = 0;
    words.forEach((w) => { if (freq[w]) score += freq[w]; });
    score = score / Math.sqrt(words.length || 1);
    // ilk cümlelere hafif üstünlük
    if (i === 0) score *= 1.35;
    else if (i < 3) score *= 1.12;
    // sayı içeren cümleler bilgi taşır
    if (/\d/.test(s)) score *= 1.1;
    return { s, i, score };
  });

  const top = scored.slice().sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.i - b.i);
  return {
    summary: top.map((x) => x.s).join(" "),
    sentences: sents.length,
    kept: top.length,
    method: "cümle puanlama",
  };
}

module.exports = { translate, summarize, detectLang };
