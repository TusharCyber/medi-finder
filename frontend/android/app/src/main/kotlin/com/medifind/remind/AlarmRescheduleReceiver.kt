package com.medifind.remind

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.dexterous.flutterlocalnotifications.ScheduledNotificationBootReceiver

class AlarmRescheduleReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        // Boot rescheduling is handled by ScheduledNotificationBootReceiver;
        // on exact-alarm permission grant, delegate to ScheduledNotificationBootReceiver
        // cleanly since rescheduleNotifications(context) is package-private.
        if (action == "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED") {
            ScheduledNotificationBootReceiver().onReceive(
                context,
                Intent(Intent.ACTION_BOOT_COMPLETED),
            )
        }
    }
}
