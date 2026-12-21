package expo.modules.alphasms

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/**
 * Sends one text message from this phone's SIM and answers only once the network has said whether
 * it left. A port of the old clinic app's SmsSender: `sendTextMessage` itself returns at once and
 * tells nothing, so "sent" here means every part came back RESULT_OK. A long text is split by the
 * phone, and all its parts must succeed.
 *
 * The answer is `{ sent: Boolean, error: String? }`; `error` is a short code the JavaScript turns
 * into words (src/logic/desk/sms.ts).
 */
class AlphaSmsModule : Module() {
  private val counter = AtomicInteger(1)

  override fun definition() = ModuleDefinition {
    Name("AlphaSms")

    /** True when this phone has a SIM service to send with (a Wi-Fi tablet has none). */
    Function("canSend") {
      val context = appContext.reactContext ?: return@Function false
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)
    }

    Function("hasPermission") {
      val context = appContext.reactContext ?: return@Function false
      ContextCompat.checkSelfPermission(context, android.Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED
    }

    AsyncFunction("send") { to: String, body: String, promise: Promise ->
      val context = appContext.reactContext?.applicationContext
      if (context == null) {
        promise.resolve(answer(false, "other"))
        return@AsyncFunction
      }
      send(context, to, body, promise)
    }
  }

  private fun answer(sent: Boolean, error: String?): Map<String, Any?> = mapOf("sent" to sent, "error" to error)

  private fun send(context: Context, to: String, body: String, promise: Promise) {
    if (to.isBlank()) return promise.resolve(answer(false, "no_number"))
    if (body.isBlank()) return promise.resolve(answer(false, "empty"))
    if (ContextCompat.checkSelfPermission(context, android.Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
      return promise.resolve(answer(false, "permission"))
    }
    val manager = runCatching { context.getSystemService(SmsManager::class.java) }.getOrNull()
      ?: runCatching { @Suppress("DEPRECATION") SmsManager.getDefault() }.getOrNull()
      ?: return promise.resolve(answer(false, "no_sms_service"))
    val parts = runCatching { manager.divideMessage(body) }.getOrNull()
    if (parts.isNullOrEmpty()) return promise.resolve(answer(false, "empty"))

    val id = counter.getAndIncrement()
    val action = "com.alphadental.desk.SMS_SENT.$id"
    val left = AtomicInteger(parts.size)
    val failure = AtomicReference<String?>(null)
    val done = AtomicBoolean(false)
    val handler = Handler(Looper.getMainLooper())
    lateinit var receiver: BroadcastReceiver

    fun finish(sent: Boolean, error: String?) {
      if (!done.compareAndSet(false, true)) return
      handler.removeCallbacksAndMessages(action)
      runCatching { context.unregisterReceiver(receiver) }
      promise.resolve(answer(sent, error))
    }

    receiver = object : BroadcastReceiver() {
      override fun onReceive(ctx: Context?, intent: Intent?) {
        if (resultCode != Activity.RESULT_OK) failure.compareAndSet(null, describe(resultCode))
        if (left.decrementAndGet() <= 0) {
          val why = failure.get()
          finish(why == null, why)
        }
      }
    }
    ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)

    // A phone back from a night with no signal can be slow to answer; a timeout only puts the
    // message back in the queue for the next round, nothing is lost.
    handler.postAtTime({ finish(false, "timeout") }, action, android.os.SystemClock.uptimeMillis() + 60_000L)

    try {
      val intents = ArrayList<PendingIntent>(parts.size)
      parts.indices.forEach { i ->
        val intent = Intent(action).setPackage(context.packageName)
        intents += PendingIntent.getBroadcast(context, (id % 100_000) * 100 + i, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      if (parts.size == 1) manager.sendTextMessage(to, null, parts[0], intents[0], null)
      else manager.sendMultipartTextMessage(to, null, parts, intents, null)
    } catch (e: SecurityException) {
      finish(false, "permission")
    } catch (e: Exception) {
      finish(false, "other")
    }
  }

  private fun describe(code: Int): String = when (code) {
    SmsManager.RESULT_ERROR_NO_SERVICE -> "no_service"
    SmsManager.RESULT_ERROR_RADIO_OFF -> "radio_off"
    SmsManager.RESULT_ERROR_NULL_PDU -> "null_pdu"
    SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "limit"
    SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "generic"
    else -> "code_$code"
  }
}
