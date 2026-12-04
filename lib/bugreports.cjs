// lib/bugreports.cjs — Bot hata bildirimleri (kredisiz)
// ------------------------------------------------------------------
// Amaç: bot sahibi gruba "@botum buton çalışmıyor" yazdığında bot bunu
//       bir HATA KAYDI olarak saklar ve (isteğe bağlı) GitHub'a issue açar.
// Kredi harcamaz. Sadece botun SAHİBİNİN mesajlarını dinler.
//
// Kayıt: db.bugReports = [{ id, botId, chat, chatName, from, nick, text,
//                           ts, status: "open"|"fixed"|"closed", issue, note }]

const ISSUE_REPO = process.env.GH_REPO || "halitogut001/hykchat";
const GH_TOKEN = process.env.GH_TOKEN || "";
const MAX_REPORTS = 300;

/* ---------- hata mı, değil mi? ---------- */
// Türkçe ekleri sadeleştirerek ara
function fold(s) {
  return String(s || "").toLowerCase()
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c");
}

const BUG_WORDS = [
  "calismiyor", "calismio", "calismiyo", "bozuk", "bozuldu", "hata", "hatali",
  "acilmiyor", "acilmiyo", "gorunmuyor", "gitmiyor", "gelmiyor", "donuyor",
  "cokuyor", "coktu", "kirik", "bug", "error", "sorun", "problem",
  "duzelt", "tamir", "yanlis", "gelmedi", "yuklenmiyor", "yuklenmedi",
  "ses yok", "ses gelmiyor", "bos ekran", "beyaz ekran", "islevsiz", "iptal",
];

const NOT_BUG = ["sagol", "tesekkur", "tsk", "eline saglik", "harika", "super", "guzel oldu", "duzeldi"];

function looksLikeBug(text) {
  const t = fold(text);
  if (!t || t.length < 4) return false;
  if (NOT_BUG.some((w) => t.includes(w))) return false;
  return BUG_WORDS.some((w) => t.includes(w));
}

/* ---------- kayıt ---------- */
function nextNo(db) {
  const list = db.bugReports || [];
  return list.reduce((m, r) => Math.max(m, r.no || 0), 0) + 1;
}

function add(db, opts) {
  if (!db.bugReports) db.bugReports = [];
  const no = nextNo(db);
  const rec = {
    id: "bug_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    no,
    botId: opts.botId,
    chat: opts.chat,
    chatName: opts.chatName || "",
    from: opts.from,
    nick: opts.nick || opts.from,
    text: String(opts.text || "").slice(0, 500),
    ts: Date.now(),
    status: "open",
    issue: null,
    note: "",
  };
  db.bugReports.push(rec);
  // sınır: en eski kayıtları at (kapalı olanlardan başlayarak)
  if (db.bugReports.length > MAX_REPORTS) {
    const closed = db.bugReports.filter((r) => r.status !== "open");
    const open = db.bugReports.filter((r) => r.status === "open");
    db.bugReports = open.concat(closed).slice(-MAX_REPORTS);
  }
  return rec;
}

/* ---------- GitHub issue (isteğe bağlı, sessiz hata) ---------- */
async function openIssue(rec, botName) {
  if (!GH_TOKEN) return null;
  try {
    const body = [
      "**HYK botu üzerinden bildirildi**",
      "",
      "> " + rec.text.replace(/\n/g, "\n> "),
      "",
      "| Alan | Değer |",
      "|---|---|",
      "| Bildiren | " + rec.nick + " (`" + rec.from + "`) |",
      "| Bot | " + botName + " (`" + rec.botId + "`) |",
      "| Grup | " + (rec.chatName || "—") + " (`" + rec.chat + "`) |",
      "| Zaman | " + new Date(rec.ts).toISOString() + " |",
      "| Kayıt no | #" + rec.no + " |",
    ].join("\n");
    const r = await fetch("https://api.github.com/repos/" + ISSUE_REPO + "/issues", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + GH_TOKEN,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "hyk-bot",
      },
      body: JSON.stringify({
        title: "[Bot bildirimi #" + rec.no + "] " + rec.text.split("\n")[0].slice(0, 80),
        body,
        labels: ["bot-bildirimi"],
      }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d.html_url || null;
  } catch (e) {
    return null;
  }
}

module.exports = { looksLikeBug, add, openIssue, fold, ISSUE_REPO, GH_TOKEN };
