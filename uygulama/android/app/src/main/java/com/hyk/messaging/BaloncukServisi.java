package com.hyk.messaging;

import android.app.Service;
import android.content.Intent;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

/** Baloncuk (bubble) sohbet: diğer uygulamaların üzerinde küçük pencere.
 *  SYSTEM_ALERT_WINDOW izni gerekir; kullanıcı Ayarlar'dan açar. */
public class BaloncukServisi extends Service {

    private WindowManager wm;
    private View balon;
    private WindowManager.LayoutParams lp;

    @Override
    public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26 && !android.provider.Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        balon = LayoutInflater.from(this).inflate(R.layout.balon, null);

        int tip = Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;

        lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                tip,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = 24; lp.y = 220;

        balon.setOnClickListener(v -> {
            Intent i = new Intent(this, MainActivity.class);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        });

        balon.setOnTouchListener(new View.OnTouchListener() {
            int baslaX, baslaY; float dokunX, dokunY;
            @Override public boolean onTouch(View v, MotionEvent e) {
                switch (e.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        baslaX = lp.x; baslaY = lp.y;
                        dokunX = e.getRawX(); dokunY = e.getRawY();
                        return false;
                    case MotionEvent.ACTION_MOVE:
                        lp.x = baslaX + (int) (e.getRawX() - dokunX);
                        lp.y = baslaY + (int) (e.getRawY() - dokunY);
                        wm.updateViewLayout(balon, lp);
                        return true;
                }
                return false;
            }
        });

        wm.addView(balon, lp);
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        try { if (balon != null && wm != null) wm.removeView(balon); } catch (Exception ignored) {}
    }
}
