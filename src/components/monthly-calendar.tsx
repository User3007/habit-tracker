"use client";

import { useState } from "react";
import { monthDays, monthLeadingDays } from "@/lib/analytics";
import type { DayState } from "@/lib/analytics";

const labels: Record<DayState, string> = {
  complete: "Complete",
  incomplete: "Incomplete",
  future: "Future",
  "not-applicable": "Not applicable",
  unknown: "Unknown",
};

const styles: Record<DayState, string> = {
  complete: "bg-emerald-100 text-emerald-900",
  incomplete: "bg-stone-200 text-stone-800",
  future: "border border-dashed border-stone-300 text-stone-500",
  "not-applicable": "bg-stone-50 text-stone-500",
  unknown: "bg-amber-100 text-amber-900",
};

const symbols: Record<DayState, string> = {
  complete: "✓",
  incomplete: "×",
  future: "·",
  "not-applicable": "—",
  unknown: "?",
};

function moveMonth(month: string, offset: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  const index = year * 12 + monthNumber - 1 + offset;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String(index % 12 + 1).padStart(2, "0")}`;
}

export function MonthlyCalendar({ today, scopeName, dayState }: { today: string; scopeName: string; dayState: (date: string) => DayState }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const days = monthDays(month);
  const leadingDays = monthLeadingDays(month);
  const heading = new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <section aria-labelledby="calendar-heading" className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-8">
      <h2 id="calendar-heading" className="break-words text-lg font-semibold text-stone-900">{scopeName} calendar</h2>
      <div className="mt-4 flex items-center justify-between gap-2">
        <button type="button" disabled={month <= "0001-01"} onClick={() => setMonth((value) => moveMonth(value, -1))} aria-label="Previous month" className="min-h-11 min-w-11 rounded-lg border border-stone-200 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50">‹</button>
        <h3 aria-live="polite" className="text-center font-semibold text-stone-900">{heading}</h3>
        <button type="button" disabled={month >= "9999-12"} onClick={() => setMonth((value) => moveMonth(value, 1))} aria-label="Next month" className="min-h-11 min-w-11 rounded-lg border border-stone-200 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50">›</button>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-stone-500">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((weekday) => <span key={weekday}>{weekday}</span>)}
      </div>
      <ol aria-label={`${heading} ${scopeName} calendar`} className="mt-2 grid grid-cols-7 gap-1">
        {Array.from({ length: leadingDays }, (_, index) => <li key={`pad-${index}`} aria-hidden="true" />)}
        {days.map(({ date, day }) => {
          const state = dayState(date);
          return (
            <li key={date} title={`${date}: ${labels[state]}`} className={`flex min-h-10 min-w-0 flex-col items-center justify-center rounded-md text-sm ${styles[state]}`}>
              <span aria-hidden="true">{day}</span>
              <span aria-hidden="true" className="text-xs leading-none">{symbols[state]}</span>
              <span className="sr-only">{new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })}, {date}: {labels[state]}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-4 text-xs leading-5 text-stone-600">✓ Complete · × Incomplete · · Future · — Not applicable · ? Unknown history</p>
    </section>
  );
}
