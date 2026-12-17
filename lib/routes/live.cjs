// lib/routes/live.cjs — SSE canlı akış, presence, WebRTC sinyalleşme
const { load, save } = require("../db.cjs");
const A = require("../auth.cjs");
const C = require("../chats.cjs");
const R = require("../realtime.cjs");
const { json, readBody } = require("../http.cjs");

// user -> son görülme zamanı (bellek)
const lastSeen = new Map();
// bekleyen WebRTC teklifleri (çevrimdışıysa)
const rtcQueue = new Map(); // user -> [{from, data}]

function touch(user) {
  lastSeen.set(user, Date.now());
}

function markOffline(db, user) {
  const u = db.users.find((x) => x.user === user);
  if (u) u.lastSeen = Date.now();
  const chats = C.myChats(db, user);
  chats.forEach((c) => {
    C.chatMembers(db, c).forEach((m) => {
      if (m !== user) R.sendTo(m, "presence", { user, online: false, lastSeen: Date.now() });
    });
  });
}

async function handle(req, res, p, url) {
  const db = load();

  /* ================= SSE ================= */
  if (p === "/api/events" && req.method === "GET") {
    // EventSource başlık gönderemez: token ?t= ile gelir
    const qt = url.searchParams.get("t");
    if (qt) req.headers["authorization"] = "Bearer " + qt;
    const me = A.authUser(req, db);
    if (!me) return json(res, 401, { error: "Oturum yok." });

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": "*",
    });
    res.write("retry: 3000\n\n");
    res.write(`event: ready\ndata: ${JSON.stringify({ user: me.user, ts: Date.now() })}\n\n`);

    R.add(me.user, res);
    touch(me.user);

    // çevrimiçi olduğunu duyur
    const chats = C.myChats(db, me.user);
    chats.forEach((c) => {
      C.chatMembers(db, c).forEach((m) => {
        if (m !== me.user) R.sendTo(m, "presence", { user: me.user, online: true, lastSeen: Date.now() });
      });
    });

    // bekleyen WebRTC teklifleri
    const q = rtcQueue.get(me.user);
    if (q && q.length) {
      q.forEach((item) => R.sendTo(me.user, "rtc", item));
      rtcQueue.delete(me.user);
    }

    // okunmamış sayacı
    const unread = {};
    chats.forEach((c) => { unread[c.id] = C.unreadCount(db, c.id, me.user); });
    R.sendTo(me.user, "unread", { counts: unread });

    // kalp atışı
    const hb = setInterval(() => {
      try { res.write(": ping\n\n"); } catch (e) {}
    }, 25000);

    req.on("close", () => {
      clearInterval(hb);
      R.remove(me.user, res);
      if (!R.isOnline(me.user)) {
        touch(me.user);
        const db2 = load();
        markOffline(db2, me.user);
        save(db2);
      }
    });
    return true; // elle yazdık, cevap kapandı
  }

  /* ================= geri kalan uçlar kimlik ister ================= */
  // sendBeacon ile gelen isteklerde özel başlık eklenemez (sekme kapanırken arama
  // kapatma haberi gitsin diye) → token gövdeden de kabul edilir.
  if (!req.headers["authorization"] && req.method === "POST") {
    try {
      const bb = await readBody(req);
      if (bb && bb.token) {
        req.headers["authorization"] = "Bearer " + bb.token;
        req._body = bb;   // gövde bir daha okunamasın diye sakla
      }
    } catch (e) {}
  }
  let me = A.authUser(req, db);
  // Gövdede token geldiyse onunla dene (sendBeacon özel başlık gönderemez).
  if (!me && req._body && req._body.token) {
    req.headers["authorization"] = "Bearer " + req._body.token;
    me = A.authUser(req, db);
  }
  if (!me) return json(res, 401, { error: "Oturum yok." });
  touch(me.user);

  /* ---- çevrimiçi listesi ---- */
  if (p === "/api/presence" && req.method === "GET") {
    const online = R.onlineUsers();
    const info = {};
    online.forEach((u) => { info[u] = { online: true, lastSeen: lastSeen.get(u) || Date.now() }; });
    return json(res, 200, { online, info });
  }

  /* ---- durum değiştir (çevrimiçi/meşgul/rahatsız etme/çevrimdışı görün) ---- */
  if (p === "/api/presence" && req.method === "POST") {
    const b = await readBody(req);
    const allowed = ["online", "away", "busy", "dnd", "invisible"];
    if (!allowed.includes(b.status)) return json(res, 400, { error: "Geçersiz durum." });
    me.status = b.status;
    save(db);
    C.myChats(db, me.user).forEach((c) => {
      C.chatMembers(db, c).forEach((m) => {
        if (m !== me.user) R.sendTo(m, "presence", { user: me.user, online: b.status !== "invisible", status: b.status, lastSeen: Date.now() });
      });
    });
    return json(res, 200, { ok: true, status: b.status });
  }

  /* ---- son görülme bilgisi ---- */
  if (p === "/api/lastseen" && req.method === "GET") {
    const target = (url.searchParams.get("user") || "").toLowerCase();
    const u = db.users.find((x) => x.user === target);
    if (!u) return json(res, 404, { error: "Kullanıcı yok." });
    const pr = u.privacy || {};
    if (pr.lastSeen === "nobody" && target !== me.user) return json(res, 200, { lastSeen: null, online: false });
    return json(res, 200, { lastSeen: u.lastSeen || null, online: R.isOnline(target) });
  }

  /* ---- WebRTC: STUN/TURN yapılandırması ---- */
  if (p === "/api/rtc-config" && req.method === "GET") {
    // TURN varsa istemciye ver. Yoksa sadece STUN → simetrik NAT arkasında bağlantı kurulamaz.
    const turnUrl = process.env.TURN_URL || "";
    const turnUser = process.env.TURN_USER || "";
    const turnPass = process.env.TURN_PASS || "";
    const stun = [
      "stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302",
      "stun:stun2.l.google.com:19302", "stun:stun3.l.google.com:19302",
      "stun:stun4.l.google.com:19302", "stun:stun.cloudflare.com:3478",
    ];
    const iceServers = [{ urls: stun }];
    if (turnUrl) {
      const urls = turnUrl.split(",").map((s) => s.trim()).filter(Boolean);
      iceServers.push({ urls, username: turnUser, credential: turnPass });
    }
    return json(res, 200, { iceServers, turn: !!turnUrl });
  }

  /* ---- WebRTC: teklif / cevap / ICE ---- */
  if (p === "/api/rtc" && req.method === "POST") {
    const b = req._body || (await readBody(req));
    // sendBeacon ile gelen isteklerde başlık eklenemez; token gövdeden de kabul edilir.
    // (Sekme kapanırken karşı tarafa "kapattım" haberi gidebilsin.)
    if (!req.headers["authorization"] && b.token) req.headers["authorization"] = "Bearer " + b.token;
    const to = String(b.to || "").toLowerCase();
    const kind = String(b.kind || "");
    if (!to || !["offer", "answer", "ice", "hangup", "reject"].includes(kind)) return json(res, 400, { error: "Geçersiz istek." });
    const payload = { from: me.user, nick: me.nick, avatar: me.avatar || null, kind, data: b.data || null, callId: b.callId || null, media: b.media || "audio", renegotiate: !!b.renegotiate, ts: Date.now() };

    if (R.isOnline(to)) {
      R.sendTo(to, "rtc", payload);
      // uygulama arka planda/başka cihazda: yine de gelen arama bildirimi düşsün
      if (kind === "offer") {
        try {
          require("./push.cjs").gonderKullanici(db, to, {
            title: me.nick || me.user,
            body: (b.media === "video" ? "Görüntülü arama" : "Sesli arama") + " geliyor…",
            kind: "call", callId: b.callId || null, chat: null,
            url: "/?call=" + encodeURIComponent(b.callId || ""),
            icon: me.avatar || "/img/icon-192.png"
          }, null).catch(() => {});
        } catch (e) {}
      }
    } else if (kind === "offer") {
      if (!rtcQueue.has(to)) rtcQueue.set(to, []);
      rtcQueue.get(to).push(payload);
      // çevrimdışı: push ile gelen arama bildirimi (kilit ekranında tam ekran)
      try {
        require("./push.cjs").gonderKullanici(db, to, {
          title: me.nick || me.user,
          body: (b.media === "video" ? "Görüntülü arama" : "Sesli arama") + " geliyor…",
          kind: "call", callId: b.callId || null, chat: null,
          url: "/?call=" + encodeURIComponent(b.callId || ""),
          icon: me.avatar || "/img/icon-192.png"
        }, null).catch(() => {});
      } catch (e) {}
      return json(res, 200, { ok: true, queued: true, error: "Karşı taraf çevrimdışı, arama bekletildi." });
    }
    return json(res, 200, { ok: true });
  }

  return null;
}

module.exports = { handle, touch };
