// lib/bakim.cjs — Bakım (temizlik) araçları: ÖNİZLEME ve UYGULAMA.
// Kurallar:
//  • Önizleme hiçbir şey yazmaz; yalnızca ne silineceğini sayar.
//  • Uygulama: önce tam JSON yedeği (_hyk-yedek-*), sonra tek bir atomik yazma.
//  • Bulut yazması başarısızsa yerel kopya yedeğe döner ve hata döner ("başarılı" denmez).
//  • Kritik kayıtlar korunur: admin hesaplar, son 30 gün içinde görülenler, sohbeti olanlar.

const fs = require("fs");
const path = require("path");

const KORUMA_GUN = 30; // bu kadar gün içinde görülen hesap korunur
const ADMIN_MIN = 1;   // en az bu kadar admin kalmalı

function bosDb(d) {
  return {
    users: (d.users || []).length,
    sessions: (d.sessions || []).length,
    chats: (d.chats || []).length,
    messages: (d.messages || []).length,
    reads: (d.reads || []).length,
    readsBy: Object.keys(d.readsBy || {}).length,
    bots: (d.bots || []).length,
    apiTokens: (d.apiTokens || []).length,
    resetCodes: (d.resetCodes || []).length,
    bugReports: (d.bugReports || []).length,
    reports: (d.reports || []).length,
    stars: (d.stars || []).length,
    blocks: (d.blocks || []).length,
    deletedAll: (d.deleted && d.deleted.all && d.deleted.all[0]) || 0,
  };
}

function zaman(x) {
  return Number((x && (x.ts || x.created || x.lastSeen || 0)) || 0);
}

/* ---------------- 1) SÜPÜRME: mezar taşı fazlalığı + süresi geçmişler ---------------- */
// deleted.all sınırının ALTINDA kalan mezar taşları işe yaramaz (o kayıtlar zaten
// sınırdan eski). Yeni kayıtların anahtarı da asla sınırdan küçük olmadığı için
// silinemezler → sadece dosyayı şişiriyorlar. Bunlar + süresi geçmiş oturum/kod temizlenir.
function supurmeOnizle(d, simdi) {
  simdi = simdi || Date.now();
  const all = d.deleted && d.deleted.all && d.deleted.all[0];
  const sinir = Number(all) || 0;
  const liste = {};
  let toplam = 0;

  if (sinir) {
    Object.keys(d.deleted || {}).forEach((k) => {
      if (k === "all" || !Array.isArray(d.deleted[k])) return;
      const sil = d.deleted[k].filter((id) => zaman({ ts: 0, created: Number(String(id).split(":").pop()) || 0 }) < sinir);
      // tarih çıkarılamayan kimlikler (ör. "sessions:user:ts" → son parça ts) korunur
      if (sil.length) { liste["deleted." + k] = sil.length; toplam += sil.length; }
    });
  }

  const suresiGecenOturum = (d.sessions || []).filter((s) => (s.expires || 0) < simdi).length;
  if (suresiGecenOturum) { liste.suresiGecenOturum = suresiGecenOturum; toplam += suresiGecenOturum; }

  const suresiGecenKod = (d.resetCodes || []).filter((c) => (c.expires || 0) < simdi).length;
  if (suresiGecenKod) { liste.suresiGecenKod = suresiGecenKod; toplam += suresiGecenKod; }

  const suresiGecenBekleyen = (d.pendingUsers || []).filter((x) => (x.expires || 0) < simdi).length;
  if (suresiGecenBekleyen) { liste.suresiGecenBekleyen = suresiGecenBekleyen; toplam += suresiGecenBekleyen; }

  return { tur: "supurme", silinecek: liste, toplam, sinir };
}

function supurmeUygula(d, simdi) {
  simdi = simdi || Date.now();
  const all = d.deleted && d.deleted.all && d.deleted.all[0];
  const sinir = Number(all) || 0;
  const rapor = {};
  if (sinir) {
    Object.keys(d.deleted || {}).forEach((k) => {
      if (k === "all" || !Array.isArray(d.deleted[k])) return;
      const once = d.deleted[k].length;
      d.deleted[k] = d.deleted[k].filter((id) => {
        const son = Number(String(id).split(":").pop()) || 0;
        return son === 0 || son >= sinir;
      });
      if (once !== d.deleted[k].length) rapor["deleted." + k] = once - d.deleted[k].length;
    });
  }
  const onceS = (d.sessions || []).length;
  d.sessions = (d.sessions || []).filter((s) => (s.expires || 0) >= simdi);
  if (onceS !== d.sessions.length) rapor.suresiGecenOturum = onceS - d.sessions.length;

  const onceK = (d.resetCodes || []).length;
  d.resetCodes = (d.resetCodes || []).filter((c) => (c.expires || 0) >= simdi);
  if (onceK !== d.resetCodes.length) rapor.suresiGecenKod = onceK - d.resetCodes.length;

  const onceB = (d.pendingUsers || []).length;
  d.pendingUsers = (d.pendingUsers || []).filter((x) => (x.expires || 0) >= simdi);
  if (onceB !== d.pendingUsers.length) rapor.suresiGecenBekleyen = onceB - d.pendingUsers.length;

  return rapor;
}

/* ---------------- 2) HESAP SÜPÜRME: test / banlı / eski hesaplar ---------------- */
// Silinmeyecekler: adminler, koruma penceresinde görülenler, sohbeti olanlar.
function hesapOnizle(d, simdi) {
  simdi = simdi || Date.now();
  const esik = simdi - KORUMA_GUN * 864e5;
  const sohbeti = new Set();
  (d.chats || []).forEach((c) => (c.members || []).forEach((m) => m && m.user && sohbeti.add(m.user)));
  (d.messages || []).forEach((m) => m && m.from && sohbeti.add(m.from));

  const silinecek = [];
  const korunan = [];
  (d.users || []).forEach((u) => {
    if (u.admin === true) return korunan.push({ user: u.user, neden: "admin" });
    const son = Math.max(Number(u.lastSeen || 0), Number(u.created || 0));
    if (sohbeti.has(u.user)) return korunan.push({ user: u.user, neden: "sohbeti var" });
    if (son >= esik) return korunan.push({ user: u.user, neden: "son " + KORUMA_GUN + " günde aktif" });
    silinecek.push({ user: u.user, nick: u.nick || "", mail: u.mail || "", banned: !!u.banned, son: son ? new Date(son).toISOString() : "-" });
  });
  return { tur: "hesaplar", silinecekSayi: silinecek.length, silinecek, korunanSayi: korunan.length, korunan, korumaGun: KORUMA_GUN };
}

function hesapUygula(d, simdi) {
  simdi = simdi || Date.now();
  const on = hesapOnizle(d, simdi);
  const liste = on.silinecek.map((x) => x.user);
  if (!liste.length) return { silinen: 0 };

  const DB = require("./db.cjs");
  const set = new Set(liste);
  d.users = (d.users || []).filter((u) => !set.has(u.user));
  d.sessions = (d.sessions || []).filter((s) => !set.has(s.user));
  d.reads = (d.reads || []).filter((r) => !set.has(r.user));
  d.stars = (d.stars || []).filter((x) => !set.has(x.user));
  d.blocks = (d.blocks || []).filter((x) => !set.has(x.user) && !set.has(x.by) && !set.has(x.target));
  d.reports = (d.reports || []).filter((x) => !set.has(x.by) && !set.has(x.target));
  d.apiTokens = (d.apiTokens || []).filter((x) => !set.has(x.user));
  d.resetCodes = (d.resetCodes || []).filter((x) => !set.has(x.user));
  d.bots = (d.bots || []).filter((x) => !set.has(x.owner) && !set.has(x.id));
  (d.chats || []).forEach((c) => { c.members = (c.members || []).filter((m) => !set.has(m && m.user)); });
  Object.keys(d.readsBy || {}).forEach((k) => {
    if (Array.isArray(d.readsBy[k])) d.readsBy[k] = d.readsBy[k].filter((u) => !set.has(u));
  });
  set.forEach((u) => {
    if (d.presence) delete d.presence[u];
    DB.markDeleted(d, "users", u);
  });
  return { silinen: liste.length, kullanicilar: liste };
}

/* ---------------- yedek ---------------- */
function yedekAl(d, etiket) {
  const kok = path.join(__dirname, "..", "..");
  const klasor = path.join(kok, "_hyk-yedek-" + (etiket || "bakim") + "-" + new Date().toISOString().replace(/[:.]/g, "-"));
  fs.mkdirSync(klasor, { recursive: true });
  const dosya = path.join(klasor, "main.json");
  fs.writeFileSync(dosya, JSON.stringify(d, null, 2));
  return dosya;
}

module.exports = {
  bosDb, supurmeOnizle, supurmeUygula, hesapOnizle, hesapUygula, yedekAl, KORUMA_GUN, ADMIN_MIN,
};
