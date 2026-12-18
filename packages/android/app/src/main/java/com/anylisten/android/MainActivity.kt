package com.anylisten.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "AnyListenActivity"

        private const val MEDIA_BRIDGE_JS = """
            (() => {
              if (window.__ANY_LISTEN_ANDROID_BRIDGE_INSTALLED__) return;
              window.__ANY_LISTEN_ANDROID_BRIDGE_INSTALLED__ = true;

              const handlers = Object.create(null);
              let lastTitle = '';
              let lastArtist = '';
              let lastAlbum = '';
              let lastArtwork = '';
              let lastPlaying = false;

              function pushState() {
                try {
                  window.__AnyListenAndroid__?.updateMediaState(
                    lastTitle || '',
                    lastArtist || '',
                    lastAlbum || '',
                    lastArtwork || '',
                    !!lastPlaying
                  );
                } catch (e) {}
              }

              function readArtwork(meta) {
                try {
                  const list = meta && meta.artwork;
                  if (Array.isArray(list) && list.length) {
                    const last = list[list.length - 1];
                    return (last && last.src) ? String(last.src) : '';
                  }
                } catch (e) {}
                return '';
              }

              const ms = navigator.mediaSession;
              const msProto = (typeof MediaSession !== 'undefined' && MediaSession.prototype) ? MediaSession.prototype : ms;

              function syncFromMediaSession() {
                try {
                  const m = ms && ms.metadata;
                  if (m) {
                    const t = m.title ? String(m.title) : '';
                    const a = m.artist ? String(m.artist) : '';
                    const al = m.album ? String(m.album) : '';
                    const art = readArtwork(m);
                    if (t !== lastTitle || a !== lastArtist || al !== lastAlbum || art !== lastArtwork) {
                      lastTitle = t;
                      lastArtist = a;
                      lastAlbum = al;
                      lastArtwork = art;
                      pushState();
                    }
                  }
                } catch (e) {}
              }

              if (ms && msProto) {
                const origSetHandler = typeof msProto.setActionHandler === 'function' ? msProto.setActionHandler : null;
                if (origSetHandler) {
                  msProto.setActionHandler = function(action, handler) {
                    if (handler) handlers[action] = handler;
                    else delete handlers[action];
                    try { return origSetHandler.call(this, action, handler); } catch (e) {}
                  };
                }

                const metaDesc = Object.getOwnPropertyDescriptor(msProto, 'metadata');
                if (metaDesc && metaDesc.set) {
                  Object.defineProperty(msProto, 'metadata', {
                    configurable: true,
                    get() { return metaDesc.get ? metaDesc.get.call(this) : null; },
                    set(val) {
                      metaDesc.set.call(this, val);
                      if (val) {
                        lastTitle = val.title ? String(val.title) : '';
                        lastArtist = val.artist ? String(val.artist) : '';
                        lastAlbum = val.album ? String(val.album) : '';
                        lastArtwork = readArtwork(val);
                      }
                      pushState();
                    }
                  });
                }

                const stateDesc = Object.getOwnPropertyDescriptor(msProto, 'playbackState');
                if (stateDesc && stateDesc.set) {
                  Object.defineProperty(msProto, 'playbackState', {
                    configurable: true,
                    get() { return stateDesc.get ? stateDesc.get.call(this) : 'none'; },
                    set(val) {
                      stateDesc.set.call(this, val);
                      lastPlaying = val === 'playing';
                      syncFromMediaSession();
                      pushState();
                    }
                  });
                }
              }

              document.addEventListener('play', (ev) => {
                if (ev.target && ev.target.tagName === 'AUDIO') {
                  lastPlaying = true;
                  syncFromMediaSession();
                  pushState();
                }
              }, true);

              document.addEventListener('pause', (ev) => {
                if (ev.target && ev.target.tagName === 'AUDIO') {
                  lastPlaying = false;
                  syncFromMediaSession();
                  pushState();
                }
              }, true);

              setInterval(syncFromMediaSession, 1500);

              if (!window.__AnyListenAndroidDispatch__) {
                window.__AnyListenAndroidDispatch__ = (action) => {
                  const fn = handlers[action];
                  if (typeof fn === 'function') {
                    try { fn({ action }); return true; } catch (e) {}
                  }
                  const audio = document.querySelector('audio');
                  if (audio) {
                    if (action === 'play') { audio.play().catch(() => {}); return true; }
                    if (action === 'pause') { audio.pause(); return true; }
                  }
                  return false;
                };
              }

              window.__AnyListenAndroidHandleBack__ = () => {
                // Close PlayDetail or open modals cleanly on Android back press
                const closeSelectors = [
                  '.modal-mask .close-btn',
                  '.play-detail .hide-btn',
                  '[data-play-detail-close]'
                ];
                for (const sel of closeSelectors) {
                  const el = document.querySelector(sel);
                  if (el && el.offsetParent !== null) {
                    el.click();
                    return true;
                  }
                }
                return false;
              };
            })();
        """
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var splashOverlay: View
    private lateinit var splashStatus: TextView
    private var loadedServerUrl: String? = null

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional permission */ }

    private val readyListener: (String?, String?) -> Unit = { url, error ->
        if (url != null) {
            loadLocalServer(url)
        } else if (error != null) {
            splashStatus.text = error
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.parseColor("#F7F4EE")
        window.navigationBarColor = Color.parseColor("#F7F4EE")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.root_container)
        webView = findViewById(R.id.web_view)
        splashOverlay = findViewById(R.id.splash_overlay)
        splashStatus = findViewById(R.id.splash_status)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        requestNotificationPermissionIfNeeded()
        configureWebView()
        registerBackNavigation()

        AnyListenNodeService.mediaActionListener = { action ->
            val escaped = JSONObject.quote(action)
            webView.evaluateJavascript("window.__AnyListenAndroidDispatch__?.($escaped)", null)
        }

        startNodeService()
        AnyListenNodeService.addReadyListener(readyListener)
    }

    override fun onDestroy() {
        AnyListenNodeService.removeReadyListener(readyListener)
        AnyListenNodeService.mediaActionListener = null
        webView.destroy()
        super.onDestroy()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun startNodeService() {
        val intent = Intent(this, AnyListenNodeService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        WebView.setWebContentsDebuggingEnabled(true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }

        webView.setBackgroundColor(Color.parseColor("#F7F4EE"))
        webView.addJavascriptInterface(AndroidJsBridge(), "__AnyListenAndroid__")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                if (consoleMessage != null) {
                    Log.d("AnyListenWeb", "[${consoleMessage.messageLevel()}] ${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})")
                }
                return super.onConsoleMessage(consoleMessage)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url ?: return false
                val host = url.host ?: ""
                if (host == "127.0.0.1" || host == "localhost") {
                    return false
                }
                // External links (e.g. GitHub links on About page) open in system browser
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                    true
                } catch (_: Exception) {
                    false
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                view?.evaluateJavascript(MEDIA_BRIDGE_JS, null)
                if (splashOverlay.visibility == View.VISIBLE) {
                    splashOverlay.animate()
                        .alpha(0f)
                        .setDuration(220L)
                        .withEndAction { splashOverlay.visibility = View.GONE }
                        .start()
                }
            }
        }

        // Support saving data:image/png exports (e.g., Lyric Postcard) directly to device Pictures
        webView.setDownloadListener { url, _, _, mimeType, _ ->
            if (url.startsWith("data:image/")) {
                saveDataUrlImage(url, mimeType ?: "image/png")
            }
        }
    }

    private fun loadLocalServer(url: String) {
        if (loadedServerUrl == url) return
        loadedServerUrl = url
        Log.i(TAG, "Loading local server in WebView: $url")
        webView.loadUrl(url)
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.__AnyListenAndroidHandleBack__?.() || false") { result ->
                    if (result == "true") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        // Keep playing in background instead of destroying the activity
                        moveTaskToBack(true)
                    }
                }
            }
        })
    }

    private fun saveDataUrlImage(dataUrl: String, mimeType: String) {
        try {
            val base64Part = dataUrl.substringAfter("base64,", "")
            if (base64Part.isBlank()) return
            val bytes = Base64.decode(base64Part, Base64.DEFAULT)
            val ext = if (mimeType.contains("jpeg") || mimeType.contains("jpg")) "jpg" else "png"
            val fileName = "AnyListen_${System.currentTimeMillis()}.$ext"

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                    put(MediaStore.Images.Media.MIME_TYPE, mimeType)
                    put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/AnyListen")
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                }
            } else {
                val dir = File(getExternalFilesDir(Environment.DIRECTORY_PICTURES), "AnyListen").apply { mkdirs() }
                FileOutputStream(File(dir, fileName)).use { it.write(bytes) }
            }
            Toast.makeText(this, "已保存图片：$fileName", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Log.e(TAG, "Failed to save exported image", e)
            Toast.makeText(this, "保存图片失败", Toast.LENGTH_SHORT).show()
        }
    }

    private inner class AndroidJsBridge {
        @JavascriptInterface
        fun updateMediaState(
            title: String,
            artist: String,
            album: String,
            artworkUrl: String,
            isPlaying: Boolean
        ) {
            AnyListenNodeService.updateMediaState(title, artist, album, artworkUrl, isPlaying)
        }
    }
}
