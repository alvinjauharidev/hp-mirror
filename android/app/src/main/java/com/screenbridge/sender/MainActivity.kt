package com.screenbridge.sender

import android.os.Bundle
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

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { ScreenBridgeFoundation() }
    }
}

@androidx.compose.runtime.Composable
private fun ScreenBridgeFoundation() {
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
                    onClick = { status = if (code.length == 6) "Pairing requested" else "Enter 6 digits" },
                    enabled = code.length == 6,
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Pair") }
                Text("Status: $status")
                Text(
                    "Foundation only. Screen capture and WebRTC are not implemented in this build.",
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }
    }
}
