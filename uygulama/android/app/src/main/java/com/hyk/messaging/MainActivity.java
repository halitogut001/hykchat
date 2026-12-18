package com.hyk.messaging;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.google.firebase.messaging.FirebaseMessaging;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;

import java.util.ArrayList;
import java.util.List;

/**
 * HYK Android — tek Activity, WebView tabanlı istemci.
 * Site ile AYNI sunucuyu/hesabı kullanır; oturum çerezi + localStorage kalıcıdır.
 */
public class MainActivity extends AppCompatActivity {

    public static final String TEMEL = "https://hyk.onrender.com";
    public static final String KANAL_MESAJ = "hyk_mesaj";
    public static final String KANAL_ARAMA = "hyk_arama";

    private WebView web;
    private ProgressBar yukleniyor;
    private static final int IZIN_KODU = 4100;
    private PermissionRequest bekleyenIzin;
    private static final String[] ARAMA_IZINLERI = {
            Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        setContentView(R.layout.activity_main);

        kanallariOlustur();
        bildirimIzniIste();
        tamEkranIzinKontrol();

        web = findViewById(R.id.web);
        yukleniyor = findViewById(R.id.yukleniyor);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);   // sesli mesaj / arama otomatik çalabilir
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " HYKApp/1.0.0");
        if (Build.VERSION.SDK_INT >= 33) s.setAlgorithmicDarkeningAllowed(true);

        // ---- JS köprüsü: native.js bu nesneyi arar (window.HYKNative) ----
        web.addJavascriptInterface(new HykKopru(), "HYKNative");

        // oturum kalıcı: çerezler
        android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String host = u.getHost() == null ? "" : u.getHost();
                if (host.endsWith("hyk.onrender.com")) return false;   // uygulama içinde
                startActivity(new Intent(Intent.ACTION_VIEW, u));       // dış site: tarayıcı
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                yukleniyor.setVisibility(View.GONE);
                // sayfaya "yerel uygulamada çalışıyorum" bilgisi ver
                v.evaluateJavascript("window.HYK_PLATFORM='android';", null);
                // okunmamış sayısını simgeye yansıt
                v.evaluateJavascript("(function(){try{var t=document.title||'';var m=t.match(/^\\((\\d+)\\)/);return m?m[1]:'0'}catch(e){return '0'}})()",
                        deger -> {
                            try {
                                int n = Integer.parseInt(deger.replace("\"", "").trim());
                                HykApp.rozet(MainActivity.this, n);
                            } catch (Exception ignored) {}
                        });
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                runOnUiThread(() -> {
                    String[] kaynaklar = r.getResources();
                    List<String> gerekli = new ArrayList<>();
                    for (String k : kaynaklar) {
                        if (k.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) gerekli.add(Manifest.permission.CAMERA);
                        if (k.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) gerekli.add(Manifest.permission.RECORD_AUDIO);
                    }
                    if (gerekli.isEmpty()) { r.grant(kaynaklar); return; }
                    boolean hepsiVar = true;
                    for (String g : gerekli)
                        if (ContextCompat.checkSelfPermission(MainActivity.this, g) != PackageManager.PERMISSION_GRANTED)
                            hepsiVar = false;
                    if (hepsiVar) {
                        r.grant(kaynaklar);
                    } else {
                        bekleyenIzin = r;
                        ActivityCompat.requestPermissions(MainActivity.this, gerekli.toArray(new String[0]), IZIN_KODU);
                    }
                });
            }
        });

        // biyometrik kilit açıksa önce kilidi çöz
        if (!biyometrikGecildi()) {
            biyometrikSor();
        } else {
            ac();
        }
    }

    private void ac() {
        String hedef = hedefUrl(getIntent());
        web.loadUrl(hedef);
    }

    private String hedefUrl(Intent i) {
        if (i != null && i.getData() != null) {
            String tam = i.getData().toString();
            int k = tam.indexOf("hyk.onrender.com");
            if (k >= 0) return TEMEL + tam.substring(k + "hyk.onrender.com".length());
        }
        String chat = i != null ? i.getStringExtra("chat") : null;
        String call = i != null ? i.getStringExtra("call") : null;
        if (chat != null) return TEMEL + "/?chat=" + Uri.encode(chat);
        if (call != null) return TEMEL + "/?call=" + Uri.encode(call);
        return TEMEL + "/";
    }

    /* ---- gelen arama niyeti ---- */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra("gelenArama", false)) {
            aramaEkrani(intent);
            return;
        }
        if (intent != null && (intent.getStringExtra("chat") != null || intent.getData() != null)) {
            web.loadUrl(hedefUrl(intent));
        }
    }

    private void aramaEkrani(Intent i) {
        Intent a = new Intent(this, CallActivity.class);
        a.putExtra("arayan", i.getStringExtra("arayan"));
        a.putExtra("avatar", i.getStringExtra("avatar"));
        a.putExtra("callId", i.getStringExtra("callId"));
        a.putExtra("video", i.getBooleanExtra("video", false));
        a.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(a);
    }

    /* ---- izin sonucu ---- */
    @Override
    public void onRequestPermissionsResult(int kod, @NonNull String[] izinler, @NonNull int[] sonuc) {
        super.onRequestPermissionsResult(kod, izinler, sonuc);
        if (kod == IZIN_KODU && bekleyenIzin != null) {
            boolean hepsi = true;
            for (int s : sonuc) if (s != PackageManager.PERMISSION_GRANTED) hepsi = false;
            if (hepsi) bekleyenIzin.grant(bekleyenIzin.getResources());
            else {
                bekleyenIzin.deny();
                Toast.makeText(this, "Kamera/mikrofon izni verilmedi; arama yapılamaz.", Toast.LENGTH_LONG).show();
            }
            bekleyenIzin = null;
        }
    }

    /* ---- bildirim izni + kanallar ---- */
    /* Android 14+ : kilit ekranında tam ekran arama açmak için ayrı izin gerekir.
       İzin verilmezse setFullScreenIntent() yok sayılır, sadece normal bildirim düşer. */
    private void tamEkranIzinKontrol() {
        if (Build.VERSION.SDK_INT < 34) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null || nm.canUseFullScreenIntent()) return;

        new AlertDialog.Builder(this)
                .setTitle("Arama izni gerekli")
                .setMessage("Gelen aramaların kilit ekranında tam ekran açılması için "
                        + "\"Tam ekran bildirimler\" iznini vermen gerekiyor.")
                .setPositiveButton("İzin ver", (d, w) -> {
                    try {
                        Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                        i.setData(Uri.parse("package:" + getPackageName()));
                        startActivity(i);
                    } catch (Exception e) {
                        Toast.makeText(this, "Ayarlar açılamadı, elle: Ayarlar → Uygulamalar → HYK",
                                Toast.LENGTH_LONG).show();
                    }
                })
                .setNegativeButton("Sonra", null)
                .show();
    }

    private void bildirimIzniIste() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4200);
            }
        }
    }

    private void kanallariOlustur() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);

        NotificationChannel m = new NotificationChannel(KANAL_MESAJ, "Mesajlar",
                NotificationManager.IMPORTANCE_HIGH);
        m.setDescription("Yeni mesaj bildirimleri");
        m.enableVibration(true);
        m.setShowBadge(true);
        nm.createNotificationChannel(m);

        NotificationChannel a = new NotificationChannel(KANAL_ARAMA, "Gelen aramalar",
                NotificationManager.IMPORTANCE_HIGH);
        a.setDescription("Sesli ve görüntülü arama bildirimleri");
        a.setBypassDnd(true);
        a.enableVibration(true);
        a.setVibrationPattern(new long[]{0, 500, 300, 500, 300, 500});
        nm.createNotificationChannel(a);
    }

    /* ---- biyometrik kilit ---- */
    private boolean biyometrikGecildi() {
        SharedPreferences p = getSharedPreferences("hyk", MODE_PRIVATE);
        if (!p.getBoolean("biyometrik", false)) return true;   // kapalıysa geç
        return false;
    }

    private void biyometrikSor() {
        BiometricManager bm = BiometricManager.from(this);
        int uygun = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
        if (uygun != BiometricManager.BIOMETRIC_SUCCESS) { ac(); return; }

        BiometricPrompt.PromptInfo bilgi = new BiometricPrompt.PromptInfo.Builder()
                .setTitle("HYK kilitli")
                .setSubtitle("Parmak izi veya yüz ile aç")
                .setNegativeButtonText("Şifre ile gir")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                .build();

        new BiometricPrompt(this, ContextCompat.getMainExecutor(this),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                        ac();
                    }
                    @Override
                    public void onAuthenticationError(int kod, @NonNull CharSequence m) {
                        ac();   // vazgeçerse yine de aç (kilit isteğe bağlı)
                    }
                }).authenticate(bilgi);
    }

    /* ---- geri tuşu: geçmişte geri git ---- */
    @Override
    public boolean onKeyDown(int kod, KeyEvent e) {
        if (kod == KeyEvent.KEYCODE_BACK && web != null && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(kod, e);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }
    /* ================= JS köprüsü (window.HYKNative) =================
       native.js: const N = window.HYKNative; if (!N) return;
       Bu nesne olmadan FCM belirteci sunucuya hiç gitmiyordu. */
    public class HykKopru {

        @android.webkit.JavascriptInterface
        public String platform() { return "android"; }

        /** FCM kayıt belirtecini döndürür (Promise gibi then/catch'li JS nesnesi üretir). */
        @android.webkit.JavascriptInterface
        public void fcmToken() {
            final String yedek = HykApp.ayar(MainActivity.this).getString("fcm_token", "");
            FirebaseMessaging.getInstance().getToken()
                .addOnCompleteListener(gorev -> {
                    String t = "";
                    if (gorev.isSuccessful() && gorev.getResult() != null) {
                        t = gorev.getResult();
                        HykApp.ayar(MainActivity.this).edit().putString("fcm_token", t).apply();
                    } else if (!yedek.isEmpty()) {
                        t = yedek;   // ağ yoksa son bilinen belirteç
                    }
                    jsCevap("hykFcmToken", t);
                });
        }

        @android.webkit.JavascriptInterface
        public String surum() { return "1.0.0"; }

        @android.webkit.JavascriptInterface
        public void odakModu(boolean acik) {
            // Android'de odak modu sistem düzeyinde yok; sessiz moda yönlendir
        }
    }

    /** JS tarafındaki bekleyen Promise'i çözer. */
    private void jsCevap(final String ad, final String deger) {
        runOnUiThread(() -> {
            try {
                String guvenli = deger == null ? "" : deger.replace("\\", "\\\\").replace("\"", "\\\"");
                String kod = "(function(){var cb=window['__" + ad + "'];if(cb){try{cb('" + guvenli + "')}catch(e){}}})()";
                web.evaluateJavascript(kod, null);
            } catch (Exception ignored) {}
        });
    }


}
