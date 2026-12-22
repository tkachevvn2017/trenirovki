# Шаги — Тренировки (Android-помощник)

Маленькое приложение для Android: читает из Health Connect шаги и активные калории за день (их передаёт Samsung Health) и открывает дневник «Тренировки» со ссылкой, куда подставлены числа. Сохраняет их пользователь.

- `../trenirovki-steps.apk` — готовая debug-сборка версии 1.5.
- Пакет: `ru.trenirovki.steps`.
- Разрешения: `android.permission.health.READ_STEPS` и `READ_ACTIVE_CALORIES_BURNED`. Только чтение.
- Кнопка «Открыть дневник» открывает `https://tkachevvn2017.github.io/trenirovki/?date=YYYY-MM-DD&steps=N&activeKcal=N#food`; страница подставляет значения в форму, пользователь нажимает «Сохранить».
- Если Health Connect недоступен, приложение показывает подсказку. На Android 14+ Health Connect встроен; на более старых Android — из Google Play.
- Samsung Health → Настройки → Health Connect → разрешить передачу шагов и активных калорий.

## Что менялось

- 1.1: при возврате в приложение шаги перечитываются из Health Connect; в статусе показывается время последнего обновления.
- 1.2: конец интервала — 23:59:59.999 текущего дня. Samsung Health пишет шаги одной записью на весь день; запрос до полуночи следующего дня занижал итог.
- 1.3: шаги читаются отдельным агрегатом по источнику Samsung Health (`com.sec.android.app.shealth`). Общий итог Health Connect мог брать встроенный счётчик телефона вместо Samsung Health.
- 1.4: кроме шагов читаются активные калории (`READ_ACTIVE_CALORIES_BURNED`, `ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL`) и передаются параметром `activeKcal`. В дневнике активные калории заменяют оценку по шагам и уже включают тренировки.
- 1.5: записи читаются по источникам; на экране видно, сколько шагов и калорий дал каждый источник. Для дневника берётся только Samsung Health (пакет `com.sec.android.app.shealth` или название с `samsung`/`shealth`); если его нет — общий итог Health Connect не подставляется и дневник не открывается.

## Сборка

Нужны JDK 17, Android SDK и Gradle. Задайте `JAVA_HOME` и `ANDROID_HOME` для вашей машины, затем из этой папки:

```sh
export GRADLE_USER_HOME="$PWD/.gradle"
export ANDROID_USER_HOME="$PWD/.android"
gradle --no-daemon assembleDebug
cp app/build/outputs/apk/debug/app-debug.apk ../trenirovki-steps.apk
```

В `.gitignore` корня уже исключены `build/`, `.gradle/`, `.android/` и `local.properties`; не коммитить локальные пути и ключи подписи. В публичном пакете APK — debug-сборка, не для магазина.
