package com.screenbridge.sender.projection

import android.content.Context
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.HandlerThread
import android.util.DisplayMetrics
import android.view.Surface
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Owns every resource in the MediaProjection -> VirtualDisplay -> Surface path.
 * Frames are intentionally consumed and discarded here; this is a real capture
 * source, but WebRTC encoding is a later milestone.
 */
class ScreenCaptureSession(
    private val context: Context,
    private val projection: MediaProjection,
    private val onStopped: () -> Unit,
) {
    private val stopped = AtomicBoolean(false)
    private val lock = Any()
    private val frameThread = HandlerThread("ScreenBridgeCapture").apply { start() }
    private val frameHandler = Handler(frameThread.looper)
    private var imageReader: ImageReader? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var width = 0
    private var height = 0
    private var density = 0

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            stopFromProjection()
        }
    }

    fun start() {
        synchronized(lock) {
            if (stopped.get()) return
            projection.registerCallback(projectionCallback, frameHandler)
            createDisplayLocked()
        }
    }

    fun resize() {
        synchronized(lock) {
            if (stopped.get()) return
            // ImageReader's buffer dimensions are immutable, so recreate both
            // the reader and the VirtualDisplay on an orientation change.
            destroyDisplayLocked()
            createDisplayLocked()
        }
    }

    fun stop() {
        if (!stopped.compareAndSet(false, true)) return
        synchronized(lock) {
            destroyDisplayLocked()
            projection.unregisterCallback(projectionCallback)
        }
        projection.stop()
        frameThread.quitSafely()
        onStopped()
    }

    private fun stopFromProjection() {
        if (!stopped.compareAndSet(false, true)) return
        synchronized(lock) { destroyDisplayLocked() }
        frameThread.quitSafely()
        onStopped()
    }

    private fun createDisplayLocked() {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        context.display?.getRealMetrics(metrics)
            ?: context.resources.displayMetrics.also { metrics.setTo(it) }
        width = metrics.widthPixels.coerceAtMost(1280).coerceAtLeast(1)
        height = metrics.heightPixels.coerceAtMost(1280).coerceAtLeast(1)
        // Preserve the current aspect ratio after applying the maximum bound.
        if (metrics.widthPixels > 1280 || metrics.heightPixels > 1280) {
            val scale = minOf(1280f / metrics.widthPixels, 1280f / metrics.heightPixels)
            width = (metrics.widthPixels * scale).toInt().coerceAtLeast(1)
            height = (metrics.heightPixels * scale).toInt().coerceAtLeast(1)
        }
        density = metrics.densityDpi
        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader.setOnImageAvailableListener({ source ->
            source.acquireLatestImage()?.close()
        }, frameHandler)
        imageReader = reader
        virtualDisplay = projection.createVirtualDisplay(
            "ScreenBridge",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            frameHandler,
        )
    }

    private fun destroyDisplayLocked() {
        virtualDisplay?.release()
        virtualDisplay = null
        imageReader?.close()
        imageReader = null
    }
}
