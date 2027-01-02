/**
 * Storage on Node's built-in SQLite. One row per user per active day, one row per
 * user for traits, one row per user per feature per active day (when events name a
 * feature), one row per alert sent. No raw event log is kept.
 */

import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { Activity } from "./activity.js";
import type { Finding, Rule, Severity } from "./detect.js";

export interface TrackInput {
  userId: string;
  day: number;
  accountId?: string | undefined;
  plan?: string | undefined;
  /** The feature the user used, for per-feature reach and stickiness. */
  feature?: string | undefined;
}

/** A rule held back on purpose, for one key or (`*`) all of them, until a day inclusive. */
export interface Snooze {
  project: string;
  rule: Rule;
  key: string;
  until: number;
  reason?: string | undefined;
}

export interface SentAlert {
  project: string;
  rule: string;
  key: string;
  severity: Severity;
  title: string;
  detail: string;
  day: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS user_days (
  project TEXT NOT NULL,
  user_id TEXT NOT NULL,
  day     INTEGER NOT NULL,
  hits    INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (project, user_id, day)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS users (
  project    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  first_day  INTEGER NOT NULL,
  account_id TEXT,
  plan       TEXT,
  PRIMARY KEY (project, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS feature_days (
  project TEXT NOT NULL,
  user_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  day     INTEGER NOT NULL,
  PRIMARY KEY (project, feature, day, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS alerts (
  id       INTEGER PRIMARY KEY,
  project  TEXT NOT NULL,
  rule     TEXT NOT NULL,
  key      TEXT NOT NULL,
  severity TEXT NOT NULL,
  title    TEXT NOT NULL,
  detail   TEXT NOT NULL,
  day      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_by_rule ON alerts (project, rule, key, day);

CREATE TABLE IF NOT EXISTS snoozes (
  project TEXT NOT NULL,
  rule    TEXT NOT NULL,
  key     TEXT NOT NULL,
  until   INTEGER NOT NULL,
  reason  TEXT,
  PRIMARY KEY (project, rule, key)
) WITHOUT ROWID;
`;

export class Store {
  readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    this.db.exec(SCHEMA);
  }

  /** Record activity. Repeated calls for the same user and day only bump a counter. */
  track(project: string, inputs: readonly TrackInput[]): void {
    const day = this.db.prepare(
      `INSERT INTO user_days (project, user_id, day) VALUES (?, ?, ?)
       ON CONFLICT (project, user_id, day) DO UPDATE SET hits = hits + 1`,
    );
    const user = this.db.prepare(
      `INSERT INTO users (project, user_id, first_day, account_id, plan) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (project, user_id) DO UPDATE SET
         first_day  = min(first_day, excluded.first_day),
         account_id = coalesce(excluded.account_id, account_id),
         plan       = coalesce(excluded.plan, plan)`,
    );
    const feature = this.db.prepare(
      `INSERT INTO feature_days (project, user_id, feature, day) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    );
    this.db.exec("BEGIN");
    try {
      for (const i of inputs) {
        day.run(project, i.userId, i.day);
        user.run(project, i.userId, i.day, i.accountId ?? null, i.plan ?? null);
        if (i.feature) feature.run(project, i.userId, i.feature, i.day);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** Load a project's activity from `fromDay` onwards. */
  activity(project: string, fromDay = 0): Activity {
    const a = new Activity();
    const days = this.db
      .prepare("SELECT user_id, day FROM user_days WHERE project = ? AND day >= ?")
      .all(project, fromDay) as { user_id: string; day: number }[];
    for (const row of days) a.add(row.user_id, row.day);
    const users = this.db
      .prepare("SELECT user_id, first_day, account_id, plan FROM users WHERE project = ?")
      .all(project) as { user_id: string; first_day: number; account_id: string | null; plan: string | null }[];
    for (const row of users) {
      a.setTraits(row.user_id, { firstDay: row.first_day, accountId: row.account_id, plan: row.plan });
    }
    const features = this.db
      .prepare("SELECT user_id, feature, day FROM feature_days WHERE project = ? AND day >= ?")
      .all(project, fromDay) as { user_id: string; feature: string; day: number }[];
    for (const row of features) a.addFeature(row.user_id, row.feature, row.day);
    return a;
  }

  /** Remove every row for one user: active days, feature days, traits. Returns how many rows went. */
  forget(project: string, userId: string): { days: number; users: number; features: number } {
    this.db.exec("BEGIN");
    try {
      const days = this.db.prepare("DELETE FROM user_days WHERE project = ? AND user_id = ?").run(project, userId);
      const users = this.db.prepare("DELETE FROM users WHERE project = ? AND user_id = ?").run(project, userId);
      const features = this.db.prepare("DELETE FROM feature_days WHERE project = ? AND user_id = ?").run(project, userId);
      this.db.exec("COMMIT");
      return { days: Number(days.changes), users: Number(users.changes), features: Number(features.changes) };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  projects(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT project FROM users ORDER BY project").all() as { project: string }[];
    return rows.map((r) => r.project);
  }

  /** The last alert sent for this rule and key, if any. */
  lastAlert(project: string, rule: string, key: string): SentAlert | undefined {
    return this.db
      .prepare(
        `SELECT project, rule, key, severity, title, detail, day FROM alerts
         WHERE project = ? AND rule = ? AND key = ? ORDER BY day DESC, id DESC LIMIT 1`,
      )
      .get(project, rule, key) as SentAlert | undefined;
  }

  recordAlert(project: string, f: Finding, day: number): void {
    this.db
      .prepare("INSERT INTO alerts (project, rule, key, severity, title, detail, day) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(project, f.rule, f.key, f.severity, f.title, f.detail, day);
  }

  /** Hold a rule back until `until` (a day, inclusive). `key` is one finding's key or `*` for every key. Replaces an earlier snooze of the same rule and key. */
  snooze(project: string, rule: Rule, key: string, until: number, reason?: string): void {
    this.db
      .prepare(
        `INSERT INTO snoozes (project, rule, key, until, reason) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (project, rule, key) DO UPDATE SET until = excluded.until, reason = excluded.reason`,
      )
      .run(project, rule, key, until, reason ?? null);
  }

  /** Lift a snooze. Returns whether there was one. */
  unsnooze(project: string, rule: Rule, key: string): boolean {
    return Number(this.db.prepare("DELETE FROM snoozes WHERE project = ? AND rule = ? AND key = ?").run(project, rule, key).changes) > 0;
  }

  /** Snoozes still in force on `day`, soonest to end first. */
  snoozes(project: string, day: number): Snooze[] {
    const rows = this.db
      .prepare("SELECT project, rule, key, until, reason FROM snoozes WHERE project = ? AND until >= ? ORDER BY until, rule, key")
      .all(project, day) as { project: string; rule: Rule; key: string; until: number; reason: string | null }[];
    return rows.map((r) => ({ project: r.project, rule: r.rule, key: r.key, until: r.until, ...(r.reason ? { reason: r.reason } : {}) }));
  }

  recentAlerts(project: string, limit = 20): SentAlert[] {
    return this.db
      .prepare(
        `SELECT project, rule, key, severity, title, detail, day FROM alerts
         WHERE project = ? ORDER BY day DESC, id ASC LIMIT ?`,
      )
      .all(project, limit) as unknown as SentAlert[];
  }

  /** How many rows each table holds. */
  counts(): RowCounts {
    return countRows(this.db);
  }

  /**
   * Write a consistent snapshot of the whole database to `path` with `VACUUM INTO`,
   * safe while `lapse serve` is writing. The file must not exist yet. Returns the
   * row counts in the snapshot.
   */
  backup(path: string): RowCounts {
    if (existsSync(path)) throw new Error(`${path} already exists; back up to a new file.`);
    this.db.prepare("VACUUM INTO ?").run(path);
    const copy = new DatabaseSync(path, { readOnly: true });
    try {
      return countRows(copy);
    } finally {
      copy.close();
    }
  }

  /**
   * Replace everything in this database with the contents of a backup file, in one
   * transaction, so readers see either the old data or the new. The file is checked
   * first: it must be a SQLite database with lapse's tables. A snapshot taken before
   * events could name a feature has no `feature_days` table and restores with none;
   * the same goes for `snoozes`.
   */
  restore(path: string): RowCounts {
    const tables = checkBackup(path);
    this.db.prepare("ATTACH DATABASE ? AS src").run(path);
    try {
      this.db.exec("BEGIN");
      try {
        this.db.exec(`
          DELETE FROM user_days; DELETE FROM users; DELETE FROM feature_days; DELETE FROM alerts; DELETE FROM snoozes;
          INSERT INTO user_days (project, user_id, day, hits) SELECT project, user_id, day, hits FROM src.user_days;
          INSERT INTO users (project, user_id, first_day, account_id, plan) SELECT project, user_id, first_day, account_id, plan FROM src.users;
          INSERT INTO alerts (id, project, rule, key, severity, title, detail, day) SELECT id, project, rule, key, severity, title, detail, day FROM src.alerts;
        `);
        if (tables.includes("feature_days")) {
          this.db.exec("INSERT INTO feature_days (project, user_id, feature, day) SELECT project, user_id, feature, day FROM src.feature_days");
        }
        if (tables.includes("snoozes")) {
          this.db.exec("INSERT INTO snoozes (project, rule, key, until, reason) SELECT project, rule, key, until, reason FROM src.snoozes");
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } finally {
      this.db.exec("DETACH DATABASE src");
    }
    return this.counts();
  }

  close(): void {
    this.db.close();
  }
}

export interface RowCounts {
  userDays: number;
  users: number;
  /** Rows in `feature_days`; 0 when no event has named a feature. */
  featureDays: number;
  alerts: number;
  /** Snoozes stored, in force or expired; 0 when none was ever set. */
  snoozes: number;
}

/** Every lapse database has these; `feature_days` and `snoozes` arrived later and may be missing from an old snapshot. */
const TABLES = ["user_days", "users", "alerts"];

function countRows(db: DatabaseSync): RowCounts {
  const names = tableNames(db);
  const n = (table: string) => (names.includes(table) ? Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n) : 0);
  return { userDays: n("user_days"), users: n("users"), featureDays: n("feature_days"), alerts: n("alerts"), snoozes: n("snoozes") };
}

function tableNames(db: DatabaseSync): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
}

/** Open `path` read-only and make sure it is a lapse database before touching anything. Returns its table names. */
function checkBackup(path: string): string[] {
  if (!existsSync(path)) throw new Error(`${path} does not exist.`);
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(path, { readOnly: true });
  } catch (err) {
    throw new Error(`Could not open ${path}: ${(err as Error).message}`);
  }
  try {
    const names = tableNames(db);
    const missing = TABLES.filter((t) => !names.includes(t));
    if (missing.length) throw new Error(`${path} is not a lapse backup: no ${missing.join(", ")} table.`);
    return names;
  } catch (err) {
    const message = (err as Error).message;
    throw new Error(message.startsWith(path) ? message : `${path} is not a SQLite database: ${message}`);
  } finally {
    db.close();
  }
}
