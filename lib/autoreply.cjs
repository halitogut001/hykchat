// lib/autoreply.cjs — Otomatik bot cevabı (kredisiz, kural tabanlı)
// ------------------------------------------------------------------
// Ne yapar:  bir gruba mesaj yazıldığında, o grupta üye olan botlardan
//            biri etiketlendiyse yerel kurallarla cevap yazar.
// Ne yapmaz: hiçbir dış servise/AI'ya gitmez → kredi harcamaz.
// Nerede:    ana sunucunun içinde (Render'da) çalışır → bilgisayar kapalıyken de çalışır.
// Gizlilik:  geçmiş mesajları OKUMAZ; sadece etiketleyen mesajı görür.
//
// Kapatmak için: .env / Render env → AUTOREPLY=0

const R = require("./realtime.cjs");
const BUG = require("./bugreports.cjs");

const ENABLED = String(process.env.AUTOREPLY || "1") !== "0";

/* ---------- ayarlar ---------- */
const DELAY_MIN = 600;          // ms — insan gibi düşünme payı
const DELAY_MAX = 1800;
const COOLDOWN_MS = 4000;       // aynı grupta 4 sn içinde ikinci cevap yok
const SPAM_WINDOW = 60000;      // 1 dk içinde
const SPAM_MAX = 6;             // en fazla 6 cevap (grup başına)

const _cooldown = new Map();    // chatId -> ts
const _budget = new Map();      // chatId -> [ts, ts, ...]
const _timers = new Set();

/* ---------- yardımcılar ---------- */
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9\s+\-*/x×÷%]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isBotMember(db, m) {
  return !!(m && (m.isBot || String(m.user || "").startsWith("bot_")));
}

// "Halit Bot" → ["halit-bot", "halitbot", "halit"]
function botAliases(bot) {
  const out = new Set();
  [bot.name, bot.nick].forEach((n) => {
    const t = norm(n);
    if (!t) return;
    out.add(t.replace(/\s+/g, "-"));
    out.add(t.replace(/\s+/g, ""));
    out.add(t.split(" ")[0]);
  });
  out.add(String(bot.id).toLowerCase());
  out.delete("");
  return out;
}

// Metinde bu bot etiketlenmiş mi? Ayrıca temizlenmiş metni döndürür.
function detectMention(text, bot) {
  // e-postaları ve URL'leri önce temizle (yanlış etiket yakalamasın)
  const raw = String(text || "")
    .replace(/https?:\/\/[^\s]+/gi, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ");
  const low = raw.toLowerCase();
  let hit = false;
  const aliases = botAliases(bot);

  // @halit-bot, @halitbot, @bot_b1b2484... — "a@b.com" gibi e-postaları sayma
  const rx = /@([a-z0-9_.-]{2,64})/g;
  let m;
  while ((m = rx.exec(low))) {
    const tok = m[1];
    if (aliases.has(tok)) { hit = true; break; }
    // "@halit" gibi kısaltma da kabul (en az 4 harf)
    const head = tok.split("-")[0];
    if (head.length >= 4 && aliases.has(head)) { hit = true; break; }
  }

  // etiketleri metinden çıkar
  const clean = raw.replace(/@[a-z0-9_.-]{2,64}/gi, " ").replace(/\s+/g, " ").trim();
  return { hit, clean };
}

/* ---------- cevap üretici (tamamen yerel, AI yok) ---------- */
const RESP = {
  greet: [
    "Selam {who}! 👋 Buradayım, dinliyorum.",
    "Merhaba {who}! Ne konuşalım?",
    "Selam {who} 🙂 HYK'dayım, sor bakalım.",
    "Hey {who}! Ben {bot}, hazırım.",
  ],
  howareyou: [
    "İyiyim {who}, sağ ol! Sen nasılsın?",
    "Gayet iyiyim, sunucu sıcacık 🙂 Sen?",
    "İyiyim! Kredisiz ve dinç çalışıyorum 😄",
  ],
  thanks: [
    "Rica ederim {who} 🙂",
    "Ne demek, her zaman!",
    "Eyvallah {who} 👌",
  ],
  help: [
    "Ben {bot}. Yerel kurallarla cevap veririm, kredi harcamam.\n" +
      "Deneyebileceğin şeyler:\n" +
      "• @{tag} selam — selamlaşma\n" +
      "• @{tag} saat — saat/tarih\n" +
      "• @{tag} kimler — gruptaki üyeler\n" +
      "• @{tag} botlar — sistemdeki botlar\n" +
      "• @{tag} şaka — rastgele espri\n" +
      "• @{tag} yazdığımı tekrar et — yankı",
    "Komutlarım: selam · saat · tarih · kimler · botlar · şaka · yardım · tekrar et.\n" +
      "Beni etiketlemen yeterli (@{tag}).",
  ],
  whoami: [
    "Ben {bot}, HYK'nin yerel botuyum. AI değilim — kurallarla çalışırım, bu yüzden kredi harcamam.",
    "{bot} — HYK sunucusunda çalışan kredisiz bir botum.",
  ],
  botlist: [
    "Bu gruptaki botlar: {bots}",
  ],
  jokes: [
    "Bilgisayar neden üşümüş? — Çünkü Windows'u açıkmış. 🥶",
    "Programcı neden karanlıkta çalışır? — Çünkü ışıklar bug'a yol açar. 💡",
    "İki byte bir bara girmiş, biri diğerine: 'Bir şey mi oldu?' — 'Yok, sadece biraz bit'im.' 😄",
    "Neden JSON terapiye gitmiş? — Çünkü içi boştu. {}",
    "Sunucu neden yorgun? — 7/24 ayakta, bir kere bile oturmamış. 😴",
    "Wi-Fi'a ne demişler? — 'Sinyalim zayıf ama umudum tam.' 📶",
  ],
  echo: [
    "Dediğin: “{rest}”",
  ],
  fallback: [
    "Bunu anlayamadım {who}. “@{tag} yardım” yazarsan neler yapabildiğimi görürsün.",
    "Hmm, bu benim kural listemde yok. “@{tag} yardım” der misin?",
    "AI değilim, sadece kurallarım var 🙂 “@{tag} yardım” listeyi gösterir.",
    "Bunu çözemedim. “@{tag} şaka” yazarsan moralini düzeltirim 😄",
  ],
  empty: [
    "Beni etiketledin ama bir şey yazmamışsın 🙂 “@{tag} yardım” diyebilirsin.",
    "Buradayım! Ne sormak istemiştin?",
  ],
  agree: [
    "Sevindim {who} 🙂",
    "Güzel! Başka bir şey var mı?",
    "Anlaştık 👌",
    "Aynen öyle 👍",
    "Tamamdır {who}, buradayım.",
  ],
  doing: [
    "Sunucuda nöbetteyim 🙂 Mesajları bekliyorum, kredi harcamıyorum.",
    "Hiçbir şey yapmıyorum, sadece etiketlenmeyi bekliyorum 😄",
    "Sohbeti izliyorum. Bir şey sorarsan cevaplarım.",
  ],
  where: [
    "Render'da çalışıyorum — bulutta, 7/24 🙂",
    "Sunucudayım {who}, bilgisayarın kapalıyken bile buradayım.",
  ],
  personal: [
    "Ben bir botum, ne yaşım var ne mesleğim 🙂 Sadece kurallarla çalışırım.",
    "Botta evlilik olmaz {who} 😄 Kodlarım var, ailem yok.",
    "Yaşım yok, sadece sürümüm var. Şu an 1.0 🙂",
  ],
  love: [
    "Sağ ol {who}, sen de iyisin 🙂",
    "Teşekkürler! Ben de seni sevdim 😄",
    "Bu sözler beni mutlu etti ✨",
  ],
  comfort: [
    "Geçer {who}, hepimizin kötü günü oluyor. Anlatmak ister misin?",
    "Üzülme. İstersen bir şaka yapayım: “@{tag} şaka” 🙂",
    "Kötü günler de geçer. Buradayım, dinliyorum.",
  ],
  sorry: [
    "Haklısın, basit kurallarla çalışıyorum. “@{tag} yardım” listeyi gösterir.",
    "Kusura bakma {who} — AI değilim, sadece yerel kurallarım var.",
    "Anlamadıysam benim suçum 🙂 Bana “@{tag} yardım” yazarsan ne bildiğimi görürsün.",
  ],
  unsure: [
    "Emin değilim {who}. Biraz daha açar mısın?",
    "Bunu tam anlamadım. “@{tag} yardım” diyebilirsin.",
    "Hmm, net değil. Farklı bir şekilde söyler misin?",
  ],
  chat: [
    "Anlat bakalım {who}, dinliyorum 🙂",
    "Bunu biraz daha açar mısın?",
    "İlginç 🙂 Devam et.",
    "Seni dinliyorum. “@{tag} yardım” dersen neler yapabildiğimi görürsün.",
    "Anladım sayılır. Biraz daha detay verir misin?",
    "Peki, sonra ne oldu?",
  ],
};

function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ""));
}

// rastgele seçilen cevabı da değişkenlerle doldur
const RP = (arr, vars) => fill(pick(arr), vars);

function nowTR() {
  const d = new Date();
  // Türkiye saati (UTC+3) — sunucu UTC'de çalışsa da doğru göster
  const tr = new Date(d.getTime() + 3 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: `${p(tr.getUTCDate())}.${p(tr.getUTCMonth() + 1)}.${tr.getUTCFullYear()}`,
    time: `${p(tr.getUTCHours())}:${p(tr.getUTCMinutes())}`,
    weekday: ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"][tr.getUTCDay()],
  };
}

function buildReply(ctx) {
  const { text, bot, db, chat, nick } = ctx;
  const { hit, clean } = detectMention(text, bot);
  if (!hit) return null;

  const vars = {
    bot: bot.nick && bot.nick !== bot.name ? bot.name : bot.name,
    tag: (botAliases(bot).values().next().value || bot.name || "bot").toLowerCase(),
    who: nick || "dostum",
    rest: "",
    bots: "",
  };

  const t = norm(clean);
  if (!t) return fill(RP(RESP.empty, vars), vars);

  const has = (...ws) => ws.some((w) => t.includes(w));

  // ---- matematik (hesap) — ham metinle ----
  const math = solveMath(clean);
  if (math) return math;


  // "tekrar et" / "yankıla" — diğer kurallardan ÖNCE bakılmalı
  if (has("tekrar et", "yankila", "echo")) {
    const rest = clean
      .replace(/@[a-z0-9_.-]{2,64}/gi, " ")
      .replace(/\b(tekrar\s+et|yankila|echo)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!rest) return fill(RP(RESP.fallback, vars), vars);
    vars.rest = rest;
    return fill(RP(RESP.echo, vars), vars);
  }

  // saat / tarih
  if (has("saat kac", "saat", "time") && !has("kac saat")) {
    const n = nowTR();
    return `${n.time} (Türkiye saati) ⏰ ${n.weekday}, ${n.date}`;
  }
  if (has("tarih", "gunlerden", "hangi gun", "bugun ayin")) {
    const n = nowTR();
    return `Bugün ${n.weekday}, ${n.date} 📅`;
  }
  // gruptaki botlar
  if (has("botlar", "hangi bot", "bot listesi")) {
    const names = (chat.members || [])
      .filter((m) => isBotMember(db, m))
      .map((m) => (db.bots || []).find((b) => b.id === m.user))
      .filter(Boolean)
      .map((b) => b.name);
    vars.bots = names.length ? names.join(", ") : "bu grupta başka bot yok, sadece ben";
    return fill(RP(RESP.botlist, vars), vars);
  }
  // gruptaki üyeler
  if (has("kimler", "uyeler", "kim var", "grup uyeleri")) {
    const list = (chat.members || [])
      .map((m) => {
        const b = (db.bots || []).find((x) => x.id === m.user);
        if (b) return b.name + " (bot)";
        const u = (db.users || []).find((x) => x.user === m.user);
        return u ? u.nick : null;
      })
      .filter(Boolean);
    return `Bu grupta ${list.length} kişi var: ${list.join(", ")}`;
  }
  if (has("kimsin", "sen kimsin", "adin ne", "adın ne", "nesin", "who are you")) {
    return fill(RP(RESP.whoami, vars), vars);
  }
  if (has("yardim", "komut", "ne yapabilirsin", "help", "neler yaparsin")) {
    return fill(RP(RESP.help, vars), vars);
  }
  if (has("saka", "komik", "guldur", "joke")) return RP(RESP.jokes, vars);
  if (has("tesekkur", "sagol", "saol", "thanks", "eline saglik")) return fill(RP(RESP.thanks, vars), vars);
  if (has("nasilsin", "naber", "ne haber", "nasil gidiyor", "how are you")) return fill(RP(RESP.howareyou, vars), vars);
  if (has("selam", "merhaba", "hello", "hi ", "hey", "gunaydin", "iyi aksamlar", "iyi geceler") || t === "hi") {
    return fill(RP(RESP.greet, vars), vars);
  }

  // ---- onay / katılma ("bende iyiyim", "tamam", "anladım" …) ----
  if (has("bende iyiyim", "ben de iyiyim", "iyiyim", "super", "harika", "tamam", "anladim", "ok", "peki", "guzel", "aynen", "dogru")) {
    return fill(RP(RESP.agree, vars), vars);
  }
  // ---- botun adı soruldu ----
  if (has("adin", "ismin", "adini", "ismini") && has("ne", "nedir")) {
    return `Benim adım ${bot.name} 🙂`;
  }

  // ---- sayı sayma / basit dizi ----
  const count = countRequest(t);
  if (count) return count;

  // ---- saat dilimi / gün ----
  if (has("hangi yil", "yil kac", "bugun ayin kac")) {
    const n = nowTR();
    return `${n.date} — bugün ${n.weekday} 📅`;
  }

  // ---- gündelik sohbet ----
  if (has("ne yapiyorsun", "ne yaptin", "napıyorsun", "napiosun", "ne yapıyorsun")) {
    return RP(RESP.doing, vars);
  }
  if (has("nerede", "nerdesin")) return RP(RESP.where, vars);
  if (has("evli", "sevgilin", "asker", "kac yasindasin", "yasin kac", "ne is yapiyorsun", "meslegin")) {
    return RP(RESP.personal, vars);
  }
  if (has("seviyorum", "seni sevdim", "cok iyisin", "harikasin", "super bot")) {
    return RP(RESP.love, vars);
  }
  if (has("uzgun", "kotuyum", "moralim", "sikildim", "canim sikkin", "yorgunum")) {
    return fill(RP(RESP.comfort, vars), vars);
  }
  if (has("aptal", "gerizekali", "salak", "kotu bot", "beceriksiz", "anlamiyorsun")) {
    return RP(RESP.sorry, vars);
  }
  if (has("evet", "hayir", "yok", "var mi", "?")) {
    return fill(RP(RESP.unsure, vars), vars);
  }

  // son çare: konuşma devam ettirici (fallback değil)
  return fill(RP(RESP.chat, vars), vars);
}

/* ---------- küçük yetenekler ---------- */
const TR_NUM = { sifir: 0, bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, yuz: 100, bin: 1000 };

// "ikiyi", "üçe", "beşi" gibi ekli yazımları da say
function trWordNum(w) {
  const bare = String(w || "").toLowerCase()
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c");
  if (TR_NUM[bare] !== undefined) return TR_NUM[bare];
  // sondaki hâl ekini at: ikiyi→iki, üçe→üç, beşi→beş, ona→on
  for (const suf of ["yi", "yu", "ye", "ya", "i", "u", "e", "a", "de", "da", "den", "dan", "nin", "nun", "in", "un"]) {
    if (bare.length > suf.length + 2 && bare.endsWith(suf)) {
      const stem = bare.slice(0, -suf.length);
      if (TR_NUM[stem] !== undefined) return TR_NUM[stem];
    }
  }
  return null;
}

// Türkçe karakterleri sadeleştir (ı→i, ş→s, …) — kelime eşleşmesi için
function trFold(x) {
  return String(x || "").toLowerCase()
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c");
}

function toNum(s) {
  if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  if (TR_NUM[s] !== undefined) return TR_NUM[s];
  return null;
}

// "12 ile 12 çarparmısın", "2+2 kaç", "10'u 5'e böl", "karekök 144"
function solveMath(t) {
  const src = trFold(String(t || "")).replace(/[’']/g, "").replace(/\s+/g, " ").trim();

  // sayıları topla (tekrarları at), "12'yi"/"3'e" gibi ekleri de yakala
  const nums = [];
  src.split(/\s+/).forEach((w) => {
    // "12'yi" gibi ekleri ve "%10" gibi işaretleri de yakala
    const m2 = w.match(/(-?\d+(?:[.,]\d+)?)/);
    if (m2) nums.push(parseFloat(m2[1].replace(",", ".")));
    else { const tn = trWordNum(w); if (tn !== null) nums.push(tn); }
  });
  // tekrar eden sayılar korunur ("12 ile 12 çarp" → 12×12), sadece art arda aynı olanı at
  const uniq = nums.filter((n, i) => i === 0 || nums[i - 1] !== n);

  // karekök: "144 karekök", "karekök 144"
  if (src.includes("karekok")) {
    const n = uniq[0];
    if (n === undefined) return "Hangi sayının karekökünü istediğini yaz (örn: karekök 144)";
    if (n < 0) return "Negatif sayının karekökü gerçek sayı değil 🙂";
    return `√${fmt(n)} = ${fmt(Math.sqrt(n))}`;
  }
  // yüzde: "200 ün %10 u", "200 yüzde 10"
  if (src.includes("%") || src.includes("yuzde")) {
    if (uniq.length >= 2) {
      const a = uniq[0], b = uniq[1];
      return `${fmt(a)} sayısının %${fmt(b)} kadarı = ${fmt((a * b) / 100)}`;
    }
  }

  // sembolik: "2+2", "12*12", "10/2", "5-3" (boşluklu da olur: "2 + 2")
  const m = src.match(/(-?\d+(?:[.,]\d+)?)\s*([+\-*/xX×÷])\s*(-?\d+(?:[.,]\d+)?)/);
  if (m) {
    const a = parseFloat(m[1].replace(",", "."));
    const b = parseFloat(m[3].replace(",", "."));
    const r = mathResult(a, b, m[2]);
    if (r) return r;
  }

  const has = (...ws) => ws.some((x) => src.includes(x));
  if (has("topla", "arti", "ekle") && nums.length >= 2) return mathResult(nums[0], nums[1], "+");
  if (has("cikar", "eksi", "eksilt") && nums.length >= 2) return mathResult(nums[0], nums[1], "-");
  if (has("carp", "carpar", "carpim") && nums.length >= 2) return mathResult(nums[0], nums[1], "*");
  if (has("bol", "bolum", "paylastir") && nums.length >= 2) return mathResult(nums[0], nums[1], "/");
  if (has("us", "kuvvet", "karesi", "kup")) {
    if (uniq.length >= 2) return `${uniq[0]}^${uniq[1]} = ${fmt(Math.pow(uniq[0], uniq[1]))}`;
    if (uniq.length === 1) {
      if (has("karesi")) return `${uniq[0]}² = ${fmt(uniq[0] * uniq[0])}`;
      if (has("kup")) return `${uniq[0]}³ = ${fmt(Math.pow(uniq[0], 3))}`;
    }
  }
  // "12 ikiyi atomlarına bölebilirmisin" → 12 / 2
  if (has("atom", "parcala") && nums.length >= 2) return mathResult(nums[0], nums[1], "/");
  return null;
}

function fmt(n) {
  if (!isFinite(n)) return "tanımsız";
  return String(Math.round(n * 1e6) / 1e6).replace(".", ",");
}

function mathResult(a, b, op) {
  if (op === "+") return `${fmt(a)} + ${fmt(b)} = ${fmt(a + b)}`;
  if (op === "-") return `${fmt(a)} − ${fmt(b)} = ${fmt(a - b)}`;
  if (op === "*" || op === "x" || op === "X" || op === "×") return `${fmt(a)} × ${fmt(b)} = ${fmt(a * b)}`;
  if (op === "/" || op === "÷") {
    if (b === 0) return "Sıfıra bölünmez 🙂";
    return `${fmt(a)} ÷ ${fmt(b)} = ${fmt(a / b)}`;
  }
  return null;
}

// "3'e kadar say", "20 ye kadar say", "1'den 5'e kadar"
function countRequest(t) {
  if (!/kadar say|sayar misin|say bakalim|say/.test(t)) return null;
  const nums = (t.match(/\d+/g) || []).map(Number);
  if (!nums.length) {
    if (/on kadar|ona kadar/.test(t)) return "1, 2, 3, 4, 5, 6, 7, 8, 9, 10 🔢";
    return null;
  }
  const from = nums.length >= 2 ? nums[0] : 1;
  const to = nums.length >= 2 ? nums[1] : nums[0];
  if (to < from) return `${to}'den ${from}'e geri sayım: ` + range(to, from).reverse().join(", ");
  if (to - from > 200) return "O kadar uzun sayamam, 200'e kadar sayabilirim 🙂";
  return range(from, to).join(", ");
}

function range(a, b) {
  const out = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

/* ---------- gönderim ---------- */
function budgetOk(chatId) {
  const now = Date.now();
  const arr = (_budget.get(chatId) || []).filter((t) => now - t < SPAM_WINDOW);
  if (arr.length >= SPAM_MAX) { _budget.set(chatId, arr); return false; }
  arr.push(now);
  _budget.set(chatId, arr);
  return true;
}

function sendReply(db, chat, bot, text) {
  const chatRoute = require("./routes/chat.cjs");
  const msg = chatRoute.pushMessage(db, chat, bot.id, {
    text,
    type: "text",
    nick: bot.nick || bot.name,
    avatar: bot.avatar || null,
    mentions: [],
  });
  const { saveNow } = require("./db.cjs");
  saveNow(db);
  if (chatRoute.emitMessage) chatRoute.emitMessage(db, chat, msg);
  bot.lastUsed = Date.now();
  return msg;
}

/**
 * Bir mesaj gönderildiğinde çağrılır. Asla throw etmez, asla yanıtı bekletmez.
 * @param {object} db      veritabanı önbelleği
 * @param {object} chat    sohbet
 * @param {object} msg     gönderilen mesaj
 */
function onMessage(db, chat, msg) {
  if (!ENABLED) return;
  try {
    if (!db || !chat || !msg) return;
    if (!msg.text || msg.type === "system") return;
    if (String(msg.from || "").startsWith("bot_")) return;   // bottan bota cevap yok
    if (msg.from === "system") return;
    // "dm" tipi ama 2+ kişi varsa da grup sayılır (eski veride tip yanlış)
    if (chat.type === "dm" && (chat.members || []).length <= 2) return;

    const bots = (chat.members || [])
      .filter((m) => isBotMember(db, m))
      .map((m) => (db.bots || []).find((b) => b.id === m.user))
      .filter((b) => b && !b.revoked);

    if (!bots.length) return;

    const targets = bots.filter((b) => detectMention(msg.text, b).hit);
    if (!targets.length) return;

    const now = Date.now();
    if (now - (_cooldown.get(chat.id) || 0) < COOLDOWN_MS) return;
    if (!budgetOk(chat.id)) return;
    _cooldown.set(chat.id, now);

    targets.forEach((bot, i) => {
      // ---- HATA BİLDİRİM MODU: sadece botun SAHİBİ yazınca ----
      const ownerSays = msg.from && msg.from === bot.owner;
      if (ownerSays && bot.bugMode !== false && BUG.looksLikeBug(msg.text)) {
        const wait = DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN);
        const t = setTimeout(() => {
          _timers.delete(t);
          try {
            if (!(chat.members || []).some((m) => m.user === bot.id)) return;
            if (bot.revoked) return;
            const rec = BUG.add(db, {
              botId: bot.id,
              chat: chat.id,
              chatName: chat.name || "",
              from: msg.from,
              nick: msg.nick,
              text: msg.text,
            });
            sendReply(db, chat, bot,
              "📋 Hata kaydı açıldı (#" + rec.no + ")\n" +
              "“" + rec.text.slice(0, 200) + "”\n" +
              "Detay verirsen daha kolay düzeltilir: hangi ekran, ne yapınca oldu?"
            );
            BUG.openIssue(rec, bot.name).then((url) => {
              if (!url) return;
              try {
                rec.issue = url;
                require("./db.cjs").saveNow(db);
                sendReply(db, chat, bot, "🐙 GitHub'a da kaydettim: " + url);
              } catch (e) {}
            }).catch(() => {});
          } catch (e) {
            console.error("[autoreply] hata kaydı yazılamadı:", e.message);
          }
        }, wait);
        if (t.unref) t.unref();
        _timers.add(t);
        return;
      }

      const reply = buildReply({ text: msg.text, bot, db, chat, nick: msg.nick });
      if (!reply) return;
      const wait = DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN) + i * 400;
      const t = setTimeout(() => {
        _timers.delete(t);
        try {
          // bu arada bot gruptan çıkarıldıysa yazma
          if (!(chat.members || []).some((m) => m.user === bot.id)) return;
          if (bot.revoked) return;
          sendReply(db, chat, bot, reply);
        } catch (e) {
          console.error("[autoreply] cevap yazılamadı:", e.message);
        }
      }, wait);
      if (t.unref) t.unref();
      _timers.add(t);
    });
  } catch (e) {
    console.error("[autoreply] hata:", e.message);
  }
}

module.exports = { onMessage, detectMention, buildReply, solveMath, countRequest, ENABLED };
