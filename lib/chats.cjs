// lib/chats.cjs — sohbet, üyelik, yetki, mesaj yardımcıları
const { uid } = require("./db.cjs");

/* ---------- sohbet ---------- */
function createChat(db, opts) {
  const chat = {
    id: uid("c"),
    type: opts.type || "dm", // dm | group | channel
    name: opts.name || "",
    photo: opts.photo || null,
    owner: opts.owner,
    members: (opts.members || []).map((m) =>
      typeof m === "string"
        ? { user: m, role: m === opts.owner ? "owner" : "member", joined: Date.now() }
        : Object.assign({ role: "member", joined: Date.now() }, m)
    ),
    inviteCode: opts.inviteCode || null,
    passHash: opts.passHash || null, // şifreli oda
    slowMode: 0,
    created: Date.now(),
    archivedFor: [],
    mutedFor: [],
    pinnedFor: [],
    wallpaperFor: {},
  };
  db.chats.push(chat);
  return chat;
}

function findChat(db, id) {
  return db.chats.find((c) => c.id === id) || null;
}

function memberOf(chat, user) {
  return (chat.members || []).find((m) => m.user === user) || null;
}

// Üye olan herkes yazabilir (grup ve kanal ayrımı yok).
function canPost(chat, user) {
  return !!memberOf(chat, user);
}

// Üye olan herkes yönetici yetkilerine sahiptir.
// Yalnızca kurucuya özel işlemler isOwner() ile korunur.
function isAdmin(chat, user) {
  return !!memberOf(chat, user);
}

function isOwner(chat, user) {
  const m = memberOf(chat, user);
  return !!m && m.role === "owner";
}

/* İki kişi arasındaki DM'i bulur. Aynı kişiyle birden fazla DM oluşmuşsa
   (eski hatalardan kalma kopyalar) MESAJ SAYISI EN FAZLA OLANI seçer,
   böylece "Yeni sohbet" boş bir kopya açmaz. */
function findDm(db, a, b) {
  const aday = db.chats.filter(
    (c) => c.type === "dm" && c.members.length === 2 && c.members.some((m) => m.user === a) && c.members.some((m) => m.user === b)
  );
  if (!aday.length) return null;
  if (aday.length === 1) return aday[0];
  const say = (ch) => db.messages.filter((m) => m.chat === ch.id && !m.deleted).length;
  aday.sort((x, y) => say(y) - say(x) || (y.ts || 0) - (x.ts || 0));
  return aday[0];
}

function myChats(db, user) {
  return db.chats.filter((c) => c.members.some((m) => m.user === user));
}

function chatMembers(db, chat) {
  return chat.members.map((m) => m.user);
}

/* ---------- mesaj ---------- */
// hiddenFor: yalnızca o kullanıcıya gizlenmiş mesajlar
function chatMessages(db, chatId, forUser) {
  return db.messages
    .filter((m) => m.chat === chatId)
    .filter((m) => !forUser || !(Array.isArray(m.hiddenFor) && m.hiddenFor.includes(forUser)))
    .sort((a, b) => a.ts - b.ts);
}

// Görünüm için: silinmiş mesajlar tamamen atlanır
function visibleMessages(db, chatId, forUser) {
  return chatMessages(db, chatId, forUser).filter((m) => !m.deleted);
}

function lastMessage(db, chatId) {
  const list = db.messages.filter((m) => m.chat === chatId);
  return list.length ? list[list.length - 1] : null;
}

function unreadCount(db, chatId, user) {
  const read = db.reads.find((r) => r.chat === chatId && r.user === user);
  const since = read ? read.ts : 0;
  return db.messages.filter(
    (m) => m.chat === chatId && m.from !== user && m.ts > since && !m.deleted
  ).length;
}

/* ---------- görünen sohbet özeti ---------- */
function chatSummary(db, chat, user) {
  const others = chat.members.filter((m) => m.user !== user).map((m) => {
    const u = db.users.find((x) => x.user === m.user);
    if (u) return { user: u.user, nick: u.nick, avatar: u.avatar || null, lastSeen: u.lastSeen || null };
    // botlar da bir üye: "bot_xxxx" yerine görünen adı göster
    const b = (db.bots || []).find((x) => x.id === m.user);
    if (b) return { user: b.id, nick: b.nick || b.name || b.id, avatar: b.avatar || null, lastSeen: null, isBot: true };
    return { user: m.user, nick: m.user, avatar: null };
  });
  const me = memberOf(chat, user);
  const last = lastMessage(db, chat.id);
  const muted = (chat.mutedFor || []).includes(user);
  const archived = (chat.archivedFor || []).includes(user);
  return {
    id: chat.id,
    type: chat.type,
    name: chat.name || (others[0] ? others[0].nick : "Sohbet"),
    photo: chat.photo || null,
    others,
    myRole: me ? me.role : null,
    memberCount: chat.members.length,
    lastMessage: last ? messageView(last, db) : null,
    unread: unreadCount(db, chat.id, user),
    muted,
    archived,
    pinned: (chat.pinnedFor || []).includes(user),
    hasPassword: !!chat.passHash,
    copyProtected: !!chat.copyProtected,
    webhook: !!chat.webhook,
    inviteCode: chat.inviteCode,
    created: chat.created,
    desc: chat.desc || "",
    owner: chat.owner || "",
    ownerNick: ((db.users.find((u) => u.user === chat.owner) || (db.bots || []).find((b) => b.id === chat.owner)) || {}).nick || chat.owner || "",
  };
}

/* ---------- mesaj görünümü ---------- */
function messageView(m, db) {
  const out = {
    id: m.id,
    chat: m.chat,
    from: m.from,
    nick: m.nick || m.from,
    avatar: m.avatar || null,
    text: m.deleted ? "" : m.text || "",
    ts: m.ts,
    edited: !!m.edited,
    deleted: !!m.deleted,
    type: m.type || "text",
    media: m.media || null,
    reply: m.reply || null,
    reactions: m.reactions || {},
    poll: m.poll || null,
    location: m.location || null,
    call: m.call || null,
    forwardOf: m.forwardOf || null,
    mentions: m.mentions || [],
    readBy: (db.readsBy && db.readsBy[m.id]) || [],
    delivered: m.delivered !== false,
  };
  return out;
}

module.exports = {
  createChat, findChat, memberOf, canPost, isAdmin, isOwner, findDm, visibleMessages,
  myChats, chatMembers, chatMessages, lastMessage, unreadCount, chatSummary, messageView,
};
