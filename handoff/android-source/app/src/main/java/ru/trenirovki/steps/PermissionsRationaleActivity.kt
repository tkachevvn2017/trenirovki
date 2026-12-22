package ru.trenirovki.steps

import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView

/** Простая справка для Health Connect: зачем приложению шаги. */
class PermissionsRationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val bg = Color.parseColor("#121314")
        val fg = Color.parseColor("#F1F1EE")
        val tv = TextView(this).apply {
            text = "Шаги нужны только для дневника «Тренировки».\n\n" +
                "Приложение читает из Health Connect количество шагов и активных калорий за выбранный день и показывает их на экране. " +
                "Вы сами нажимаете «Открыть дневник», чтобы передать число в свой дневник. " +
                "Данные никуда не отправляются, кроме вашего закрытого хранилища trenirovki-data.\n\n" +
                "Разрешение можно в любой момент отозвать в Health Connect."
            textSize = 16f
            setTextColor(fg)
            setBackgroundColor(bg)
            setPadding(56, 72, 56, 56)
            setLineSpacing(0f, 1.2f)
        }
        setContentView(ScrollView(this).apply { setBackgroundColor(bg); addView(tv) })
    }
}
