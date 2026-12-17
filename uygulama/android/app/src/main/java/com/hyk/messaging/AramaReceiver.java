package com.hyk.messaging;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Bildirimdeki "Reddet" düğmesi: sunucuya hangup gönderir. */
public class AramaReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context c, Intent i) {
        String callId = i.getStringExtra("callId");
        String islem = i.getStringExtra("islem");
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(9001);
        if (!"reddet".equals(islem) || callId == null) return;

        String token = HykApp.ayar(c).getString("token", "");
        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(HykApp.sunucu() + "/api/rtc").openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setDoOutput(true);
                String g = "{\"kind\":\"reject\",\"callId\":\"" + callId + "\"}";
                try (OutputStream o = conn.getOutputStream()) {
                    o.write(g.getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception ignored) {}
        }).start();
    }
}
