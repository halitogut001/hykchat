package com.hyk.messaging;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Ana ekran widget'ı: okunmamış sayısı + son mesaj. */
public class WidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] idler) {
        android.content.SharedPreferences p = HykApp.ayar(c);
        int sayi = p.getInt("okunmamis", 0);
        String son = p.getString("son_mesaj", "HYK — sohbetlere dön");

        for (int id : idler) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
            v.setTextViewText(R.id.wSayi, sayi > 0 ? String.valueOf(sayi) : "");
            v.setViewVisibility(R.id.wSayi, sayi > 0 ? android.view.View.VISIBLE : android.view.View.GONE);
            v.setTextViewText(R.id.wSon, son);

            Intent ac = new Intent(c, MainActivity.class);
            ac.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(c, 0, ac,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(R.id.wKok, pi);

            m.updateAppWidget(id, v);
        }
    }
}
