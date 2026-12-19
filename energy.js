/* Расчёт основного обмена и дневного баланса. Чистые функции: без DOM, без сети.
   Тот же код потом можно использовать в нативном приложении. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TrenEnergy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const hasNum = v => v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));

  // Миффлин — Сан Жеор (1990): мужчины +5, женщины −161.
  function bmrMifflin(profile, weightKg) {
    if (!profile || !hasNum(profile.age) || !hasNum(profile.heightCm) || !hasNum(weightKg)) return null;
    const age = Number(profile.age), h = Number(profile.heightCm), w = Number(weightKg);
    if (age <= 0 || h <= 0 || w <= 0) return null;
    if (profile.sex !== 'm' && profile.sex !== 'f') return null;
    return Math.round(10 * w + 6.25 * h - 5 * age + (profile.sex === 'm' ? 5 : -161));
  }

  // Очень грубая оценка активных калорий по шагам (0,0005 ккал на шаг на кг веса).
  function fromSteps(steps, weightKg) {
    if (!hasNum(steps) || !hasNum(weightKg) || Number(steps) <= 0 || Number(weightKg) <= 0) return null;
    return Math.round(Number(steps) * Number(weightKg) * 0.0005);
  }

  /* Возвращает:
     bmr — основной обмен, ккал;
     expenditure — суточный расход, ккал (null, если данных активности нет);
     method — 'total' (итог Samsung Health), 'active' (активные калории) или 'steps';
     active — активные калории (факт или оценка по шагам);
     tef — примерная доля на переваривание еды (10% съеденного);
     intake — съедено;
     deficit — расход минус съеденное: плюс = дефицит, минус = профицит. */
  function calc({ profile, weightKg, activity, intakeKcal } = {}) {
    const intake = hasNum(intakeKcal) ? Math.max(0, Number(intakeKcal)) : 0;
    const bmr = bmrMifflin(profile, weightKg);
    const a = activity && typeof activity === 'object' ? activity : {};
    let expenditure = null, method = null, active = null, tef = null;
    if (hasNum(a.totalKcal) && Number(a.totalKcal) > 0) {
      // Итог «Калории» Samsung Health уже включает основной обмен — ничего не прибавляем.
      expenditure = Math.round(Number(a.totalKcal));
      method = 'total';
    } else if (bmr !== null && hasNum(a.activeKcal) && Number(a.activeKcal) >= 0) {
      active = Math.round(Number(a.activeKcal));
      tef = Math.round(intake * 0.10);
      expenditure = bmr + active + tef;
      method = 'active';
    } else if (bmr !== null && hasNum(a.steps) && Number(a.steps) > 0) {
      active = fromSteps(a.steps, weightKg);
      tef = Math.round(intake * 0.10);
      expenditure = bmr + active + tef;
      method = 'steps';
    }
    return { bmr, expenditure, method, active, tef, intake, deficit: expenditure === null ? null : Math.round(expenditure - intake) };
  }

  return { bmrMifflin, fromSteps, calc, hasNum };
});
