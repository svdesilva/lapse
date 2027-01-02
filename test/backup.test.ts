import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import type { Finding } from "../src/detect.js";
import { Store } from "../src/store.js";

const dir = () => mkdtempSync(join(tmpdir(), "lapse-backup-"));

const finding: Finding = {
  rule: "account_drop",
  key: "kestrel",
  severity: "warn",
  title: "kestrel: 2 active users this week, usually 9",
  detail: "Weekly active users at kestrel fell 78%.",
  evidence: {
    unit: "count",
    observed: 2,
    period: "this week",
    baseline: 9,
    window: "their four-week average",
    z: -2.33,
    thresholds: { accountMinBaseline: 5, accountDrop: 0.4, accountZ: 2 },
  },
};

function filled(path = ":memory:"): Store {
  const store = new Store(path);
  store.track("p", [
    { userId: "u1", day: 100, accountId: "kestrel", plan: "Pro" },
    { userId: "u1", day: 101, feature: "export" },
    { userId: "u2", day: 100, feature: "export" },
  ]);
  store.track("q", [{ userId: "u9", day: 50 }]);
  store.recordAlert("p", finding, 101);
  store.snooze("p", "users_gone_quiet", "*", 130, "launch week");
  return store;
}

describe("Store.backup", () => {
  it("writes a snapshot with every row, and refuses to overwrite a file", () => {
    const d = dir();
    const store = filled(join(d, "live.db"));
    store.track("p", [{ userId: "u1", day: 101 }]); // bump hits, so the copy must carry counters too
    const out = join(d, "snapshot.db");
    expect(store.backup(out)).toEqual({ userDays: 4, users: 3, featureDays: 2, alerts: 1, snoozes: 1 });

    const copy = new Store(out);
    expect(copy.counts()).toEqual({ userDays: 4, users: 3, featureDays: 2, alerts: 1, snoozes: 1 });
    expect(copy.projects()).toEqual(["p", "q"]);
    expect(copy.db.prepare("SELECT hits FROM user_days WHERE user_id = 'u1' AND day = 101").get()).toEqual({ hits: 2 });
    expect(copy.lastAlert("p", "account_drop", "kestrel")).toMatchObject({ title: finding.title, day: 101 });
    expect(copy.activity("p").features.get("export")?.size).toBe(2);
    copy.close();

    expect(() => store.backup(out)).toThrow(/already exists/);
  });

  it("works from an in-memory database", () => {
    const out = join(dir(), "mem.db");
    expect(filled().backup(out).users).toBe(3);
  });
});

describe("Store.restore", () => {
  it("replaces everything with the snapshot's contents, keeping alert ids and counters", () => {
    const d = dir();
    const snapshot = join(d, "snapshot.db");
    filled().backup(snapshot);

    const target = new Store(join(d, "target.db"));
    target.track("other", [{ userId: "z", day: 1, feature: "invite" }]);
    target.recordAlert("other", { ...finding, key: "x" }, 1);
    expect(target.restore(snapshot)).toEqual({ userDays: 4, users: 3, featureDays: 2, alerts: 1, snoozes: 1 });
    expect(target.projects()).toEqual(["p", "q"]);
    expect(target.activity("other").users.size).toBe(0);
    expect(target.db.prepare("SELECT id, key FROM alerts").all()).toEqual([{ id: 1, key: "kestrel" }]);
    expect(target.activity("p").users.get("u1")).toMatchObject({ accountId: "kestrel", plan: "Pro", firstDay: 100 });
    expect(target.db.prepare("SELECT project, user_id, feature FROM feature_days ORDER BY user_id").all()).toEqual([
      { project: "p", user_id: "u1", feature: "export" },
      { project: "p", user_id: "u2", feature: "export" },
    ]);
    expect(target.snoozes("p", 120)).toEqual([{ project: "p", rule: "users_gone_quiet", key: "*", until: 130, reason: "launch week" }]);
  });

  it("accepts a snapshot from before events could name a feature", () => {
    const d = dir();
    const old = join(d, "old.db");
    const snapshot = filled(old);
    snapshot.db.exec("DROP TABLE feature_days; DROP TABLE snoozes");
    snapshot.close();

    const target = filled();
    expect(target.restore(old)).toEqual({ userDays: 4, users: 3, featureDays: 0, alerts: 1, snoozes: 0 });
    expect(target.activity("p").features.size).toBe(0);
    expect(target.snoozes("p", 120)).toEqual([]);
  });

  it("checks the file before changing anything", () => {
    const d = dir();
    const store = filled();
    const before = store.counts();

    expect(() => store.restore(join(d, "missing.db"))).toThrow(/does not exist/);

    const junk = join(d, "junk.db");
    writeFileSync(junk, "not a database at all, just text that is long enough to be read");
    expect(() => store.restore(junk)).toThrow(/is not a SQLite database/);

    const other = join(d, "other.db");
    const foreign = new Store(other);
    foreign.db.exec("DROP TABLE alerts");
    foreign.close();
    expect(() => store.restore(other)).toThrow(/is not a lapse backup: no alerts table/);

    expect(store.counts()).toEqual(before);
  });
});

describe("lapse backup and restore", () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((s: string) => void logs.push(s));
  afterEach(() => logs.splice(0));

  function configFor(d: string): string {
    const path = join(d, "lapse.config.json");
    writeFileSync(path, JSON.stringify({ projects: [{ id: "p", writeKey: "wk_testtest" }], database: join(d, "live.db") }));
    return path;
  }

  it("round-trips through the CLI and asks for --replace before overwriting data", async () => {
    const d = dir();
    const config = configFor(d);
    filled(join(d, "live.db")).close();
    const out = join(d, "snap.db");

    expect(await main(["backup", out, "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe(`Wrote ${out}: 4 active days, 3 users, 2 feature days, 1 alerts, 1 snoozes.`);

    await expect(main(["restore", out, "-c", config])).rejects.toThrow(/holds 4 active days, 3 users, 2 feature days, 1 alerts and 1 snoozes; pass --replace/);
    expect(await main(["restore", out, "-c", config, "--replace"])).toBe(0);
    expect(logs.at(-1)).toMatch(/^Restored .*snap\.db into .*live\.db: 4 active days, 3 users, 2 feature days, 1 alerts, 1 snoozes\.$/);

    const empty = join(d, "empty.config.json");
    writeFileSync(empty, JSON.stringify({ projects: [{ id: "p", writeKey: "wk_testtest" }], database: join(d, "fresh.db") }));
    expect(await main(["restore", out, "-c", empty])).toBe(0);
    expect(new Store(join(d, "fresh.db")).counts()).toEqual({ userDays: 4, users: 3, featureDays: 2, alerts: 1, snoozes: 1 });

    await expect(main(["backup", "-c", config])).rejects.toThrow(/Give a file to write/);
    await expect(main(["restore", "-c", config])).rejects.toThrow(/Give a backup to restore/);
    log.mockRestore();
  });
});
