"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { DailyProgress } from "@/components/daily-progress";
import { HabitList } from "@/components/habit-list";
import { ProgressView } from "@/components/progress-view";
import { createClient } from "@/lib/supabase/browser";
import type { Habit } from "@/lib/types";

function getLocalDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function subscribeToDate(callback: () => void) {
  const timer = window.setInterval(callback, 60_000);
  window.addEventListener("focus", callback);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", callback);
  };
}

const getServerDate = () => "";

type HabitRow = {
  id: string;
  name: string;
  color: string;
  created_at: string;
  archived: boolean;
};

function toHabit(row: HabitRow): Habit {
  return { id: row.id, name: row.name, color: row.color, createdAt: row.created_at };
}

export function TodayDashboard({ userId }: { userId: string }) {
  const router = useRouter();
  const today = useSyncExternalStore(subscribeToDate, getLocalDate, getServerDate);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [archivedHabits, setArchivedHabits] = useState<Habit[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#34d399");
  const [creating, setCreating] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [savingIds, setSavingIds] = useState<Set<string>>(() => new Set());
  const busy = creating || savingIds.size > 0;

  useEffect(() => {
    if (!today) return;
    let cancelled = false;
    const supabase = createClient();

    async function load() {
      setLoading(true);
      setLoadError("");
      const { data: habitRows, error: habitsError } = await supabase
        .from("habits")
        .select("id, name, color, created_at, archived")
        .eq("user_id", userId)
        .order("created_at", { ascending: true });
      if (cancelled) return;
      if (habitsError) {
        setLoadError(habitsError.message);
        setLoading(false);
        return;
      }

      const loadedHabits = (habitRows ?? []).filter((habit) => !habit.archived).map(toHabit);
      const loadedArchivedHabits = (habitRows ?? []).filter((habit) => habit.archived).map(toHabit);
      const ids = loadedHabits.map((habit) => habit.id);
      const { data: logs, error: logsError } = ids.length
        ? await supabase.from("habit_logs").select("habit_id, completed").eq("date", today).in("habit_id", ids)
        : { data: [], error: null };
      if (cancelled) return;
      if (logsError) {
        setLoadError(logsError.message);
        setLoading(false);
        return;
      }
      setHabits(loadedHabits);
      setArchivedHabits(loadedArchivedHabits);
      setCompletedIds(new Set((logs ?? []).filter((log) => log.completed).map((log) => log.habit_id)));
      setLoading(false);
    }

    void load();
    return () => { cancelled = true; };
  }, [today, userId, reload]);

  async function createHabit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || busy) return;
    setCreating(true);
    setError("");
    const { data, error: createError } = await createClient()
      .from("habits")
      .insert({ user_id: userId, name: trimmedName, color })
      .select("id, name, color, created_at, archived")
      .single();
    if (createError) setError(`Could not add habit: ${createError.message}`);
    else {
      setHabits((previous) => [...previous, toHabit(data)]);
      setName("");
    }
    setCreating(false);
  }

  async function toggleHabit(id: string) {
    if (busy) return;
    if (today !== getLocalDate()) {
      setError("The date has changed. Please wait for the dashboard to refresh.");
      return;
    }
    const completed = !completedIds.has(id);
    setSavingIds((previous) => new Set(previous).add(id));
    setError("");
    setCompletedIds((previous) => {
      const next = new Set(previous);
      if (completed) next.add(id);
      else next.delete(id);
      return next;
    });
    const { error: saveError } = await createClient()
      .from("habit_logs")
      .upsert({ habit_id: id, date: today, completed }, { onConflict: "habit_id,date" });
    if (saveError) {
      setError(`Could not save completion: ${saveError.message}`);
      if (today === getLocalDate()) {
        setCompletedIds((previous) => {
          const next = new Set(previous);
          if (completed) next.delete(id);
          else next.add(id);
          return next;
        });
      }
    }
    setSavingIds((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }

  async function updateHabit(id: string, changes: { name: string; color: string } | { archived: boolean }) {
    if (busy) return false;
    if ("name" in changes) {
      changes = { ...changes, name: changes.name.trim() };
      if (!changes.name) {
        setError("Habit name cannot be empty.");
        return false;
      }
    }
    setSavingIds((previous) => new Set(previous).add(id));
    setError("");
    const { data, error: updateError } = await createClient()
      .from("habits")
      .update(changes)
      .eq("id", id)
      .eq("user_id", userId)
      .select("id, name, color, created_at, archived")
      .single();
    if (updateError) setError(`Could not update habit: ${updateError.message}`);
    else if ("archived" in changes) {
      setLoading(true);
      setReload((value) => value + 1);
    } else {
      setHabits((previous) => previous.map((habit) => habit.id === id ? toHabit(data) : habit));
    }
    setSavingIds((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    return !updateError;
  }

  function archiveHabit(habit: Habit) {
    if (window.confirm(`Archive “${habit.name}”? Its completion history will be kept.`)) {
      void updateHabit(habit.id, { archived: true });
    }
  }

  async function signOut() {
    setSigningOut(true);
    setError("");
    const { error: signOutError } = await createClient().auth.signOut();
    if (signOutError) {
      setError(`Could not sign out: ${signOutError.message}`);
      setSigningOut(false);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  const formattedDate = today
    ? new Date(`${today}T12:00:00`).toLocaleDateString(undefined, {
        weekday: "long", month: "long", day: "numeric", year: "numeric",
      })
    : "Today";

  if (showProgress) {
    return <ProgressView userId={userId} today={today} onBack={() => { setLoading(true); setReload((value) => value + 1); setShowProgress(false); }} />;
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-8 sm:py-16">
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4 sm:mb-10">
        <div className="min-w-0">
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Habit tracker</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">Hello, today.</h1>
          <p className="mt-2 text-base text-stone-500">{formattedDate}</p>
        </div>
        <button type="button" onClick={signOut} disabled={signingOut} className="min-h-11 shrink-0 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50">
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </header>
      <div className="space-y-5">
        <button type="button" disabled={busy} onClick={() => setShowProgress(true)} className="min-h-11 rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-stone-50 disabled:opacity-50">View progress</button>
        {loading ? (
          <p role="status" aria-live="polite" className="rounded-xl border border-stone-200 bg-white px-4 py-5 text-sm text-stone-600">Loading your habits…</p>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl border border-red-200 bg-white p-6 text-sm text-red-700">
            <p>Could not load your habits: {loadError}</p>
            <button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 font-semibold underline">Try again</button>
          </div>
        ) : (
          <>
            <DailyProgress completed={completedIds.size} total={habits.length} />
            <HabitList habits={habits} completedIds={completedIds} onToggle={toggleHabit} onEdit={(id, name, color) => updateHabit(id, { name, color })} onArchive={archiveHabit} savingIds={savingIds} busy={busy} />
            {habits.length === 0 && <p className="rounded-xl border border-dashed border-stone-300 px-4 py-5 text-sm leading-6 text-stone-600">{archivedHabits.length ? "No active habits today. Add a habit or restore one from Archived habits." : "No habits yet. Add one below to get started."}</p>}
            <form onSubmit={createHabit} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
              <h2 className="text-lg font-semibold text-stone-900">Add a habit</h2>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="min-w-0 flex-1 text-sm font-medium text-stone-700">
                  Name
                  <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-stone-300 px-3 py-2 text-stone-900" />
                </label>
                <label className="text-sm font-medium text-stone-700">
                  Color
                  <input type="color" value={color} onChange={(event) => setColor(event.target.value)} className="mt-1 block h-11 w-12 cursor-pointer rounded border border-stone-300 bg-white p-1" />
                </label>
                <button type="submit" disabled={busy || !name.trim()} className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                  {creating ? "Adding…" : "Add habit"}
                </button>
              </div>
            </form>
            <section aria-labelledby="archived-heading" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="archived-heading" className="text-lg font-semibold text-stone-900">Archived habits</h2>
                <button type="button" aria-expanded={showArchived} aria-controls="archived-habits" onClick={() => setShowArchived((value) => !value)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800">
                  {showArchived ? "Hide archived" : "View archived"}
                </button>
              </div>
              <div id="archived-habits" hidden={!showArchived} className="mt-4">
                {archivedHabits.length === 0 ? <p className="text-sm text-stone-500">No archived habits.</p> : (
                  <ul className="divide-y divide-stone-100">
                    {archivedHabits.map((habit) => (
                      <li key={habit.id} className="flex items-center gap-3 py-3">
                        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: habit.color }} />
                        <span className="min-w-0 flex-1 break-words text-stone-800">{habit.name}</span>
                        <button type="button" disabled={busy} onClick={() => void updateHabit(habit.id, { archived: false })} aria-label={`Restore ${habit.name}`} aria-live="polite" aria-busy={savingIds.has(habit.id)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50">
                          {savingIds.has(habit.id) ? "Restoring…" : "Restore"}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          </>
        )}
        {error && <p role="alert" aria-live="assertive" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800">{error}</p>}
      </div>
      <p className="mt-6 text-center text-sm text-stone-500">Small steps, one day at a time.</p>
    </main>
  );
}
