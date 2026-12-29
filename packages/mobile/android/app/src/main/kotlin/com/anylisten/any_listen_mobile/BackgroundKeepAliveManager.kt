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
 * Standards-compliant Android background playback permission, multi-OEM power-policy, and
 * foreground-service release helper.
 */
object BackgroundKeepAliveManager {
    private const val REQ_POST_NOTIFICATIONS = 10421
    private const val REQ_IGNORE_BATTERY_OPT = 10422
    private val pendingLock = Any()

    const val OEM_XIAOMI = "xiaomi"
    const val OEM_HUAWEI = "huawei"
    const val OEM_HONOR = "honor"
    const val OEM_OPPO = "oppo"
    const val OEM_VIVO = "vivo"
    const val OEM_SAMSUNG = "samsung"
    const val OEM_MEIZU = "meizu"
    const val OEM_ASUS = "asus"
    const val OEM_STANDARD = "standard"

    @Volatile
    private var currentActivityRef: WeakReference<Activity>? = null

    @Volatile
    private var pendingNotifResult: MethodChannel.Result? = null

    @Volatile
    private var pendingNotifHadRationale: Boolean = false

    @Volatile
    private var pendingBatteryResult: MethodChannel.Result? = null

    fun attachActivity(activity: Activity) {
        currentActivityRef = WeakReference(activity)
    }

    fun detachActivity(activity: Activity) {
        if (currentActivityRef?.get() === activity) {
            currentActivityRef = null
        }
        val staleNotif: MethodChannel.Result?
        val staleBattery: MethodChannel.Result?
        synchronized(pendingLock) {
            staleNotif = pendingNotifResult
            pendingNotifResult = null
            staleBattery = pendingBatteryResult
            pendingBatteryResult = null
        }
        try {
            staleNotif?.success("denied")
        } catch (_: Throwable) {}
        try {
            staleBattery?.success(isIgnoringBatteryOptimizations(activity))
        } catch (_: Throwable) {}
    }

    private fun activeActivity(): Activity? {
        val act = currentActivityRef?.get() ?: return null
        return if (act.isFinishing || act.isDestroyed) null else act
    }

    internal fun detectOemFamily(
        manufacturer: String,
        brand: String = "",
        systemProps: Map<String, String> = emptyMap(),
    ): String {
        val m = manufacturer.trim().lowercase(Locale.US)
        val b = brand.trim().lowercase(Locale.US)
        fun prop(key: String): String = systemProps[key]?.trim().orEmpty()

        if (m in setOf("xiaomi", "redmi", "poco", "blackshark") ||
            b in setOf("xiaomi", "redmi", "poco", "blackshark") ||
            prop("ro.miui.ui.version.name").isNotEmpty()
        ) {
            return OEM_XIAOMI
        }
        if (m == "honor" || b == "honor" || prop("ro.build.version.magic").isNotEmpty()) {
            return OEM_HONOR
        }
        if (m == "huawei" || b == "huawei" ||
            prop("ro.build.version.emui").isNotEmpty() ||
            prop("hw_sc.build.platform.version").isNotEmpty()
        ) {
            return OEM_HUAWEI
        }
        if (m in setOf("oppo", "oneplus", "realme") ||
            b in setOf("oppo", "oneplus", "realme") ||
            prop("ro.build.version.oplusrom").isNotEmpty() ||
            prop("ro.build.version.opporom").isNotEmpty()
        ) {
            return OEM_OPPO
        }
        if (m in setOf("vivo", "iqoo") ||
            b in setOf("vivo", "iqoo") ||
            prop("ro.vivo.os.version").isNotEmpty()
        ) {
            return OEM_VIVO
        }
        if (m == "samsung" || b == "samsung") {
            return OEM_SAMSUNG
        }
        if (m == "meizu" || b == "meizu" ||
            prop("ro.build.display.id").lowercase(Locale.US).contains("flyme")
        ) {
            return OEM_MEIZU
        }
        if (m == "asus" || b == "asus") {
            return OEM_ASUS
        }
        return OEM_STANDARD
    }

    internal fun detectHyperOsOrMiui(manufacturer: String, miuiVersionProp: String): Boolean {
        return detectOemFamily(
            manufacturer = manufacturer,
            systemProps = mapOf("ro.miui.ui.version.name" to miuiVersionProp),
        ) == OEM_XIAOMI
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

    private fun readSystemProp(key: String): String {
        return try {
            val clazz = Class.forName("android.os.SystemProperties")
            val getMethod = clazz.getMethod("get", String::class.java, String::class.java)
            (getMethod.invoke(null, key, "") as? String)?.trim() ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    private fun currentOemFamily(): String {
        val props = mapOf(
            "ro.miui.ui.version.name" to readSystemProp("ro.miui.ui.version.name"),
            "ro.build.version.magic" to readSystemProp("ro.build.version.magic"),
            "ro.build.version.emui" to readSystemProp("ro.build.version.emui"),
            "hw_sc.build.platform.version" to readSystemProp("hw_sc.build.platform.version"),
            "ro.build.version.oplusrom" to readSystemProp("ro.build.version.oplusrom"),
            "ro.build.version.opporom" to readSystemProp("ro.build.version.opporom"),
            "ro.vivo.os.version" to readSystemProp("ro.vivo.os.version"),
            "ro.build.display.id" to (Build.DISPLAY ?: ""),
        )
        return detectOemFamily(
            manufacturer = Build.MANUFACTURER ?: "",
            brand = Build.BRAND ?: "",
            systemProps = props,
        )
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
        val brand = Build.BRAND ?: ""
        val oemFamily = currentOemFamily()
        return linkedMapOf(
            "notificationGranted" to isNotificationGranted(context),
            "ignoringBatteryOptimizations" to isIgnoringBatteryOptimizations(context),
            "oemFamily" to oemFamily,
            "hasOemBatterySettings" to (oemFamily != OEM_STANDARD),
            "isHyperOsOrMiui" to (oemFamily == OEM_XIAOMI),
            "manufacturer" to manufacturer,
            "brand" to brand,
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

    fun onActivityResult(activity: Activity, requestCode: Int): Boolean {
        if (requestCode != REQ_IGNORE_BATTERY_OPT) return false
        val pending = synchronized(pendingLock) {
            val r = pendingBatteryResult
            pendingBatteryResult = null
            r
        }
        try {
            pending?.success(isIgnoringBatteryOptimizations(activity))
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
    fun requestIgnoreBatteryOptimizations(
        context: Context,
        openSettingsIfGranted: Boolean,
        result: MethodChannel.Result,
    ) {
        val pkg = context.packageName
        if (isIgnoringBatteryOptimizations(context)) {
            if (openSettingsIfGranted) {
                startFirstAvailable(
                    context,
                    listOf(
                        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                        appDetailsIntent(pkg),
                    ),
                )
            }
            result.success(true)
            return
        }

        val intents = listOf(
            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$pkg")
            },
            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
            appDetailsIntent(pkg),
        )
        val act = activeActivity()
        if (act != null) {
            synchronized(pendingLock) {
                pendingBatteryResult?.let { stale ->
                    try {
                        stale.success(isIgnoringBatteryOptimizations(act))
                    } catch (_: Throwable) {}
                }
                pendingBatteryResult = result
            }
            for (intent in intents) {
                try {
                    @Suppress("DEPRECATION")
                    act.startActivityForResult(intent, REQ_IGNORE_BATTERY_OPT)
                    return
                } catch (_: Throwable) {
                    // Try next fallback
                }
            }
            val pending = synchronized(pendingLock) {
                val r = pendingBatteryResult
                pendingBatteryResult = null
                r
            }
            try {
                pending?.success(isIgnoringBatteryOptimizations(act))
            } catch (_: Throwable) {}
            return
        }

        startFirstAvailable(context, intents)
        result.success(isIgnoringBatteryOptimizations(context))
    }

    internal fun buildOemBatteryIntents(
        oemFamily: String,
        pkg: String,
        label: String,
    ): List<Intent> {
        val intents = mutableListOf<Intent>()
        when (oemFamily) {
            OEM_XIAOMI -> {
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
            OEM_HUAWEI -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.huawei.systemmanager",
                            "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.huawei.systemmanager",
                            "com.huawei.systemmanager.optimize.bootstart.BootStartActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.huawei.systemmanager",
                            "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity",
                        )
                    },
                )
            }
            OEM_HONOR -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.hihonor.systemmanager",
                            "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.hihonor.systemmanager",
                            "com.hihonor.systemmanager.appcontrol.activity.StartupAppControlActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.huawei.systemmanager",
                            "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
                        )
                    },
                )
            }
            OEM_OPPO -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.oplus.battery",
                            "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.coloros.oppoguardelf",
                            "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.oplus.safecenter",
                            "com.oplus.safecenter.startupapp.StartupAppListActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.coloros.safecenter",
                            "com.coloros.safecenter.startupapp.StartupAppListActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.oneplus.security",
                            "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity",
                        )
                    },
                )
            }
            OEM_VIVO -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.vivo.abe",
                            "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.iqoo.powersaving",
                            "com.iqoo.powersaving.PowerSavingManagerActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.iqoo.secure",
                            "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.vivo.permissionmanager",
                            "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
                        )
                    },
                )
            }
            OEM_SAMSUNG -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.samsung.android.lool",
                            "com.samsung.android.sm.battery.ui.BatteryActivity",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.samsung.android.sm_cn",
                            "com.samsung.android.sm.battery.ui.BatteryActivity",
                        )
                    },
                )
                // One UI's per-app "Battery -> Unrestricted" lives inside App Info.
                intents.add(appDetailsIntent(pkg))
            }
            OEM_MEIZU -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.meizu.safe",
                            "com.meizu.safe.powerui.PowerAppPermissionActivity",
                        )
                    },
                )
                intents.add(
                    Intent("com.meizu.safe.security.SHOW_APPSEC").apply {
                        putExtra("packageName", pkg)
                    },
                )
            }
            OEM_ASUS -> {
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.asus.mobilemanager",
                            "com.asus.mobilemanager.powersaver.PowerSaverSettings",
                        )
                    },
                )
                intents.add(
                    Intent().apply {
                        component = ComponentName(
                            "com.asus.mobilemanager",
                            "com.asus.mobilemanager.autostart.AutoStartActivity",
                        )
                    },
                )
            }
        }
        intents.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        intents.add(appDetailsIntent(pkg))
        return intents
    }

    fun openOemBatterySettings(context: Context): Boolean {
        val pkg = context.packageName
        val label = try {
            context.applicationInfo.loadLabel(context.packageManager).toString()
        } catch (_: Throwable) {
            "Any Listen"
        }
        val intents = buildOemBatteryIntents(currentOemFamily(), pkg, label)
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
                val openIfGranted = call.argument<Boolean>("openSettingsIfGranted") ?: true
                requestIgnoreBatteryOptimizations(appContext, openIfGranted, result)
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
