// lib/mail.cjs — Brevo ile e-posta (doğrulanmış gönderici otomatik bulunur)
const https = require("https");

const BREVO_KEY = process.env.BREVO_API_KEY || "";
const BREVO_SENDER = process.env.BREVO_SENDER || "";
const BREVO_SENDER_NAME = process.env.BREVO_SENDER_NAME || "HYK";

let _resolved = null;

function brevoGet(pathStr) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { hostname: "api.brevo.com", path: pathStr, method: "GET", headers: { "api-key": BREVO_KEY, accept: "application/json" } },
      (r) => {
        let d = "";
        r.on("data", (c) => (d += c));
        r.on("end", () => {
          try { resolve({ status: r.statusCode, data: JSON.parse(d || "{}") }); }
          catch (e) { resolve({ status: r.statusCode, data: { raw: d } }); }
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("Brevo zaman aşımı")));
    req.end();
  });
}

async function resolveSender() {
  if (BREVO_SENDER) return BREVO_SENDER;
  if (_resolved) return _resolved;
  const r = await brevoGet("/v3/senders");
  const list = (r.data && r.data.senders) || [];
  const active = list.filter((s) => s.active !== false);
  if (!active.length) throw new Error("Brevo hesabında doğrulanmış gönderici yok. Brevo → Senders bölümünden bir adres ekleyip onayla.");
  _resolved = active[0].email;
  console.log("Brevo gönderici otomatik seçildi:", _resolved);
  return _resolved;
}

function send(toEmail, toName, subject, html, text) {
  return new Promise(async (resolve, reject) => {
    if (!BREVO_KEY) return reject(new Error("BREVO_API_KEY tanımlı değil."));
    let senderEmail;
    try { senderEmail = await resolveSender(); }
    catch (e) { return reject(e); }

    const payload = JSON.stringify({
      sender: { email: senderEmail, name: BREVO_SENDER_NAME },
      to: [{ email: toEmail, name: toName || toEmail }],
      subject,
      htmlContent: html,
      textContent: text,
    });

    const req = https.request(
      {
        hostname: "api.brevo.com",
        path: "/v3/smtp/email",
        method: "POST",
        headers: {
          "api-key": BREVO_KEY,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          accept: "application/json",
        },
      },
      (r) => {
        let d = "";
        r.on("data", (c) => (d += c));
        r.on("end", () => {
          let parsed = {};
          try { parsed = JSON.parse(d); } catch (e) { parsed = { raw: d }; }
          if (r.statusCode >= 200 && r.statusCode < 300) return resolve(parsed);
          reject(new Error(String(parsed.message || parsed.error || `Brevo HTTP ${r.statusCode}`)));
        });
      }
    );
    req.on("error", reject);
    req.setTimeout(20000, () => req.destroy(new Error("Brevo zaman aşımı")));
    req.write(payload);
    req.end();
  });
}

function codeEmailHtml(code, nick) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#0b0d12;font-family:-apple-system,Segoe UI,Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0b0d12;padding:36px 16px">
    <tr><td align="center">
      <table width="440" cellpadding="0" cellspacing="0" style="background:#151922;border:1px solid #232936;border-radius:16px;overflow:hidden">
        <tr><td style="padding:24px 28px 0">
          <div style="display:inline-block;background:#6c8cff;color:#fff;font-weight:800;font-size:12px;letter-spacing:.5px;padding:5px 11px;border-radius:8px">HYK</div>
        </td></tr>
        <tr><td style="padding:16px 28px 8px">
          <div style="font-size:19px;font-weight:700;color:#e9ecf1">Şifreni sıfırla</div>
          <div style="font-size:13.5px;color:#8b95a5;margin-top:6px">Merhaba ${nick || ""}, şifre sıfırlama kodun aşağıda.</div>
        </td></tr>
        <tr><td style="padding:18px 28px">
          <div style="background:#0f131b;border:1px solid #232936;border-radius:12px;padding:18px;text-align:center">
            <div style="font-size:34px;letter-spacing:10px;font-weight:700;color:#6c8cff;font-family:monospace">${code}</div>
          </div>
        </td></tr>
        <tr><td style="padding:0 28px 24px">
          <div style="font-size:12.5px;color:#8b95a5;line-height:1.6">Kod <b style="color:#e9ecf1">15 dakika</b> geçerli ve sadece bir kez kullanılabilir.<br>
          Bu isteği sen yapmadıysan bu e-postayı yok say, şifren değişmez.</div>
        </td></tr>
      </table>
      <div style="font-size:11px;color:#5d6675;margin-top:16px">HYK · Bu e-posta otomatik gönderildi, yanıtlamana gerek yok.</div>
    </td></tr>
  </table></body></html>`;
}

// Kayıt doğrulama e-postası (verifyEmailHtml) — şifre sıfırlamayla aynı görünüm, farklı metin
function verifyEmailHtml(code, nick) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#0b0d12;font-family:-apple-system,Segoe UI,Roboto,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0b0d12;padding:36px 16px">
    <tr><td align="center">
      <table width="440" cellpadding="0" cellspacing="0" style="background:#151922;border:1px solid #232936;border-radius:16px;overflow:hidden">
        <tr><td style="padding:24px 28px 0">
          <div style="display:inline-block;background:#6c8cff;color:#fff;font-weight:800;font-size:12px;letter-spacing:.5px;padding:5px 11px;border-radius:8px">HYK</div>
        </td></tr>
        <tr><td style="padding:16px 28px 8px">
          <div style="font-size:19px;font-weight:700;color:#e9ecf1">Hesabını doğrula</div>
          <div style="font-size:13.5px;color:#8b95a5;margin-top:6px">Merhaba ${nick || ""}, HYK hesabını oluşturmak için aşağıdaki kodu gir.</div>
        </td></tr>
        <tr><td style="padding:18px 28px">
          <div style="background:#0f131b;border:1px solid #232936;border-radius:12px;padding:18px;text-align:center">
            <div style="font-size:34px;letter-spacing:10px;font-weight:700;color:#6c8cff;font-family:monospace">${code}</div>
          </div>
        </td></tr>
        <tr><td style="padding:0 28px 24px">
          <div style="font-size:12.5px;color:#8b95a5;line-height:1.6">Kod <b style="color:#e9ecf1">15 dakika</b> geçerli ve sadece bir kez kullanılabilir.<br>
          Bu isteği sen yapmadıysan bu e-postayı yok say; hiçbir hesap oluşturulmaz.</div>
        </td></tr>
      </table>
      <div style="font-size:11px;color:#5d6675;margin-top:16px">HYK · Bu e-posta otomatik gönderildi, yanıtlamana gerek yok.</div>
    </td></tr>
  </table></body></html>`;
}

module.exports = { send, codeEmailHtml, verifyEmailHtml, resolveSender, BREVO_KEY, BREVO_SENDER };
