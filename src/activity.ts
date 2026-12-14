/**
 * The in-memory shape every metric reads: which users were active on which days.
 *
 * lapse never needs individual clicks. One "active day" per user per day is enough to
 * answer the stickiness questions, and it keeps storage small and private.
 */

export interface UserInfo {
  firstDay: number;
  accountId?: string;
  plan?: string;
}

export class Activity {
  /** day -> users active that day */
  readonly byDay = new Map<number, Set<string>>();
  /** user -> days that user was active */
  readonly byUser = new Map<string, Set<number>>();
  readonly users = new Map<string, UserInfo>();
  /** feature -> day -> users who used it that day */
  readonly features = new Map<string, Map<number, Set<string>>>();

  /** Record that `userId` was active on `day`. */
  add(userId: string, day: number): void {
    let onDay = this.byDay.get(day);
    if (!onDay) this.byDay.set(day, (onDay = new Set()));
    onDay.add(userId);

    let days = this.byUser.get(userId);
    if (!days) this.byUser.set(userId, (days = new Set()));
    days.add(day);

    const info = this.users.get(userId);
    if (!info) this.users.set(userId, { firstDay: day });
    else if (day < info.firstDay) info.firstDay = day;
  }

  /** Record that `userId` used `feature` on `day`. Active days are recorded separately with {@link add}. */
  addFeature(userId: string, feature: string, day: number): void {
    let days = this.features.get(feature);
    if (!days) this.features.set(feature, (days = new Map()));
    let users = days.get(day);
    if (!users) days.set(day, (users = new Set()));
    users.add(userId);
  }

  /** Attach the account and plan a user belongs to. */
  setTraits(userId: string, traits: { accountId?: string | null; plan?: string | null; firstDay?: number }): void {
    let info = this.users.get(userId);
    if (!info) {
      if (traits.firstDay === undefined) return;
      this.users.set(userId, (info = { firstDay: traits.firstDay }));
    }
    if (traits.accountId) info.accountId = traits.accountId;
    if (traits.plan) info.plan = traits.plan;
    if (traits.firstDay !== undefined && traits.firstDay < info.firstDay) info.firstDay = traits.firstDay;
  }

  /** Users active on one day. */
  activeOn(day: number): ReadonlySet<string> {
    return this.byDay.get(day) ?? EMPTY;
  }

  /** Users active at least once in `[from, to]`, inclusive. */
  activeBetween(from: number, to: number): Set<string> {
    const out = new Set<string>();
    for (let d = from; d <= to; d++) for (const u of this.activeOn(d)) out.add(u);
    return out;
  }

  /** How many days in `[from, to]` a user was active. */
  daysActive(userId: string, from: number, to: number): number {
    const days = this.byUser.get(userId);
    if (!days) return 0;
    let n = 0;
    if (to - from + 1 < days.size) {
      for (let d = from; d <= to; d++) if (days.has(d)) n++;
    } else {
      for (const d of days) if (d >= from && d <= to) n++;
    }
    return n;
  }

  /** The last day on or before `upTo` that a user was active. */
  lastSeen(userId: string, upTo: number): number | undefined {
    let best: number | undefined;
    for (const d of this.byUser.get(userId) ?? []) if (d <= upTo && (best === undefined || d > best)) best = d;
    return best;
  }

  /** A copy holding only the users that pass `keep`. */
  subset(keep: (userId: string, info: UserInfo) => boolean): Activity {
    const out = new Activity();
    for (const [userId, info] of this.users) {
      if (!keep(userId, info)) continue;
      out.users.set(userId, { ...info });
      for (const day of this.byUser.get(userId) ?? []) out.add(userId, day);
    }
    for (const [feature, days] of this.features) {
      for (const [day, users] of days) for (const u of users) if (out.users.has(u)) out.addFeature(u, feature, day);
    }
    return out;
  }

  /** The most recent day with any activity. */
  lastDay(): number | undefined {
    let best: number | undefined;
    for (const d of this.byDay.keys()) if (best === undefined || d > best) best = d;
    return best;
  }
}

const EMPTY: ReadonlySet<string> = new Set();
