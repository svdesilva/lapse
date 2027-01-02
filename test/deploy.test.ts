import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS, loadConfig } from "../src/config.js";

/**
 * The deploy config files must agree with the image's default config: every variable
 * it reads is set or documented for each host, and each host checks /healthz on the
 * port lapse listens on. scripts/deploy-smoke.sh runs the image itself.
 */

const read = (path: string) => readFileSync(path, "utf8");
const template = "deploy/lapse.config.json";
const vars = [...new Set([...read(template).matchAll(/"\$([A-Z0-9_]+)"/g)].map((m) => m[1]!))].sort();
const env = Object.fromEntries(vars.map((v) => [v, v === "LAPSE_PROJECT_ID" ? "app" : `value-of-${v.toLowerCase()}`]));

describe("deploy", () => {
  it("the image's default config reads everything from the environment", () => {
    expect(vars).toEqual(["LAPSE_ADMIN_TOKEN", "LAPSE_PROJECT_ID", "LAPSE_PUBLIC_URL", "LAPSE_WRITE_KEY", "SLACK_WEBHOOK_URL"]);
    const c = loadConfig(template, env);
    expect(c.projects[0]).toMatchObject({ id: "app", writeKey: "value-of-lapse_write_key" });
    expect(c.database).toBe("/data/lapse.db");
    expect(c.adminToken).toBe("value-of-lapse_admin_token");
    expect(c.channels.slack?.webhookUrl).toBe("value-of-slack_webhook_url");
  });

  it("the Dockerfile ships that config where serve looks for it", () => {
    const docker = read("Dockerfile");
    expect(docker).toContain(`COPY ${template} ./lapse.config.json`);
    expect(docker).toContain(`"-c", "/app/lapse.config.json"`);
    expect(docker).toContain('ENTRYPOINT ["lapse-entrypoint"]');
  });

  it("fly.toml routes to the default port, mounts /data and checks /healthz", () => {
    const fly = read("fly.toml");
    expect(fly).toContain(`internal_port = ${DEFAULTS.port}`);
    expect(fly).toMatch(/destination = "\/data"/);
    expect(fly).toMatch(/path = "\/healthz"/);
    expect(fly).toMatch(/auto_stop_machines = "off"/);
    expect(fly).toContain('LAPSE_PROJECT_ID = "app"');
  });

  it("render.yaml declares every variable, a disk at /data and the health check", () => {
    const render = read("render.yaml");
    for (const v of [...vars, "PORT"]) expect(render).toContain(`- key: ${v}`);
    expect(render).toContain("mountPath: /data");
    expect(render).toContain("healthCheckPath: /healthz");
    expect(render).toContain("numInstances: 1");
  });

  it("railway.json builds the Dockerfile with one replica and checks /healthz", () => {
    const railway = JSON.parse(read("railway.json"));
    expect(railway.build).toEqual({ builder: "DOCKERFILE", dockerfilePath: "Dockerfile" });
    expect(railway.deploy).toMatchObject({ numReplicas: 1, healthcheckPath: "/healthz" });
  });

  it("each guide tells you to set every variable the config reads", () => {
    for (const guide of ["docs/deploy/fly.md", "docs/deploy/render.md", "docs/deploy/railway.md"]) {
      const text = read(guide);
      for (const v of vars) expect(text, `${guide} mentions ${v}`).toContain(v);
    }
  });
});
