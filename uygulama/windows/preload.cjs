/* HYK Windows — preload köprüsü
   Sayfaya yalnız bu API açılır; Node erişimi verilmez (güvenlik). */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("HYKNative", {
  /* hangi platformda çalıştığımız (web: undefined) */
  platform: "windows",
  surum: () => ipcRenderer.invoke("surum"),

  /* okunmamış sayısı → görev çubuğu rozeti */
  rozet: (n) => ipcRenderer.send("rozet", Number(n) || 0),

  /* masaüstü bildirimi */
  bildirim: (title, body, chat) => ipcRenderer.invoke("bildirim", { title, body, chat }),

  /* gelen arama ekranı */
  gelenArama: (veri) => ipcRenderer.invoke("gelenArama", veri),

  /* arama pop-up'ından cevap/red */
  aramaCevap: (veri) => ipcRenderer.invoke("aramaCevap", veri),

  /* ayrı sohbet penceresi */
  sohbetPenceresi: (chatId) => ipcRenderer.invoke("sohbetPenceresi", chatId),

  /* odak modu (Rahatsız Etme) */
  odakModu: (acik) => ipcRenderer.invoke("odakModu", !!acik),

  /* ayarlar */
  ayarOku: () => ipcRenderer.invoke("ayarOku"),
  ayarYaz: (y) => ipcRenderer.invoke("ayarYaz", y)
});
