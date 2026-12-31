package app.koda.mobile

import android.app.Application

class KodaApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashDiagnosticsManager.init(this)
    }
}
