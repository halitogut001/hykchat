// lib/routes/auth.cjs — kayıt, giriş, çıkış, şifre sıfırlama, oturumlar
const { load, save, publicUser } = require("../db.cjs");
const A = require("../auth.cjs");
const mail = require("../mail.cjs");
const { json, readBody } = require("../http.cjs");

function meta(req) {
  return { ua: req.headers["user-agent"] || "", ip: req.socket.remoteAddress || "" };
}

async function handle(req, res, p) {
  const db = load();

  /* ---- kayıt ---- */
  if (p === "/api/register" && req.method === "POST") {
    const b = await readBody(req);
    const nick = String(b.nick || "").trim();
    const user = String(b.user || "").trim().toLowerCase();
    const mailAddr = String(b.mail || "").trim().toLowerCase();
    const pass = String(b.pass || "");

    if (nick.length < 2) return json(res, 400, { error: "Takma ad en az 2 karakter olmalı.", field: "nick" });
    if (!/^[a-z0-9_]{3,20}$/.test(user)) return json(res, 400, { error: "Kullanıcı adı 3-20 karakter; sadece a-z, 0-9, _", field: "user" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailAddr)) return json(res, 400, { error: "Geçerli bir e-posta gir.", field: "mail" });
    if (pass.length < 6) return json(res, 400, { error: "Şifre en az 6 karakter olmalı.", field: "pass" });
    if (db.users.some((u) => u.user === user)) return json(res, 409, { error: "Bu kullanıcı adı alınmış.", field: "user" });
    if (db.users.some((u) => u.mail === mailAddr)) return json(res, 409, { error: "Bu e-posta ile kayıt var.", field: "mail" });

    const { salt, hash } = A.hashPass(pass);
    const nu = {
      user, nick, mail: mailAddr, salt, hash,
      avatar: null, cover: null, bio: "", phone: "", birthday: "", location: "",
      status: "online", customStatus: "", accent: "#6c8cff", theme: "dark", language: "tr",
      notif: { messages: true, sounds: true, previews: true, mentions: true },
      privacy: { lastSeen: "everyone", readReceipts: true, profilePhoto: "everyone" },
      chatPrefs: {}, created: Date.now(), lastSeen: Date.now(),
    };
    db.users.push(nu);
    const tok = A.createSession(db, nu, meta(req));
    save(db);
    return json(res, 200, { ok: true, token: tok, user: publicUser(nu, nu) });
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
      if (!/^[a-z0-9_]{3,20}$/.test(nu)) return json(res, 400, { error: "Kullanıcı adı 3-20 karakter; sadece a-z, 0-9, _", field: "user" });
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
