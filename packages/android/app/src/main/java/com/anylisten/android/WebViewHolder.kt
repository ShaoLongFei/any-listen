package com.anylisten.android

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Color
import android.util.Log
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

/**
 * Holds a single process-wide WebView instance backed by a MutableContextWrapper so:
 * 1. Chromium initializes in parallel with embedded Node.js during cold start.
 * 2. Reopening MainActivity after backgrounding or task-card dismissal reattaches the live WebView
 *    instantly with zero page reload and uninterrupted audio playback.
 * 3. Detaching resets baseContext to applicationContext to avoid leaking Activity instances.
 */
object WebViewHolder {

    private const val TAG = "AnyListenWebHolder"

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

    interface HostCallbacks {
        fun onPageReady()
        fun onOpenExternalUrl(url: android.net.Uri): Boolean
        fun onSaveDataUrlImage(dataUrl: String, mimeType: String)
    }

    private var contextWrapper: MutableContextWrapper? = null
    private var webView: WebView? = null
    private var hostCallbacks: HostCallbacks? = null

    @Volatile
    var loadedServerUrl: String? = null
        private set

    @Volatile
    var isPageReady: Boolean = false
        private set

    @SuppressLint("SetJavaScriptEnabled")
    fun ensureCreated(appContext: Context): WebView {
        webView?.let { return it }

        val appCtx = appContext.applicationContext
        val wrapper = MutableContextWrapper(appCtx)
        contextWrapper = wrapper

        WebView.setWebContentsDebuggingEnabled(true)

        val wv = WebView(wrapper).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#F7F4EE"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                @Suppress("DEPRECATION")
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

            addJavascriptInterface(AndroidJsBridge(), "__AnyListenAndroid__")

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    if (consoleMessage != null) {
                        Log.d(
                            "AnyListenWeb",
                            "[${consoleMessage.messageLevel()}] ${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
                        )
                    }
                    return super.onConsoleMessage(consoleMessage)
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val url = request?.url ?: return false
                    val host = url.host ?: ""
                    if (host == "127.0.0.1" || host == "localhost") {
                        return false
                    }
                    return hostCallbacks?.onOpenExternalUrl(url) ?: false
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    view?.evaluateJavascript(MEDIA_BRIDGE_JS, null)
                    if (url != null && url.startsWith("http://127.0.0.1")) {
                        isPageReady = true
                        hostCallbacks?.onPageReady()
                    }
                }
            }

            setDownloadListener { url, _, _, mimeType, _ ->
                if (url.startsWith("data:image/")) {
                    hostCallbacks?.onSaveDataUrlImage(url, mimeType ?: "image/png")
                }
            }
        }

        AnyListenNodeService.mediaActionListener = { action ->
            val escaped = JSONObject.quote(action)
            wv.post {
                wv.evaluateJavascript("window.__AnyListenAndroidDispatch__?.($escaped)", null)
            }
        }

        webView = wv
        Log.i(TAG, "Pre-warmed shared WebView instance")
        return wv
    }

    fun attachTo(activityContext: Context, container: ViewGroup, callbacks: HostCallbacks): WebView {
        val wv = ensureCreated(activityContext.applicationContext)
        contextWrapper?.baseContext = activityContext
        hostCallbacks = callbacks

        val oldParent = wv.parent as? ViewGroup
        if (oldParent !== container) {
            oldParent?.removeView(wv)
            container.removeAllViews()
            container.addView(
                wv,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
        return wv
    }

    fun detachFrom(appContext: Context, container: ViewGroup) {
        val wv = webView ?: return
        if (wv.parent === container) {
            container.removeView(wv)
        }
        hostCallbacks = null
        contextWrapper?.baseContext = appContext.applicationContext
    }

    fun loadUrlIfNeeded(url: String) {
        val wv = webView ?: return
        if (loadedServerUrl == url) return
        loadedServerUrl = url
        isPageReady = false
        Log.i(TAG, "Loading local server in shared WebView: $url")
        wv.loadUrl(url)
    }

    private class AndroidJsBridge {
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
