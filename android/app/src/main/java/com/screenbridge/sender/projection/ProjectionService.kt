package com.screenbridge.sender.projection

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.screenbridge.sender.R
import com.screenbridge.sender.network.SignalingClient
import org.json.JSONObject
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import android.util.DisplayMetrics
import android.util.Log
import android.view.WindowManager
import java.util.concurrent.CopyOnWriteArraySet

class ProjectionService : Service() {
    private var eglBase: EglBase? = null
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var videoSource: VideoSource? = null
    private var capturer: VideoCapturer? = null
    private var socket: io.socket.client.Socket? = null
    private var sessionId: String? = null
    private var authorizationToken: String? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var stopping = false
    private val webrtcThread = HandlerThread("ScreenBridgeWebRtc").apply { start() }
    private val webrtcHandler = Handler(webrtcThread.looper)
    private var webrtcInitialized = false
    private val pendingRemoteCandidates = mutableListOf<IceCandidate>()
    private var remoteDescriptionSet = false
    private var cleanupQueued = false
    private var iceRestartRunnable: Runnable? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopCapture()
            return START_NOT_STICKY
        }
        if (peer != null) return START_NOT_STICKY
        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, 0)
            ?: return failStart("Missing MediaProjection consent result")
        if (resultCode != android.app.Activity.RESULT_OK) {
            return failStart("MediaProjection consent was not granted")
        }
        val consentData = intent.getParcelableExtraCompat<Intent>(EXTRA_RESULT_DATA)
            ?: return failStart("Missing MediaProjection consent data")
        sessionId = intent.getStringExtra(EXTRA_SESSION_ID)
        authorizationToken = intent.getStringExtra(EXTRA_AUTHORIZATION_TOKEN)

        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            } else {
                startForeground(NOTIFICATION_ID, notification())
            }
            webrtcHandler.post { startWebRtcSender(consentData) }
        } catch (t: Throwable) {
            // A bad/expired projection token and FGS policy failures otherwise
            // terminate the process with an unhelpful force-close dialog.
            Log.e(TAG, "Unable to start screen capture", t)
            failStart("Screen capture could not be started: ${t.javaClass.simpleName}")
        }
        return START_NOT_STICKY
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        val (width, height) = captureDimensions()
        webrtcHandler.post {
            try {
                capturer?.changeCaptureFormat(width, height, CAPTURE_FPS)
            } catch (t: Throwable) {
                Log.w(TAG, "changeCaptureFormat failed", t)
            }
        }
    }

    override fun onDestroy() {
        stopCapture()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun stopCapture() {
        // libwebrtc objects are thread-affine.  In particular, closing a
        // PeerConnection from Service.onDestroy (the main thread) while its
        // network_thread is dispatching an ICE callback can hit a native
        // RTC_CHECK and abort the process.  Serialize *all* teardown with the
        // same handler used to create and drive the peer.
        if (Looper.myLooper() != webrtcThread.looper) {
            if (!webrtcThread.isAlive) return
            if (cleanupQueued) return
            cleanupQueued = true
            webrtcHandler.post { stopCapture() }
            return
        }
        if (stopping) return
        stopping = true
        val currentSocket = socket
        val currentSessionId = sessionId
        val currentToken = authorizationToken
        if (currentSocket != null && currentSessionId != null && currentToken != null) {
            currentSocket.emit("session:disconnect", JSONObject().apply {
                put("sessionId", currentSessionId)
                put("authorizationToken", currentToken)
            })
        }
        currentSocket?.off("signaling:answer")
        currentSocket?.off("signaling:ice")
        currentSocket?.off("session:peer_resumed")
        currentSocket?.off("session:disconnected")
        currentSocket?.off("session:expired")
        cancelIceRestart()
        try { capturer?.stopCapture() } catch (t: Throwable) { Log.w(TAG, "stopCapture failed", t) }
        capturer?.dispose()
        capturer = null
        videoSource?.dispose()
        videoSource = null
        surfaceTextureHelper?.dispose()
        surfaceTextureHelper = null
        peer?.close()
        peer?.dispose()
        peer = null
        factory?.dispose()
        factory = null
        eglBase?.release()
        eglBase = null
        SignalingClient.active?.clearSession()
        socket = null
        sessionId = null
        authorizationToken = null
        synchronized(pendingRemoteCandidates) {
            pendingRemoteCandidates.clear()
            remoteDescriptionSet = false
        }
        publishStatus(MirrorStatus())
        stopForeground(STOP_FOREGROUND_REMOVE)
        cleanupQueued = false
        stopping = false
        // No WebRTC work may be posted after this point. The service owns the
        // thread, so it is safe to stop it only after native resources are
        // fully released on that thread.
        webrtcThread.quitSafely()
    }

    private fun startWebRtcSender(consentData: Intent) {
        val signaling = SignalingClient.active
        val id = sessionId
        val token = authorizationToken
        if (signaling == null || id == null || token == null) {
            failStart("Missing signaling authorization")
            return
        }
        if (!webrtcInitialized) {
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(this).createInitializationOptions(),
            )
            webrtcInitialized = true
        }
        eglBase = EglBase.create()
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase!!.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase!!.eglBaseContext))
            .createPeerConnectionFactory()
        val source: VideoSource = factory!!.createVideoSource(true)
        videoSource = source
        capturer = ScreenCapturerAndroid(consentData, object : android.media.projection.MediaProjection.Callback() {
            override fun onStop() {
                // MediaProjection invokes this callback off the service main
                // thread. Do not destroy WebRTC from the callback thread.
                webrtcHandler.post {
                    stopCapture()
                    stopSelf()
                }
            }
        })
        val helper = SurfaceTextureHelper.create("ScreenBridgeWebRtc", eglBase!!.eglBaseContext)
            ?: throw IllegalStateException("Could not create SurfaceTextureHelper")
        surfaceTextureHelper = helper
        capturer!!.initialize(
            helper,
            this,
            source.capturerObserver,
        )
        val (captureWidth, captureHeight) = captureDimensions()
        Log.d(TAG, "Starting screen capture at ${captureWidth}x${captureHeight}@${CAPTURE_FPS}fps")
        capturer!!.startCapture(captureWidth, captureHeight, CAPTURE_FPS)
        publishStatus(MirrorStatus(active = true, iceState = "NEGOTIATING", resolution = "${captureWidth}×${captureHeight}", fps = CAPTURE_FPS))

        socket = signaling.socket
        socket!!.on("signaling:answer") { args ->
            Log.d(TAG, "Received signaling answer")
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            if (payload.optString("sessionId") != id) return@on
            val description = payload.optJSONObject("description") ?: return@on
            webrtcHandler.post {
                peer?.setRemoteDescription(
                    object : NoOpSdpObserver() {
                        override fun onSetSuccess() {
                            remoteDescriptionSet = true
                            val candidates = synchronized(pendingRemoteCandidates) {
                                pendingRemoteCandidates.toList().also { pendingRemoteCandidates.clear() }
                            }
                            candidates.forEach { candidate -> peer?.addIceCandidate(candidate) }
                        }
                    },
                    SessionDescription(SessionDescription.Type.ANSWER, description.optString("sdp")),
                )
            }
        }
        socket!!.on("signaling:ice") { args ->
            Log.d(TAG, "Received signaling ICE")
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            if (payload.optString("sessionId") != id) return@on
            val candidate = payload.optJSONObject("candidate") ?: return@on
            val candidateLine = candidate.optString("candidate")
            // Socket.IO/WebRTC may use an empty candidate to signal the end
            // of trickle ICE. The Android native API must not receive it as
            // an IceCandidate; doing so can trigger a native CHECK abort.
            if (candidateLine.isBlank()) {
                Log.d(TAG, "Ignoring ICE end-of-candidates marker")
                return@on
            }
            val iceCandidate = IceCandidate(
                    candidate.optString("sdpMid"),
                    candidate.optInt("sdpMLineIndex"),
                    candidateLine,
            )
            webrtcHandler.post {
                if (remoteDescriptionSet) peer?.addIceCandidate(iceCandidate)
                else synchronized(pendingRemoteCandidates) { pendingRemoteCandidates += iceCandidate }
            }
        }
        socket!!.on("session:peer_resumed") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            if (payload.optString("sessionId") != id) return@on
            Log.d(TAG, "Receiver resumed; renegotiating WebRTC peer")
            webrtcHandler.post { createAndNegotiatePeer(id, token) }
        }
        socket!!.on("session:disconnected") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            if (payload.optString("sessionId") != id) return@on
            Log.d(TAG, "Session disconnected by server/peer")
            webrtcHandler.post {
                stopCapture()
                stopSelf()
            }
        }
        socket!!.on("session:expired") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            if (payload.optString("sessionId") != id) return@on
            Log.d(TAG, "Session expired")
            webrtcHandler.post {
                stopCapture()
                stopSelf()
            }
        }
        createAndNegotiatePeer(id, token)
    }

    private fun cancelIceRestart() {
        iceRestartRunnable?.let { webrtcHandler.removeCallbacks(it) }
        iceRestartRunnable = null
    }

    private fun scheduleIceRestart(id: String, token: String) {
        cancelIceRestart()
        val runnable = Runnable {
            iceRestartRunnable = null
            if (!stopping && peer != null) {
                Log.d(TAG, "ICE still disconnected; triggering ICE restart")
                sendOffer(id, token, iceRestart = true)
            }
        }
        iceRestartRunnable = runnable
        webrtcHandler.postDelayed(runnable, ICE_RESTART_DELAY_MS)
    }

    private fun createAndNegotiatePeer(id: String, token: String) {
        val currentFactory = factory ?: return
        val currentSource = videoSource ?: return
        cancelIceRestart()
        peer?.close()
        peer?.dispose()
        peer = null
        synchronized(pendingRemoteCandidates) {
            pendingRemoteCandidates.clear()
            remoteDescriptionSet = false
        }
        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
        )
        peer = currentFactory.createPeerConnection(
            PeerConnection.RTCConfiguration(iceServers),
            object : PeerConnection.Observer {
                override fun onIceCandidate(candidate: IceCandidate) {
                    // Observer callbacks are already serialized by WebRTC;
                    // only touch the signaling socket from this serialized
                    // WebRTC path.
                    socket?.emit("signaling:ice", JSONObject().apply {
                        put("sessionId", id)
                        put("authorizationToken", token)
                        put("candidate", JSONObject().apply {
                            put("candidate", candidate.sdp)
                            put("sdpMid", candidate.sdpMid)
                            put("sdpMLineIndex", candidate.sdpMLineIndex)
                        })
                    })
                }
                override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                    Log.d(TAG, "ICE connection state: $state")
                    publishStatus(currentStatus.copy(active = true, iceState = state.name))
                    when (state) {
                        PeerConnection.IceConnectionState.CONNECTED,
                        PeerConnection.IceConnectionState.COMPLETED -> webrtcHandler.post { cancelIceRestart() }
                        PeerConnection.IceConnectionState.DISCONNECTED -> webrtcHandler.post { scheduleIceRestart(id, token) }
                        PeerConnection.IceConnectionState.FAILED -> webrtcHandler.post {
                            cancelIceRestart()
                            sendOffer(id, token, iceRestart = true)
                        }
                        else -> Unit
                    }
                }
                override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
                override fun onAddStream(stream: org.webrtc.MediaStream) = Unit
                override fun onRemoveStream(stream: org.webrtc.MediaStream) = Unit
                override fun onDataChannel(channel: org.webrtc.DataChannel) = Unit
                override fun onRenegotiationNeeded() = Unit
                override fun onAddTrack(receiver: org.webrtc.RtpReceiver, mediaStreams: Array<out org.webrtc.MediaStream>) = Unit
            },
        ) ?: run { failStart("Could not create peer connection"); return }
        val videoTrack = currentFactory.createVideoTrack("screen", currentSource)
        val sender = peer!!.addTrack(videoTrack, listOf("screen-stream"))
        sender?.let { rtpSender ->
            val params = rtpSender.parameters
            params.degradationPreference = RtpParameters.DegradationPreference.BALANCED
            for (encoding in params.encodings) {
                encoding.minBitrateBps = MIN_BITRATE_BPS
                encoding.maxBitrateBps = MAX_BITRATE_BPS
                encoding.maxFramerate = CAPTURE_FPS
            }
            rtpSender.parameters = params
        }
        sendOffer(id, token, iceRestart = false)
    }

    private fun sendOffer(id: String, token: String, iceRestart: Boolean) {
        val currentPeer = peer ?: return
        val constraints = MediaConstraints().apply {
            if (iceRestart) mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
        }
        Log.d(TAG, if (iceRestart) "Creating WebRTC ICE-restart offer" else "Creating WebRTC offer")
        currentPeer.createOffer(object : NoOpSdpObserver() {
            override fun onCreateSuccess(description: SessionDescription) {
                Log.d(TAG, "WebRTC offer created")
                currentPeer.setLocalDescription(object : NoOpSdpObserver() {
                    override fun onSetSuccess() {
                        socket?.emit("signaling:offer", JSONObject().apply {
                            put("sessionId", id)
                            put("authorizationToken", token)
                            if (iceRestart) put("iceRestart", true)
                            put("description", JSONObject().put("type", "offer").put("sdp", description.description))
                        })
                    }
                }, description)
            }
        }, constraints)
    }

    private fun captureDimensions(): Pair<Int, Int> {
        val (rawWidth, rawHeight) = if (Build.VERSION.SDK_INT >= 30) {
            val bounds = getSystemService(WindowManager::class.java).currentWindowMetrics.bounds
            bounds.width() to bounds.height()
        } else {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            getSystemService(WindowManager::class.java).defaultDisplay?.getRealMetrics(metrics)
                ?: resources.displayMetrics.also { metrics.setTo(it) }
            metrics.widthPixels to metrics.heightPixels
        }
        val safeW = rawWidth.coerceAtLeast(16)
        val safeH = rawHeight.coerceAtLeast(16)
        val longest = maxOf(safeW, safeH)
        val scale = if (longest > MAX_CAPTURE_DIMENSION) MAX_CAPTURE_DIMENSION.toFloat() / longest else 1f
        // Align to 16px boundaries for hardware MediaCodec compatibility.
        val width = (((safeW * scale).toInt() / 16) * 16).coerceAtLeast(16)
        val height = (((safeH * scale).toInt() / 16) * 16).coerceAtLeast(16)
        return width to height
    }

    private fun failStart(message: String): Int {
        android.util.Log.e(TAG, message)
        stopSelf()
        return START_NOT_STICKY
    }

    private fun notification(): Notification {
        val stopIntent = Intent(this, ProjectionService::class.java).apply { action = ACTION_STOP }
        val stopPendingIntent = PendingIntent.getService(
            this,
            0,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("ScreenBridge")
            .setContentText("Mirroring screen to desktop")
            .setOngoing(true)
            .addAction(0, "Disconnect", stopPendingIntent)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Screen capture", NotificationManager.IMPORTANCE_LOW),
            )
        }
    }

    data class MirrorStatus(
        val active: Boolean = false,
        val iceState: String = "IDLE",
        val resolution: String = "—",
        val fps: Int = 0,
    )

    companion object {
        const val ACTION_START = "com.screenbridge.sender.projection.START"
        const val ACTION_STOP = "com.screenbridge.sender.projection.STOP"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_AUTHORIZATION_TOKEN = "authorization_token"
        private const val CHANNEL_ID = "screenbridge_capture"
        private const val NOTIFICATION_ID = 1001
        private const val MAX_CAPTURE_DIMENSION = 1280
        private const val CAPTURE_FPS = 30
        private const val MIN_BITRATE_BPS = 300_000
        private const val MAX_BITRATE_BPS = 2_500_000
        private const val ICE_RESTART_DELAY_MS = 4_000L
        private const val TAG = "ProjectionService"

        @Volatile
        var currentStatus: MirrorStatus = MirrorStatus()
            private set

        private val listeners = CopyOnWriteArraySet<(MirrorStatus) -> Unit>()

        fun addStatusListener(listener: (MirrorStatus) -> Unit) {
            listeners += listener
            listener(currentStatus)
        }

        fun removeStatusListener(listener: (MirrorStatus) -> Unit) {
            listeners -= listener
        }

        private fun publishStatus(status: MirrorStatus) {
            currentStatus = status
            listeners.forEach { it(status) }
        }
    }
}

private open class NoOpSdpObserver : SdpObserver {
    override fun onCreateSuccess(description: SessionDescription) = Unit
    override fun onSetSuccess() = Unit
    override fun onCreateFailure(error: String) { Log.e("ProjectionService", "SDP create failed: $error") }
    override fun onSetFailure(error: String) { Log.e("ProjectionService", "SDP set failed: $error") }
}

private inline fun <reified T : android.os.Parcelable> Intent.getParcelableExtraCompat(key: String): T? =
    if (Build.VERSION.SDK_INT >= 33) getParcelableExtra(key, T::class.java) else {
        @Suppress("DEPRECATION")
        getParcelableExtra(key)
    }
