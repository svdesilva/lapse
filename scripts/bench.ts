/**
 * How often does lapse cry wolf, and how often does it catch a real regression?
 *
 * Runs detection on synthetic products: healthy ones for false alarms, and ones with
 * the built-in incident for detection. Prints a Markdown table for docs/accuracy.md.
 */
import { detect, type Rule } from "../src/detect.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";

const END = 20_000;
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const WEEKS = 6;
const RULES: Rule[] = ["stickiness_drop", "users_gone_quiet", "users_slipping", "new_user_retention_drop", "account_drop"];

const falseAlarms = new Map<Rule, number>(RULES.map((r) => [r, 0]));
const caught = new Map<Rule, number>(RULES.map((r) => [r, 0]));
let healthyWeeks = 0;
let quietWeeks = 0;

for (const s of SEEDS) {
  const healthy = new Store();
  healthy.track("p", seed({ endDay: END, seed: s }).inputs);
  const a = healthy.activity("p");
  for (let k = 0; k < WEEKS; k++) {
    const rules = new Set(detect(a, END - 7 * k).map((f) => f.rule));
    healthyWeeks++;
    if (rules.size === 0) quietWeeks++;
    for (const r of rules) falseAlarms.set(r, falseAlarms.get(r)! + 1);
  }
  const broken = new Store();
  broken.track("p", seed({ endDay: END, seed: s, incident: true }).inputs);
  const rules = new Set(detect(broken.activity("p"), END).map((f) => f.rule));
  for (const r of rules) caught.set(r, caught.get(r)! + 1);
}

const pct = (n: number, d: number) => `${((100 * n) / d).toFixed(1)}%`;
console.log(`${SEEDS.length} synthetic products, 1,500 users each. Healthy: ${healthyWeeks} product-weeks. Incident: ${SEEDS.length} product-weeks.\n`);
console.log("| Rule | False alarms on healthy weeks | Caught when the incident is present |");
console.log("|---|---|---|");
for (const r of RULES) {
  console.log(`| \`${r}\` | ${falseAlarms.get(r)} of ${healthyWeeks} (${pct(falseAlarms.get(r)!, healthyWeeks)}) | ${caught.get(r)} of ${SEEDS.length} |`);
}
console.log(`\nHealthy weeks with no alert at all: ${quietWeeks} of ${healthyWeeks} (${pct(quietWeeks, healthyWeeks)}).`);
