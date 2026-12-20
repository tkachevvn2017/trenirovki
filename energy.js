/* Расчёт основного обмена и дневного баланса по шагам.
   Чистые функции: без DOM, без сети. Тот же код потом можно использовать в нативном приложении. */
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

  // Очень грубая оценка активных калорий по шагам: 0,0005 ккал на шаг на кг веса.
  function fromSteps(steps, weightKg) {
    if (!hasNum(steps) || !hasNum(weightKg) || Number(steps) < 0 || Number(weightKg) <= 0) return null;
    return Math.round(Number(steps) * Number(weightKg) * 0.0005);
  }

  /* Возвращает:
     bmr — основной обмен, ккал;
     steps — шаги за день (число или null);
     activeKcal — активные калории Health Connect за день (число или null);
     activeSrc — откуда взята добавка: "active" (Health Connect) или "steps" (оценка по шагам);
     active — активные калории сверх основного обмена;
     tef — примерная доля на переваривание еды (10% съеденного);
     expenditure — суточный расход, ккал (null, если нет ни шагов, ни активных калорий);
     intake — съедено;
     deficit — расход минус съеденное: плюс = дефицит, минус = профицит. */
  function calc({ profile, weightKg, activity, intakeKcal } = {}) {
    const intake = hasNum(intakeKcal) ? Math.max(0, Number(intakeKcal)) : 0;
    const bmr = bmrMifflin(profile, weightKg);
    const steps = activity && hasNum(activity.steps) ? Number(activity.steps) : null;
    const activeKcal = activity && hasNum(activity.activeKcal) ? Math.max(0, Number(activity.activeKcal)) : null;
    let expenditure = null, active = null, tef = null, activeSrc = null;
    if (bmr !== null && activeKcal !== null) {
      // Активные калории Health Connect уже включают шаги, тренировки и другую активность.
      active = Math.round(activeKcal);
      activeSrc = 'active';
      tef = Math.round(intake * 0.10);
      expenditure = bmr + active + tef;
    } else if (bmr !== null && steps !== null) {
      active = fromSteps(steps, weightKg) || 0;
      activeSrc = 'steps';
      tef = Math.round(intake * 0.10);
      expenditure = bmr + active + tef;
    }
    return { bmr, steps, activeKcal, activeSrc, expenditure, active, tef, intake, deficit: expenditure === null ? null : Math.round(expenditure - intake) };
  }

  return { bmrMifflin, fromSteps, calc, hasNum };
});
