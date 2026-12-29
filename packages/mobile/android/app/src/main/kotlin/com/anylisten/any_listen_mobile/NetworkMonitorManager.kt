package com.anylisten.any_listen_mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * Monitors Android default network transport & metered status via [ConnectivityManager]
 * and streams deduplicated status snapshots to Flutter's `NetworkProbeService`.
 */
object NetworkMonitorManager {
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var eventSink: EventChannel.EventSink? = null

    private var callback: ConnectivityManager.NetworkCallback? = null
    private var lastEmittedKey: Triple<String, Boolean, Boolean>? = null

    fun handleMethodCall(context: Context, call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getStatus" -> {
                result.success(getCurrentStatus(context.applicationContext))
            }
            else -> result.notImplemented()
        }
    }

    @Synchronized
    fun attachEventSink(context: Context, sink: EventChannel.EventSink?) {
        val appContext = context.applicationContext
        unregisterCallbackLocked(appContext)
        eventSink = sink
        lastEmittedKey = null

        if (sink == null) return

        // Emit current status immediately so Flutter converges without waiting for a transition
        emitStatusLocked(getCurrentStatus(appContext))

        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return

        val networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                emitStatus(getCurrentStatus(appContext))
            }

            override fun onCapabilitiesChanged(
                network: Network,
                networkCapabilities: NetworkCapabilities,
            ) {
                emitStatus(getCurrentStatus(appContext))
            }

            override fun onLost(network: Network) {
                val active = cm.activeNetwork
                if (active == null || active == network) {
                    emitStatus(offlineStatusMap())
                } else {
                    emitStatus(getCurrentStatus(appContext))
                }
            }

            override fun onUnavailable() {
                emitStatus(offlineStatusMap())
            }
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                cm.registerDefaultNetworkCallback(networkCallback)
            } else {
                val req = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build()
                cm.registerNetworkCallback(req, networkCallback)
            }
            callback = networkCallback
        } catch (_: Throwable) {
            // Gracefully tolerate ROMs with restricted network callbacks
            callback = null
        }
    }

    @Synchronized
    fun detachEventSink(context: Context, sink: EventChannel.EventSink?) {
        if (sink != null && eventSink !== sink) {
            return
        }
        eventSink = null
        lastEmittedKey = null
        unregisterCallbackLocked(context.applicationContext)
    }

    fun getCurrentStatus(context: Context): Map<String, Any> {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return offlineStatusMap()
            val network = cm.activeNetwork ?: return offlineStatusMap()
            val caps = cm.getNetworkCapabilities(network) ?: return offlineStatusMap()
            statusFromCapabilities(caps)
        } catch (_: Throwable) {
            offlineStatusMap()
        }
    }

    private fun statusFromCapabilities(caps: NetworkCapabilities): Map<String, Any> {
        val hasInternetCap = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val hasVpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
        val hasInternet = hasInternetCap || hasVpn

        if (!hasInternet) {
            return offlineStatusMap()
        }

        val transport = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            else -> "other"
        }

        val isMetered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        val downstreamKbps = caps.linkDownstreamBandwidthKbps.coerceAtLeast(0)

        return mapOf(
            "transport" to transport,
            "isMetered" to isMetered,
            "hasInternet" to true,
            "linkDownstreamKbps" to downstreamKbps,
        )
    }

    private fun offlineStatusMap(): Map<String, Any> {
        return mapOf(
            "transport" to "offline",
            "isMetered" to false,
            "hasInternet" to false,
            "linkDownstreamKbps" to 0,
        )
    }

    @Synchronized
    private fun emitStatus(status: Map<String, Any>) {
        emitStatusLocked(status)
    }

    private fun emitStatusLocked(status: Map<String, Any>) {
        val sink = eventSink ?: return
        val key = Triple(
            status["transport"] as? String ?: "unknown",
            status["isMetered"] as? Boolean ?: false,
            status["hasInternet"] as? Boolean ?: false,
        )
        if (key == lastEmittedKey) {
            return
        }
        lastEmittedKey = key

        mainHandler.post {
            try {
                if (eventSink === sink) {
                    sink.success(status)
                }
            } catch (_: Throwable) {
                // Ignore if Flutter engine tore down mid-dispatch
            }
        }
    }

    private fun unregisterCallbackLocked(context: Context) {
        val existing = callback ?: return
        callback = null
        try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            cm?.unregisterNetworkCallback(existing)
        } catch (_: Throwable) {
            // Already unregistered or system service unavailable
        }
    }
}
