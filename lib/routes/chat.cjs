// lib/routes/chat.cjs — sohbetler, mesajlar, tepkiler, anket, galeri, arama
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { load, save, uid, findUser, publicUser } = require("../db.cjs");
const A = require("../auth.cjs");
const C = require("../chats.cjs");
const R = require("../realtime.cjs");
const { json, readBody } = require("../http.cjs");
const NLP = require("../nlp.cjs");
const SPAM = require("../spam.cjs");

const MEDIA_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, "..", "..", "data"), "media");

/* ---------- medya kaydet (base64) ---------- */
// SUPABASE_URL + SUPABASE_SECRET_KEY varsa Supabase Storage'a, yoksa yerel diske yazar.
const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SB_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || "";
const SB_BUCKET = process.env.SUPABASE_BUCKET || "media";
const USE_SB = !!(SB_URL && SB_KEY);

function mediaKind(mime) {
  return mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "file";
}

function parseMedia(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  // NOT: codecs listesi virgul icerebilir (video/webm;codecs=vp9,opus),
  // bu yuzden ";base64," ayiricisina kadar tembel eslesme kullaniyoruz.
  const m = dataUrl.match(/^data:(.+?);base64,([\s\S]+)$/);
  if (!m) return null;
  const mime = m[1].split(";")[0].trim(); // "audio/webm;codecs=opus" -> "audio/webm"
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 10 * 1024 * 1024) throw new Error("Dosya 10 MB'tan büyük.");
  return { mime, buf };
}

async function uploadToStorage(name, buf, mime) {
  const url = `${SB_URL}/storage/v1/object/${SB_BUCKET}/${encodeURIComponent(name)}`;
  const r = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SB_KEY}`,
      apikey: SB_KEY,
      "Content-Type": mime,
      "x-upsert": "true",
    },
    body: buf,
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error("Storage yükleme hatası (" + r.status + "): " + t.slice(0, 160));
  }
  return `${SB_URL}/storage/v1/object/public/${SB_BUCKET}/${encodeURIComponent(name)}`;
}

/** Supabase Storage'dan tek dosya sil. Hata yutulur (dosya zaten yoksa sorun değil). */
async function deleteFromStorage(name) {
  if (!USE_SB || !name) return false;
  try {
    const url = `${SB_URL}/storage/v1/object/${SB_BUCKET}/${encodeURIComponent(name)}`;
    const r = await fetch(url, { method: "DELETE", headers: { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY } });
    return r.ok;
  } catch (e) { return false; }
}

function saveMediaLocal(buf, mime, originalName, name) {
  if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const fname = name || (uid("m") + "." + (mime.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 6));
  fs.writeFileSync(path.join(MEDIA_DIR, fname), buf);
  return { url: "/media/" + fname, name: originalName || fname, mime, size: buf.length, kind: mediaKind(mime) };
}

// Eski senkron çağrı yerleri için: yerel disk
function saveMedia(dataUrl, originalName) {
  const parsed = parseMedia(dataUrl);
  if (!parsed) return null;
  return saveMediaLocal(parsed.buf, parsed.mime, originalName);
}

// Asenkron sürüm: Supabase varsa oraya yükler, olmazsa yerel diske düşer
async function saveMediaAsync(dataUrl, originalName) {
  const parsed = parseMedia(dataUrl);
  if (!parsed) return null;
  const { buf, mime } = parsed;
  const name = uid("m") + "." + (mime.split("/")[1] || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 6);
  if (USE_SB) {
    try {
      const url = await uploadToStorage(name, buf, mime);
      return { url, name: originalName || name, mime, size: buf.length, kind: mediaKind(mime) };
    } catch (e) {
      console.error("[media] " + e.message + " → yerel diske yazılıyor");
    }
  }
  return saveMediaLocal(buf, mime, originalName, name);
}

/* ---------- link önizleme (ücretsiz, sunucu tarafı, önbellekli) ---------- */
const previewCache = new Map();
function fetchPreview(url) {
  return new Promise((resolve) => {
    if (previewCache.has(url)) return resolve(previewCache.get(url));
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return resolve(null);
      const https = require("https");
      const http = require("http");
      const mod = u.protocol === "https:" ? https : http;
      const req = mod.get(
        url,
        { headers: { "User-Agent": "Mozilla/5.0 (compatible; HYKBot/1.0)", Accept: "text/html" }, timeout: 6000 },
        (r) => {
          if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
            r.resume();
            return resolve({ url, title: u.hostname, description: "", image: null });
          }
          let html = "";
          let size = 0;
          r.on("data", (c) => {
            size += c.length;
            if (size < 300000) html += c;
          });
          r.on("end", () => {
            const pick = (re) => {
              const m = html.match(re);
              return m ? m[1].trim().replace(/\s+/g, " ").slice(0, 200) : "";
            };
            const title =
              pick(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) ||
              pick(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)/i) ||
              pick(/<title[^>]*>([^<]+)<\/title>/i) ||
              u.hostname;
            const description =
              pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i) ||
              pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i);
            let image = pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i);
            if (image && image.startsWith("/")) image = u.origin + image;
            if (image && !/^https?:/.test(image)) image = "";
            const data = { url, title, description, image: image || null, site: u.hostname };
            if (previewCache.size > 500) previewCache.clear();
            previewCache.set(url, data);
            resolve(data);
          });
        }
      );
      req.on("error", () => resolve({ url, title: u.hostname, description: "", image: null, site: u.hostname }));
      req.on("timeout", () => { req.destroy(); resolve({ url, title: u.hostname, description: "", image: null, site: u.hostname }); });
    } catch (e) {
      resolve(null);
    }
  });
}

/* ---------- mesaj gönderme çekirdeği ---------- */
function pushMessage(db, chat, user, payload) {
  const u = findUser(db, user);
  const msg = {
    id: uid("m"),
    chat: chat.id,
    from: user,
    nick: payload.nick || (u ? u.nick : user),
    avatar: u ? u.avatar : null,
    text: payload.text || "",
    ts: Date.now(),
    type: payload.type || "text",
    media: payload.media || null,
    reply: payload.reply || null,
    reactions: {},
    poll: payload.poll || null,
    location: payload.location || null,
    call: payload.call || null,
    forwardOf: payload.forwardOf || null,
    mentions: payload.mentions || [],
    preview: payload.preview || null,
    delivered: false,
  };
  db.messages.push(msg);
  if (!db.readsBy) db.readsBy = {};
  db.readsBy[msg.id] = [user];

  // gönderene okundu say
  const read = db.reads.find((r) => r.chat === chat.id && r.user === user);
  if (read) read.ts = msg.ts;
  else db.reads.push({ chat: chat.id, user, ts: msg.ts });

  return msg;
}

function emitMessage(db, chat, msg) {
  const view = C.messageView(msg, db);
  C.chatMembers(db, chat).forEach((m) => {
    R.sendTo(m, "message", { chat: chat.id, message: view });
    /* uygulama kapalıyken/arka plandayken de bildirim düşsün: Web Push
       (yalnız alıcıya; gönderene ve kendine gitmez) */
    if (m !== msg.from && !R.isOnline(m)) {
      try {
        const P = require("./push.cjs");
        const g = findUser(db, m);
        const onizleme = g && g.notif && g.notif.previews === false ? "Yeni mesaj" : String(msg.text || "").slice(0, 140);
        P.gonderKullanici(db, m, {
          title: msg.nick || msg.from,
          body: onizleme || "Yeni mesaj",
          kind: "msg",
          chat: chat.id,
          url: "/?chat=" + encodeURIComponent(chat.id),
          icon: (findUser(db, msg.from) || {}).avatar || "/img/icon-192.png"
        }, null).catch(() => {});
      } catch (e) {}
    }
  });
}

/* ---------- giden webhook (bağımlılıksız, sessiz hata) ---------- */
function fireWebhook(chat, payload) {
  if (!chat || !chat.webhook) return;
  let u;
  try { u = new URL(chat.webhook); } catch (e) { return; }
  if (!/^https?:$/.test(u.protocol)) return;
  const data = JSON.stringify(payload);
  const mod = u.protocol === "https:" ? require("https") : require("http");
  const req2 = mod.request(
    { hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }, timeout: 5000 },
    (r) => r.resume()
  );
  req2.on("error", () => {});
  req2.on("timeout", () => req2.destroy());
  req2.write(data);
  req2.end();
}

/* ---------- ana yönlendirici ---------- */
async function handle(req, res, p, url) {
  const db = load();

  /* ===== kimlik gerekli olmayan ===== */
  if (p === "/api/link-preview" && req.method === "POST") {
    const b = await readBody(req);
    const url2 = String(b.url || "");
    if (!/^https?:\/\//i.test(url2)) return json(res, 400, { error: "Geçersiz adres." });
    const data = await fetchPreview(url2);
    return json(res, 200, { preview: data });
  }

  /* ---- gelen webhook: dış sistem sohbete mesaj yazsın (token = sohbet id'si) ---- */
  if (p === "/api/webhook" && req.method === "POST") {
    const b = await readBody(req);
    const chat = C.findChat(db, String(b.chat || ""));
    if (!chat) return json(res, 404, { error: "Sohbet yok." });
    const secret = String(b.token || "");
    if (!chat.webhook || !secret || A.sha(secret) !== chat.webhookToken) return json(res, 403, { error: "Webhook anahtarı geçersiz." });
    const text = String(b.text || "").slice(0, 4000);
    if (!text) return json(res, 400, { error: "Mesaj boş." });
    const botName = String(b.name || "HYK Bot").slice(0, 40);
    const msg = pushMessage(db, chat, "bot", { text, type: "text", nick: botName });
    save(db);
    emitMessage(db, chat, msg);
    return json(res, 200, { ok: true, id: msg.id });
  }

  /* ===== kimlik gerekli ===== */
  const me = A.authUser(req, db);
  if (!me) return json(res, 401, { error: "Oturum yok." });

  /* ---- özet: sohbetin son mesajları ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/summary") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const b = await readBody(req);
    const limit = Math.max(10, Math.min(parseInt(b.limit, 10) || 120, 400));
    const list = C.chatMessages(db, chat.id, me.user).filter((m) => !m.deleted && (m.text || "").trim()).slice(-limit);
    if (!list.length) return json(res, 400, { error: "Özetlenecek mesaj yok." });
    const joined = list.map((m) => (m.nick || m.from) + ": " + m.text).join("\n");
    try {
      const r = NLP.summarize(joined, parseInt(b.sentences, 10) || 3);
      return json(res, 200, Object.assign(r, { messages: list.length }));
    } catch (e) { return json(res, 400, { error: e.message }); }
  }

  /* ---- sohbet listesi ---- */
  if (p === "/api/chats" && req.method === "GET") {
    const chats = C.myChats(db, me.user)
      .map((c) => C.chatSummary(db, c, me.user))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        const ta = a.lastMessage ? a.lastMessage.ts : a.created;
        const tb = b.lastMessage ? b.lastMessage.ts : b.created;
        return tb - ta;
      });
    return json(res, 200, { chats, online: R.onlineUsers() });
  }

  /* ---- sohbet aç / oluştur (kullanıcı adıyla DM) ---- */
  if (p === "/api/chats/open" && req.method === "POST") {
    const b = await readBody(req);
    const other = String(b.user || "").trim().toLowerCase();
    const target = findUser(db, other);
    if (!target) return json(res, 404, { error: "Kullanıcı bulunamadı." });
    if (target.user === me.user) return json(res, 400, { error: "Kendinle sohbet açamazsın." });
    if (db.blocks.some((x) => x.by === target.user && x.user === me.user)) return json(res, 403, { error: "Bu kullanıcı seni engellemiş." });

    let chat = C.findDm(db, me.user, target.user);
    if (!chat) {
      chat = C.createChat(db, { type: "dm", owner: me.user, members: [me.user, target.user] });
      save(db);
    }
    return json(res, 200, { chat: C.chatSummary(db, chat, me.user) });
  }

  /* ---- grup / kanal oluştur ---- */
  if (p === "/api/chats/create" && req.method === "POST") {
    const b = await readBody(req);
    const type = b.type === "channel" ? "channel" : "group";
    const name = String(b.name || "").trim().slice(0, 60);
    if (!name) return json(res, 400, { error: "Grup adı gerekli." });
    const members = [me.user];
    (b.members || []).forEach((u2) => {
      const t = findUser(db, String(u2).toLowerCase());
      if (t && t.user !== me.user && !members.includes(t.user)) members.push(t.user);
    });
    let passHash = null;
    if (b.password) passHash = A.sha(String(b.password));
    const chat = C.createChat(db, {
      type, name, owner: me.user, members, photo: b.photo || null,
      inviteCode: crypto.randomBytes(5).toString("hex"), passHash,
    });
    save(db);
    C.chatMembers(db, chat).forEach((m) => R.sendTo(m, "chat:new", { chat: C.chatSummary(db, chat, m) }));
    return json(res, 200, { chat: C.chatSummary(db, chat, me.user) });
  }

  /* ---- sohbet detay ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/info") && req.method === "GET") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const members = chat.members.map((m) => {
      const u = findUser(db, m.user);
      const pu = publicUser(u, me) || { user: m.user, nick: m.user, avatar: null };
      return Object.assign({}, pu, { role: m.role, online: R.isOnline(m.user) });
    }).filter(Boolean);
    return json(res, 200, { chat: Object.assign(C.chatSummary(db, chat, me.user), { members }) });
  }

  /* ---- mesaj geçmişi ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/messages") && req.method === "GET") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "200", 10), 500);
    const before = parseInt(url.searchParams.get("before") || "0", 10);
    // "kendinden sil" ile gizlenenler ve "herkesten silinenler" gösterilmez
    const all = C.visibleMessages(db, chat.id, me.user);
    let list = all;
    if (before) list = list.filter((m) => m.ts < before);
    list = list.slice(-limit);
    return json(res, 200, {
      messages: list.map((m) => C.messageView(m, db)),
      hasMore: all.length > list.length,
    });
  }

  /* ---- mesaj gönder ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/send") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    if (!C.canPost(chat, me.user)) return json(res, 403, { error: "Bu sohbete yazma yetkin yok." });

    // ---- spam koruması (admin muaf, botlar dahil) ----
    const spam = SPAM.kontrol(db, me.user);
    if (!spam.ok) {
      if (spam.retryAfter) res.setHeader("Retry-After", String(spam.retryAfter));
      return json(res, 429, { error: spam.error, spam: true, kalanSn: spam.kalanSn, kalanYazi: spam.kalanYazi });
    }

    const b = await readBody(req);
    // Karakter sınırı: normal kullanıcı 50, admin sınırsız (8000 güvenlik tavanı).
    const METIN_SINIR = me.admin === true ? 8000 : 50;
    const hamMetin = String(b.text || "");
    if (me.admin !== true && Array.from(hamMetin.trim()).length > METIN_SINIR) {
      return json(res, 400, { error: "En fazla " + METIN_SINIR + " karakter yazabilirsin." });
    }
    const text = String(b.text || "").slice(0, METIN_SINIR);
    if (!text && !b.media && !b.poll && !b.location) return json(res, 400, { error: "Boş mesaj gönderilemez." });

    let media = null;
    if (b.media && b.media.dataUrl) {
      try {
        const saved = await saveMediaAsync(b.media.dataUrl, b.media.name);
        if (saved) {
          media = Object.assign({}, b.media, saved);
          delete media.dataUrl;
        }
      } catch (e) { return json(res, 400, { error: e.message }); }
    } else if (b.media && b.media.url) {
      media = b.media; // yeniden gönderilen medya (forward)
    }
    // medya gönderilmek istendi ama yüklenemedi → sessizce geçme
    if (b.media && b.media.dataUrl && !media) {
      return json(res, 400, { error: "Medya yüklenemedi, tekrar dene." });
    }

    // bahsetmeler
    const mentions = [];
    const rx = /@([\p{L}\p{N}_.\-]{3,20})/gu;
    let mm;
    while ((mm = rx.exec(text))) {
      const uname = mm[1].toLowerCase();
      if (C.chatMembers(db, chat).includes(uname)) mentions.push(uname);
    }

    // link önizleme
    let preview = null;
    const lrx = text.match(/https?:\/\/[^\s]+/i);
    if (lrx) {
      try { preview = await fetchPreview(lrx[0]); } catch (e) {}
    }

    const msg = pushMessage(db, chat, me.user, {
      text, type: b.type || (media ? media.kind : "text"),
      media, reply: b.reply || null, poll: b.poll || null,
      location: b.location || null, call: b.call || null,
      forwardOf: b.forwardOf || null,
      mentions, preview,
    });
    save(db);
    emitMessage(db, chat, msg);

    fireWebhook(chat, { event: "message", chat: chat.id, from: me.user, text: text.slice(0, 500), ts: msg.ts });

    // bahsedilenlere bildirim
    mentions.forEach((u2) => {
      if (u2 !== me.user) R.sendTo(u2, "mention", { chat: chat.id, from: me.user, nick: me.nick, text: text.slice(0, 120) });
    });

    // otomatik bot cevabı (kredisiz, yerel kurallar) — yanıtı asla bekletmez, hata yutulur
    try { require("../autoreply.cjs").onMessage(db, chat, msg); } catch (e) { console.error("[autoreply]", e.message); }

    return json(res, 200, { message: C.messageView(msg, db) });
  }

  /* ---- mesajı başka sohbete ilet ---- */
  if (p.startsWith("/api/messages/") && p.endsWith("/forward") && req.method === "POST") {
    const mid = p.split("/")[3];
    const b = await readBody(req);
    const src = db.messages.find((m) => m.id === mid);
    if (!src || src.deleted) return json(res, 404, { error: "Mesaj yok." });
    const srcChat = C.findChat(db, src.chat);
    if (!srcChat || !C.memberOf(srcChat, me.user)) return json(res, 403, { error: "Yetki yok." });
    const target = C.findChat(db, String(b.chat || ""));
    if (!target || !C.memberOf(target, me.user)) return json(res, 404, { error: "Hedef sohbet yok." });
    if (!C.canPost(target, me.user)) return json(res, 403, { error: "Bu sohbete yazma yetkin yok." });

    const msg = pushMessage(db, target, me.user, {
      text: src.text,
      type: src.type,
      media: src.media,
      location: src.location,
      poll: src.poll,
      preview: src.preview,
      forwardOf: { from: src.from, nick: src.nick, ts: src.ts },
    });
    save(db);
    emitMessage(db, target, msg);
    return json(res, 200, { message: C.messageView(msg, db) });
  }

  /* ---- mesaj düzenle ---- */
  if (p.startsWith("/api/messages/") && p.endsWith("/edit") && req.method === "POST") {
    const mid = p.split("/")[3];
    const b = await readBody(req);
    const msg = db.messages.find((m) => m.id === mid);
    if (!msg) return json(res, 404, { error: "Mesaj yok." });
    if (msg.from !== me.user) return json(res, 403, { error: "Sadece kendi mesajını düzenleyebilirsin." });
    // Düzenlemede de aynı sınır (admin sınırsız)
    const EDIT_SINIR = me.admin === true ? 8000 : 50;
    if (me.admin !== true && Array.from(String(b.text || "").trim()).length > EDIT_SINIR) {
      return json(res, 400, { error: "En fazla " + EDIT_SINIR + " karakter yazabilirsin." });
    }
    msg.text = String(b.text || "").slice(0, EDIT_SINIR);
    msg.edited = true;
    save(db);
    const chat = C.findChat(db, msg.chat);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "message:update", { chat: chat.id, message: C.messageView(msg, db) }));
    return json(res, 200, { message: C.messageView(msg, db) });
  }

  /* ---- mesaj sil ---- */
  if (p.startsWith("/api/messages/") && p.endsWith("/delete") && req.method === "POST") {
    const mid = p.split("/")[3];
    const b = await readBody(req);
    const mode = b.mode === "me" ? "me" : "all"; // all = herkesten sil | me = kendinden sil
    const msg = db.messages.find((m) => m.id === mid);
    if (!msg) return json(res, 404, { error: "Mesaj yok." });
    const chat = C.findChat(db, msg.chat);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 403, { error: "Yetki yok." });

    if (mode === "me") {
      // yalnızca bana gizle: kimse haberdar olmaz
      msg.hiddenFor = Array.isArray(msg.hiddenFor) ? msg.hiddenFor : [];
      if (!msg.hiddenFor.includes(me.user)) msg.hiddenFor.push(me.user);
      save(db);
      return json(res, 200, { ok: true, mode });
    }

    // herkesten sil: yazan kişi ya da sohbet yöneticisi
    const admin = C.isAdmin(chat, me.user);
    if (msg.from !== me.user && !admin) return json(res, 403, { error: "Bu mesajı silemezsin." });
    msg.deleted = true;
    msg.text = "";
    msg.media = null;
    save(db);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "message:update", { chat: chat.id, message: C.messageView(msg, db) }));
    return json(res, 200, { ok: true, mode });
  }

  /* ---- tepki ---- */
  if (p.startsWith("/api/messages/") && p.endsWith("/react") && req.method === "POST") {
    const mid = p.split("/")[3];
    const b = await readBody(req);
    const emoji = String(b.emoji || "").slice(0, 8);
    const msg = db.messages.find((m) => m.id === mid);
    if (!msg) return json(res, 404, { error: "Mesaj yok." });
    const chat = C.findChat(db, msg.chat);
    if (!C.memberOf(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    msg.reactions = msg.reactions || {};
    const arr = msg.reactions[emoji] || [];
    const i = arr.indexOf(me.user);
    if (i >= 0) arr.splice(i, 1);
    else arr.push(me.user);
    if (arr.length) msg.reactions[emoji] = arr;
    else delete msg.reactions[emoji];
    save(db);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "message:update", { chat: chat.id, message: C.messageView(msg, db) }));
    return json(res, 200, { reactions: msg.reactions });
  }

  /* ---- oy ver ---- */
  if (p.startsWith("/api/messages/") && p.endsWith("/vote") && req.method === "POST") {
    const mid = p.split("/")[3];
    const b = await readBody(req);
    const idx = parseInt(b.option, 10);
    const msg = db.messages.find((m) => m.id === mid);
    if (!msg || !msg.poll) return json(res, 404, { error: "Anket yok." });
    const chat = C.findChat(db, msg.chat);
    if (!C.memberOf(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    msg.poll.options.forEach((o, i) => {
      o.votes = (o.votes || []).filter((v) => v !== me.user);
    });
    if (msg.poll.options[idx]) msg.poll.options[idx].votes.push(me.user);
    save(db);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "message:update", { chat: chat.id, message: C.messageView(msg, db) }));
    return json(res, 200, { poll: msg.poll });
  }

  /* ---- okundu işaretle ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/read") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const b = await readBody(req);
    const upTo = parseInt(b.upTo || Date.now(), 10);
    const r = db.reads.find((x) => x.chat === id && x.user === me.user);
    if (r) r.ts = Math.max(r.ts, upTo);
    else db.reads.push({ chat: id, user: me.user, ts: upTo });

    // readsBy: kim hangi mesajı okudu
    if (!db.readsBy) db.readsBy = {};
    db.messages.filter((m) => m.chat === id && m.ts <= upTo).forEach((m) => {
      const arr = db.readsBy[m.id] || [];
      if (!arr.includes(me.user)) arr.push(me.user);
      db.readsBy[m.id] = arr;
    });
    save(db);
    C.chatMembers(db, chat).forEach((u2) => {
      if (u2 !== me.user) R.sendTo(u2, "read", { chat: id, by: me.user, upTo });
    });
    return json(res, 200, { ok: true });
  }

  /* ---- yazıyor göstergesi ---- */
  if (p === "/api/typing" && req.method === "POST") {
    const b = await readBody(req);
    const chat = C.findChat(db, String(b.chat || ""));
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    C.chatMembers(db, chat).forEach((u2) => {
      if (u2 !== me.user) R.sendTo(u2, "typing", { chat: chat.id, user: me.user, nick: me.nick, on: !!b.on });
    });
    return json(res, 200, { ok: true });
  }

  /* ---- taslak ---- */
  if (p === "/api/draft" && req.method === "POST") {
    const b = await readBody(req);
    me.drafts = me.drafts || {};
    me.drafts[String(b.chat || "")] = String(b.text || "").slice(0, 4000);
    save(db);
    return json(res, 200, { ok: true });
  }
  if (p === "/api/drafts" && req.method === "GET") {
    return json(res, 200, { drafts: me.drafts || {} });
  }

  /* ---- yıldız ---- */
  if (p === "/api/star" && req.method === "POST") {
    const b = await readBody(req);
    const mid = String(b.message || "");
    const existing = db.stars.find((s) => s.user === me.user && s.message === mid);
    if (existing) db.stars = db.stars.filter((s) => s !== existing);
    else db.stars.push({ user: me.user, message: mid, ts: Date.now() });
    save(db);
    return json(res, 200, { starred: !existing });
  }
  if (p === "/api/stars" && req.method === "GET") {
    const list = db.stars.filter((s) => s.user === me.user).map((s) => {
      const m = db.messages.find((x) => x.id === s.message);
      return m ? C.messageView(m, db) : null;
    }).filter(Boolean);
    return json(res, 200, { messages: list });
  }

  /* ---- sohbet ayarları (arşiv / sessize al / sabitle / duvar kağıdı) ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/prefs") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const b = await readBody(req);

    const toggle = (key, on) => {
      chat[key] = chat[key] || [];
      const has = chat[key].includes(me.user);
      if (on && !has) chat[key].push(me.user);
      if (!on && has) chat[key] = chat[key].filter((x) => x !== me.user);
    };
    if (b.archived !== undefined) toggle("archivedFor", !!b.archived);
    if (b.muted !== undefined) toggle("mutedFor", !!b.muted);
    if (b.pinned !== undefined) toggle("pinnedFor", !!b.pinned);
    if (b.wallpaper !== undefined) {
      chat.wallpaperFor = chat.wallpaperFor || {};
      chat.wallpaperFor[me.user] = b.wallpaper || null;
    }
    save(db);
    return json(res, 200, { chat: C.chatSummary(db, chat, me.user) });
  }

  /* ---- sohbeti temizle (sadece benim için) ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/clear") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    let n = 0;
    db.messages.forEach((m) => {
      if (m.chat !== chat.id) return;
      m.hiddenFor = Array.isArray(m.hiddenFor) ? m.hiddenFor : [];
      if (!m.hiddenFor.includes(me.user)) { m.hiddenFor.push(me.user); n++; }
    });
    save(db);
    return json(res, 200, { ok: true, cleared: n });
  }

  /* ---- sohbetten ayrıl / sil ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/leave") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    chat.members = chat.members.filter((m) => m.user !== me.user);
    if (chat.members.length && !chat.members.some((m) => m.role === "owner")) chat.members[0].role = "owner";
    // Okundu kaydını sil + tombstone yaz; yoksa birleşmede geri gelip
    // "okunmadı" rozetini sıfırlıyordu (keyOf → read:<chat>:<user>).
    const DBc = require("../db.cjs");
    (db.reads || []).forEach((r) => { if (r.chat === id && r.user === me.user) DBc.markDeleted(db, "reads", "read:" + id + ":" + me.user); });
    db.reads = (db.reads || []).filter((r) => !(r.chat === id && r.user === me.user));
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---- üye ekle / çıkar / rol ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/members") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    // kişisel sohbete üye eklenmez/çıkarılmaz
    if (chat.type === "dm") return json(res, 400, { error: "Kişisel sohbete üye eklenemez." });
    const b = await readBody(req);

    if (b.action === "add") {
      if (!C.isAdmin(chat, me.user)) return json(res, 403, { error: "Üye ekleme yetkin yok." });
      const t = findUser(db, String(b.user || "").toLowerCase());
      if (!t) return json(res, 404, { error: "Kullanıcı bulunamadı." });
      if (!C.memberOf(chat, t.user)) chat.members.push({ user: t.user, role: "member", joined: Date.now() });
    } else if (b.action === "remove") {
      if (!C.isAdmin(chat, me.user)) return json(res, 403, { error: "Üye çıkarma yetkin yok." });
      if (b.user === chat.owner) return json(res, 403, { error: "Kurucu çıkarılamaz." });
      chat.members = chat.members.filter((m) => m.user !== b.user);
      // Çıkarılan üyenin okundu kaydı da düşsün (yoksa rozet geri geliyordu).
      const DBc = require("../db.cjs");
      (db.reads || []).forEach((r) => { if (r.chat === id && r.user === b.user) DBc.markDeleted(db, "reads", "read:" + id + ":" + b.user); });
      db.reads = (db.reads || []).filter((r) => !(r.chat === id && r.user === b.user));
    } else if (b.action === "role") {
      if (!C.isOwner(chat, me.user)) return json(res, 403, { error: "Rolleri sadece kurucu değiştirebilir." });
      const m = C.memberOf(chat, b.user);
      if (!m || m.role === "owner") return json(res, 400, { error: "Bu üyenin rolü değiştirilemez." });
      m.role = b.role === "admin" ? "admin" : "member";
    }
    save(db);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "chat:update", { chat: C.chatSummary(db, chat, u2) }));
    return json(res, 200, { ok: true });
  }

  /* ---- davet kodu ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/invite") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    if (!chat.inviteCode) chat.inviteCode = crypto.randomBytes(5).toString("hex");
    save(db);
    return json(res, 200, { code: chat.inviteCode, link: "/join.html?c=" + chat.inviteCode });
  }

  /* ---- davetle katıl ---- */
  if (p === "/api/join" && req.method === "POST") {
    const b = await readBody(req);
    const chat = db.chats.find((c) => c.inviteCode === String(b.code || ""));
    if (!chat) return json(res, 404, { error: "Davet geçersiz." });
    if (chat.passHash && !C.memberOf(chat, me.user)) {
      if (!b.password) return json(res, 401, { error: "Bu oda şifreli.", needPassword: true });
      if (A.sha(String(b.password)) !== chat.passHash) return json(res, 403, { error: "Oda şifresi hatalı." });
    }
    if (!C.memberOf(chat, me.user)) chat.members.push({ user: me.user, role: "member", joined: Date.now() });
    save(db);
    return json(res, 200, { chat: C.chatSummary(db, chat, me.user) });
  }

  /* ---- engelle / şikayet ---- */
  if (p === "/api/block" && req.method === "POST") {
    const b = await readBody(req);
    const target = String(b.user || "").toLowerCase();
    if (b.on === false) db.blocks = db.blocks.filter((x) => !(x.by === me.user && x.user === target));
    else if (!db.blocks.some((x) => x.by === me.user && x.user === target)) db.blocks.push({ by: me.user, user: target, ts: Date.now() });
    save(db);
    return json(res, 200, { ok: true });
  }
  if (p === "/api/blocks" && req.method === "GET") {
    return json(res, 200, { blocks: db.blocks.filter((x) => x.by === me.user).map((x) => x.user) });
  }
  if (p === "/api/report" && req.method === "POST") {
    const b = await readBody(req);
    db.reports.push({ id: uid("r"), by: me.user, user: String(b.user || ""), reason: String(b.reason || "").slice(0, 500), message: b.message || null, ts: Date.now() });
    save(db);
    return json(res, 200, { ok: true });
  }

  /* ---- tek kullanıcı profili (gizlilik filtresinden geçer) ---- */
  if (p.startsWith("/api/users/") && req.method === "GET") {
    const uname = decodeURIComponent(p.slice("/api/users/".length)).trim().toLowerCase();
    if (!uname) return json(res, 400, { error: "Kullanıcı adı gerekli." });
    const u = db.users.find((x) => x.user === uname || String(x.nick || "").toLowerCase() === uname);
    if (!u) {
      const b = (db.bots || []).find((x) => x.id === uname || String(x.nick || "").toLowerCase() === uname);
      if (b) return json(res, 200, { user: { user: b.id, nick: b.nick || b.name || b.id, avatar: b.avatar || null, bio: "", status: "online", isBot: true, lastSeen: null } });
      return json(res, 404, { error: "Kullanıcı bulunamadı." });
    }
    const pr = u.privacy || {};
    const pu = Object.assign({}, publicUser(u, me), {
      online: require("../realtime.cjs").onlineUsers().includes(u.user),
      isBot: false,
    });
    // profil fotoğrafı ve son görülme gizliliği
    if (me.user !== u.user) {
      if (pr.profilePhoto === "nobody") pu.avatar = null;
      if (pr.lastSeen === "nobody") pu.lastSeen = null;
    }
    return json(res, 200, { user: pu });
  }

  /* ---- arama ---- */
  if (p === "/api/search" && req.method === "GET") {
    /* Arama: @ gerekmez, tek harf yeter, büyük/küçük harf ve Türkçe karakter farkı önemsiz.
       "y" → Yiğit + Yasemin, "yi" → Yiğit. */
    const raw = (url.searchParams.get("q") || "").trim().replace(/^@+/, "");
    const norm = (x) => String(x || "").toLocaleLowerCase("tr")
      .replace(/ı/g, "i").replace(/İ/g, "i")
      .replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u")
      .replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a");
    const q = norm(raw);
    if (!q) return json(res, 200, { users: db.users.filter((u) => u.user !== me.user).slice(0, 60).map((u) => publicUser(u, me)), messages: [] });
    const users = db.users
      .filter((u) => norm(u.user).includes(q) || norm(u.nick).includes(q))
      .sort((a, b) => {
        const sa = norm(a.nick).startsWith(q) || norm(a.user).startsWith(q) ? 0 : 1;
        const sb = norm(b.nick).startsWith(q) || norm(b.user).startsWith(q) ? 0 : 1;
        return sa - sb;
      })
      .slice(0, 10).map((u) => publicUser(u, me));
    const myIds = C.myChats(db, me.user).map((c) => c.id);
    const messages = db.messages
      .filter((m) => myIds.includes(m.chat) && !m.deleted && norm(m.text || "").includes(q))
      .slice(-30)
      .reverse()
      .map((m) => C.messageView(m, db));
    return json(res, 200, { users, messages });
  }

  /* ---- galeri ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/media") && req.method === "GET") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const items = C.chatMessages(db, chat.id)
      .filter((m) => m.media && !m.deleted)
      .map((m) => ({ id: m.id, ts: m.ts, from: m.from, media: m.media }));
    return json(res, 200, { items });
  }

  /* ---- dışa aktarma ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/export") && req.method === "GET") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.memberOf(chat, me.user)) return json(res, 404, { error: "Sohbet yok." });
    const fmt = url.searchParams.get("format") || "json";
    const msgs = C.chatMessages(db, chat.id).map((m) => C.messageView(m, db));
    if (fmt === "txt") {
      const lines = msgs.map((m) => {
        const t = new Date(m.ts).toLocaleString("tr-TR");
        const body = m.deleted ? "[silindi]" : (m.text || (m.media ? "[medya: " + (m.media.name || "") + "]" : m.type === "poll" ? "[anket]" : m.type === "call" ? (m.call && m.call.durum === "missed" ? "[cevapsız çağrı]" : "[arama]") : "[konum]"));
        return `[${t}] ${m.nick}: ${body}`;
      });
      const out = "HYK sohbet dışa aktarımı — " + (chat.name || chat.id) + "\n\n" + lines.join("\n");
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="hyk-${chat.id}.txt"` });
      return res.end(out);
    }
    return json(res, 200, { chat: { id: chat.id, name: chat.name, type: chat.type }, messages: msgs });
  }

  /* ---- sohbet adı / fotoğrafı ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/settings") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.isAdmin(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    const b = await readBody(req);
    if (b.name !== undefined) chat.name = String(b.name).trim().slice(0, 60);
    if (b.desc !== undefined) chat.desc = String(b.desc).slice(0, 500);
    if (b.password !== undefined) {
      // şifreli oda: boş string = şifreyi kaldır
      chat.passHash = b.password ? A.sha(String(b.password)) : null;
    }
    if (b.copyProtected !== undefined) chat.copyProtected = !!b.copyProtected;
    if (b.photo !== undefined) {
      if (b.photo && String(b.photo).startsWith("data:")) {
        try { const sv = await saveMediaAsync(b.photo, "grup.jpg"); chat.photo = sv ? sv.url : null; } catch (e) {}
      } else chat.photo = b.photo || null;
    }
    save(db);
    C.chatMembers(db, chat).forEach((u2) => R.sendTo(u2, "chat:update", { chat: C.chatSummary(db, chat, u2) }));
    return json(res, 200, { ok: true, chat: C.chatSummary(db, chat, me.user) });
  }

  /* ---- bot: sohbete bot adına mesaj düşür (webhook tetikler) ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/bot/send") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.isAdmin(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    const b = await readBody(req);
    const text = String(b.text || "").slice(0, 4000);
    if (!text) return json(res, 400, { error: "Mesaj boş." });
    // bot kimliği: kullanıcı tablosunda yok, nick ile gösterilir
    const msg = pushMessage(db, chat, "bot", { text, type: "text", nick: "HYK Bot" });
    save(db);
    emitMessage(db, chat, msg);
    fireWebhook(chat, { event: "message", chat: chat.id, text, by: me.user });
    return json(res, 200, { ok: true, message: C.messageView(msg, db) });
  }

  /* ---- webhook / bot ---- */
  if (p.startsWith("/api/chats/") && p.endsWith("/webhook") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.isAdmin(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    const b = await readBody(req);
    chat.webhook = b.url ? String(b.url).slice(0, 500) : null;
    if (chat.webhook) {
      // gelen webhook için anahtar (bir kez üretilir)
      if (!chat.webhookSecret) chat.webhookSecret = crypto.randomBytes(16).toString("hex");
      // gelen webhook doğrulaması: token'ın sha256'sı saklanır
      chat.webhookToken = A.sha(chat.webhookSecret);
    }
    save(db);
    return json(res, 200, {
      ok: true,
      webhook: chat.webhook,
      inUrl: "/api/webhook",
      token: chat.webhookSecret || null,
      webhookToken: chat.webhookToken || null,
      chat: chat.id,
    });
  }

  if (p.startsWith("/api/chats/") && p.endsWith("/bot") && req.method === "POST") {
    const id = p.split("/")[3];
    const chat = C.findChat(db, id);
    if (!chat || !C.isAdmin(chat, me.user)) return json(res, 403, { error: "Yetki yok." });
    const b = await readBody(req);
    chat.welcome = b.text ? String(b.text).slice(0, 500) : null;
    save(db);
    return json(res, 200, { ok: true, welcome: chat.welcome });
  }

  /* ---- hesap değiştirme (çoklu oturum) ---- */
  if (p === "/api/accounts" && req.method === "GET") {
    return json(res, 200, { accounts: [publicUser(me, me)] });
  }

  return null;
}

module.exports = { handle, saveMedia, saveMediaAsync, pushMessage, emitMessage, deleteFromStorage, SB_BUCKET, USE_SB, SB_URL };
