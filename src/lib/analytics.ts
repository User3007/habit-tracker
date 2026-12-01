export type ArchiveEvent = { date: string; archived: boolean };
export type AnalyticsHabit = {
  id: string;
  createdDate: string;
  events: ArchiveEvent[];
  completedDates: string[];
};
export type DayState = "complete" | "incomplete" | "not-applicable" | "unknown" | "future";

const DAY_MS = 24 * 60 * 60 * 1000;

function dateNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;
}

function dateString(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function localDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

type PreparedHabit = { habit: AnalyticsHabit; completed: Set<string> };

function preparedDayState({ habit, completed }: PreparedHabit, date: string, today: string): DayState {
  if (date > today) return "future";
  if (date < habit.createdDate) return "not-applicable";

  // Find the last event on or before the date, including the last event on that date.
  let low = 0;
  let high = habit.events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (habit.events[middle].date <= date) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return "unknown";
  if (habit.events[low - 1].archived) return "not-applicable";
  return completed.has(date) ? "complete" : "incomplete";
}

function prepare(habit: AnalyticsHabit): PreparedHabit {
  return { habit, completed: new Set(habit.completedDates) };
}

export function habitDayState(habit: AnalyticsHabit, date: string, today: string): DayState {
  return preparedDayState(prepare(habit), date, today);
}

function preparedGlobalDayState(habits: PreparedHabit[], date: string, today: string): DayState {
  if (date > today) return "future";
  let hasComplete = false;
  let hasUnknown = false;
  for (const habit of habits) {
    const state = preparedDayState(habit, date, today);
    if (state === "incomplete") return "incomplete";
    if (state === "unknown") hasUnknown = true;
    if (state === "complete") hasComplete = true;
  }
  if (hasUnknown) return "unknown";
  return hasComplete ? "complete" : "not-applicable";
}

export function globalDayState(habits: AnalyticsHabit[], date: string, today: string): DayState {
  return preparedGlobalDayState(habits.map(prepare), date, today);
}

export function calculateGlobalStreaks(habits: AnalyticsHabit[], today: string): {
  currentStreak: number;
  currentLowerBound: boolean;
  longestStreak: number;
  longestLowerBound: boolean;
} {
  const prepared = habits.map(prepare);
  const end = dateNumber(today);
  const start = habits.reduce((earliest, habit) => Math.min(earliest, dateNumber(habit.createdDate)), end + 1);
  let longestStreak = 0;
  let longestLowerBound = false;
  let run = 0;
  let previousRun = 0;
  let todayState: DayState = "not-applicable";
  for (let day = start; day <= end; day++) {
    const state = preparedGlobalDayState(prepared, dateString(day), today);
    if (day === end) {
      todayState = state;
      previousRun = run;
    }
    if (state === "unknown") longestLowerBound = true;
    run = state === "complete" ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }

  const todayHasKnownEligible = todayState === "unknown" && prepared.some(
    (habit) => preparedDayState(habit, today, today) === "complete",
  );
  const currentStreak = todayState === "complete" ? run :
    todayState === "incomplete" || todayHasKnownEligible ? previousRun : 0;
  let currentLowerBound = todayState === "unknown";
  if (todayState !== "not-applicable") {
    const previousDay = end - currentStreak - (todayState === "complete" ? 0 : 1);
    if (previousDay >= start && preparedGlobalDayState(prepared, dateString(previousDay), today) === "unknown") {
      currentLowerBound = true;
    }
  }
  return { currentStreak, currentLowerBound, longestStreak, longestLowerBound };
}

export function habitRate(habit: AnalyticsHabit, today: string, days: number): {
  completed: number; eligible: number; unknown: number;
} {
  const prepared = prepare(habit);
  const end = dateNumber(today);
  const start = Math.max(dateNumber(habit.createdDate), end - days + 1);
  let completed = 0;
  let eligible = 0;
  let unknown = 0;
  for (let day = start; day <= end; day++) {
    const state = preparedDayState(prepared, dateString(day), today);
    if (state === "unknown") unknown++;
    if (state === "complete" || state === "incomplete") eligible++;
    if (state === "complete") completed++;
  }
  return { completed, eligible, unknown };
}

export function globalRate(habits: AnalyticsHabit[], today: string, days: number): {
  completed: number; eligible: number; unknown: number;
} {
  const prepared = habits.map(prepare);
  const end = dateNumber(today);
  let completed = 0;
  let eligible = 0;
  let unknown = 0;
  for (let day = end - days + 1; day <= end; day++) {
    const state = preparedGlobalDayState(prepared, dateString(day), today);
    if (state === "unknown") unknown++;
    if (state === "complete" || state === "incomplete") eligible++;
    if (state === "complete") completed++;
  }
  return { completed, eligible, unknown };
}

export function monthDays(month: string): { date: string; day: number }[] {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const length = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
  return Array.from({ length }, (_, index) => {
    const day = index + 1;
    return { date: `${month}-${String(day).padStart(2, "0")}`, day };
  });
}

export function monthLeadingDays(month: string): number {
  return (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
}
