import { describe, expect, it } from "vitest";
import { seed } from "../src/seed.js";

const END = 20_000;

describe("seed incidentScale", () => {
  it("defaults to full strength", () => {
    const base = seed({ endDay: END, users: 300, incident: true }).inputs;
    expect(seed({ endDay: END, users: 300, incident: true, incidentScale: 1 }).inputs).toEqual(base);
  });

  it("at 0 leaves the product as it was without an incident", () => {
    const healthy = seed({ endDay: END, users: 300 }).inputs;
    expect(seed({ endDay: END, users: 300, incident: true, incidentScale: 0 }).inputs).toEqual(healthy);
  });

  it("removes more of the last week's activity as it grows", () => {
    const lastWeek = (scale: number) =>
      seed({ endDay: END, users: 600, incident: true, incidentScale: scale }).inputs.filter((i) => i.day > END - 7).length;
    expect(lastWeek(0)).toBeGreaterThan(lastWeek(0.5));
    expect(lastWeek(0.5)).toBeGreaterThan(lastWeek(1));
  });
});
