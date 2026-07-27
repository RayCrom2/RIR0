import { supabase } from "./supabase";

function pad(n) { return String(n).padStart(2, "0"); }

/**
 * Walks backward from yesterday (relative to referenceDate), counting
 * consecutive days present as truthy keys in statusByDate. Stops at the
 * first gap. Today is intentionally excluded so a still-in-progress day
 * doesn't break the streak.
 */
export function computeStreakFromStatusMap(statusByDate, { referenceDate = new Date() } = {}) {
  let streak = 0;
  const cursor = new Date(referenceDate);
  cursor.setDate(cursor.getDate() - 1);
  while (true) {
    const key = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(cursor.getDate())}`;
    if (!statusByDate[key]) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Fetches the trailing window of daily_goal_status needed to compute the current streak. */
export async function fetchStreak(userId) {
  const since = new Date();
  since.setDate(since.getDate() - 35);
  const sinceStr = `${since.getFullYear()}-${pad(since.getMonth() + 1)}-${pad(since.getDate())}`;

  const { data } = await supabase
    .from("daily_goal_status")
    .select("date, met")
    .eq("user_id", userId)
    .gte("date", sinceStr);

  const statusByDate = {};
  for (const row of data || []) {
    statusByDate[row.date] = row.met;
  }
  return computeStreakFromStatusMap(statusByDate);
}
