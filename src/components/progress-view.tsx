"use client";

import { useEffect, useState } from "react";
import { MonthlyCalendar } from "@/components/monthly-calendar";
import { calculateGlobalStreaks, globalDayState, globalRate, habitDayState, habitRate, localDate } from "@/lib/analytics";
import type { AnalyticsHabit, ArchiveEvent, DayState } from "@/lib/analytics";
import { createClient } from "@/lib/supabase/browser";

type ProgressHabit = {
  id: string;
  name: string;
  created_at: string;
  archived: boolean;
};

function formatDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    year: "numeric", month: "short", day: "numeric",
  });
}

function rateLabel(rate: { completed: number; eligible: number }) {
  return rate.eligible ? `${Math.round(rate.completed / rate.eligible * 100)}%` : "—";
}

function streakLabel(value: number, lowerBound: boolean) {
  return value === 0 ? "0 days" : `${lowerBound ? "At least " : ""}${value} days`;
}

const dayStatusLabels: Record<DayState, string> = {
  complete: "Complete",
  incomplete: "Incomplete",
  "not-applicable": "No eligible habits",
  unknown: "Unknown eligibility",
  future: "Future",
};

export function ProgressView({ userId, today, onBack }: { userId: string; today: string; onBack: () => void }) {
  const [habits, setHabits] = useState<ProgressHabit[]>([]);
  const [timelines, setTimelines] = useState<AnalyticsHabit[]>([]);
  const [habitsLoading, setHabitsLoading] = useState(true);
  const [habitsError, setHabitsError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [reload, setReload] = useState(0);
  const [visibleHistory, setVisibleHistory] = useState(30);
  const habit = habits.find((item) => item.id === selectedId);
  const timeline = timelines.find((item) => item.id === habit?.id);
  const scopeName = habit ? `Habit: ${habit.name}${habit.archived ? " (archived)" : ""}` : "All habits";

  useEffect(() => {
    if (!today) return;
    let cancelled = false;
    const supabase = createClient();

    async function loadProgress() {
      setHabitsLoading(true);
      setHabitsError("");
      const rows: ProgressHabit[] = [];
      const archiveEvents = new Map<string, ArchiveEvent[]>();
      const completed = new Map<string, string[]>();
      let offset = 0;
      while (true) {
        const { data, error, count } = await supabase.from("habits")
          .select("id, name, created_at, archived", { count: "exact" })
          .eq("user_id", userId)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + 499);
        if (cancelled) return;
        if (error || count === null || (!data.length && offset < count)) {
          setHabitsError(error?.message ?? "Could not load all habits.");
          setHabitsLoading(false);
          return;
        }
        rows.push(...data);
        offset += data.length;
        if (offset >= count) break;
      }
      if (rows.length) {
        offset = 0;
        while (true) {
          const { data, error, count } = await supabase.from("habit_archive_events")
            .select("habit_id, occurred_at, archived", { count: "exact" })
            .order("habit_id", { ascending: true })
            .order("occurred_at", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + 499);
          if (cancelled) return;
          if (error || count === null || (!data.length && offset < count)) {
            setHabitsError(error?.code === "PGRST205" || error?.code === "42P01"
              ? "Archive history is unavailable. Apply the archive-events migration before using progress."
              : error?.message ?? "Could not load all archive history.");
            setHabitsLoading(false);
            return;
          }
          for (const event of data) {
            const events = archiveEvents.get(event.habit_id) ?? [];
            events.push({ date: localDate(new Date(event.occurred_at)), archived: event.archived });
            archiveEvents.set(event.habit_id, events);
          }
          offset += data.length;
          if (offset >= count) break;
        }
        offset = 0;
        while (true) {
          const { data, error, count } = await supabase.from("habit_logs")
            .select("habit_id, date", { count: "exact" })
            .eq("completed", true)
            .lte("date", today)
            .order("habit_id", { ascending: true })
            .order("date", { ascending: false })
            .range(offset, offset + 499);
          if (cancelled) return;
          if (error || count === null || (!data.length && offset < count)) {
            setHabitsError(error?.message ?? "Could not load all completion history.");
            setHabitsLoading(false);
            return;
          }
          for (const log of data) {
            const dates = completed.get(log.habit_id) ?? [];
            dates.push(log.date);
            completed.set(log.habit_id, dates);
          }
          offset += data.length;
          if (offset >= count) break;
        }
      }
      setHabits(rows);
      setTimelines(rows.map((row) => ({
        id: row.id,
        createdDate: localDate(new Date(row.created_at)),
        events: archiveEvents.get(row.id) ?? [],
        completedDates: completed.get(row.id) ?? [],
      })));
      setHabitsLoading(false);
    }

    void loadProgress();
    return () => { cancelled = true; };
  }, [today, userId, reload]);

  const completedDates = timeline?.completedDates ?? [];
  const streaks = today && timelines.length ? calculateGlobalStreaks(timelines, today) : null;
  const todayStatus = today ? globalDayState(timelines, today, today) : null;
  const rate7 = today ? (timeline ? habitRate(timeline, today, 7) : globalRate(timelines, today, 7)) : null;
  const rate30 = today ? (timeline ? habitRate(timeline, today, 30) : globalRate(timelines, today, 30)) : null;
  const calendarDayState = (date: string) => timeline
    ? habitDayState(timeline, date, today)
    : globalDayState(timelines, date, today);

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-8 sm:py-16">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4 sm:mb-10">
        <div className="min-w-0">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Habit tracker</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">Your progress</h1>
          <p className="mt-2 text-base text-stone-500">A look at your habits over time.</p>
        </div>
        <button type="button" onClick={onBack} className="min-h-11 shrink-0 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50">Back to today</button>
      </header>
      {habitsLoading ? <p role="status" aria-live="polite" className="rounded-xl border border-stone-200 bg-white px-4 py-5 text-sm text-stone-600">Loading your progress…</p> : habitsError ? (
        <div role="alert" className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
          <p>Could not load your progress: {habitsError}</p>
          <button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 min-h-11 rounded-lg px-3 font-semibold underline">Try again</button>
        </div>
      ) : !habits.length || !streaks || !rate7 || !rate30 ? <p className="rounded-xl border border-dashed border-stone-300 px-4 py-5 text-sm leading-6 text-stone-600">No habits to show yet. Add a habit from Today to see your progress.</p> : (
        <div className="space-y-5">
          <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
            <label htmlFor="progress-habit" className="text-sm font-medium text-stone-700">Progress scope</label>
            <select id="progress-habit" value={habit?.id ?? ""} onChange={(event) => { setSelectedId(event.target.value); setVisibleHistory(30); }} className="mt-1 block min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-stone-900">
              <option value="">All habits</option>
              {habits.map((item) => <option key={item.id} value={item.id}>{item.name}{item.archived ? " (archived)" : ""}</option>)}
            </select>
          </section>
          <section aria-labelledby="streak-heading" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
            <h2 id="streak-heading" className="text-lg font-semibold text-stone-900">All-habits consistency</h2>
            {todayStatus && <p className="mt-2 text-sm text-stone-700">All habits today: <span className="font-semibold">{dayStatusLabels[todayStatus]}</span></p>}
            <dl className="mt-5 grid grid-cols-1 gap-5 min-[375px]:grid-cols-2">
              <div><dt className="text-sm text-stone-500">Current streak</dt><dd className="mt-1 text-xl font-semibold text-stone-900">{streakLabel(streaks.currentStreak, streaks.currentLowerBound)}</dd></div>
              <div><dt className="text-sm text-stone-500">Longest streak</dt><dd className="mt-1 text-xl font-semibold text-stone-900">{streakLabel(streaks.longestStreak, streaks.longestLowerBound)}</dd></div>
            </dl>
            <p className="mt-5 text-sm text-stone-500">Today can still be completed; days with no eligible habits break the streak.</p>
          </section>
          <section aria-labelledby="analytics-heading" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
            <h2 id="analytics-heading" className="break-words text-lg font-semibold text-stone-900">{scopeName} completion</h2>
            <dl className="mt-5 grid grid-cols-1 gap-5 min-[375px]:grid-cols-2">
              <div><dt className="text-sm text-stone-500">Last 7 days</dt><dd className="mt-1 text-xl font-semibold text-stone-900">{rateLabel(rate7)}</dd><p className="text-xs text-stone-500">{rate7.completed} / {rate7.eligible} known eligible days{rate7.unknown > 0 ? ` · ${rate7.unknown} unknown` : ""}</p></div>
              <div><dt className="text-sm text-stone-500">Last 30 days</dt><dd className="mt-1 text-xl font-semibold text-stone-900">{rateLabel(rate30)}</dd><p className="text-xs text-stone-500">{rate30.completed} / {rate30.eligible} known eligible days{rate30.unknown > 0 ? ` · ${rate30.unknown} unknown` : ""}</p></div>
            </dl>
            <p className="mt-5 text-sm leading-6 text-stone-500">Rates include today and count known eligible dates only. Each habit is eligible from creation and while active; all-habits days require every eligible habit to be complete. Dates with no eligible habits or unknown outcomes are excluded. Archive history before tracking began is unknown and may make streaks underestimates.</p>
          </section>
          <MonthlyCalendar scopeName={scopeName} dayState={calendarDayState} today={today} />
          {habit && timeline ? <section aria-labelledby="history-heading" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
                <h2 id="history-heading" className="break-words text-lg font-semibold text-stone-900">{scopeName} completion history</h2>
                <p className="mt-1 text-sm text-stone-500">Completed days, newest first.</p>
                {completedDates.length === 0 ? <p className="mt-4 text-sm text-stone-500">No completed days yet.</p> : (
                  <>
                    <ul className="mt-4 divide-y divide-stone-100">
                      {completedDates.slice(0, visibleHistory).map((date) => <li key={date} className="py-2 text-sm text-stone-700">{formatDate(date)}</li>)}
                    </ul>
                    {visibleHistory < completedDates.length && <button type="button" onClick={() => setVisibleHistory((value) => value + 30)} className="mt-4 text-sm font-semibold text-emerald-700 hover:text-emerald-800">Show more</button>}
                  </>
                )}
          </section> : <p className="text-sm text-stone-500">Select a habit to see its completion history.</p>}
        </div>
      )}
    </main>
  );
}
