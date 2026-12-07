package xyz.ifonly.app.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import xyz.ifonly.app.MainActivity
import xyz.ifonly.app.R
import xyz.ifonly.app.graph
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt

object Notifier {
    private const val CHANNEL = "resolutions"

    fun createChannel(context: Context) {
        val ch = NotificationChannel(CHANNEL, "Event results", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "When an event you follow or trade resolves"
        }
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    data class Message(val eventId: Long, val title: String, val body: String)

    /** What to say about each newly resolved event the user follows or holds. */
    fun messages(s: Snapshot, followed: Set<Long>, alreadyNotified: (Long) -> Boolean): List<Message> =
        s.events.filter { !it.isReality && it.outcome != null && !alreadyNotified(it.id) }.mapNotNull { e ->
            val win = e.outcome!!
            val lose = win.other
            val acct = s.accounts[e.id]
            if (acct == null || acct.isEmpty) {
                if (e.id !in followed) return@mapNotNull null
                return@mapNotNull Message(e.id, "${win.label} happened", e.question)
            }
            val hadWin = acct.positions(win).any { it.isOpen }
            val hadLose = acct.positions(lose).any { it.isOpen }
            val legs = Ticket.legViews(s, e, acct).filter { it.world == win }
            val pnl = legs.sumOf { it.pnl } + acct.realizedPnl[win.index]
            when {
                hadWin -> Message(e.id, "Your ${win.label} world landed: ${Fmt.signedUsd(pnl)}", "${e.question} Land it to keep trading in Reality.")
                hadLose -> Message(e.id, "${lose.label} world voided, your dollar is back", "${Fmt.usd(acct.bal[win.index])} is yours in the ${win.label} world. ${e.question}")
                acct.bal[win.index] > 0 -> Message(e.id, "${win.label} happened. Your ${win.dollar} redeems one to one", "${Fmt.usd(acct.bal[win.index])} is ready to land. ${e.question}")
                else -> Message(e.id, "${win.label} happened", e.question)
            }
        }

    fun post(context: Context, m: Message) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val open = PendingIntent.getActivity(
            context, m.eventId.toInt(),
            Intent(Intent.ACTION_VIEW, Uri.parse("ifonly://event/${m.eventId}"), context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF6B8CFF.toInt())
            .setContentTitle(m.title)
            .setContentText(m.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(m.body))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        runCatching { NotificationManagerCompat.from(context).notify((m.eventId % Int.MAX_VALUE).toInt(), n) }
    }

    /** Checks a snapshot and posts anything new; shared by the app (live) and the periodic worker. */
    fun check(context: Context, s: Snapshot) {
        val g = context.graph
        if (!g.notify.value) return
        messages(s, g.followed.value, g::notified).forEach { m ->
            g.markNotified(m.eventId)
            post(context, m)
        }
    }
}

/** Periodic check of followed and held events, so results arrive with the app closed. */
class ResolutionWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val g = applicationContext.graph
        if (!g.notify.value) return Result.success()
        return try {
            val s = g.repository.snapshot(g.wallet.state.value.address)
            Notifier.check(applicationContext, s)
            Result.success()
        } catch (e: Exception) {
            Result.retry()
        }
    }
}
