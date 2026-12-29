package com.anylisten.any_listen_mobile

import android.app.Application

class AnyListenApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashDiagnosticsManager.init(this)
    }
}
