package com.hyk.messaging;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/**
 * HYK push servisi.
 * Mesaj  → bildirim + hızlı yanıt (RemoteInput)
 * Arama  → tam ekran gelen arama ekranı (kilit ekranında da)
 */
public class PushService extends FirebaseMessagingService {

    public static final String YANIT_ANAHTARI = "hyk_yanit";

    @Override
    public void onMessageReceived(RemoteMessage m) {
        Map<String, String> d = m.getData();
        String tur = d.get("kind") != null ? d.get("kind") : "msg";

        if ("call".equals(tur)) {
            aramaGoster(d);
        } else {
            mesajGoster(d);
        }
    }

    /* ---------- yeni mesaj ---------- */
    private void mesajGoster(Map<String, String> d) {
        String gonderen = d.get("title") != null ? d.get("title") : "HYK";
        String metin = d.get("body") != null ? d.get("body") : "Yeni mesaj";
        String chat = d.get("chat");

        Intent ac = new Intent(this, MainActivity.class);
        ac.putExtra("chat", chat);
        ac.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, chat != null ? chat.hashCode() : 1, ac,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        /* hızlı yanıt */
        RemoteInput ri = new RemoteInput.Builder(YANIT_ANAHTARI)
                .setLabel("Yanıtla")
                .build();
        Intent yanit = new Intent(this, YanitReceiver.class);
        yanit.putExtra("chat", chat);
        PendingIntent ypi = PendingIntent.getBroadcast(this, (chat != null ? chat.hashCode() : 2) + 7, yanit,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);

        NotificationCompat.Action yanitEylem = new NotificationCompat.Action.Builder(
                android.R.drawable.ic_menu_send, "Yanıtla", ypi).addRemoteInput(ri).build();

        Person kisi = new Person.Builder().setName(gonderen).setImportant(true).build();
        NotificationCompat.MessagingStyle stil = new NotificationCompat.MessagingStyle(
                new Person.Builder().setName("Ben").build())
                .addMessage(metin, System.currentTimeMillis(), kisi);

        Notification n = new NotificationCompat.Builder(this, HykApp.KANAL_MESAJ)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(gonderen)
                .setContentText(metin)
                .setStyle(stil)
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi)
                .addAction(yanitEylem)
                .setGroup("hyk_mesaj")
                .build();

        NotificationManagerCompat.from(this).notify(chat != null ? chat.hashCode() : 1, n);
    }

    /* ---------- gelen arama ---------- */
    private void aramaGoster(Map<String, String> d) {
        String arayan = d.get("title") != null ? d.get("title") : "Bilinmeyen";
        String callId = d.get("callId") != null ? d.get("callId") : "";
        boolean video = "video".equals(d.get("media")) || "video".equals(d.get("callType"));

        Intent tam = new Intent(this, CallActivity.class);
        tam.putExtra("arayan", arayan);
        tam.putExtra("avatar", d.get("icon"));
        tam.putExtra("callId", callId);
        tam.putExtra("video", video);
        tam.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);

        // kilit ekranında tam ekran açılsın
        PendingIntent pi;
        if (Build.VERSION.SDK_INT >= 29) {
            pi = PendingIntent.getActivity(this, 11, tam,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        } else {
            pi = PendingIntent.getActivity(this, 11, tam, PendingIntent.FLAG_UPDATE_CURRENT);
        }

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, HykApp.KANAL_ARAMA)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(arayan)
                .setContentText(video ? "Görüntülü arama geliyor…" : "Sesli arama geliyor…")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setAutoCancel(false)
                .setOngoing(true)
                .setContentIntent(pi)
                .setFullScreenIntent(pi, true)          // kilit ekranında tam ekran
                .addAction(android.R.drawable.sym_call_missed, "Reddet", reddetPi(callId))
                .addAction(android.R.drawable.sym_call_incoming, "Cevapla", pi)
                .setTimeoutAfter(45000);

        NotificationManagerCompat.from(this).notify(9001, b.build());

        // kilit ekranı: Activity'yi doğrudan da başlatmayı dene
        try {
            startActivity(tam);
        } catch (Exception ignored) {}
    }

    private PendingIntent reddetPi(String callId) {
        Intent i = new Intent(this, AramaReceiver.class);
        i.putExtra("callId", callId);
        i.putExtra("islem", "reddet");
        return PendingIntent.getBroadcast(this, 12, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onNewToken(String token) {
        // Sunucuya kaydet: sayfa açıldığında JS de gönderir, burada yalnız saklanır
        HykApp.ayar(this).edit().putString("fcm_token", token).apply();
    }

    /* avatar indirici (bildirim için) */
    static Bitmap indir(String url) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(4000);
            c.setDoInput(true);
            c.connect();
            InputStream in = c.getInputStream();
            return BitmapFactory.decodeStream(in);
        } catch (Exception e) { return null; }
    }
}
