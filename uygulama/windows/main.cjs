/* HYK Windows — Electron ana süreç
   - Sistem tepsisi (kapatınca tepsiye küçül / tamamen kapat)
   - Windows açılışında başlama
   - Masaüstü bildirimi + hızlı yanıt
   - Gelen arama penceresi (cevapla/reddet)
   - Global kısayol: Ctrl+Alt+K (sohbet ara), Ctrl+Alt+H (göster/gizle)
   - Görev çubuğu rozeti (okunmamış sayısı)
   - Birden fazla sohbet penceresi
   - Otomatik güncelleme kontrolü (sürüm ucu) */
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, globalShortcut,
        nativeImage, shell, dialog, screen } = require("electron");
const path = require("path");
const fs = require("fs");

const URL_UYGULAMA = process.env.HYK_URL || "https://hyk.onrender.com";
const IKON = path.join(__dirname, "build", "icon.ico");
const AYAR_DOSYA = path.join(app.getPath("userData"), "ayarlar.json");

/* ---- ayarlar (bağımlılıksız, düz JSON) ---- */
let ayar = { tepsideKalsin: true, otomatikBasla: false, bildirim: true, kapatOnaySorma: false };
function ayarOku() {
  try { Object.assign(ayar, JSON.parse(fs.readFileSync(AYAR_DOSYA, "utf8"))); } catch (e) {}
}
function ayarYaz() {
  try { fs.mkdirSync(path.dirname(AYAR_DOSYA), { recursive: true }); fs.writeFileSync(AYAR_DOSYA, JSON.stringify(ayar, null, 2)); } catch (e) {}
}

let ana = null, tepsi = null, cikiyor = false;
const sohbetPencereleri = new Map(); // chatId -> BrowserWindow
let aramaPenceresi = null;           // gelen arama pop-up'ı
let zilZamanlayici = null;           // zil tekrar aralığı

/* ---------- gelen arama penceresi (always-on-top) ---------- */
function aramaPenceresiAc(veri) {
  if (aramaPenceresi && !aramaPenceresi.isDestroyed()) {
    aramaPenceresi.showInactive();
    return;
  }

  const calisma = screen.getPrimaryDisplay().workAreaSize;

  aramaPenceresi = new BrowserWindow({
    width: 360, height: 470,
    x: Math.max(0, calisma.width - 380), y: 40,
    frame: false, resizable: false, movable: true,
    minimizable: false, maximizable: false,
    alwaysOnTop: true, skipTaskbar: false,
    backgroundColor: "#080a0f", icon: IKON,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false
    }
  });

  // en üst katman — tam ekran uygulamaların bile üzerinde
  aramaPenceresi.setAlwaysOnTop(true, "screen-saver");
  aramaPenceresi.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  aramaPenceresi.loadFile(path.join(__dirname, "sayfa", "arama.html"), {
    query: {
      ad: String((veri && veri.arayan) || (veri && veri.nick) || "Bilinmeyen"),
      callId: String((veri && veri.callId) || ""),
      video: veri && (veri.video || veri.media === "video") ? "1" : ""
    }
  });

  aramaPenceresi.on("closed", () => { aramaPenceresi = null; zilDurdur(); });

  zilCal();
}

/* ---------- zil sesi (sayfa içindeki Web Audio ile) ---------- */
function zilCal() {
  zilDurdur();
  zilZamanlayici = setInterval(() => {
    if (!aramaPenceresi || aramaPenceresi.isDestroyed()) { zilDurdur(); return; }
    aramaPenceresi.webContents
      .executeJavaScript("try{window.zilCal&&window.zilCal()}catch(e){}")
      .catch(() => {});
  }, 2200);
  if (aramaPenceresi && !aramaPenceresi.isDestroyed()) {
    aramaPenceresi.webContents.once("did-finish-load", () => {
      aramaPenceresi.webContents
        .executeJavaScript("try{window.zilCal&&window.zilCal()}catch(e){}")
        .catch(() => {});
    });
  }
}

function zilDurdur() {
  if (zilZamanlayici) { clearInterval(zilZamanlayici); zilZamanlayici = null; }
}

/* ---------- pencere ---------- */
function pencereOlustur(hedef) {
  const w = new BrowserWindow({
    width: 1180, height: 780, minWidth: 380, minHeight: 480,
    backgroundColor: "#080a0f",
    icon: IKON,
    title: "HYK",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true
    }
  });
  w.loadURL(URL_UYGULAMA + (hedef || ""));
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(URL_UYGULAMA)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  // kapatma: tepsiye küçül ya da çık
  w.on("close", (e) => {
    if (cikiyor) return;
    if (ayar.tepsideKalsin) {
      e.preventDefault();
      w.hide();
      if (!ayar.kapatOnaySorma) {
        tepsiBildir("HYK arka planda çalışıyor", "Tepsi simgesine tıklayarak geri açabilirsin.");
      }
    }
  });
  return w;
}

function goster() {
  if (!ana || ana.isDestroyed()) { ana = pencereOlustur(); return; }
  if (ana.isMinimized()) ana.restore();
  ana.show();
  ana.focus();
}

/* ---------- tepsi ---------- */
function tepsiKur() {
  let img = nativeImage.createFromPath(IKON);
  if (img.isEmpty()) img = nativeImage.createEmpty();
  tepsi = new Tray(img);
  tepsi.setToolTip("HYK");
  tepsiMenuYenile();
  tepsi.on("click", () => (ana && ana.isVisible() ? ana.hide() : goster()));
  tepsi.on("double-click", goster);
}

function tepsiMenuYenile() {
  if (!tepsi) return;
  const menu = Menu.buildFromTemplate([
    { label: "HYK'yi aç", click: goster },
    { label: "Yeni sohbet", click: () => { goster(); ana.webContents.executeJavaScript('window.Panels_AcKisiAra && window.Panels_AcKisiAra()'); } },
    { type: "separator" },
    {
      label: "Kapatınca sistem tepsisinde çalış",
      type: "checkbox", checked: ayar.tepsideKalsin,
      click: (it) => { ayar.tepsideKalsin = it.checked; ayarYaz(); }
    },
    {
      label: "Windows açılışında başlat",
      type: "checkbox", checked: ayar.otomatikBasla,
      click: (it) => { ayar.otomatikBasla = it.checked; ayarYaz(); otomatikBaslaUygula(); }
    },
    { type: "separator" },
    { label: "Aydınlatma metni", click: () => shell.openExternal(URL_UYGULAMA + "/aydinlatma.html") },
    { label: "Sürüm " + app.getVersion(), enabled: false },
    { type: "separator" },
    { label: "Çıkış", click: () => { cikiyor = true; app.quit(); } }
  ]);
  tepsi.setContextMenu(menu);
}

function tepsiBildir(baslik, govde) {
  if (!ayar.bildirim || !Notification.isSupported()) return;
  const n = new Notification({ title: baslik, body: govde, icon: IKON });
  n.on("click", goster);
  n.show();
}

/* ---------- açılışta başlatma ---------- */
function otomatikBaslaUygula() {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!ayar.otomatikBasla,
      path: process.execPath,
      args: ["--gizli"]
    });
  } catch (e) {}
}

/* ---------- güncelleme kontrolü ---------- */
async function guncellemeKontrol() {
  try {
    const r = await fetch(URL_UYGULAMA + "/api/download/windows", { cache: "no-store" });
    const d = await r.json();
    if (d && d.surum && d.surum !== app.getVersion()) {
      const c = await dialog.showMessageBox({
        type: "info", title: "Güncelleme var",
        message: "HYK'nin yeni sürümü hazır: " + d.surum,
        detail: "Şimdi indirmek ister misin?",
        buttons: ["İndir", "Sonra"], defaultId: 0, cancelId: 1
      });
      if (c.response === 0) shell.openExternal(URL_UYGULAMA + "/indir/" + d.dosya);
    }
  } catch (e) {}
}

/* ---------- IPC (sayfa ↔ ana süreç) ---------- */
function ipcKur() {
  /* okunmamış sayısı → görev çubuğu rozeti */
  ipcMain.on("rozet", (e, n) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return;
    if (process.platform === "win32") {
      if (n > 0) w.setOverlayIcon(nativeImage.createFromPath(IKON), n + " okunmamış mesaj");
      else w.setOverlayIcon(null, "");
    }
    if (tepsi) tepsi.setToolTip(n > 0 ? "HYK — " + n + " okunmamış" : "HYK");
    if (n > 0) { app.setBadgeCount(n); } else { app.setBadgeCount(0); }
  });

  /* masaüstü bildirimi + hızlı yanıt */
  ipcMain.handle("bildirim", async (e, { title, body, chat }) => {
    if (!ayar.bildirim || !Notification.isSupported()) return false;
    const n = new Notification({ title, body, icon: IKON, timeoutType: "never" });
    n.on("click", () => {
      goster();
      if (chat) ana.webContents.executeJavaScript('App.openChat && App.openChat(' + JSON.stringify(chat) + ')');
    });
    n.on("action", (ev, index) => {
      if (index === 0) {
        goster();
        if (chat) ana.webContents.executeJavaScript('App.openChat && App.openChat(' + JSON.stringify(chat) + ')');
      }
    });
    n.show();
    return true;
  });

  /* gelen arama penceresi */
  ipcMain.handle("gelenArama", async (e, veri) => {
    aramaPenceresiAc(veri);                    // always-on-top pop-up
    if (ana && !ana.isDestroyed()) {
      goster();
      if (veri && veri.chat) ana.webContents.executeJavaScript('App.openChat && App.openChat(' + JSON.stringify(veri.chat) + ')');
      if (veri && veri.callId) ana.webContents.executeJavaScript('Calls.gelenArama && Calls.gelenArama(' + JSON.stringify(veri) + ')');
    }
    return true;
  });

  /* arama cevabı / reddi — pop-up'tan gelir */
  ipcMain.handle("aramaCevap", async (e, veri) => {
    zilDurdur();
    if (aramaPenceresi && !aramaPenceresi.isDestroyed()) aramaPenceresi.close();
    if (ana && !ana.isDestroyed() && veri && veri.callId) {
      ana.webContents.executeJavaScript(
        (veri.kabul ? 'Calls.cevapla && Calls.cevapla(' : 'Calls.reddet && Calls.reddet(') +
        JSON.stringify(veri.callId) + ')'
      );
    }
    return true;
  });

  /* ayrı sohbet penceresi */
  ipcMain.handle("sohbetPenceresi", async (e, chatId) => {
    const var_olan = sohbetPencereleri.get(chatId);
    if (var_olan && !var_olan.isDestroyed()) { var_olan.show(); var_olan.focus(); return true; }
    const w = new BrowserWindow({
      width: 620, height: 720, minWidth: 360, minHeight: 420,
      backgroundColor: "#080a0f", icon: IKON, title: "HYK — Sohbet",
      webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false }
    });
    w.loadURL(URL_UYGULAMA + "/?chat=" + encodeURIComponent(chatId));
    w.on("closed", () => sohbetPencereleri.delete(chatId));
    sohbetPencereleri.set(chatId, w);
    return true;
  });

  /* odak modu (Windows Rahatsız Etme) */
  ipcMain.handle("odakModu", async (e, acik) => {
    try {
      const { execFile } = require("child_process");
      // Windows odak modu kayıt defteri anahtarı
      const deger = acik ? "1" : "0";
      execFile("reg", ["add", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings",
        "/v", "NOC_GLOBAL_SETTING_TOASTS_ENABLED", "/t", "REG_DWORD", "/d", acik ? "0" : "1", "/f"],
        { windowsHide: true }, () => {});
      return true;
    } catch (err) { return false; }
  });

  /* ayarları oku/yaz */
  ipcMain.handle("ayarOku", () => ayar);
  ipcMain.handle("ayarYaz", (e, yeni) => {
    Object.assign(ayar, yeni || {});
    ayarYaz(); tepsiMenuYenile(); otomatikBaslaUygula();
    return ayar;
  });

  /* sürüm */
  ipcMain.handle("surum", () => app.getVersion());
}

/* ---------- tek örnek ---------- */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => goster());

  app.whenReady().then(() => {
    ayarOku();
    ipcKur();
    const gizli = process.argv.includes("--gizli");
    ana = pencereOlustur();
    if (gizli && ayar.tepsideKalsin) ana.hide();
    tepsiKur();
    otomatikBaslaUygula();

    /* global kısayollar */
    globalShortcut.register("Control+Alt+K", () => {
      goster();
      ana.webContents.executeJavaScript('document.querySelector("#searchInput") && document.querySelector("#searchInput").focus()');
    });
    globalShortcut.register("Control+Alt+H", () => (ana.isVisible() ? ana.hide() : goster()));

    setTimeout(guncellemeKontrol, 4000);
  });

  app.on("window-all-closed", () => {
    if (!ayar.tepsideKalsin) app.quit();
  });
  app.on("before-quit", () => { cikiyor = true; zilDurdur(); globalShortcut.unregisterAll(); });
}
