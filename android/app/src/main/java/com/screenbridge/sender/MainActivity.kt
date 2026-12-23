package com.screenbridge.sender

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.ContextCompat.startForegroundService
import com.screenbridge.sender.projection.ProjectionService

class MainActivity : ComponentActivity() {
    private var status: ((String) -> Unit)? = null

    private val projectionConsent = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            status?.invoke("Screen capture permission denied")
            return@registerForActivityResult
        }
        val serviceIntent = Intent(this, ProjectionService::class.java).apply {
            action = ProjectionService.ACTION_START
            putExtra(ProjectionService.EXTRA_RESULT_CODE, result.resultCode)
            putExtra(ProjectionService.EXTRA_RESULT_DATA, result.data)
        }
        startForegroundService(this, serviceIntent)
        status?.invoke("Screen capture active (WebRTC not connected)")
    }

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (!granted) status?.invoke("Notification permission denied; capture cannot show its notification")
        else requestProjection()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { ScreenBridgeFoundation(::beginCapture) }
    }

    private fun requestProjection() {
        val manager = getSystemService(MediaProjectionManager::class.java)
        projectionConsent.launch(manager.createScreenCaptureIntent())
    }

    private fun beginCapture(update: (String) -> Unit) {
        status = update
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else requestProjection()
    }

    override fun onDestroy() {
        status = null
        super.onDestroy()
    }
}

@androidx.compose.runtime.Composable
private fun ScreenBridgeFoundation(onCapture: ((String) -> Unit) -> Unit) {
    var code by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("Not connected") }

    MaterialTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Text("ScreenBridge", style = MaterialTheme.typography.headlineMedium)
                Text("Android sender foundation", style = MaterialTheme.typography.titleMedium)
                Text("Enter the six-digit pairing code from the browser receiver.")
                OutlinedTextField(
                    value = code,
                    onValueChange = { value ->
                        code = value.filter(Char::isDigit).take(6)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Pairing code") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                Button(
                    onClick = {
                        if (code.length == 6) onCapture { message -> status = message }
                        else status = "Enter 6 digits"
                    },
                    enabled = code.length == 6,
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Pair") }
                Text("Status: $status")
                Text(
                    "Capture uses Android MediaProjection. WebRTC sender integration is not implemented yet.",
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }
    }
}
