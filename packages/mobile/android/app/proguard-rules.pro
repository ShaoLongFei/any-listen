# Keep AudioService fields accessed by AudioServiceReleaseHelper so 30-min pause expiry
# cleanly releases PARTIAL_WAKE_LOCK and foreground notification under R8 minification.
-keepclassmembers class com.ryanheise.audioservice.AudioService {
    private android.os.PowerManager$WakeLock wakeLock;
    private boolean notificationCreated;
}
