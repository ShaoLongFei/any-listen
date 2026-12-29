package com.anylisten.any_listen_mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.ryanheise.audioservice.AudioServiceReleaseHelper
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.lang.ref.WeakReference
import java.util.Locale

/**
 * Standards-compliant Android background playback permission, OEM power-policy, and
 * foreground-service release helper.
 */
object BackgroundKeepAliveManager {
    private const val REQ_POST_NOTIFICATIONS = 10421
    private val pendingLock = Any()

    @Volatile
    private var currentActivityRef: WeakReference<Activity>? = null

    @Volatile
    private var pendingNotifResult: MethodChannel.Result? = null

    @Volatile
    private var pendingNotifHadRationale: Boolean = false

    fun attachActivity(activity: Activity) {
        currentActivityRef = WeakReference(activity)
    }

    fun detachActivity(activity: Activity) {
        if (currentActivityRef?.get() === activity) {
            currentActivityRef = null
        }
        val pending = synchronized(pendingLock) {
            val r = pendingNotifResult
            pendingNotifResult = null
            r
        }
        try {
            pending?.success("denied")
        } catch (_: Throwable) {}
    }

    private fun activeActivity(): Activity? {
        val act = currentActivityRef?.get() ?: return null
        return if (act.isFinishing || act.isDestroyed) null else act
    }

    internal fun detectHyperOsOrMiui(manufacturer: String, miuiVersionProp: String): Boolean {
        val m = manufacturer.trim().lowercase(Locale.US)
        if (m == "xiaomi" || m == "redmi" || m == "poco") return true
        return miuiVersionProp.trim().isNotEmpty()
    }

    internal fun classifyPermissionOutcome(
        granted: Boolean,
        hadRationaleBefore: Boolean,
        shouldShowRationaleAfter: Boolean,
    ): String {
        if (granted) return "granted"
        return if (!hadRationaleBefore && !shouldShowRationaleAfter) {
            "permanently_denied"
        } else {
            "denied"
        }
    }

    private fun readMiuiVersionProp(): String {
        return try {
            val clazz = Class.forName("android.os.SystemProperties")
            val getMethod = clazz.getMethod("get", String::class.java, String::class.java)
            (getMethod.invoke(null, "ro.miui.ui.version.name", "") as? String)?.trim() ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    fun isNotificationGranted(context: Context): Boolean {
        val appEnabled = try {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        } catch (_: Throwable) {
            true
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val permGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            return appEnabled && permGranted
        }
        return appEnabled
    }

    fun isIgnoringBatteryOptimizations(context: Context): Boolean {
        return try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        } catch (_: Throwable) {
            false
        }
    }

    fun getStatusMap(context: Context): Map<String, Any> {
        val manufacturer = Build.MANUFACTURER ?: ""
        val isHyper = detectHyperOsOrMiui(manufacturer, readMiuiVersionProp())
        return linkedMapOf(
            "notificationGranted" to isNotificationGranted(context),
            "ignoringBatteryOptimizations" to isIgnoringBatteryOptimizations(context),
            "isHyperOsOrMiui" to isHyper,
            "manufacturer" to manufacturer,
            "sdkInt" to Build.VERSION.SDK_INT,
        )
    }

    fun requestNotificationPermission(context: Context, result: MethodChannel.Result) {
        if (isNotificationGranted(context)) {
            result.success("granted")
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            result.success("unsupported")
            return
        }
        val activity = activeActivity()
        if (activity == null) {
            result.success("denied")
            return
        }

        val hadRationale = try {
            ActivityCompat.shouldShowRequestPermissionRationale(
                activity,
                Manifest.permission.POST_NOTIFICATIONS,
            )
        } catch (_: Throwable) {
            false
        }

        synchronized(pendingLock) {
            pendingNotifResult?.let { stale ->
                try {
                    stale.success(if (isNotificationGranted(activity)) "granted" else "denied")
                } catch (_: Throwable) {}
            }
            pendingNotifResult = result
            pendingNotifHadRationale = hadRationale
        }
        try {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQ_POST_NOTIFICATIONS,
            )
        } catch (_: Throwable) {
            val pending = synchronized(pendingLock) {
                val r = pendingNotifResult
                pendingNotifResult = null
                r
            }
            try {
                pending?.success("permanently_denied")
            } catch (_: Throwable) {}
        }
    }

    fun onRequestPermissionsResult(
        activity: Activity,
        requestCode: Int,
        grantResults: IntArray,
    ): Boolean {
        if (requestCode != REQ_POST_NOTIFICATIONS) return false
        val hadRationale: Boolean
        val pending = synchronized(pendingLock) {
            hadRationale = pendingNotifHadRationale
            val r = pendingNotifResult
            pendingNotifResult = null
            r
        }
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED &&
            isNotificationGranted(activity)
        val shouldShowAfter = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                ActivityCompat.shouldShowRequestPermissionRationale(
                    activity,
                    Manifest.permission.POST_NOTIFICATIONS,
                )
            } catch (_: Throwable) {
                false
            }
        } else {
            false
        }
        val outcome = classifyPermissionOutcome(
            granted = granted,
            hadRationaleBefore = hadRationale,
            shouldShowRationaleAfter = shouldShowAfter,
        )
        try {
            pending?.success(outcome)
        } catch (_: Throwable) {}
        return true
    }

    fun openNotificationSettings(context: Context): Boolean {
        val intents = listOf(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            },
            appDetailsIntent(context.packageName),
        )
        return startFirstAvailable(context, intents)
    }

    @SuppressLint("BatteryLife")
    fun requestIgnoreBatteryOptimizations(context: Context): Boolean {
        val pkg = context.packageName
        if (isIgnoringBatteryOptimizations(context)) {
            return startFirstAvailable(
                context,
                listOf(
                    Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                    appDetailsIntent(pkg),
                ),
            )
        }
        val intents = listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$pkg")
            },
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            appDetailsIntent(pkg),
        )
        return startFirstAvailable(context, intents)
    }

    fun openOemBatterySettings(context: Context): Boolean {
        val pkg = context.packageName
        val label = try {
            context.applicationInfo.loadLabel(context.packageManager).toString()
        } catch (_: Throwable) {
            "Any Listen"
        }
        val intents = mutableListOf<Intent>()
        if (detectHyperOsOrMiui(Build.MANUFACTURER ?: "", readMiuiVersionProp())) {
            intents.add(
                Intent().apply {
                    component = ComponentName(
                        "com.miui.powerkeeper",
                        "com.miui.powerkeeper.ui.HiddenAppsConfigActivity",
                    )
                    putExtra("package_name", pkg)
                    putExtra("package_label", label)
                },
            )
            intents.add(
                Intent().apply {
                    component = ComponentName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity",
                    )
                },
            )
        }
        intents.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        intents.add(appDetailsIntent(pkg))
        return startFirstAvailable(context, intents)
    }

    private fun appDetailsIntent(pkg: String): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:$pkg")
        }

    private fun startFirstAvailable(context: Context, intents: List<Intent>): Boolean {
        val act = activeActivity()
        for (intent in intents) {
            try {
                if (act != null) {
                    act.startActivity(intent)
                } else {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                }
                return true
            } catch (_: Throwable) {
                // Try next fallback
            }
        }
        return false
    }

    fun handleMethodCall(appContext: Context, call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getStatus" -> {
                result.success(getStatusMap(appContext))
            }
            "requestNotificationPermission" -> {
                requestNotificationPermission(appContext, result)
            }
            "openNotificationSettings" -> {
                result.success(openNotificationSettings(appContext))
            }
            "requestIgnoreBatteryOptimizations" -> {
                result.success(requestIgnoreBatteryOptimizations(appContext))
            }
            "openOemBatterySettings" -> {
                result.success(openOemBatterySettings(appContext))
            }
            "releaseForegroundService" -> {
                result.success(AudioServiceReleaseHelper.releaseForegroundAndWakeLock())
            }
            else -> result.notImplemented()
        }
    }
}
