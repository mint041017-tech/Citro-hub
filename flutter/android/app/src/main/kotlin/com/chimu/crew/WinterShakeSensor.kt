package com.chimu.crew

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel

/**
 * 冬夜氛围「摇一摇抖雪」加速度流：仅在 Dart 端有监听时注册系统加速度传感器，
 * 无加速度传感器设备 / 桌面端静默不发送事件，不需要运行时权限。
 */
object WinterShakeSensor : SensorEventListener, EventChannel.StreamHandler {
    private var appContext: Context? = null
    private var sensorManager: SensorManager? = null
    private var accel: Sensor? = null
    private var sink: EventChannel.EventSink? = null
    private var listening = false
    private var channel: EventChannel? = null

    fun register(context: Context, messenger: BinaryMessenger) {
        appContext = context.applicationContext
        sensorManager = appContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        accel = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        channel?.setStreamHandler(null)
        val ch = EventChannel(messenger, "com.chimu.crew/winter_shake")
        ch.setStreamHandler(this)
        channel = ch
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        sink = events
        val sm = sensorManager
        val a = accel
        if (sm != null && a != null && !listening) {
            listening = try {
                sm.registerListener(this, a, SensorManager.SENSOR_DELAY_GAME)
            } catch (_: Throwable) {
                false
            }
        }
    }

    override fun onCancel(arguments: Any?) {
        stopListener()
    }

    fun stop() {
        stopListener()
    }

    private fun stopListener() {
        if (listening) {
            try {
                sensorManager?.unregisterListener(this)
            } catch (_: Throwable) {
            }
        }
        listening = false
        sink = null
    }

    override fun onSensorChanged(event: SensorEvent?) {
        val e = event ?: return
        if (e.sensor?.type != Sensor.TYPE_ACCELEROMETER) return
        val s = sink ?: return
        val v = e.values
        try {
            s.success(
                listOf(
                    v[0].toDouble(),
                    v[1].toDouble(),
                    v[2].toDouble(),
                    System.currentTimeMillis().toDouble(),
                ),
            )
        } catch (_: Throwable) {
            sink = null
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
