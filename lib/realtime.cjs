// lib/realtime.cjs — bağımlılıksız SSE hub (anlık mesaj, yazıyor, presence)
const clients = new Map(); // user -> Set<res>

function add(user, res) {
  if (!clients.has(user)) clients.set(user, new Set());
  clients.get(user).add(res);
}

function remove(user, res) {
  const set = clients.get(user);
  if (!set) return;
  set.delete(res);
  if (!set.size) clients.delete(user);
}

function onlineUsers() {
  return Array.from(clients.keys());
}

function isOnline(user) {
  return clients.has(user);
}

function sendTo(user, event, data) {
  const set = clients.get(user);
  if (!set || !set.size) return 0;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let n = 0;
  for (const res of Array.from(set)) {
    try { res.write(payload); n++; } catch (e) { set.delete(res); }
  }
  return n;
}

function broadcast(event, data, except) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [user, set] of clients) {
    if (except && user === except) continue;
    for (const res of Array.from(set)) {
      try { res.write(payload); } catch (e) { set.delete(res); }
    }
  }
}

function sendMany(users, event, data) {
  const seen = new Set();
  users.forEach((u) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    sendTo(u, event, data);
  });
}

module.exports = { add, remove, onlineUsers, isOnline, sendTo, sendMany, broadcast };
