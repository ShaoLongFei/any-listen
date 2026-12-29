package com.ryanheise.audioservice;

import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

import androidx.core.app.ServiceCompat;

import java.lang.reflect.Field;

/**
 * Package-local helper that explicitly exits foreground state and releases AudioService's
 * PARTIAL_WAKE_LOCK when stopping playback (e.g. after 30-minute pause expiry or explicit stop).
 *
 * Necessary because audio_service 0.18.19 with androidStopForegroundOnPause=false skips
 * exitForegroundState() on pause and only calls stopSelf() in stop(), which does not invoke
 * onDestroy() while MainActivity remains bound to AudioService in the background.
 */
public final class AudioServiceReleaseHelper {
    private AudioServiceReleaseHelper() {}

    public static boolean releaseForegroundAndWakeLock() {
        final Runnable action = new Runnable() {
            @Override
            public void run() {
                final AudioService svc = AudioService.instance;
                if (svc == null) return;
                try {
                    ServiceCompat.stopForeground(svc, ServiceCompat.STOP_FOREGROUND_REMOVE);
                } catch (Throwable ignored) {}
                try {
                    Field wakeLockField = AudioService.class.getDeclaredField("wakeLock");
                    wakeLockField.setAccessible(true);
                    Object wlObj = wakeLockField.get(svc);
                    if (wlObj instanceof PowerManager.WakeLock) {
                        PowerManager.WakeLock wl = (PowerManager.WakeLock) wlObj;
                        if (wl.isHeld()) {
                            wl.release();
                        }
                    }
                } catch (Throwable ignored) {}
                try {
                    Field notifField = AudioService.class.getDeclaredField("notificationCreated");
                    notifField.setAccessible(true);
                    notifField.setBoolean(svc, false);
                } catch (Throwable ignored) {}
            }
        };

        if (Looper.myLooper() == Looper.getMainLooper()) {
            action.run();
        } else {
            new Handler(Looper.getMainLooper()).post(action);
        }
        return true;
    }
}
