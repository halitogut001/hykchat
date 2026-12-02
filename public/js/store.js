/* public/js/store.js — uygulama durumu */
const Store = {
  me: null,
  chats: [],
  active: null,        // aktif sohbet id
  messages: {},        // chatId -> [mesaj]
  drafts: {},
  online: {},          // user -> bool
  lastSeen: {},        // user -> ts
  typing: {},          // chatId -> { user: {nick, until} }
  starred: [],
  prefs: {},           // localStorage ayarları
  accounts: [],        // çoklu oturum
  callLog: [],
};

/* ---- kalıcı tercihler ---- */
const Prefs = {
  KEY: "hyk_prefs",
  defaults: {
    fontSize: 15,
    bubbleStyle: "rounded",   // rounded | sharp | soft
    accent: "#6c8cff",
    wallpaper: "",            // boş = tema varsayılanı
    theme: "dark",            // dark | light | midnight
    soundOn: true,
    desktopNotif: false,
    previews: true,
    enterToSend: true,
    compact: false,
  },
  load() {
    try {
      Store.prefs = Object.assign({}, Prefs.defaults, JSON.parse(localStorage.getItem(Prefs.KEY) || "{}"));
    } catch (e) {
      Store.prefs = Object.assign({}, Prefs.defaults);
    }
    return Store.prefs;
  },
  set(key, val) {
    Store.prefs[key] = val;
    localStorage.setItem(Prefs.KEY, JSON.stringify(Store.prefs));
    Prefs.apply();
  },
  apply() {
    const p = Store.prefs;
    const root = document.documentElement;
    root.style.setProperty("--msg-font", (p.fontSize || 15) + "px");
    root.style.setProperty("--accent", p.accent || "#6c8cff");
    root.dataset.bubble = p.bubbleStyle || "rounded";
    root.dataset.theme = p.theme || "dark";
    root.dataset.compact = p.compact ? "1" : "0";
    const wp = p.wallpaper || "";
    const chatBg = document.getElementById("messages");
    if (chatBg) {
      if (wp) {
        chatBg.style.backgroundImage = `linear-gradient(rgba(8,9,13,.82),rgba(8,9,13,.9)), url("${wp}")`;
        chatBg.style.backgroundSize = "cover";
        chatBg.style.backgroundPosition = "center";
      } else {
        chatBg.style.backgroundImage = "";
      }
    }
  },
};
