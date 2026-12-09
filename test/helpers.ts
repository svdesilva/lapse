import { Activity } from "../src/activity.js";

/** Build activity from a compact map: user -> list of days active. */
export function activity(spec: Record<string, number[]>, traits: Record<string, { accountId?: string; plan?: string }> = {}): Activity {
  const a = new Activity();
  for (const [user, days] of Object.entries(spec)) for (const d of days) a.add(user, d);
  for (const [user, t] of Object.entries(traits)) a.setTraits(user, t);
  return a;
}

export const range = (from: number, to: number, step = 1) => {
  const out: number[] = [];
  for (let d = from; d <= to; d += step) out.push(d);
  return out;
};
