package app.koda.mobile

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File

object AppUpdateInstaller {
    private const val APK_MIME = "application/vnd.android.package-archive"

    fun handleMethodCall(context: Context, call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "canRequestPackageInstalls" -> {
                result.success(canRequestPackageInstalls(context))
            }
            "openInstallPermissionSettings" -> {
                openInstallPermissionSettings(context)
                result.success(null)
            }
            "installApk" -> {
                val filePath = call.argument<String>("filePath").orEmpty()
                result.success(installApk(context, filePath))
            }
            "openExternalUrl" -> {
                val url = call.argument<String>("url").orEmpty()
                result.success(openExternalUrl(context, url))
            }
            "getFreeDiskBytes" -> {
                val path = call.argument<String>("path")
                result.success(getFreeDiskBytes(context, path))
            }
            else -> result.notImplemented()
        }
    }

    private fun canRequestPackageInstalls(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                context.packageManager.canRequestPackageInstalls()
            } catch (_: Throwable) {
                false
            }
        } else {
            true
        }
    }

    private fun openInstallPermissionSettings(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (_: Throwable) {
            try {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(fallback)
            } catch (_: Throwable) {
                // Ignore if device restricts settings intents.
            }
        }
    }

    private fun installApk(context: Context, filePath: String): Boolean {
        if (filePath.isBlank()) return false
        return try {
            val target = File(filePath).canonicalFile
            val allowedRoot = File(context.filesDir, "updates").canonicalFile
            val allowedPrefix = allowedRoot.path + File.separator
            if (!target.exists() || !target.isFile || !target.path.startsWith(allowedPrefix)) {
                return false
            }
            val authority = "${context.packageName}.fileprovider"
            val contentUri = FileProvider.getUriForFile(context, authority, target)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, APK_MIME)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun openExternalUrl(context: Context, url: String): Boolean {
        if (!url.startsWith("https://")) return false
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun getFreeDiskBytes(context: Context, path: String?): Long? {
        return try {
            val dir = if (!path.isNullOrBlank()) File(path) else context.filesDir
            val probe = if (dir.exists()) dir else (dir.parentFile ?: context.filesDir)
            StatFs(probe.absolutePath).availableBytes
        } catch (_: Throwable) {
            null
        }
    }
}
