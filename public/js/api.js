/* public/js/api.js — sunucuyla konuşan tek katman */
const API = (() => {
  const TOK = "ms_token";
  const getToken = () => localStorage.getItem(TOK);
  const setToken = (t) => (t ? localStorage.setItem(TOK, t) : localStorage.removeItem(TOK));

  async function call(method, path, body) {
    const headers = { "Content-Type": "application/json" };
    const t = getToken();
    if (t) headers.Authorization = "Bearer " + t;
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) {
      const err = new Error(data.error || "İstek başarısız (" + res.status + ")");
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  return {
    getToken, setToken,
    get: (p) => call("GET", p),
    post: (p, b) => call("POST", p, b),
    del: (p) => call("DELETE", p),
    raw: (p) => fetch(p, { headers: { Authorization: "Bearer " + getToken() } }),

    // kimlik
    login: (id, pass) => call("POST", "/api/login", { id, pass }),
    register: (b) => call("POST", "/api/register", b),
    me: () => call("GET", "/api/me"),
    logout: () => call("POST", "/api/logout"),
    forgot: (mail) => call("POST", "/api/forgot", { mail }),
    verifyCode: (mail, code) => call("POST", "/api/verify-code", { mail, code }),
    resetPass: (mail, resetToken, pass) => call("POST", "/api/reset-password", { mail, resetToken, pass }),
    changePass: (current, next) => call("POST", "/api/change-password", { current, next }),
    updateProfile: (b) => call("POST", "/api/profile", b),
    sessions: () => call("GET", "/api/sessions"),
    revokeSession: (id) => call("POST", "/api/sessions/revoke", { id }),

    // sohbet
    chats: () => call("GET", "/api/chats"),
    openChat: (user) => call("POST", "/api/chats/open", { user }),
    createChat: (b) => call("POST", "/api/chats/create", b),
    chatInfo: (id) => call("GET", `/api/chats/${id}/info`),
    messages: (id, before) => call("GET", `/api/chats/${id}/messages` + (before ? `?before=${before}` : "")),
    send: (id, b) => call("POST", `/api/chats/${id}/send`, b),
    editMsg: (mid, text) => call("POST", `/api/messages/${mid}/edit`, { text }),
    delMsg: (mid, mode) => call("POST", `/api/messages/${mid}/delete`, { mode: mode || "all" }),
    forward: (mid, chat) => call("POST", `/api/messages/${mid}/forward`, { chat }),
    react: (mid, emoji) => call("POST", `/api/messages/${mid}/react`, { emoji }),
    vote: (mid, option) => call("POST", `/api/messages/${mid}/vote`, { option }),
    read: (id, upTo) => call("POST", `/api/chats/${id}/read`, { upTo }),
    typing: (id, on) => call("POST", "/api/typing", { chat: id, on }),
    saveDraft: (id, text) => call("POST", "/api/draft", { chat: id, text }),
    drafts: () => call("GET", "/api/drafts"),
    star: (mid) => call("POST", "/api/star", { message: mid }),
    stars: () => call("GET", "/api/stars"),
    chatPrefs: (id, b) => call("POST", `/api/chats/${id}/prefs`, b),
    leaveChat: (id) => call("POST", `/api/chats/${id}/leave`),
    clearChat: (id) => call("POST", `/api/chats/${id}/clear`),
    members: (id, b) => call("POST", `/api/chats/${id}/members`, b),
    invite: (id) => call("POST", `/api/chats/${id}/invite`),
    join: (code, password) => call("POST", "/api/join", { code, password }),
    block: (user, on) => call("POST", "/api/block", { user, on }),
    blocks: () => call("GET", "/api/blocks"),
    report: (user, reason, message) => call("POST", "/api/report", { user, reason, message }),
    search: (q) => call("GET", "/api/search?q=" + encodeURIComponent(q)),
    gallery: (id) => call("GET", `/api/chats/${id}/media`),
    exportChat: (id, format) => call("GET", `/api/chats/${id}/export?format=${format}`),
    linkPreview: (url) => call("POST", "/api/link-preview", { url }),
    presence: () => call("GET", "/api/presence"),
    setStatus: (status) => call("POST", "/api/presence", { status }),
    lastSeen: (user) => call("GET", "/api/lastseen?user=" + encodeURIComponent(user)),
    rtc: (b) => call("POST", "/api/rtc", b),
    webhook: (id, url) => call("POST", `/api/chats/${id}/webhook`, { url }),
    bot: (id, text) => call("POST", `/api/chats/${id}/bot`, { text }),
    health: () => call("GET", "/api/health"),

    // özet
    summary: (id, sentences) => call("POST", `/api/chats/${id}/summary`, { sentences }),
    chatSettings: (id, b) => call("POST", `/api/chats/${id}/settings`, b),
    botSend: (id, text) => call("POST", `/api/chats/${id}/bot/send`, { text }),

    // ---- uygulama (push) ----
    pushKey: () => call("GET", "/api/push/key"),
    pushSubscribe: (sub) => call("POST", "/api/push/subscribe", sub),
    pushUnsubscribe: (endpoint) => call("POST", "/api/push/unsubscribe", { endpoint }),
    pushTest: () => call("POST", "/api/push/test", {}),
    cihazlar: () => call("GET", "/api/devices"),
    cihazSil: (id) => call("POST", "/api/devices/remove", { id }),
  };
})();
