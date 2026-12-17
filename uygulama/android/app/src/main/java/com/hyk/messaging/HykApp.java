package com.hyk.messaging;

import android.app.Application;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;



/** Uygulama geneli: kanallar, simge rozeti, ayarlar. */
public class HykApp extends Application {

    public static final String KANAL_MESAJ = "hyk_mesaj";
    public static final String KANAL_ARAMA = "hyk_arama";
    public static final String KANAL_SERVIS = "hyk_baglanti";

    @Override
    public void onCreate() {
        super.onCreate();
        kanallar(this);
    }

    public static void kanallar(Context c) {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);

        NotificationChannel mesaj = new NotificationChannel(KANAL_MESAJ, "Mesajlar",
                NotificationManager.IMPORTANCE_HIGH);
        mesaj.setShowBadge(true);
        mesaj.enableVibration(true);
        nm.createNotificationChannel(mesaj);

        NotificationChannel arama = new NotificationChannel(KANAL_ARAMA, "Gelen aramalar",
                NotificationManager.IMPORTANCE_HIGH);
        arama.setBypassDnd(true);
        arama.setVibrationPattern(new long[]{0, 500, 300, 500, 300, 500});
        nm.createNotificationChannel(arama);

        NotificationChannel servis = new NotificationChannel(KANAL_SERVIS, "Bağlantı",
                NotificationManager.IMPORTANCE_MIN);
        servis.setDescription("Uygulama arka planda bağlı kalsın");
        nm.createNotificationChannel(servis);
    }

    /** Uygulama simgesinde okunmamış sayısı. */
    public static void rozet(Context c, int sayi) {
        try {
            android.content.Intent i = new android.content.Intent("android.intent.action.BADGE_COUNT_UPDATE");
            i.putExtra("badge_count", sayi);
            i.putExtra("badge_count_package_name", c.getPackageName());
            i.putExtra("badge_count_class_name", MainActivity.class.getName());
            c.sendBroadcast(i);
        } catch (Exception ignored) {}
        try {
            android.app.NotificationManager nm =
                (android.app.NotificationManager) c.getSystemService(android.content.Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.setBadgeNumber(sayi);
        } catch (Throwable ignored) {}
    }

    /** Kişiye özel / genel bildirim ayarları. */
    public static SharedPreferences ayar(Context c) {
        return c.getSharedPreferences("hyk", Context.MODE_PRIVATE);
    }

    public static String sunucu() {
        return "https://hyk.onrender.com";
    }
}
