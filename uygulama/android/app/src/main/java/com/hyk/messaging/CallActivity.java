package com.hyk.messaging;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

/**
 * Tam ekran gelen arama ekranı.
 * Telefon kilitliyken de açılır (showOnLockScreen + turnScreenOn).
 * "Cevapla" → ana uygulama ?call=<id> ile açılır, WebRTC araması orada kurulur.
 * "Reddet"  → sunucuya hangup gönderilir.
 */
public class CallActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.activity_call);

        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        String arayan = getIntent().getStringExtra("arayan");
        String callId = getIntent().getStringExtra("callId");
        boolean video = getIntent().getBooleanExtra("video", false);

        ((TextView) findViewById(R.id.arayan)).setText(arayan == null ? "Bilinmeyen" : arayan);
        ((TextView) findViewById(R.id.aramaTuru)).setText(video ? "Görüntülü arama" : "Sesli arama");

        String avatar = getIntent().getStringExtra("avatar");
        ImageView iv = findViewById(R.id.avatar);
        if (avatar != null && avatar.startsWith("http")) {
            new Thread(() -> {
                android.graphics.Bitmap bm = resimIndir(avatar);
                if (bm != null) runOnUiThread(() -> iv.setImageBitmap(bm));
            }).start();
        }

        ((Button) findViewById(R.id.cevapla)).setOnClickListener(v -> {
            Intent i = new Intent(this, MainActivity.class);
            i.putExtra("call", callId);
            i.putExtra("cevapla", true);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(i);
            finish();
        });

        ((Button) findViewById(R.id.reddet)).setOnClickListener(v -> {
            reddet(callId);
            finish();
        });
    }

    private void reddet(String callId) {
        try {
            Intent i = new Intent(this, AramaReceiver.class);
            i.putExtra("callId", callId);
            i.putExtra("islem", "reddet");
            sendBroadcast(i);
        } catch (Exception ignored) {}
    }

    /** Avatarı ağdan indirir (bildirim/arama ekranı için). */
    static android.graphics.Bitmap resimIndir(String url) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            c.setConnectTimeout(4000);
            c.setDoInput(true);
            c.connect();
            return android.graphics.BitmapFactory.decodeStream(c.getInputStream());
        } catch (Exception e) { return null; }
    }

    @Override
    public void onBackPressed() {
        reddet(getIntent().getStringExtra("callId"));
        super.onBackPressed();
    }
}
