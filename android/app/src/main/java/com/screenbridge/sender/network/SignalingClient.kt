package com.screenbridge.sender.network

import io.socket.client.IO
import io.socket.client.Socket
import org.json.JSONObject

class SignalingClient(
    @Volatile private var report: (String, Boolean) -> Unit,
    @Volatile private var approved: () -> Unit,
) {
    private val options = IO.Options().apply {
        reconnection = true
        reconnectionAttempts = Int.MAX_VALUE
        reconnectionDelay = 1000
        reconnectionDelayMax = 5000
    }
    val socket: Socket = IO.socket(System.getenv("SCREENBRIDGE_SIGNALING_URL") ?: "https://flavor-paso-photographers-doe.trycloudflare.com", options)
    var sessionId: String? = null
        private set
    var senderToken: String? = null
        private set

    init {
        socket.on(Socket.EVENT_CONNECT) {
            val id = sessionId
            val token = senderToken
            if (id != null && token != null) {
                report("Reconnected; resuming session", true)
                socket.emit("session:resume", JSONObject().apply {
                    put("sessionId", id)
                    put("authorizationToken", token)
                })
            } else {
                report("Connected to signaling", true)
            }
        }
        socket.on(Socket.EVENT_DISCONNECT) { report("Disconnected from signaling", false) }
        socket.on(Socket.EVENT_CONNECT_ERROR) { report("Signaling connection failed; retrying", false) }
        socket.on("session:resumed") { report("Session resumed", true) }
        socket.on("session:disconnected") {
            sessionId = null
            senderToken = null
            report("Session disconnected", socket.connected())
        }
        socket.on("session:expired") {
            sessionId = null
            senderToken = null
            report("Session expired", socket.connected())
        }
        socket.on("pairing:approved") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            sessionId = payload.optString("sessionId")
            senderToken = payload.optString("authorizationToken")
            report("Pairing approved", true)
            approved()
        }
        socket.on("pairing:joined") { args ->
            sessionId = (args.firstOrNull() as? JSONObject)?.optString("sessionId")
            report("Pairing request sent; waiting for approval", true)
        }
        socket.on("pairing:rejected") {
            sessionId = null
            senderToken = null
            report("Pairing request was rejected", socket.connected())
        }
        socket.on("session:error") { args -> report((args.firstOrNull() as? JSONObject)?.optString("message") ?: "Signaling error", socket.connected()) }
    }

    fun connect() = socket.connect()
    fun join(code: String) {
        if (!socket.connected()) socket.connect()
        socket.emit("pairing:join", JSONObject().put("pairingCode", code))
    }
    fun clearSession() {
        sessionId = null
        senderToken = null
    }
    fun attachCallbacks(newReport: (String, Boolean) -> Unit, newApproved: () -> Unit) {
        report = newReport
        approved = newApproved
        newReport(if (socket.connected()) "Connected to signaling" else "Reconnecting…", socket.connected())
    }
    fun close() {
        socket.disconnect()
        if (active === this) active = null
    }

    companion object {
        @Volatile
        var active: SignalingClient? = null
            private set
    }

    init {
        active = this
    }
}
