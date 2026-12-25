import { describe, expect, it } from "vitest";
import { CSV_HEADER, dailyRows, exportDays, toCsv } from "../src/export.js";
import { isoDay } from "../src/time.js";
import { activity, range } from "./helpers.js";

const END = 20_000;

describe("dailyRows", () => {
  it("gives one row per day, oldest first, from the same per-user-day activity", () => {
    const a = activity({ daily: range(END - 40, END), once: [END - 1], old: [END - 30] });
    const rows = dailyRows(a, END, 3);
    expect(rows.map((r) => r.day)).toEqual([isoDay(END - 2), isoDay(END - 1), isoDay(END)]);
    expect(rows[1]).toEqual({ day: isoDay(END - 1), dau: 2, avgDau: 8 / 7, wau: 2, mau: 2, stickiness: 8 / 7 / 2, newUsers: 1 });
    expect(rows[2]).toMatchObject({ dau: 1, wau: 2, mau: 2, newUsers: 0 });
    // "old" was active 30 days ago: outside every 28-day window, inside none of the rows.
    expect(rows.every((r) => r.mau <= 2)).toBe(true);
  });

  it("counts new users on their first day only", () => {
    const rows = dailyRows(activity({ u: [END - 5, END - 1, END] }), END, 7);
    expect(rows.map((r) => r.newUsers)).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it("defaults to 90 days and is all zeros with no activity", () => {
    const rows = dailyRows(activity({}), END);
    expect(rows).toHaveLength(90);
    expect(rows[0]).toEqual({ day: isoDay(END - 89), dau: 0, avgDau: 0, wau: 0, mau: 0, stickiness: 0, newUsers: 0 });
  });
});

describe("toCsv", () => {
  it("writes a header, plain numbers and trimmed decimals", () => {
    const csv = toCsv(dailyRows(activity({ a: range(END - 7, END), b: [END] }), END, 2));
    expect(csv).toBe(`${CSV_HEADER}\n${isoDay(END - 1)},1,1,1,1,1,0\n${isoDay(END)},2,1.14,2,2,0.5714,1\n`);
  });

  it("writes only the header for no rows", () => {
    expect(toCsv([])).toBe("day,dau,avg_dau_7d,wau,mau,stickiness,new_users\n");
  });
});

describe("exportDays", () => {
  it("defaults, floors and clamps", () => {
    expect(exportDays(null)).toBe(90);
    expect(exportDays("")).toBe(90);
    expect(exportDays("abc")).toBe(90);
    expect(exportDays("7.9")).toBe(7);
    expect(exportDays("0")).toBe(1);
    expect(exportDays("-3")).toBe(1);
    expect(exportDays("5000")).toBe(366);
  });
});
