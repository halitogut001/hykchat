// server.cjs — HYK mesajlaşma sunucusu (modüler)
const fs = require("fs");
const path = require("path");
const http = require("http");

/* ---------- .env yükle ---------- */
function loadEnv() {
  const f = path.join(__dirname, ".env");
  if (!fs.existsSync(f)) return;
  fs.readFileSync(f, "utf8").split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) return;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  });
}
loadEnv();

const { load, loadRemote, saveNow, DB_FILE, USE_PG } = require("./lib/db.cjs");
const { json, readBody, serveStatic } = require("./lib/http.cjs");
const A = require("./lib/auth.cjs");
const authRoutes = require("./lib/routes/auth.cjs");
const chatRoutes = require("./lib/routes/chat.cjs");
const liveRoutes = require("./lib/routes/live.cjs");
const agentRoutes = require("./lib/routes/agent.cjs");
const bugRoutes = require("./lib/routes/bugs.cjs");
const bakimRoutes = require("./lib/routes/bakim.cjs");
const adminRoutes = require("./lib/routes/admin.cjs");
const pushRoutes = require("./lib/routes/push.cjs");

const PORT = parseInt(process.env.PORT || "5177", 10);
const ROOT = __dirname;
const PUBLIC = path.join(__dirname, "public");
const MEDIA_DIR = path.join(process.env.DATA_DIR || path.join(ROOT, "data"), "media");

if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });

/* ---------- örnek veri (ilk açılışta) ---------- */
function seed() {
  const db = load();
  if (db.users.length > 0) return;

  const mk = (user, nick, mail, pass, bio) => {
    const h = A.hashPass(pass);
    return {
      user, nick, mail, salt: h.salt, hash: h.hash,
      avatar: null, cover: null, bio: bio || "", phone: "", birthday: "", location: "",
      status: "online", customStatus: "", accent: "#6c8cff", theme: "dark", language: "tr",
      notif: { messages: true, sounds: true, previews: true, mentions: true },
      privacy: { lastSeen: "everyone", readReceipts: true, profilePhoto: "everyone" },
      chatPrefs: {}, drafts: {}, created: Date.now(), lastSeen: Date.now(),
    };
  };

  // İlk yönetici hesabı: kullanıcı adı ve şifre ortam değişkeninden gelir.
  // ADMIN_USER / ADMIN_PASS yoksa örnek hesap OLUŞTURULMAZ.
  const au = (process.env.ADMIN_USER || "").trim().toLowerCase();
  const ap = (process.env.ADMIN_PASS || "").trim();
  if (au && ap) {
    db.users.push(mk(au, process.env.ADMIN_NICK || au, process.env.ADMIN_MAIL || (au + "@example.com"), ap, ""));
    saveNow(db);
    console.log(`Yönetici hesabı oluşturuldu: ${au}`);
  } else {
    console.log("Boş veritabanı. Kayıt sayfasından ilk hesap açılabilir (ADMIN_USER/ADMIN_PASS tanımlı değil).");
  }
}

/* ---------- sunucu ---------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  const p = url.pathname;

  // CORS ön kontrol
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Max-Age": "86400",
    });
    return res.end();
  }

  try {
    /* ---- medya servisi ---- */
    if (p.startsWith("/media/")) {
      const name = path.basename(p);
      const full = path.join(MEDIA_DIR, name);
      if (!fs.existsSync(full)) return json(res, 404, { error: "Dosya yok." });
      const ext = path.extname(full).toLowerCase();
      const types = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".pdf": "application/pdf", ".zip": "application/zip", ".txt": "text/plain; charset=utf-8" };
      const stat = fs.statSync(full);
      const size = stat.size;
      // ses/video oynatıcıları Range isteği atar; desteklenmezse <audio> hiç çalmaz
      const range = req.headers.range;
      const base = {
        "Content-Type": types[ext] || "application/octet-stream",
        "Cache-Control": "public, max-age=31536000",
        "Access-Control-Allow-Origin": "*",
        "Accept-Ranges": "bytes",
      };
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        let start = m && m[1] ? parseInt(m[1], 10) : 0;
        let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
        if (isNaN(start) || start < 0) start = 0;
        if (isNaN(end) || end >= size) end = size - 1;
        if (start > end) {
          res.writeHead(416, Object.assign({}, base, { "Content-Range": "bytes */" + size }));
          return res.end();
        }
        res.writeHead(206, Object.assign({}, base, {
          "Content-Range": "bytes " + start + "-" + end + "/" + size,
          "Content-Length": end - start + 1,
        }));
        return fs.createReadStream(full, { start, end }).pipe(res);
      }
      res.writeHead(200, Object.assign({}, base, { "Content-Length": size }));
      return fs.createReadStream(full).pipe(res);
    }

    /* ---- API ---- */
    if (p.startsWith("/api/")) {
      // health
      if (p === "/api/health") {
        const db = load();
        return json(res, 200, { ok: true, users: db.users.length, chats: db.chats.length, messages: db.messages.length, online: require("./lib/realtime.cjs").onlineUsers().length, ts: Date.now() });
      }

      // indirme bilgisi (uygulamalar): giriş GEREKMEZ, herkes görebilir
      if (p.startsWith("/api/download")) {
        const D = require("./lib/downloads.cjs");
        const tur = p.replace("/api/download", "").replace(/^\//, "") || "all";
        if (tur === "all") return json(res, 200, { windows: D.bilgi("windows"), android: D.bilgi("android") });
        const b = D.bilgi(tur);
        if (!b) return json(res, 404, { error: "Bilinmeyen platform." });
        return json(res, 200, b);
      }

      // canlı akış (SSE) — kendi cevabını yazar
      if (p === "/api/events") {
        const handled = await liveRoutes.handle(req, res, p, url);
        if (handled === true) return;
        // SSE yanıtı zaten yazıldıysa ikinci kez başlık yazmaya çalışma
        if (res.headersSent) return;
      }

      // sıra önemli: canlı akış modülü en sonda değil, ama SSE dalını yukarıda
      // hallettik; burada bir modül null dönerse sıradakine geçilir.
      // ---- uygulama (push) uçları: auth sonrası ----
      if (p.startsWith("/api/push/") || p === "/api/devices" || p === "/api/devices/remove") {
        const out = await pushRoutes(p, req, res, { db: load(), save: require("./lib/db.cjs").save, saveNowAsync: require("./lib/db.cjs").saveNowAsync });
        if (out !== false && out !== undefined) return;
        if (res.headersSent) return;
      }

      const mods = [bakimRoutes, agentRoutes, adminRoutes, bugRoutes, authRoutes, chatRoutes, liveRoutes];
      for (let i = 0; i < mods.length; i++) {
        const out = await mods[i].handle(req, res, p, url);
        if (out !== null && out !== undefined) return;
        if (res.headersSent) return;
      }
      return json(res, 404, { error: "Bilinmeyen uç: " + p });
    }

    /* ---- uygulama indirme dosyaları (/indir/HYK-Setup.exe, /indir/HYK.apk) ---- */
    if (p.startsWith("/indir/")) {
      const D = require("./lib/downloads.cjs");
      const ad = path.basename(p);
      const tam = path.join(D.KLASOR, ad);
      if (!fs.existsSync(tam)) return json(res, 404, { error: "Dosya henüz yayınlanmadı." });
      const st = fs.statSync(tam);
      const tip = ad.endsWith(".apk") ? "application/vnd.android.package-archive"
        : ad.endsWith(".exe") ? "application/vnd.microsoft.portable-executable"
        : "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": tip,
        "Content-Length": st.size,
        "Content-Disposition": 'attachment; filename="' + ad + '"',
        "Cache-Control": "public, max-age=600",
        "Access-Control-Allow-Origin": "*",
      });
      return fs.createReadStream(tam).pipe(res);
    }

    /* ---- statik ---- */
    // ana giriş: uygulama (oturum yoksa app.js login'e yönlendirir)
    if (p === "/" || p === "/index.html") return serveStatic(PUBLIC, "/index.html", res);
    // /css, /js, /img → public
    if (/^\/(css|js|img|fonts|assets)\//.test(p)) return serveStatic(PUBLIC, p, res);
    // favicon (tarayıcılar /favicon.ico ister)
    if (p === "/favicon.ico" || p === "/apple-touch-icon.png" || p === "/apple-touch-icon-precomposed.png") {
      return serveStatic(PUBLIC, "/favicon.ico", res);
    }
    if (p.endsWith(".webmanifest")) return serveStatic(PUBLIC, p, res);
    // kökteki diğer html dosyaları (login.html, contact.html, join.html …)
    if (p.endsWith(".html") || p === "/manifest.webmanifest" || p.endsWith(".webmanifest")) {
      if (fs.existsSync(path.join(PUBLIC, p))) return serveStatic(PUBLIC, p, res);
      return serveStatic(ROOT, p, res);
    }
    return serveStatic(PUBLIC, p, res);
  } catch (e) {
    if (res.headersSent) {
      // yanıt zaten yazıldı (SSE gibi): sadece günlüğe düş
      if (e && e.code !== "ERR_HTTP_HEADERS_SENT") console.error("Yanıt sonrası hata:", e.message);
      try { res.end(); } catch (e2) {}
      return;
    }
    console.error("Sunucu hatası:", e);
    if (!res.headersSent) json(res, 500, { error: "Sunucu hatası: " + e.message });
    else try { res.end(); } catch (e2) {}
  }
});

/* ---------- başlat ---------- */
(async () => {
  // İndirilebilir dosyaların parçalarını birleştir (HYK-Setup.exe 24MB x 4)
  try {
    const s = require("./public/indir/birlestir.cjs")();
    if (s.birlestirildi) console.log(`[indir] HYK-Setup.exe birleştirildi (${s.parca} parça, ${(s.boyut/1048576).toFixed(1)} MB)`);
    else console.log(`[indir] ${s.sebep}`);
  } catch (e) {
    console.error("[indir] birleştirme hatası:", e.message);
  }

  // Supabase bağlıysa önce buluttan gerçek veriyi çek
  await loadRemote();
  seed();

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`HYK sunucusu çalışıyor → http://127.0.0.1:${PORT}`);
    console.log(USE_PG ? "Veritabanı: Supabase (Postgres)" : `Veritabanı: ${DB_FILE}`);
  });
})();

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") console.error(`Port ${PORT} kullanımda. .env içindeki PORT'u değiştir.`);
  else console.error("Sunucu hatası:", e.message);
});

process.on("SIGINT", () => { saveNow(); process.exit(0); });
process.on("SIGTERM", () => { saveNow(); process.exit(0); });
