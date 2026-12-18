package com.anylisten.android

import android.Manifest
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.view.View
import android.webkit.WebView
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
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity(), WebViewHolder.HostCallbacks {

    companion object {
        private const val TAG = "AnyListenActivity"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webViewContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var splashOverlay: View
    private lateinit var splashStatus: TextView

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional permission */ }

    private val readyListener: (String?, String?) -> Unit = { url, error ->
        if (url != null) {
            WebViewHolder.loadUrlIfNeeded(url)
            if (WebViewHolder.isPageReady) {
                hideSplashImmediately()
            }
        } else if (error != null) {
            splashStatus.text = error
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#F7F4EE")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#F7F4EE")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.root_container)
        webViewContainer = findViewById(R.id.web_view_container)
        splashOverlay = findViewById(R.id.splash_overlay)
        splashStatus = findViewById(R.id.splash_status)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        // Start Node service immediately while Chromium WebView initializes in parallel
        startNodeService()

        // Attach (or create) the process-wide WebView instance for instant warm resumes
        webView = WebViewHolder.attachTo(this, webViewContainer, this)
        if (WebViewHolder.isPageReady) {
            hideSplashImmediately()
        }

        requestNotificationPermissionIfNeeded()
        registerBackNavigation()

        AnyListenNodeService.addReadyListener(readyListener)
    }

    override fun onDestroy() {
        AnyListenNodeService.removeReadyListener(readyListener)
        WebViewHolder.detachFrom(applicationContext, webViewContainer)
        super.onDestroy()
    }

    override fun onPageReady() {
        runOnUiThread {
            if (splashOverlay.visibility == View.VISIBLE) {
                splashOverlay.animate()
                    .alpha(0f)
                    .setDuration(140L)
                    .withEndAction { splashOverlay.visibility = View.GONE }
                    .start()
            }
        }
    }

    override fun onOpenExternalUrl(url: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
            true
        } catch (_: Exception) {
            false
        }
    }

    override fun onSaveDataUrlImage(dataUrl: String, mimeType: String) {
        runOnUiThread { saveDataUrlImage(dataUrl, mimeType) }
    }

    private fun hideSplashImmediately() {
        splashOverlay.animate().cancel()
        splashOverlay.alpha = 0f
        splashOverlay.visibility = View.GONE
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

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("window.__AnyListenAndroidHandleBack__?.() || false") { result ->
                    if (result == "true") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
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
}
