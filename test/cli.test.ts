import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { Store } from "../src/store.js";
import { isoDay, today } from "../src/time.js";

async function project() {
  const dir = await mkdtemp(join(tmpdir(), "lapse-cli-"));
  const database = join(dir, "lapse.db");
  const config = join(dir, "lapse.config.json");
  await writeFile(config, JSON.stringify({ projects: [{ id: "web", writeKey: "wk_web_123456" }], database, channels: { console: true } }));
  return { config, database };
}

async function capture(argv: string[]): Promise<{ code: number; out: string }> {
  let out = "";
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  try {
    return { code: await main(argv), out };
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => vi.restoreAllMocks());

describe("lapse export", () => {
  it("prints daily metrics as CSV for the days ending yesterday", async () => {
    const { config, database } = await project();
    const day = today() - 1;
    const store = new Store(database);
    store.track("web", [{ userId: "a", day: day - 1, plan: "Pro" }, { userId: "a", day }, { userId: "b", day, plan: "Free" }]);
    store.close();

    const { code, out } = await capture(["export", "-c", config, "--days", "2"]);
    expect(code).toBe(0);
    expect(out).toBe(`day,dau,avg_dau_7d,wau,mau,stickiness,new_users\n${isoDay(day - 1)},1,0.14,1,1,0.1429,1\n${isoDay(day)},2,0.43,2,2,0.2143,1\n`);

    const pro = await capture(["export", "-c", config, "--days", "1", "--plan", "Pro"]);
    expect(pro.out).toBe(`day,dau,avg_dau_7d,wau,mau,stickiness,new_users\n${isoDay(day)},1,0.29,1,1,0.2857,0\n`);
  });
});
