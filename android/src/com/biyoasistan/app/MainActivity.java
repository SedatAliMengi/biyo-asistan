package com.biyoasistan.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/**
 * Biyo-Asistan: kendi başına çalışan uygulama.
 * Arayüz, kitap metinleri, arama ve sayfa görüntüleri APK'nın içindedir (assets/www).
 * İnternet yalnızca cevap için Claude'a bağlanırken kullanılır.
 */
public class MainActivity extends Activity {
    // Dosyalar bu sanal adresten sunulur; böylece sayfa güvenli (https) bir kökten açılmış sayılır.
    static final String KOK_ADRES = "https://appassets.androidplatform.net/";
    static final String KOK_HOST = "appassets.androidplatform.net";
    static final int DOSYA_SEC = 1;
    static final int SES_AL = 2;

    WebView web;
    ValueCallback<Uri[]> dosyaGeriCagri;
    Uri cekilenFoto;

    @Override
    protected void onCreate(Bundle kayit) {
        super.onCreate(kayit);

        FrameLayout kok = new FrameLayout(this);
        // Android 15 ve üstünde uygulama ekranın tamamına çizilir; durum çubuğu, alt gezinme çubuğu, çentik ve
        // klavyenin kapladığı yer kadar içeriden boşluk bırakılır. Böylece arayüz görünen alana tam oturur.
        kok.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets i) {
                if (Build.VERSION.SDK_INT >= 30) {
                    Insets b = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                    v.setPadding(b.left, b.top, b.right, b.bottom);
                    return WindowInsets.CONSUMED;      // boşluk burada bırakıldı; sayfa ikinci kez bırakmasın
                } else {
                    v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(),
                            i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
                }
                return i;
            }
        });
        kok.setBackgroundColor(Color.parseColor("#F3F9F5"));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);     // seçilen fotoğrafın okunabilmesi için
        web.setBackgroundColor(Color.parseColor("#F3F9F5"));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new Istemci());
        web.setWebChromeClient(new Tarayici());
        web.addJavascriptInterface(new Cihaz(), "BiyoCihaz");
        kok.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(kok);

        web.loadUrl(KOK_ADRES + "index.html");
    }

    static String tur(String yol) {
        String y = yol.toLowerCase();
        if (y.endsWith(".html")) return "text/html";
        if (y.endsWith(".js")) return "text/javascript";
        if (y.endsWith(".css")) return "text/css";
        if (y.endsWith(".json")) return "application/json";
        if (y.endsWith(".jpg") || y.endsWith(".jpeg")) return "image/jpeg";
        if (y.endsWith(".png")) return "image/png";
        if (y.endsWith(".svg")) return "image/svg+xml";
        if (y.endsWith(".webp")) return "image/webp";
        return "application/octet-stream";
    }

    class Istemci extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest istek) {
            Uri u = istek.getUrl();
            if (!KOK_HOST.equals(u.getHost())) return null;      // Claude ve yazı tipleri internete gider
            String yol = u.getPath();
            if (yol == null || yol.equals("/")) yol = "/index.html";
            if (yol.contains("..")) yol = "/yok";
            String turu = tur(yol);
            boolean metin = turu.startsWith("text/") || turu.equals("application/json") || turu.equals("image/svg+xml");
            try {
                WebResourceResponse cevap = new WebResourceResponse(turu, metin ? "UTF-8" : null, getAssets().open("www" + yol));
                Map<String, String> baslik = new HashMap<String, String>();
                baslik.put("Cache-Control", "no-cache");
                cevap.setResponseHeaders(baslik);
                return cevap;
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        new HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest istek) {
            // uygulamanın dışındaki bağlantılar tarayıcıda açılır
            if (KOK_HOST.equals(istek.getUrl().getHost())) return false;
            try { startActivity(new Intent(Intent.ACTION_VIEW, istek.getUrl())); } catch (Exception e) { /* açacak uygulama yok */ }
            return true;
        }
    }

    class Tarayici extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> geriCagri, FileChooserParams secenek) {
            if (dosyaGeriCagri != null) dosyaGeriCagri.onReceiveValue(null);
            dosyaGeriCagri = geriCagri;

            Intent galeri = new Intent(Intent.ACTION_GET_CONTENT);
            galeri.addCategory(Intent.CATEGORY_OPENABLE);
            galeri.setType("image/*");
            Intent secici = Intent.createChooser(galeri, "Görsel ekle");

            // Android 10 ve üstü: "fotoğraf çek" seçeneği (izin gerektirmez, fotoğraf galeriye kaydedilir)
            cekilenFoto = null;
            if (Build.VERSION.SDK_INT >= 29) {
                try {
                    ContentValues bilgi = new ContentValues();
                    bilgi.put(MediaStore.Images.Media.DISPLAY_NAME, "biyo-" + System.currentTimeMillis() + ".jpg");
                    bilgi.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                    cekilenFoto = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, bilgi);
                    Intent kamera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    kamera.putExtra(MediaStore.EXTRA_OUTPUT, cekilenFoto);
                    kamera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    if (cekilenFoto != null && kamera.resolveActivity(getPackageManager()) != null) {
                        secici.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { kamera });
                    } else {
                        fotoSil();
                    }
                } catch (Exception e) {
                    fotoSil();
                }
            }
            try {
                startActivityForResult(secici, DOSYA_SEC);
            } catch (Exception e) {
                fotoSil();
                dosyaGeriCagri = null;
                return false;
            }
            return true;
        }
    }

    /** Arayüzdeki mikrofon düğmesi bunu çağırır: Android'in konuşma tanıma penceresi açılır (Türkçe). */
    class Cihaz {
        @android.webkit.JavascriptInterface
        public void dinle() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    Intent ses = new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    ses.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    ses.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, "tr-TR");
                    ses.putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Sorunuzu söyleyin");
                    try {
                        startActivityForResult(ses, SES_AL);
                    } catch (Exception e) {
                        sesGonder(null, "Bu cihazda sesle yazma bulunamadı. Google uygulamasının kurulu ve güncel olduğunu kontrol edin.");
                    }
                }
            });
        }
    }

    void sesGonder(String metin, String hata) {
        web.evaluateJavascript("window.biyoSes(" + (metin == null ? "null" : org.json.JSONObject.quote(metin)) + ","
                + (hata == null ? "null" : org.json.JSONObject.quote(hata)) + ")", null);
    }

    void fotoSil() {
        if (cekilenFoto != null) {
            try { getContentResolver().delete(cekilenFoto, null, null); } catch (Exception e) { /* zaten yok */ }
            cekilenFoto = null;
        }
    }

    @Override
    protected void onActivityResult(int istek, int sonuc, Intent veri) {
        super.onActivityResult(istek, sonuc, veri);
        if (istek == SES_AL) {
            java.util.ArrayList<String> sonuclar = (sonuc == RESULT_OK && veri != null)
                    ? veri.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS) : null;
            sesGonder(sonuclar != null && !sonuclar.isEmpty() ? sonuclar.get(0) : null, null);
            return;
        }
        if (istek != DOSYA_SEC || dosyaGeriCagri == null) return;
        Uri[] secilen = null;
        if (sonuc == RESULT_OK) {
            if (veri != null && veri.getData() != null) {
                secilen = new Uri[] { veri.getData() };     // galeriden seçildi
                fotoSil();
            } else if (cekilenFoto != null) {
                secilen = new Uri[] { cekilenFoto };        // kamerayla çekildi
                cekilenFoto = null;
            }
        } else {
            fotoSil();
        }
        dosyaGeriCagri.onReceiveValue(secilen);
        dosyaGeriCagri = null;
    }

    @Override
    public void onBackPressed() {
        // kitap sayfası açıksa geri tuşu onu kapatır; değilse uygulama arka plana geçer (sohbet silinmez)
        web.evaluateJavascript(
            "(function(){var s=document.getElementById('sayfa');if(s&&!s.hidden){document.getElementById('kapat').click();return 1}return 0})()",
            new ValueCallback<String>() {
                @Override public void onReceiveValue(String cevap) {
                    if (!"1".equals(cevap)) moveTaskToBack(true);
                }
            });
    }
}
