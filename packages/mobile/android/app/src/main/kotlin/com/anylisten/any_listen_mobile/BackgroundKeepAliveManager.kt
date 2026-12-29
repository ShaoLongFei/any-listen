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
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.util.Locale

/**
 * Standards-compliant Android background playback permission & OEM power-policy helper.
 */
object BackgroundKeepAliveManager {
    private const val REQ_POST_NOTIFICATIONS = 10421
    private val pendingLock = Any()

    @Volatile
    private var pendingNotifResult: MethodChannel.Result? = null

    internal fun detectHyperOsOrMiui(manufacturer: String, miuiVersionProp: String): Boolean {
        val m = manufacturer.trim().lowercase(Locale.US)
        if (m == "xiaomi" || m == "redmi" || m == "poco") return true
        return miuiVersionProp.trim().isNotEmpty()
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

    fun requestNotificationPermission(activity: Activity, result: MethodChannel.Result) {
        if (isNotificationGranted(activity)) {
            result.success(true)
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            openNotificationSettings(activity)
            result.success(false)
            return
        }

        synchronized(pendingLock) {
            // Safely resolve any stale pending call before starting a new request
            pendingNotifResult?.let { stale ->
                try {
                    stale.success(isNotificationGranted(activity))
                } catch (_: Throwable) {}
            }
            pendingNotifResult = result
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
            openNotificationSettings(activity)
            try {
                pending?.success(false)
            } catch (_: Throwable) {}
        }
    }

    fun onRequestPermissionsResult(
        activity: Activity,
        requestCode: Int,
        grantResults: IntArray,
    ): Boolean {
        if (requestCode != REQ_POST_NOTIFICATIONS) return false
        val pending = synchronized(pendingLock) {
            val r = pendingNotifResult
            pendingNotifResult = null
            r
        }
        val granted = grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED &&
            isNotificationGranted(activity)
        try {
            pending?.success(granted)
        } catch (_: Throwable) {}
        return true
    }

    fun openNotificationSettings(activity: Activity): Boolean {
        val intents = listOf(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
            },
            appDetailsIntent(activity.packageName),
        )
        return startFirstAvailable(activity, intents)
    }

    @SuppressLint("BatteryLife")
    fun requestIgnoreBatteryOptimizations(activity: Activity): Boolean {
        val pkg = activity.packageName
        val intents = listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$pkg")
            },
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            appDetailsIntent(pkg),
        )
        return startFirstAvailable(activity, intents)
    }

    fun openOemBatterySettings(activity: Activity): Boolean {
        val pkg = activity.packageName
        val label = try {
            activity.applicationInfo.loadLabel(activity.packageManager)?.toString() ?: "Any Listen"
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
        return startFirstAvailable(activity, intents)
    }

    private fun appDetailsIntent(pkg: String): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:$pkg")
        }

    private fun startFirstAvailable(activity: Activity, intents: List<Intent>): Boolean {
        for (intent in intents) {
            try {
                activity.startActivity(intent)
                return true
            } catch (_: Throwable) {
                // Try next fallback
            }
        }
        return false
    }

    fun handleMethodCall(activity: Activity, call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getStatus" -> {
                result.success(getStatusMap(activity))
            }
            "requestNotificationPermission" -> {
                requestNotificationPermission(activity, result)
            }
            "openNotificationSettings" -> {
                result.success(openNotificationSettings(activity))
            }
            "requestIgnoreBatteryOptimizations" -> {
                result.success(requestIgnoreBatteryOptimizations(activity))
            }
            "openOemBatterySettings" -> {
                result.success(openOemBatterySettings(activity))
            }
            else -> result.notImplemented()
        }
    }
}
