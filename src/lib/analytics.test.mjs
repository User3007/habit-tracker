import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Transpile in memory so the tests also run on the project's Node 20 minimum.
const source = readFileSync(new URL("./analytics.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});
const moduleExports = {};
new Function("exports", outputText)(moduleExports);
const {
  localDate, habitDayState, globalDayState,
  calculateGlobalStreaks, globalRate, habitRate, monthDays, monthLeadingDays,
} = moduleExports;

const calendarSource = readFileSync(new URL("../components/monthly-calendar.tsx", import.meta.url), "utf8");
const calendarCode = ts.transpileModule(calendarSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const calendarExports = {};
const require = createRequire(import.meta.url);
new Function("exports", "require", calendarCode)(calendarExports, (name) => name === "@/lib/analytics" ? moduleExports : require(name));
const { MonthlyCalendar } = calendarExports;

test("localDate uses local calendar components instead of UTC", () => {
  const previousTZ = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.equal(localDate(new Date("2024-01-01T02:30:00Z")), "2023-12-31");
    assert.equal(localDate(new Date("2024-07-05T16:00:00Z")), "2024-07-05");
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});

const makeHabit = (id, createdDate, events, completedDates) => ({ id, createdDate, events, completedDates });
const event = (date, archived = false) => ({ date, archived });

test("habit states respect creation, unknown history, final same-day event and future", () => {
  const habit = makeHabit("a", "2024-01-02", [
    event("2024-01-04"), event("2024-01-05", true), event("2024-01-05"),
    event("2024-01-06"), event("2024-01-06", true), event("2024-01-08"),
  ], ["2024-01-01", "2024-01-03", "2024-01-05", "2024-01-06", "2024-01-08"]);
  const today = "2024-01-08";
  assert.deepEqual([
    "2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-06", "2024-01-07", "2024-01-08", "2024-01-09",
  ].map((date) => habitDayState(habit, date, today)), [
    "not-applicable", "unknown", "unknown", "incomplete", "complete", "not-applicable", "not-applicable", "complete", "future",
  ]);
  assert.equal(habitDayState(makeHabit("b", "2024-01-01", [], ["2024-01-02"]), "2024-01-02", today), "unknown");
  assert.equal(globalDayState([], "2024-01-09", today), "future");
});

test("global streak requires every eligible habit, and a newly created habit joins immediately", () => {
  const a = makeHabit("a", "2024-01-01", [event("2024-01-01")], ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"]);
  const b = makeHabit("b", "2024-01-03", [event("2024-01-03")], ["2024-01-04"]);
  assert.deepEqual(["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"].map(
    (date) => globalDayState([a, b], date, "2024-01-05"),
  ), ["complete", "complete", "incomplete", "complete"]);
  assert.deepEqual(calculateGlobalStreaks([a, b], "2024-01-05"), {
    currentStreak: 1, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
  assert.deepEqual(calculateGlobalStreaks([a, b], "2024-01-06"), {
    currentStreak: 0, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
});

test("archive and restore break streaks on days with no eligible habits, including today", () => {
  const a = makeHabit("a", "2024-01-01", [event("2024-01-01"), event("2024-01-03", true), event("2024-01-05")],
    ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"]);
  assert.equal(globalDayState([a], "2024-01-03", "2024-01-05"), "not-applicable");
  assert.deepEqual(calculateGlobalStreaks([a], "2024-01-05"), {
    currentStreak: 1, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
  assert.deepEqual(calculateGlobalStreaks([a], "2024-01-04"), {
    currentStreak: 0, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
  assert.deepEqual(calculateGlobalStreaks([], "2024-01-05"), {
    currentStreak: 0, currentLowerBound: false, longestStreak: 0, longestLowerBound: false,
  });
});

test("an archived habit does not break another habit's streak until restored", () => {
  const a = makeHabit("a", "2024-01-01", [event("2024-01-01")], ["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-04"]);
  const b = makeHabit("b", "2024-01-01", [event("2024-01-01"), event("2024-01-02", true), event("2024-01-04")], ["2024-01-01"]);
  assert.deepEqual(["2024-01-02", "2024-01-03", "2024-01-04"].map((date) => globalDayState([a, b], date, "2024-01-05")), ["complete", "complete", "incomplete"]);
  assert.deepEqual(calculateGlobalStreaks([a, b], "2024-01-05"), {
    currentStreak: 0, currentLowerBound: false, longestStreak: 3, longestLowerBound: false,
  });
});

test("daily status follows latest same-day logs and archive events after fresh reads", () => {
  const today = "2024-01-03";
  const yesterday = "2024-01-02";
  const stored = [
    makeHabit("a", "2024-01-01", [event("2024-01-01")], ["2024-01-01", yesterday, today]),
    makeHabit("b", "2024-01-01", [event("2024-01-01")], [yesterday, today]),
  ];
  const freshRead = () => structuredClone(stored);
  function check(state) {
    const habits = freshRead();
    assert.equal(globalDayState(habits, today, today), state);
    assert.equal(globalDayState(habits, yesterday, today), "complete");
    assert.equal(globalDayState(habits, "2024-01-01", today), "incomplete");
    return calculateGlobalStreaks(habits, today).currentStreak;
  }

  assert.equal(check("complete"), 2);
  stored[1].completedDates = [yesterday];
  assert.equal(check("incomplete"), 1);
  stored[1].events.push(event(today, true));
  assert.equal(check("complete"), 2);
  stored[1].completedDates = [yesterday, today];
  assert.equal(check("complete"), 2);
  stored[1].completedDates = [yesterday];
  assert.equal(check("complete"), 2);
  stored[1].events.push(event(today));
  assert.equal(check("incomplete"), 1);
  stored[1].completedDates.push(today);
  assert.equal(check("complete"), 2);
  stored[1].completedDates = [yesterday];
  assert.equal(check("incomplete"), 1);
  stored[1].completedDates.push(today);
  assert.equal(check("complete"), 2);
});

test("overall and individual calendars reflect their own scope and archived eligibility", () => {
  const today = "2024-01-03";
  const done = makeHabit("a", "2024-01-01", [event("2024-01-01")], [today]);
  const missing = makeHabit("b", "2024-01-01", [event("2024-01-01")], []);
  const all = [done, missing];
  const calendar = (scopeName, dayState) => renderToStaticMarkup(React.createElement(MonthlyCalendar, { today, scopeName, dayState }));

  const todayStatus = globalDayState(all, today, today);
  assert.equal(todayStatus, "incomplete");
  assert.match(calendar("All habits", (date) => globalDayState(all, date, today)), /title="2024-01-03: Incomplete"[^>]*bg-stone-200/);
  assert.match(calendar("Habit: A", (date) => habitDayState(done, date, today)), /title="2024-01-03: Complete"[^>]*bg-emerald-100/);

  missing.events.push(event(today, true));
  assert.equal(globalDayState(all, today, today), "complete");
  assert.match(calendar("All habits", (date) => globalDayState(all, date, today)), /title="2024-01-03: Complete"[^>]*bg-emerald-100/);
});

test("overall rates count fully completed known eligible days within each window", () => {
  const a = makeHabit("a", "2024-01-25", [event("2024-01-25")], ["2024-01-25", "2024-01-27", "2024-01-28", "2024-01-31"]);
  const b = makeHabit("b", "2024-01-27", [event("2024-01-27"), event("2024-01-29", true), event("2024-01-31")], ["2024-01-27", "2024-01-28"]);
  const unknown = makeHabit("c", "2024-01-26", [event("2024-01-30")], ["2024-01-30", "2024-01-31"]);
  assert.deepEqual(globalRate([a, b, unknown], "2024-01-31", 7), { completed: 1, eligible: 5, unknown: 2 });
  assert.deepEqual(globalRate([a, b, unknown], "2024-01-31", 30), { completed: 1, eligible: 5, unknown: 2 });
  assert.deepEqual(globalRate([], "2024-01-31", 7), { completed: 0, eligible: 0, unknown: 0 });
  assert.deepEqual(globalRate([a], "2024-01-31", 0), { completed: 0, eligible: 0, unknown: 0 });
});

test("unknown eligibility gives conservative lower bounds but definite missing overrides unknown", () => {
  const unknown = makeHabit("a", "2024-01-01", [event("2024-01-03")], ["2024-01-01", "2024-01-03", "2024-01-04"]);
  assert.equal(globalDayState([unknown], "2024-01-02", "2024-01-05"), "unknown");
  assert.deepEqual(calculateGlobalStreaks([unknown], "2024-01-05"), {
    currentStreak: 2, currentLowerBound: true, longestStreak: 2, longestLowerBound: true,
  });
  const missing = makeHabit("b", "2024-01-01", [event("2024-01-01")], ["2024-01-03", "2024-01-04"]);
  assert.equal(globalDayState([unknown, missing], "2024-01-02", "2024-01-05"), "incomplete");
  assert.deepEqual(calculateGlobalStreaks([unknown, missing], "2024-01-05"), {
    currentStreak: 2, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
});

test("unknown gaps only mark the current streak when they can extend it", () => {
  const a = makeHabit("a", "2024-01-01", [event("2024-01-03")], ["2024-01-03", "2024-01-05"]);
  assert.deepEqual(calculateGlobalStreaks([a], "2024-01-03"), {
    currentStreak: 1, currentLowerBound: true, longestStreak: 1, longestLowerBound: true,
  });
  assert.deepEqual(calculateGlobalStreaks([a], "2024-01-05"), {
    currentStreak: 1, currentLowerBound: false, longestStreak: 1, longestLowerBound: true,
  });
});

test("unknown today only preserves a known streak if another habit is definitely eligible", () => {
  const unknownToday = makeHabit("a", "2024-01-03", [], []);
  const known = makeHabit("b", "2024-01-01", [event("2024-01-01")], ["2024-01-01", "2024-01-02"]);
  assert.deepEqual(calculateGlobalStreaks([known, unknownToday], "2024-01-03"), {
    currentStreak: 2, currentLowerBound: false, longestStreak: 2, longestLowerBound: false,
  });
  const completedToday = { ...known, completedDates: [...known.completedDates, "2024-01-03"] };
  assert.deepEqual(calculateGlobalStreaks([completedToday, unknownToday], "2024-01-03"), {
    currentStreak: 2, currentLowerBound: true, longestStreak: 2, longestLowerBound: true,
  });
  const archivedToday = { ...known, events: [...known.events, event("2024-01-03", true)] };
  assert.deepEqual(calculateGlobalStreaks([archivedToday, unknownToday], "2024-01-03"), {
    currentStreak: 0, currentLowerBound: true, longestStreak: 2, longestLowerBound: true,
  });
});

test("rates count only known eligible dates, include today, and preserve completion history", () => {
  const habit = makeHabit("a", "2024-01-01", [event("2024-01-03"), event("2024-01-05", true), event("2024-01-07")],
    ["2024-01-01", "2024-01-03", "2024-01-05", "2024-01-07", "2024-01-07", "2024-01-09"]);
  const before = structuredClone(habit);
  assert.deepEqual(habitRate(habit, "2024-01-08", 7), { completed: 2, eligible: 4, unknown: 1 });
  assert.deepEqual(habitRate(habit, "2024-01-08", 30), { completed: 2, eligible: 4, unknown: 2 });
  assert.deepEqual(habitRate(habit, "2024-01-08", 0), { completed: 0, eligible: 0, unknown: 0 });
  assert.deepEqual(habit, before);
});

test("7- and 30-day rates use inclusive window boundaries", () => {
  const habit = makeHabit("a", "2024-01-01", [event("2024-01-01"), event("2024-01-27", true), event("2024-01-29")],
    ["2024-01-01", "2024-01-02", "2024-01-24", "2024-01-25", "2024-01-27", "2024-01-29", "2024-01-31"]);
  assert.deepEqual(habitRate(habit, "2024-01-31", 7), { completed: 3, eligible: 5, unknown: 0 });
  assert.deepEqual(habitRate(habit, "2024-01-31", 30), { completed: 5, eligible: 28, unknown: 0 });
});

test("month days cover leap years, century rules and years below 100", () => {
  assert.equal(monthDays("2024-02").at(-1).date, "2024-02-29");
  assert.equal(monthDays("1900-02").length, 28);
  assert.equal(monthDays("2000-02").length, 29);
  assert.equal(monthDays("0004-02").length, 29);
  assert.deepEqual(monthDays("0099-12").at(-1), { date: "0099-12-31", day: 31 });
  assert.deepEqual(monthDays("2025-01")[0], { date: "2025-01-01", day: 1 });
  assert.equal(monthLeadingDays("2024-01"), 0); // Monday
  assert.equal(monthLeadingDays("2024-09"), 6); // Sunday
  assert.equal(monthLeadingDays("2025-01"), 2); // Wednesday
});

test("global streaks and rates cross DST and year boundaries independently of timezone", () => {
  const previousTZ = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const dates of [
      ["2024-03-09", "2024-03-10", "2024-03-11"],
      ["2024-11-02", "2024-11-03", "2024-11-04"],
      ["2023-12-31", "2024-01-01", "2024-01-02"],
      ["0099-12-31", "0100-01-01", "0100-01-02"],
    ]) {
      const habit = makeHabit("a", dates[0], [event(dates[0])], dates);
      assert.deepEqual(calculateGlobalStreaks([habit], dates[2]), {
        currentStreak: 3, currentLowerBound: false, longestStreak: 3, longestLowerBound: false,
      });
      assert.deepEqual(habitRate(habit, dates[2], 3), { completed: 3, eligible: 3, unknown: 0 });
    }
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});
