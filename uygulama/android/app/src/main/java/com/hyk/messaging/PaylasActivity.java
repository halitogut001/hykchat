package com.hyk.messaging;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

/** Galeriden "Paylaş → HYK": dosya uygulamada seçilen sohbete gönderilir. */
public class PaylasActivity extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent i = getIntent();
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) { finish(); return; }
        Uri dosya = i.getParcelableExtra(Intent.EXTRA_STREAM);
        if (dosya == null) {
            Toast.makeText(this, "Dosya alınamadı.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        // Sayfaya devret: paylaşım kutusu açılır
        Intent m = new Intent(this, MainActivity.class);
        m.putExtra("paylasim", dosya.toString());
        m.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        startActivity(m);
        finish();
    }
}
