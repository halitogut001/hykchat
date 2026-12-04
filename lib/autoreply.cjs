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
    .replace(/[^a-z0-9\s]/g, " ")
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
};

function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ""));
}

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
  if (!t) return fill(pick(RESP.empty), vars);

  const has = (...ws) => ws.some((w) => t.includes(w));

  // "tekrar et" / "yankıla" — diğer kurallardan ÖNCE bakılmalı
  if (has("tekrar et", "yankila", "echo")) {
    const rest = clean
      .replace(/@[a-z0-9_.-]{2,64}/gi, " ")
      .replace(/\b(tekrar\s+et|yankila|echo)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!rest) return fill(pick(RESP.fallback), vars);
    vars.rest = rest;
    return fill(pick(RESP.echo), vars);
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
    return fill(pick(RESP.botlist), vars);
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
    return fill(pick(RESP.whoami), vars);
  }
  if (has("yardim", "komut", "ne yapabilirsin", "help", "neler yaparsin")) {
    return fill(pick(RESP.help), vars);
  }
  if (has("saka", "komik", "guldur", "joke")) return pick(RESP.jokes);
  if (has("tesekkur", "sagol", "saol", "thanks", "eline saglik")) return fill(pick(RESP.thanks), vars);
  if (has("nasilsin", "naber", "ne haber", "nasil gidiyor", "how are you")) return fill(pick(RESP.howareyou), vars);
  if (has("selam", "merhaba", "hello", "hi ", "hey", "gunaydin", "iyi aksamlar", "iyi geceler") || t === "hi") {
    return fill(pick(RESP.greet), vars);
  }

  // kısa soru işaretli mesaj → nazik "bilmiyorum"
  return fill(pick(RESP.fallback), vars);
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

module.exports = { onMessage, detectMention, buildReply, ENABLED };
