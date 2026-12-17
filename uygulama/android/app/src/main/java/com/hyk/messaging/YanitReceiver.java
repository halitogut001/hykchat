package com.hyk.messaging;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;

import androidx.core.app.RemoteInput;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Bildirimden hızlı yanıt: metni alır, sunucuya gönderir, bildirimi kapatır. */
public class YanitReceiver extends BroadcastReceiver {

    public static final String YANIT_ANAHTARI = "hyk_yanit";

    @Override
    public void onReceive(Context c, Intent i) {
        Bundle b = RemoteInput.getResultsFromIntent(i);
        if (b == null) return;
        CharSequence metin = b.getCharSequence(YANIT_ANAHTARI);
        if (metin == null || metin.length() == 0) return;

        String chat = i.getStringExtra("chat");
        String token = HykApp.ayar(c).getString("token", "");
        String govde = "{\"chat\":" + JSON.stringify(chat) + ",\"text\":" + JSON.stringify(metin.toString()) + "}";

        new Thread(() -> {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(HykApp.sunucu() + "/api/chats/" + chat + "/messages").openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setDoOutput(true);
                try (OutputStream o = conn.getOutputStream()) {
                    o.write(govde.getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception ignored) {}
        }).start();

        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null && chat != null) nm.cancel(chat.hashCode());
    }

    /* küçük yardımcı: JSON kaçışı */
    static String JSON_STRING(String s) { return "\"" + s.replace("\"", "\\\"") + "\""; }
}
