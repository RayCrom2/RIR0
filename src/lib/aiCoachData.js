import { supabase } from "./supabase";

function dateStr(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function fetchLoggedDaySummaries(userId) {
  const since = dateStr(-14);
  const today = dateStr(0);
  const { data } = await supabase
    .from("nutrition_logs")
    .select("logged_at, calories")
    .eq("user_id", userId)
    .eq("is_planned", false)
    .gte("logged_at", since)
    .lt("logged_at", today)
    .order("logged_at");

  if (!data) return [];

  const byDay = {};
  for (const row of data) {
    const day = row.logged_at.slice(0, 10);
    if (!byDay[day]) byDay[day] = { date: day, totalCalories: 0, entries: 0 };
    byDay[day].totalCalories += row.calories || 0;
    byDay[day].entries += 1;
  }
  return Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date));
}

export async function gatherCoachData(userId, goals, excludedDates = []) {
  const since = dateStr(-14);
  const weightSince = dateStr(-21);
  const today = dateStr(0);
  const excludedSet = new Set(excludedDates);

  const [weightResult, nutritionResult, statusResult, goalsResult, infoResult] = await Promise.all([
    supabase
      .from("weight_logs")
      .select("date, weight_kg")
      .eq("user_id", userId)
      .gte("date", weightSince)
      .order("date", { ascending: true }),
    supabase
      .from("nutrition_logs")
      .select("logged_at, calories, protein, carbs, fat, fiber, sugar")
      .eq("user_id", userId)
      .eq("is_planned", false)
      .gte("logged_at", since)
      .lt("logged_at", today)
      .order("logged_at"),
    supabase
      .from("daily_goal_status")
      .select("date, met")
      .eq("user_id", userId)
      .gte("date", since)
      .lt("date", today),
    supabase
      .from("user_goals")
      .select("goal_number, is_active, start_date, end_date, starting_weight_kg, target_weight_kg")
      .eq("user_id", userId)
      .order("goal_number"),
    supabase
      .from("user_info")
      .select("date_of_birth, gender, height_cm")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);

  const weightLogs = weightResult.data || [];
  const nutritionLogs = (nutritionResult.data || []).filter(
    (r) => !excludedSet.has(r.logged_at.slice(0, 10))
  );
  const statusRows = statusResult.data || [];

  // Weight: convert to user's preferred unit
  const weightUnit = goals?.preferred_weight_unit === "lbs" ? "lbs" : "kg";
  const toUnit = (kg) => kg == null ? null : weightUnit === "lbs"
    ? Math.round(kg * 2.20462 * 10) / 10
    : Math.round(kg * 10) / 10;

  const firstWeight = toUnit(weightLogs[0]?.weight_kg ?? null);
  const lastWeight = toUnit(weightLogs.at(-1)?.weight_kg ?? null);
  const firstDate = weightLogs[0] ? new Date(weightLogs[0].date) : null;
  const midWeight = (() => {
    if (!firstDate || weightLogs.length < 2) return null;
    let best = null, bestDiff = Infinity;
    for (const w of weightLogs) {
      const diff = Math.abs((new Date(w.date) - firstDate) / 86400000 - 7);
      if (diff < bestDiff) { bestDiff = diff; best = w.weight_kg; }
    }
    return toUnit(best);
  })();
  const deltaKg = (weightLogs.at(-1)?.weight_kg ?? 0) - (weightLogs[0]?.weight_kg ?? 0);
  const deltaDisplay = Math.abs(toUnit(deltaKg) ?? 0);
  const trendDirection = deltaDisplay < (weightUnit === "lbs" ? 0.5 : 0.2)
    ? "stable"
    : deltaKg < 0
    ? `down ${deltaDisplay.toFixed(1)} ${weightUnit}`
    : `up ${deltaDisplay.toFixed(1)} ${weightUnit}`;

  // Nutrition: aggregate by day, average over included days
  const byDay = {};
  for (const row of nutritionLogs) {
    const day = row.logged_at.slice(0, 10);
    if (!byDay[day]) byDay[day] = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0 };
    byDay[day].calories += row.calories || 0;
    byDay[day].protein += row.protein || 0;
    byDay[day].carbs += row.carbs || 0;
    byDay[day].fat += row.fat || 0;
    byDay[day].fiber += row.fiber || 0;
    byDay[day].sugar += row.sugar || 0;
  }
  const days = Object.values(byDay);
  const includedDays = days.length;
  const avg = (key) =>
    includedDays > 0
      ? Math.round(days.reduce((s, d) => s + d[key], 0) / includedDays)
      : 0;

  // Goal adherence
  const includedStatus = statusRows.filter((r) => !excludedSet.has(r.date));
  const metDays = includedStatus.filter((r) => r.met).length;
  const adherencePct = includedStatus.length > 0
    ? Math.round((metDays / includedStatus.length) * 100)
    : 0;

  // Goals: the active row in user_goals is authoritative; the fields on
  // `goals` (from user_info) are a legacy fallback for users without one.
  const goalRows = goalsResult.data || [];
  const activeGoalRow = goalRows.find((g) => g.is_active) ?? null;
  const currentGoal = activeGoalRow
    ? {
        startDate: activeGoalRow.start_date,
        startingWeight: toUnit(activeGoalRow.starting_weight_kg),
        targetWeight: toUnit(activeGoalRow.target_weight_kg),
      }
    : null;
  const previousGoals = goalRows
    .filter((g) => !g.is_active)
    .map((g) => ({
      goalNumber: g.goal_number,
      startDate: g.start_date,
      endDate: g.end_date,
      startingWeight: toUnit(g.starting_weight_kg),
      targetWeight: toUnit(g.target_weight_kg),
    }));

  // Demographics live in user_info; the goals object only has them when the
  // coach is opened from the Profile page, so fill the gaps from the fetch.
  const info = infoResult.data ?? {};
  const dob = info.date_of_birth ?? goals?.date_of_birth ?? null;
  const age = dob
    ? Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)
    : goals?.age || null;

  // Convert weight goal fields to display unit
  const goalsForAgent = {
    ...goals,
    age,
    gender: info.gender ?? goals?.gender ?? null,
    height_cm: info.height_cm ?? goals?.height_cm ?? null,
    weight_kg: toUnit(goals?.weight_kg),
    starting_weight_kg: currentGoal?.startingWeight ?? toUnit(goals?.starting_weight_kg),
    target_weight_kg: currentGoal?.targetWeight ?? toUnit(goals?.target_weight_kg),
  };

  return {
    weightLogs,
    firstWeight,
    midWeight,
    lastWeight,
    trendDirection,
    weightUnit,
    avgCalories: avg("calories"),
    avgProtein: avg("protein"),
    avgCarbs: avg("carbs"),
    avgFat: avg("fat"),
    includedDays,
    adherencePct,
    goals: goalsForAgent,
    currentGoal,
    previousGoals,
  };
}

export async function checkCoachStatus(userId, goals) {
  const since = dateStr(-14);
  const { data } = await supabase
    .from("weight_logs")
    .select("date, weight_kg")
    .eq("user_id", userId)
    .order("date", { ascending: true });

  const logs = data || [];
  const eligible = logs.filter((l) => l.date >= since).length >= 3;
  if (!eligible) return { eligible: false, onTrack: null };

  const latestKg = logs.at(-1)?.weight_kg ?? null;
  const startKg = Number(goals?.starting_weight_kg) || logs[0]?.weight_kg || null;
  if (latestKg == null || startKg == null) return { eligible: true, onTrack: null };

  const fitnessGoals = goals?.body_composition_goals ?? [];
  const isLoss = fitnessGoals.some((g) => ["lose_weight", "lose_fat"].includes(g));
  const isGain = fitnessGoals.some((g) => ["gain_muscle", "gain_weight"].includes(g));
  const moved = startKg - latestKg;

  let onTrack;
  if (isLoss) {
    onTrack = moved > 0.05;
  } else if (isGain) {
    onTrack = moved < -0.05;
  } else {
    const targetKg = Number(goals?.target_weight_kg) || startKg;
    onTrack = Math.abs(latestKg - targetKg) <= 1;
  }

  return { eligible: true, onTrack };
}
