package com.screenbridge.sender

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.content.ContextCompat.startForegroundService
import com.screenbridge.sender.network.SignalingClient
import com.screenbridge.sender.pairing.QrScannerDialog
import com.screenbridge.sender.projection.ProjectionService

class MainActivity : ComponentActivity() {
    private var statusMessage by mutableStateOf("Connecting to signaling…")
    private var signalingConnected by mutableStateOf(false)
    private var mirrorStatus by mutableStateOf(ProjectionService.currentStatus)
    private var clearCodeTick by mutableStateOf(0)
    private var showQrScanner by mutableStateOf(false)
    private lateinit var signaling: SignalingClient

    private val statusListener: (ProjectionService.MirrorStatus) -> Unit = { updated ->
        runOnUiThread {
            mirrorStatus = updated
            if (!updated.active && statusMessage == "Screen capture active") {
                statusMessage = if (signalingConnected) "Ready to pair" else "Disconnected from signaling"
            }
        }
    }

    private val projectionConsent = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            statusMessage = "Screen capture permission denied"
            return@registerForActivityResult
        }
        val serviceIntent = Intent(this, ProjectionService::class.java).apply {
            action = ProjectionService.ACTION_START
            putExtra(ProjectionService.EXTRA_RESULT_CODE, result.resultCode)
            putExtra(ProjectionService.EXTRA_RESULT_DATA, result.data)
            putExtra(ProjectionService.EXTRA_SESSION_ID, signaling.sessionId)
            putExtra(ProjectionService.EXTRA_AUTHORIZATION_TOKEN, signaling.senderToken)
        }
        startForegroundService(this, serviceIntent)
        statusMessage = "Screen capture active"
        clearCodeTick++
    }

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (!granted) statusMessage = "Notification permission denied; capture cannot show its notification"
        else requestProjection()
    }

    private val cameraPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) showQrScanner = true
        else statusMessage = "Camera permission denied; enter pairing code manually"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ProjectionService.addStatusListener(statusListener)
        val onReport: (String, Boolean) -> Unit = { message, connected ->
            runOnUiThread {
                statusMessage = message
                signalingConnected = connected
            }
        }
        val onApproved: () -> Unit = {
            runOnUiThread {
                clearCodeTick++
                beginCapture()
            }
        }
        signaling = SignalingClient.active?.also {
            it.attachCallbacks(onReport, onApproved)
        } ?: SignalingClient(report = onReport, approved = onApproved).also {
            it.connect()
        }
        val deviceInfo = detectDeviceInfo(this)
        setContent {
            ScreenBridgeApp(
                deviceInfo = deviceInfo,
                signalingConnected = signalingConnected,
                statusMessage = statusMessage,
                mirrorStatus = mirrorStatus,
                clearCodeTick = clearCodeTick,
                showQrScanner = showQrScanner,
                onPair = ::beginPairing,
                onOpenQrScanner = ::requestQrScan,
                onDismissQrScanner = { showQrScanner = false },
                onDisconnect = ::disconnectMirroring,
            )
        }
    }

    private fun requestQrScan() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            showQrScanner = true
        } else {
            cameraPermission.launch(Manifest.permission.CAMERA)
        }
    }

    private fun requestProjection() {
        val manager = getSystemService(MediaProjectionManager::class.java)
        projectionConsent.launch(manager.createScreenCaptureIntent())
    }

    private fun beginPairing(code: String) {
        statusMessage = "Sending pairing request…"
        signaling.join(code)
    }

    private fun disconnectMirroring() {
        val stopIntent = Intent(this, ProjectionService::class.java).apply {
            action = ProjectionService.ACTION_STOP
        }
        startService(stopIntent)
        clearCodeTick++
        statusMessage = if (signalingConnected) "Disconnected · Ready to pair" else "Disconnected"
    }

    private fun beginCapture() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else requestProjection()
    }

    override fun onDestroy() {
        ProjectionService.removeStatusListener(statusListener)
        // Keep the signaling socket alive if ProjectionService is actively
        // mirroring in the background while Android recreates/destroys Activity.
        if (!ProjectionService.currentStatus.active) {
            signaling.close()
        }
        super.onDestroy()
    }
}

private data class DeviceInfo(
    val name: String,
    val androidVersion: String,
    val networkLabel: String,
)

private fun detectDeviceInfo(context: Context): DeviceInfo {
    val manufacturer = Build.MANUFACTURER.replaceFirstChar { it.uppercase() }
    val model = Build.MODEL
    val name = if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model"
    val androidVersion = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"

    val cm = context.getSystemService(ConnectivityManager::class.java)
    val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
    val networkLabel = when {
        caps == null -> "Offline"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi Connected"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet Connected"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
        else -> "Network Active"
    }
    return DeviceInfo(name = name, androidVersion = androidVersion, networkLabel = networkLabel)
}

private val StudioColorScheme = darkColorScheme(
    primary = Color(0xFFF5F5F7),
    onPrimary = Color(0xFF0A0A0C),
    background = Color(0xFF0A0A0C),
    surface = Color(0xFF131317),
    onBackground = Color(0xFFF5F5F7),
    onSurface = Color(0xFFF5F5F7),
    outline = Color(0xFF27272E),
)

@Composable
private fun ScreenBridgeApp(
    deviceInfo: DeviceInfo,
    signalingConnected: Boolean,
    statusMessage: String,
    mirrorStatus: ProjectionService.MirrorStatus,
    clearCodeTick: Int,
    showQrScanner: Boolean,
    onPair: (String) -> Unit,
    onOpenQrScanner: () -> Unit,
    onDismissQrScanner: () -> Unit,
    onDisconnect: () -> Unit,
) {
    var code by remember { mutableStateOf("") }

    DisposableEffect(clearCodeTick) {
        if (clearCodeTick > 0) code = ""
        onDispose { }
    }

    val isLive = mirrorStatus.active &&
        (mirrorStatus.iceState == "CONNECTED" || mirrorStatus.iceState == "COMPLETED")
    val dotColor = when {
        isLive -> Color(0xFF10B981)
        mirrorStatus.active -> Color(0xFFF59E0B)
        signalingConnected -> Color(0xFF3B82F6)
        else -> Color(0xFF71717A)
    }
    val headerLabel = when {
        isLive -> "Connected"
        mirrorStatus.active -> "Connecting"
        signalingConnected -> "Ready"
        else -> "Offline"
    }

    MaterialTheme(colorScheme = StudioColorScheme) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = Color(0xFF0A0A0C),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                // Top Brand & Live Status Pill
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column {
                        Text(
                            text = "ScreenBridge",
                            fontSize = 22.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = (-0.5).sp,
                            color = Color(0xFFF5F5F7),
                        )
                        Text(
                            text = "Wireless Display Sender",
                            fontSize = 12.sp,
                            color = Color(0xFF8E8E93),
                        )
                    }
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = Color(0xFF16161B),
                        border = BorderStroke(1.dp, Color(0xFF27272E)),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(7.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(dotColor),
                            )
                            Text(
                                text = headerLabel,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = Color(0xFFE4E4E7),
                            )
                        }
                    }
                }

                // Detected Device Card
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(18.dp),
                    color = Color(0xFF131317),
                    border = BorderStroke(1.dp, Color(0xFF222229)),
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = "DETECTED DEVICE",
                            fontSize = 10.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 1.2.sp,
                            color = Color(0xFF71717A),
                        )
                        InfoRow("Model", deviceInfo.name)
                        InfoRow("System", deviceInfo.androidVersion)
                        InfoRow("Network", deviceInfo.networkLabel)
                        InfoRow("Signaling", if (signalingConnected) "Connected" else "Reconnecting…")
                    }
                }

                if (mirrorStatus.active) {
                    // Active Mirroring / Connected Card (no pairing code history)
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(20.dp),
                        color = Color(0xFF111916),
                        border = BorderStroke(
                            1.dp,
                            if (isLive) Color(0xFF10B981).copy(alpha = 0.45f) else Color(0xFFF59E0B).copy(alpha = 0.4f),
                        ),
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(dotColor),
                                )
                                Text(
                                    text = if (isLive) "Mirroring Live" else "Establishing Stream…",
                                    fontSize = 17.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = Color(0xFFF5F5F7),
                                )
                            }

                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                InfoRow("WebRTC ICE", mirrorStatus.iceState)
                                InfoRow("Resolution", "${mirrorStatus.resolution} · ${mirrorStatus.fps} FPS")
                            }

                            OutlinedButton(
                                onClick = onDisconnect,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, Color(0xFFEF4444).copy(alpha = 0.55f)),
                                colors = ButtonDefaults.outlinedButtonColors(
                                    containerColor = Color(0xFFEF4444).copy(alpha = 0.14f),
                                    contentColor = Color(0xFFFCA5A5),
                                ),
                            ) {
                                Text("Disconnect", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                            }
                        }
                    }
                } else {
                    // Pairing Card
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(20.dp),
                        color = Color(0xFF131317),
                        border = BorderStroke(1.dp, Color(0xFF222229)),
                    ) {
                        Column(
                            modifier = Modifier.padding(18.dp),
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            Text(
                                text = "PAIR WITH DESKTOP",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = 1.2.sp,
                                color = Color(0xFF71717A),
                            )
                            OutlinedTextField(
                                value = code,
                                onValueChange = { value -> code = value.filter(Char::isDigit).take(6) },
                                modifier = Modifier.fillMaxWidth(),
                                placeholder = {
                                    Text(
                                        "6-digit pairing code",
                                        color = Color(0xFF52525B),
                                    )
                                },
                                singleLine = true,
                                shape = RoundedCornerShape(14.dp),
                                textStyle = MaterialTheme.typography.titleLarge.copy(
                                    fontFamily = FontFamily.Monospace,
                                    letterSpacing = 6.sp,
                                    fontWeight = FontWeight.SemiBold,
                                ),
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedBorderColor = Color(0xFFF5F5F7),
                                    unfocusedBorderColor = Color(0xFF27272E),
                                    focusedContainerColor = Color(0xFF0D0D10),
                                    unfocusedContainerColor = Color(0xFF0D0D10),
                                ),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            )
                            Button(
                                onClick = { if (code.length == 6) onPair(code) },
                                enabled = code.length == 6,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                shape = RoundedCornerShape(999.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color(0xFFF5F5F7),
                                    contentColor = Color(0xFF0A0A0C),
                                    disabledContainerColor = Color(0xFF27272E),
                                    disabledContentColor = Color(0xFF71717A),
                                ),
                            ) {
                                Text("Connect & Mirror", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                            }
                            OutlinedButton(
                                onClick = onOpenQrScanner,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                shape = RoundedCornerShape(999.dp),
                                border = BorderStroke(1.dp, Color(0xFF2E2E36)),
                                colors = ButtonDefaults.outlinedButtonColors(
                                    containerColor = Color(0xFF18181D),
                                    contentColor = Color(0xFFF5F5F7),
                                ),
                            ) {
                                Text("Scan QR Code", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                            }
                            Text(
                                text = statusMessage,
                                fontSize = 12.sp,
                                color = Color(0xFF8E8E93),
                            )
                        }
                    }
                }

                if (showQrScanner && !mirrorStatus.active) {
                    QrScannerDialog(
                        onCodeScanned = { scannedCode ->
                            code = scannedCode
                            onDismissQrScanner()
                            onPair(scannedCode)
                        },
                        onDismiss = onDismissQrScanner,
                    )
                }

                Spacer(modifier = Modifier.weight(1f))
                Text(
                    text = "MediaProjection encrypts & streams video directly over WebRTC.",
                    fontSize = 11.sp,
                    color = Color(0xFF52525B),
                )
            }
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text = label, fontSize = 12.sp, color = Color(0xFF8E8E93))
        Text(
            text = value,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = FontFamily.Monospace,
            color = Color(0xFFE4E4E7),
        )
    }
}
