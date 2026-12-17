// lib/routes/auth.cjs — kayıt, giriş, çıkış, şifre sıfırlama, oturumlar
const { load, save, publicUser } = require("../db.cjs");
const A = require("../auth.cjs");
const mail = require("../mail.cjs");
const { json, readBody } = require("../http.cjs");

function meta(req) {
  return { ua: req.headers["user-agent"] || "", ip: req.socket.remoteAddress || "" };
}

/* ---------- Kayıt doğrulama (kod) yardımcıları ---------- */
const CODE_TTL_MS = 15 * 60 * 1000;   // kod 15 dakika geçerli
const MAX_TRIES = 5;                   // 5 yanlış denemede kod yanar
const MAX_CODES_PER_MAIL = 3;          // 15 dk'da aynı e-postaya en fazla 3 kod
const MAX_CODES_PER_IP = 5;            // saatte aynı IP'den en fazla 5 kod
const MAX_PENDING = 200;               // bellekte tutulan bekleyen kayıt sınırı

function ipOf(req) {
  const f = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return f || req.socket.remoteAddress || "";
}

/* Süresi geçmiş bekleyen kayıtları temizle */
function prunePending(db) {
  const now = Date.now();
  db.pendingUsers = (db.pendingUsers || []).filter((x) => x.expires > now);
  if (db.pendingUsers.length > MAX_PENDING) db.pendingUsers = db.pendingUsers.slice(-MAX_PENDING);
}

/* Kod isteme oranı: e-posta (15 dk) ve IP (1 saat) başına */
function kodIzinVar(db, mailAddr, ip) {
  const now = Date.now();
  const pencere = 15 * 60 * 1000;
  db.regAttempts = (db.regAttempts || []).filter((a) => now - a.ts < 60 * 60 * 1000);

  const mailSay = db.regAttempts.filter((a) => a.mail === mailAddr && now - a.ts < pencere).length;
  if (mailSay >= MAX_CODES_PER_MAIL) {
    return { ok: false, error: "Bu e-postaya çok fazla kod istendi. 15 dakika sonra tekrar dene.", field: "mail" };
  }
  const ipSay = db.regAttempts.filter((a) => a.ip === ip && now - a.ts < 60 * 60 * 1000).length;
  if (ipSay >= MAX_CODES_PER_IP) {
    return { ok: false, error: "Çok fazla kayıt denemesi. 1 saat sonra tekrar dene." };
  }
  return { ok: true };
}

function kodKaydet(db, mailAddr, ip) {
  db.regAttempts = (db.regAttempts || []).filter((a) => Date.now() - a.ts < 60 * 60 * 1000);
  db.regAttempts.push({ mail: mailAddr, ip, ts: Date.now() });
}

/* Kullanıcı adı / e-posta hem gerçek kullanıcılarda hem bekleyen kayıtlarda dolu mu? */
function adAlinmis(db, user, mailAddr, haric) {
  const u = (db.users || []).some((x) => x.user === user);
  const m = (db.users || []).some((x) => x.mail === mailAddr);
  const pu = (db.pendingUsers || []).some((x) => x.user === user && x.id !== haric);
  const pm = (db.pendingUsers || []).some((x) => x.mail === mailAddr && x.id !== haric);
  return { user: u || pu, mail: m || pm };
}

/* ---- kullanıcı adı kuralı (tek yer) ----
   İnsanlar istedikleri adı kullanabilsin: Türkçe harfler (ç ğ ı İ ö ş ü) ve nokta/tire de olur.
   Boşluk, @, / ve görünmez karakterler yasak (etiketleme ve URL bozulmasın). */
const USER_RE = /^[\p{L}\p{N}_.\-]{3,20}$/u;
const USER_HATA = "Kullanıcı adı 3-20 karakter olmalı; harf, rakam, nokta, tire ve _ kullanabilirsin (boşluk ve @ olmaz).";
function userGecerli(u) {
  const v = String(u || "").trim();
  if (!USER_RE.test(v)) return false;
  if (/[.\-]{2,}/.test(v)) return false;      // "a..b", "a--b" olmasın
  if (/^[.\-]|[.\-]$/.test(v)) return false;  // başta/sonda nokta-tire olmasın
  return true;
}

// Güvenli tazeleme: SADECE OKUMA. Kayıt yazan yollar (save) için ensureFresh KULLANILMAZ.
// Çünkü o yollar `db = load()` aldıktan sonra kayıt eklerse, ensureFresh belleği bulutla
// değiştirdiğinde eklenen kayıt (ör. yeni oturum) kaybolur → "giriş yapıldı ama oturum yok".
async function tazele() {
  const DB = require("../db.cjs");
  const bos = !DB.load().users.length;
  const eski = !DB.loadedAt() || Date.now() - DB.loadedAt() > DB.TAZE_MS;
  if (bos || eski) await DB.ensureFresh();
}

async function handle(req, res, p) {
  // Giriş/oturum uçları: bellek eskimişse (ya da boşsa) önce buluttan tazele.
  // Sunucu uyandığında eski anlık görüntüyle açılıp "kullanıcı yok" demesin.
  await tazele();
  const db = load();

  /* ---- kayıt ---- */
  /* ---- kayıt 1/2: e-posta doğrulama kodu gönder (hesap AÇILMAZ) ---- */
  if (p === "/api/register/start" && req.method === "POST") {
    const b = await readBody(req);
    const nick = String(b.nick || "").trim();
    const user = String(b.user || "").trim().toLowerCase();
    const mailAddr = String(b.mail || "").trim().toLowerCase();
    const pass = String(b.pass || "");

    if (nick.length < 2) return json(res, 400, { error: "Takma ad en az 2 karakter olmalı.", field: "nick" });
    if (!userGecerli(user)) return json(res, 400, { error: USER_HATA, field: "user" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailAddr)) return json(res, 400, { error: "Geçerli bir e-posta gir.", field: "mail" });
    if (pass.length < 6) return json(res, 400, { error: "Şifre en az 6 karakter olmalı.", field: "pass" });

    const dolu = adAlinmis(db, user, mailAddr);
    // Aynı kişi tekrar deniyorsa (aynı e-posta VEYA aynı kullanıcı adı) engelleme;
    // oran sınırı (MAX_CODES_PER_MAIL) yine devrede. Başkası almak isterse reddet.
    // "Kendi denemesi" SADECE aynı e-posta ile olur; kullanıcı adı her zaman rezerve.
    const kendiDenemesi = (db.pendingUsers || []).some(
      (x) => x.mail === mailAddr && x.expires > Date.now()
    );
    if (dolu.user && !kendiDenemesi) return json(res, 409, { error: "Bu kullanıcı adı alınmış.", field: "user" });
    if (dolu.mail && !kendiDenemesi) return json(res, 409, { error: "Bu e-posta ile kayıt var.", field: "mail" });

    const ip = ipOf(req);
    const izin = kodIzinVar(db, mailAddr, ip);
    if (!izin.ok) return json(res, 429, { error: izin.error, field: izin.field });

    // bu kişinin (mail veya kullanıcı adı eşleşen) bekleyen eski kayıtlarını düşür
    db.pendingUsers = (db.pendingUsers || []).filter((x) => x.mail !== mailAddr && x.user !== user);

    const code = A.code6();
    const { salt, hash } = A.hashPass(pass);
    const id = "pending_" + A.token().slice(0, 16);
    db.pendingUsers.push({
      id, nick, user, mail: mailAddr, salt, hashPass: hash,
      codeHash: A.sha(code), created: Date.now(), expires: Date.now() + CODE_TTL_MS,
      tries: 0, used: false, ip,
    });
    kodKaydet(db, mailAddr, ip);
    save(db);

    try {
      await mail.send(
        mailAddr, nick,
        "HYK — Kayıt doğrulama kodun: " + code,
        mail.verifyEmailHtml(code, nick),
        "HYK kayıt doğrulama kodun: " + code + "\n15 dakika geçerli."
      );
    } catch (e) {
      // E-posta gitmediyse kayıt AÇILMAZ (onaylanan davranış: güvenli)
      db.pendingUsers = (db.pendingUsers || []).filter((x) => x.id !== id);
      save(db);
      console.error("[register/start] mail hatası:", e.message);
      return json(res, 502, { error: "Doğrulama e-postası gönderilemedi. Birkaç dakika sonra tekrar dene." });
    }

    return json(res, 200, { ok: true, pending: id, mail: mailAddr, ttl: Math.floor(CODE_TTL_MS / 1000) });
  }

  /* ---- kayıt 2/2: kodu doğrula, hesabı ŞİMDİ oluştur ---- */
  if (p === "/api/register/verify" && req.method === "POST") {
    const b = await readBody(req);
    const pending = String(b.pending || "").trim();
    const code = String(b.code || "").trim();

    if (!pending) return json(res, 400, { error: "Kayıt oturumu bulunamadı, baştan dene." });
    if (!/^\d{6}$/.test(code)) return json(res, 400, { error: "6 haneli kodu gir.", field: "code" });

    const rec = (db.pendingUsers || []).find((x) => x.id === pending && !x.used);
    if (!rec) return json(res, 404, { error: "Kayıt süresi doldu. Baştan dene." });
    if (rec.expires < Date.now()) {
      db.pendingUsers = (db.pendingUsers || []).filter((x) => x.id !== rec.id);
      save(db);
      return json(res, 410, { error: "Kodun süresi doldu. Yeni kod iste.", expired: true });
    }
    if (rec.tries >= MAX_TRIES) {
      db.pendingUsers = (db.pendingUsers || []).filter((x) => x.id !== rec.id);
      save(db);
      return json(res, 429, { error: "Çok fazla yanlış deneme. Baştan kayıt ol.", expired: true });
    }

    if (A.sha(code) !== rec.codeHash) {
      rec.tries = (rec.tries || 0) + 1;
      save(db);
      const kalan = MAX_TRIES - rec.tries;
      return json(res, 400, { error: kalan > 0 ? "Kod yanlış. " + kalan + " deneme hakkın kaldı." : "Çok fazla yanlış deneme. Baştan kayıt ol.", field: "code", kalan });
    }

    // son kontrol: bu arada ad alınmış olabilir
    const dolu = adAlinmis(db, rec.user, rec.mail, rec.id);
    if (dolu.user || dolu.mail) {
      db.pendingUsers = (db.pendingUsers || []).filter((x) => x.id !== rec.id);
      save(db);
      return json(res, 409, { error: "Bu kullanıcı adı veya e-posta artık alınmış. Başka bir tane seç.", field: dolu.user ? "user" : "mail" });
    }

    const nu = {
      user: rec.user, nick: rec.nick, mail: rec.mail, salt: rec.salt, hash: rec.hashPass,
      mailVerified: true, verifiedAt: Date.now(),
      avatar: null, cover: null, bio: "", phone: "", birthday: "", location: "",
      status: "online", customStatus: "", accent: "#6c8cff", theme: "dark", language: "tr",
      notif: { messages: true, sounds: true, previews: true, mentions: true },
      privacy: { lastSeen: "everyone", readReceipts: true, profilePhoto: "everyone" },
      chatPrefs: {}, created: Date.now(), lastSeen: Date.now(),
    };
    db.users.push(nu);
    db.pendingUsers = (db.pendingUsers || []).filter((x) => x.id !== rec.id);
    const tok = A.createSession(db, nu, meta(req));
    save(db);
    return json(res, 200, { ok: true, token: tok, user: publicUser(nu, nu) });
  }

  /* ---- kayıt: kodu tekrar gönder ---- */
  if (p === "/api/register/resend" && req.method === "POST") {
    const b = await readBody(req);
    const pending = String(b.pending || "").trim();
    const rec = (db.pendingUsers || []).find((x) => x.id === pending && !x.used);
    if (!rec) return json(res, 404, { error: "Kayıt süresi doldu. Baştan dene." });

    const ip = ipOf(req);
    const izin = kodIzinVar(db, rec.mail, ip);
    if (!izin.ok) return json(res, 429, { error: izin.error, field: izin.field });

    const code = A.code6();
    rec.codeHash = A.sha(code);
    rec.expires = Date.now() + CODE_TTL_MS;
    rec.tries = 0;
    kodKaydet(db, rec.mail, ip);
    save(db);

    try {
      await mail.send(
        rec.mail, rec.nick,
        "HYK — Kayıt doğrulama kodun: " + code,
        mail.verifyEmailHtml(code, rec.nick),
        "HYK kayıt doğrulama kodun: " + code + "\n15 dakika geçerli."
      );
    } catch (e) {
      console.error("[register/resend] mail hatası:", e.message);
      return json(res, 502, { error: "Doğrulama e-postası gönderilemedi. Birkaç dakika sonra tekrar dene." });
    }
    return json(res, 200, { ok: true, pending: rec.id, mail: rec.mail });
  }

  /* ---- kayıt (eski uç: doğrulamasız) — kapatıldı, kodlu akışa yönlendirir ---- */
  if (p === "/api/register" && req.method === "POST") {
    return json(res, 410, { error: "Kayıt artık e-posta doğrulaması istiyor. Sayfayı yenile (Ctrl+Shift+R) ve tekrar dene." });
  }

  /* ---- giriş ---- */
  if (p === "/api/login" && req.method === "POST") {
    const b = await readBody(req);
    const id = String(b.id || "").trim().toLowerCase();
    const pass = String(b.pass || "");
    const u = db.users.find((x) => x.user === id || x.mail === id);
    if (!u || !A.checkPass(pass, u.salt, u.hash)) return json(res, 401, { error: "Kullanıcı adı/e-posta veya şifre hatalı." });
    // ban kontrolü
    const ADM = require("../admin.cjs");
    if (u.banned && ADM.isBanned(u)) {
      const bi = ADM.banInfo(u);
      const bitis = bi.permanent ? "kalıcı" : new Date(bi.until).toLocaleString("tr-TR");
      return json(res, 403, {
        error: "Bu hesap askıya alınmış. Bitiş: " + bitis + (bi.reason ? " · Sebep: " + bi.reason : ""),
        banned: true,
        ban: bi,
      });
    }
    if (u.banned) u.banned = null; // süresi dolmuş
    u.lastSeen = Date.now();
    const tok = A.createSession(db, u, meta(req));
    save(db);
    return json(res, 200, { ok: true, token: tok, user: publicUser(u, u) });
  }

  /* ---- ben kimim ---- */
  if (p === "/api/me" && req.method === "GET") {
    const u = A.authUser(req, db);
    if (!u) return json(res, 401, { error: "Oturum yok." });
    return json(res, 200, { user: publicUser(u, u) });
  }

  /* ---- çıkış ---- */
  if (p === "/api/logout" && req.method === "POST") {
    const h = req.headers["authorization"] || "";
    const tok = h.replace(/^Bearer\s+/i, "").trim();
    db.sessions = db.sessions.filter((s) => s.token !== tok);
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---- profil güncelle ---- */
  if (p === "/api/profile" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const b = await readBody(req);

    if (b.nick !== undefined) {
      const nick = String(b.nick).trim();
      if (nick.length < 2) return json(res, 400, { error: "Takma ad en az 2 karakter olmalı.", field: "nick" });
      me.nick = nick;
    }
    if (b.user !== undefined) {
      const nu = String(b.user).trim().toLowerCase();
      if (!userGecerli(nu)) return json(res, 400, { error: USER_HATA, field: "user" });
      if (db.users.some((u) => u.user === nu && u.user !== me.user)) return json(res, 409, { error: "Bu kullanıcı adı alınmış.", field: "user" });
      const old = me.user;
      me.user = nu;
      db.sessions.forEach((s) => { if (s.user === old) s.user = nu; });
    }
    if (b.mail !== undefined) {
      const m2 = String(b.mail).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m2)) return json(res, 400, { error: "Geçerli bir e-posta gir.", field: "mail" });
      if (db.users.some((u) => u.mail === m2 && u.user !== me.user)) return json(res, 409, { error: "Bu e-posta ile kayıt var.", field: "mail" });
      me.mail = m2;
    }

    ["bio", "location", "birthday", "phone", "customStatus", "accent", "theme", "language"].forEach((f) => {
      if (b[f] !== undefined) me[f] = String(b[f]).slice(0, 500);
    });
    if (b.status !== undefined) me.status = String(b.status);
    if (b.avatar !== undefined) me.avatar = b.avatar || null;
    if (b.cover !== undefined) me.cover = b.cover || null;
    if (b.notif !== undefined) me.notif = Object.assign({}, me.notif || {}, b.notif);
    if (b.privacy !== undefined) me.privacy = Object.assign({}, me.privacy || {}, b.privacy);
    if (b.chatPrefs !== undefined) me.chatPrefs = Object.assign({}, me.chatPrefs || {}, b.chatPrefs);

    save(db);
    return json(res, 200, { ok: true, user: publicUser(me, me) });
  }

  /* ---- şifre değiştir ---- */
  if (p === "/api/change-password" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const b = await readBody(req);
    if (!A.checkPass(String(b.current || ""), me.salt, me.hash)) return json(res, 400, { error: "Mevcut şifre hatalı.", field: "current" });
    const next = String(b.next || "");
    if (next.length < 6) return json(res, 400, { error: "Yeni şifre en az 6 karakter olmalı.", field: "next" });
    const h2 = A.hashPass(next);
    me.salt = h2.salt;
    me.hash = h2.hash;
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---- oturum cihazları ---- */
  if (p === "/api/sessions" && req.method === "GET") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const list = db.sessions
      .filter((s) => s.user === me.user)
      .map((s) => ({
        id: s.token.slice(0, 10),
        current: s.token === me._token,
        device: s.device || A.deviceFromUA(s.ua || ""),
        created: s.created,
        lastUsed: s.lastUsed || s.created,
        ip: s.ip,
      }))
      .sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || b.created - a.created);
    return json(res, 200, { sessions: list });
  }

  if (p === "/api/sessions/revoke" && req.method === "POST") {
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });
    const b = await readBody(req);
    const id = String(b.id || "");
    db.sessions = db.sessions.filter((s) => !(s.user === me.user && s.token.slice(0, 10) === id));
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---- şifremi unuttum ---- */
  if (p === "/api/forgot" && req.method === "POST") {
    const b = await readBody(req);
    const m2 = String(b.mail || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m2)) return json(res, 400, { error: "Geçerli bir e-posta gir." });
    const u = db.users.find((x) => x.mail === m2);
    if (!u) {
      // e-postanın kayıtlı olup olmadığını sızdırma
      console.log("[forgot] kayıtsız e-posta:", m2);
      return json(res, 200, { ok: true, sent: true });
    }

    const last = (db.resetCodes || []).filter((c) => c.mail === m2).sort((a, b2) => b2.created - a.created)[0];
    if (last && Date.now() - last.created < 60000) return json(res, 429, { error: "Çok sık kod istedin. 1 dakika sonra tekrar dene." });

    const code = A.code6();
    db.resetCodes = (db.resetCodes || []).filter((c) => c.mail !== m2);
    db.resetCodes.push({ mail: m2, user: u.user, codeHash: A.sha(code), created: Date.now(), expires: Date.now() + 15 * 60 * 1000, tries: 0, used: false });
    save(db);

    try {
      await mail.send(u.mail, u.nick, "HYK — Şifre sıfırlama kodun: " + code, mail.codeEmailHtml(code, u.nick), `HYK şifre sıfırlama kodun: ${code}\n15 dakika geçerli.`);
    } catch (e) {
      console.error("[forgot] e-posta gönderilemedi:", e.message);
      // Ücretsiz/demo kurulumda e-posta gitmezse kullanıcı kilitli kalmasın:
      // kod sunucu konsoluna yazılır ve istemciye "e-posta gönderilemedi" denir.
      if (process.env.SHOW_RESET_CODE === "1") {
        console.log("[forgot] " + u.user + " için kod: " + code);
        return json(res, 200, { ok: true, sent: false, demo: true, hint: "E-posta gönderilemedi; kod sunucu konsolunda." });
      }
      return json(res, 502, { error: "E-posta gönderilemedi: " + e.message });
    }
    return json(res, 200, { ok: true, sent: true });
  }

  if (p === "/api/verify-code" && req.method === "POST") {
    const b = await readBody(req);
    const m2 = String(b.mail || "").trim().toLowerCase();
    const code = String(b.code || "").trim();
    const rec = (db.resetCodes || []).find((c) => c.mail === m2 && !c.used);
    if (!rec) return json(res, 400, { error: "Kod isteği bulunamadı. Yeniden kod iste." });
    if (rec.expires < Date.now()) return json(res, 400, { error: "Kodun süresi doldu. Yeni kod iste." });
    if (rec.tries >= 5) return json(res, 429, { error: "Çok fazla yanlış deneme. Yeni kod iste." });
    if (A.sha(code) !== rec.codeHash) {
      rec.tries++;
      save(db);
      return json(res, 400, { error: "Kod yanlış. Kalan deneme: " + (5 - rec.tries) });
    }
    const rt = A.token();
    rec.resetToken = rt;
    rec.used = true;
    save(db);
    return json(res, 200, { ok: true, resetToken: rt });
  }

  if (p === "/api/reset-password" && req.method === "POST") {
    const b = await readBody(req);
    const m2 = String(b.mail || "").trim().toLowerCase();
    const rt = String(b.resetToken || "");
    const pass = String(b.pass || "");
    if (pass.length < 6) return json(res, 400, { error: "Şifre en az 6 karakter olmalı." });
    const rec = (db.resetCodes || []).find((c) => c.mail === m2 && c.resetToken === rt && c.used);
    if (!rec) return json(res, 400, { error: "Sıfırlama bileti geçersiz. Baştan başla." });
    if (rec.expires + 10 * 60 * 1000 < Date.now()) return json(res, 400, { error: "Sıfırlama süresi doldu. Baştan başla." });
    const u = db.users.find((x) => x.mail === m2);
    if (!u) return json(res, 404, { error: "Kullanıcı bulunamadı." });
    const h2 = A.hashPass(pass);
    u.salt = h2.salt;
    u.hash = h2.hash;
    db.sessions = db.sessions.filter((s) => s.user !== u.user);
    db.resetCodes = (db.resetCodes || []).filter((c) => c.mail !== m2);
    save(db);
    return json(res, 200, { ok: true });
  }

  return null;
}

module.exports = { handle };
