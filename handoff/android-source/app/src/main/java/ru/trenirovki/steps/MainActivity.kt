package ru.trenirovki.steps

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContract
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.text.NumberFormat
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.util.Locale

class MainActivity : ComponentActivity() {
    private val BG = Color.parseColor("#121314")
    private val CARD = Color.parseColor("#1D1F21")
    private val LINE = Color.parseColor("#2C2F33")
    private val FG = Color.parseColor("#F1F1EE")
    private val MUTE = Color.parseColor("#9A9EA4")
    private val ACC = Color.parseColor("#F5C400")
    private val ACC_INK = Color.parseColor("#141518")
    private val OK = Color.parseColor("#4FC488")

    private val permissions = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class)
    )
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val permissionLauncher: androidx.activity.result.ActivityResultLauncher<Set<String>> =
        registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
            if (granted.containsAll(permissions)) loadSteps()
            else statusText.text = "Без разрешения не прочитать шаги и активные калории. Нажмите «Разрешить» ещё раз."
        }

    private var client: HealthConnectClient? = null
    private var selected: LocalDate = LocalDate.now()
    private var currentSteps: Long? = null
    private var currentActive: Long? = null
    private var sourceIsSamsung = false
    private var firstResume = true

    private lateinit var stepsText: TextView
    private lateinit var activeText: TextView
    private lateinit var dateText: TextView
    private lateinit var statusText: TextView
    private lateinit var sourcesText: TextView
    private lateinit var todayBtn: Button
    private lateinit var yesterdayBtn: Button

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun rounded(color: Int, stroke: Int = 0): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(14).toFloat()
            setColor(color)
            if (stroke != 0) setStroke(dp(1), stroke)
        }

    private fun text(txt: String, size: Float, color: Int, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = txt
            textSize = size
            setTextColor(color)
            typeface = if (bold) Typeface.create(Typeface.DEFAULT, Typeface.BOLD) else Typeface.DEFAULT
            setLineSpacing(0f, 1.1f)
        }

    private fun button(txt: String, bg: Int, fg: Int, stroke: Int = 0): Button =
        Button(this).apply {
            text = txt
            isAllCaps = false
            textSize = 17f
            setTextColor(fg)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            background = rounded(bg, stroke)
            minHeight = 0
            minimumHeight = 0
            setPadding(dp(14), dp(12), dp(14), dp(12))
            stateListAnimator = null
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#141518")
        window.navigationBarColor = Color.parseColor("#141518")
        buildUi()
        selected = LocalDate.now()
        showDate()
        when (HealthConnectClient.getSdkStatus(this)) {
            HealthConnectClient.SDK_AVAILABLE -> {
                client = HealthConnectClient.getOrCreate(this)
                askOrLoad()
            }
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> {
                stepsText.text = "—"
                statusText.text = "Health Connect установлен, но его нужно обновить в Google Play."
            }
            else -> {
                stepsText.text = "—"
                statusText.text = "Health Connect не найден. На Android 14+ он встроен; на более старом Android установите приложение Health Connect из Google Play."
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (firstResume) { firstResume = false; return }
        val c = client ?: return
        scope.launch {
            try {
                if (c.permissionController.getGrantedPermissions().containsAll(permissions)) loadSteps()
            } catch (_: Exception) {}
        }
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(26), dp(20), dp(24))
            setBackgroundColor(BG)
        }

        root.addView(text("Шаги и калории из Samsung Health", 26f, FG, true))
        val sub = text("Через Health Connect. Чтение шагов и активных калорий.", 14f, MUTE)
        sub.setPadding(0, dp(4), 0, 0)
        root.addView(sub)

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(CARD, LINE)
            setPadding(dp(18), dp(18), dp(18), dp(18))
        }
        val cardParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        cardParams.topMargin = dp(20)
        root.addView(card, cardParams)

        dateText = text("Сегодня", 15f, MUTE)
        card.addView(dateText)
        stepsText = text("—", 60f, FG, true)
        stepsText.setPadding(0, dp(4), 0, 0)
        card.addView(stepsText)
        val unit = text("шагов", 16f, MUTE)
        card.addView(unit)
        activeText = text("Активные калории: —", 16f, FG)
        activeText.setPadding(0, dp(8), 0, 0)
        card.addView(activeText)
        statusText = text("Проверяю Health Connect…", 13f, MUTE)
        statusText.setPadding(0, dp(12), 0, 0)
        card.addView(statusText)
        sourcesText = text("", 12f, MUTE)
        sourcesText.setPadding(0, dp(8), 0, 0)
        card.addView(sourcesText)

        val days = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val daysParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        daysParams.topMargin = dp(14)
        todayBtn = button("Сегодня", CARD, MUTE, LINE)
        yesterdayBtn = button("Вчера", CARD, MUTE, LINE)
        todayBtn.setOnClickListener { selectDay(LocalDate.now()) }
        yesterdayBtn.setOnClickListener { selectDay(LocalDate.now().minusDays(1)) }
        days.addView(todayBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(5) })
        days.addView(yesterdayBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(5) })
        root.addView(days, daysParams)

        val openBtn = button("Открыть дневник →", ACC, ACC_INK)
        openBtn.setOnClickListener { openDiary() }
        root.addView(openBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(16) })

        val refreshBtn = button("Разрешить / обновить шаги", CARD, FG, LINE)
        refreshBtn.setOnClickListener { askOrLoad() }
        root.addView(refreshBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })

        val help = text(
            "После «Открыть дневник» шаги и активные калории подставятся в дневник. Проверьте и нажмите «Сохранить». Активные калории уже включают шаги и тренировки — шаги отдельно не прибавятся.\n\n" +
                "Если данных нет: Samsung Health → Настройки → Health Connect → разрешить передачу шагов и калорий, затем вернитесь и нажмите «Обновить».",
            13f, MUTE
        )
        help.setPadding(0, dp(18), 0, 0)
        root.addView(help)

        setContentView(ScrollView(this).apply { setBackgroundColor(BG); addView(root) })
    }

    private fun showDate() {
        val today = LocalDate.now()
        val prefix = if (selected == today) "Сегодня, " else if (selected == today.minusDays(1)) "Вчера, " else ""
        dateText.text = prefix + selected.format(DateTimeFormatter.ofPattern("dd.MM.yyyy"))
        val isToday = selected == today
        styleDayButton(todayBtn, isToday)
        styleDayButton(yesterdayBtn, !isToday)
    }

    private fun styleDayButton(b: Button, active: Boolean) {
        b.setTextColor(if (active) ACC_INK else MUTE)
        b.background = rounded(if (active) ACC else CARD, if (active) 0 else LINE)
    }

    private fun selectDay(d: LocalDate) {
        if (selected == d) return
        selected = d
        currentSteps = null
        currentActive = null
        sourceIsSamsung = false
        stepsText.text = "—"
        activeText.text = "Активные калории: —"
        sourcesText.text = ""
        showDate()
        askOrLoad()
    }

    private suspend fun readStepsByOrigin(c: HealthConnectClient, range: TimeRangeFilter): Map<String, Long> {
        val totals = HashMap<String, Long>()
        var token: String? = null
        do {
            val page = c.readRecords(
                ReadRecordsRequest(
                    recordType = StepsRecord::class,
                    timeRangeFilter = range,
                    pageToken = token
                )
            )
            for (record in page.records) {
                val pkg = record.metadata.dataOrigin.packageName
                totals[pkg] = (totals[pkg] ?: 0L) + record.count
            }
            token = page.pageToken
        } while (token != null)
        return totals
    }

    private suspend fun readActiveByOrigin(c: HealthConnectClient, range: TimeRangeFilter): Map<String, Double> {
        val totals = HashMap<String, Double>()
        var token: String? = null
        do {
            val page = c.readRecords(
                ReadRecordsRequest(
                    recordType = ActiveCaloriesBurnedRecord::class,
                    timeRangeFilter = range,
                    pageToken = token
                )
            )
            for (record in page.records) {
                val pkg = record.metadata.dataOrigin.packageName
                totals[pkg] = (totals[pkg] ?: 0.0) + record.energy.inKilocalories
            }
            token = page.pageToken
        } while (token != null)
        return totals
    }

    private fun isSamsungOrigin(pkg: String): Boolean {
        val p = pkg.lowercase()
        return p == "com.sec.android.app.shealth" || p.contains("samsung") || p.contains("shealth")
    }

    private fun sourceLabel(pkg: String): String = when {
        pkg == "com.sec.android.app.shealth" -> "Samsung Health"
        pkg == "android" || pkg.startsWith("com.android.healthconnect.phone") -> "Телефон (Health Connect)"
        else -> pkg
    }

    private fun askOrLoad() {
        val c = client ?: return
        scope.launch {
            try {
                if (c.permissionController.getGrantedPermissions().containsAll(permissions)) loadSteps()
                else {
                    statusText.text = "Нужно разрешить чтение шагов и активных калорий"
                    permissionLauncher.launch(permissions)
                }
            } catch (e: Exception) {
                statusText.text = "Не удалось проверить разрешение: " + (e.message ?: "ошибка")
            }
        }
    }

    private fun loadSteps() {
        val c = client ?: return
        val day = selected
        statusText.text = "Читаю шаги и калории…"
        scope.launch {
            try {
                if (!c.permissionController.getGrantedPermissions().containsAll(permissions)) {
                    statusText.text = "Нужно разрешение на чтение шагов и активных калорий"
                    return@launch
                }
                // Samsung Health пишет шаги одной записью на весь день (00:00–23:59).
                // Если конец интервала — полночь следующего дня, Health Connect считает итог неполным и занижает его.
                // Как в исправлении Home Assistant: конец — 23:59:59.999 этого же дня, LocalDateTime.
                val from = day.atStartOfDay()
                val to = day.atTime(LocalTime.MAX)
                val range = TimeRangeFilter.between(from, to)
                val totalSteps = c.aggregate(
                    AggregateRequest(
                        metrics = setOf(StepsRecord.COUNT_TOTAL),
                        timeRangeFilter = range
                    )
                )[StepsRecord.COUNT_TOTAL] ?: 0L
                val totalActive = c.aggregate(
                    AggregateRequest(
                        metrics = setOf(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL),
                        timeRangeFilter = range
                    )
                )[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories ?: 0.0

                // В Health Connect могут одновременно быть запись Samsung Health (часы)
                // и встроенный счётчик телефона. Поэтому для шагов и калорий отдельно
                // спрашиваем источник Samsung Health, а общий итог оставляем запасным вариантом.
                val origin = setOf(DataOrigin("com.sec.android.app.shealth"))
                val samsungSteps = try {
                    c.aggregate(
                        AggregateRequest(
                            metrics = setOf(StepsRecord.COUNT_TOTAL),
                            timeRangeFilter = range,
                            dataOriginFilter = origin
                        )
                    )[StepsRecord.COUNT_TOTAL] ?: 0L
                } catch (_: Exception) { 0L }
                val samsungActive = try {
                    c.aggregate(
                        AggregateRequest(
                            metrics = setOf(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL),
                            timeRangeFilter = range,
                            dataOriginFilter = origin
                        )
                    )[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories ?: 0.0
                } catch (_: Exception) { 0.0 }

                // Показываем, какие источники реально есть в Health Connect: иногда общий итог
                // принадлежит встроенному счётчику телефона, а не Samsung Health.
                var readError: String? = null
                val stepsByOrigin = try {
                    readStepsByOrigin(c, range)
                } catch (e: Exception) {
                    readError = e.message ?: "ошибка"
                    emptyMap()
                }
                val activeByOrigin = try {
                    readActiveByOrigin(c, range)
                } catch (e: Exception) {
                    readError = e.message ?: "ошибка"
                    emptyMap()
                }
                val recordSteps = stepsByOrigin.filterKeys(::isSamsungOrigin).values.sum()
                val recordActive = activeByOrigin.filterKeys(::isSamsungOrigin).values.sum()
                val chosenSteps = if (recordSteps > 0) recordSteps else samsungSteps
                val chosenActive = if (recordActive > 0) recordActive else samsungActive
                val samsungFound = chosenSteps > 0 || chosenActive > 0

                val steps = if (samsungFound) chosenSteps else totalSteps
                val activeCalories = if (samsungFound) chosenActive else totalActive
                currentSteps = steps
                currentActive = if (activeCalories > 0) Math.round(activeCalories).toLong() else null
                sourceIsSamsung = samsungFound
                val fmt = NumberFormat.getIntegerInstance(Locale("ru", "RU"))
                stepsText.text = fmt.format(steps)
                activeText.text = "Активные калории: " + fmt.format(Math.round(activeCalories)) + " ккал"

                val packages = (stepsByOrigin.keys + activeByOrigin.keys).toSet()
                val summary = packages.sortedByDescending { pkg ->
                    (stepsByOrigin[pkg] ?: 0L) + (activeByOrigin[pkg] ?: 0.0).toLong()
                }.map { pkg ->
                    val st = stepsByOrigin[pkg] ?: 0L
                    val ac = activeByOrigin[pkg] ?: 0.0
                    "${sourceLabel(pkg)} — ${fmt.format(st)} шагов, ${fmt.format(Math.round(ac))} ккал"
                }
                val srcText = if (summary.isEmpty()) {
                    "Источники Health Connect: записей нет"
                } else {
                    "Источники Health Connect:\n" + summary.joinToString("\n")
                }
                sourcesText.text = srcText + if (readError == null) "" else "\nОшибка чтения: $readError"

                val who = if (samsungFound) "Samsung Health" else "Health Connect — общий итог, НЕ Samsung"
                statusText.text = "$who · обновлено " + DateTimeFormatter.ofPattern("HH:mm").format(LocalTime.now())
            } catch (e: Exception) {
                currentSteps = null
                currentActive = null
                sourceIsSamsung = false
                activeText.text = "Активные калории: —"
                statusText.text = "Не получилось прочитать данные: " + (e.message ?: "ошибка")
            }
        }
    }

    private fun openDiary() {
        if (!sourceIsSamsung) {
            Toast.makeText(
                this,
                "Samsung Health пока не передал данные в Health Connect. В дневник ничего не отправлено.",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        val steps = currentSteps
        val active = currentActive
        if (steps == null && active == null) {
            Toast.makeText(this, "Сначала прочитайте шаги и калории", Toast.LENGTH_SHORT).show()
            return
        }
        var url = "https://tkachevvn2017.github.io/trenirovki/?date=$selected"
        if (steps != null) url += "&steps=$steps"
        if (active != null) url += "&activeKcal=$active"
        url += "#food"
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            Toast.makeText(this, "Не открылся браузер. Скопируйте число вручную.", Toast.LENGTH_LONG).show()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        scope.cancel()
    }
}
