import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { releaseProblems } from "../scripts/release-check.js";

const pkg = { name: "@svdesilva/lapse", version: "0.2.0", publishConfig: { access: "public" } };
const changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-20\n\n### Added\n- x\n";

describe("release check", () => {
  it("passes when the tag, package.json and CHANGELOG agree", () => {
    expect(releaseProblems("v0.2.0", pkg, changelog)).toEqual([]);
    expect(releaseProblems("v1.0.0-rc.1", { ...pkg, version: "1.0.0-rc.1" }, "## [1.0.0-rc.1]\n")).toEqual([]);
  });

  it("names every mismatch", () => {
    expect(releaseProblems("0.2.0", pkg, changelog)).toEqual(['tag "0.2.0" is not v<semver>, such as v0.2.0']);
    expect(releaseProblems(undefined, pkg, changelog)).toHaveLength(1);
    expect(releaseProblems("v0.2.1", pkg, changelog)).toEqual([
      "tag v0.2.1 does not match package.json version 0.2.0",
      'CHANGELOG.md has no "## [0.2.1]" section',
    ]);
    expect(releaseProblems("v0.2.0", { ...pkg, publishConfig: {} }, "## [0.2.00]")).toHaveLength(2);
    expect(releaseProblems("v0.2.0", { ...pkg, private: true }, changelog)).toEqual(["package.json is private"]);
  });

  it("refuses a release that would add runtime dependencies", () => {
    expect(releaseProblems("v0.2.0", { ...pkg, dependencies: { chalk: "^5.0.0" } }, changelog)).toEqual([
      "lapse ships with zero runtime dependencies, but package.json lists chalk",
    ]);
  });

  it("holds for this repository's own package.json and CHANGELOG", () => {
    const own = JSON.parse(readFileSync("package.json", "utf8"));
    expect(releaseProblems(`v${own.version}`, own, readFileSync("CHANGELOG.md", "utf8"))).toEqual([]);
  });
});

describe("release workflow", () => {
  const wf = readFileSync(".github/workflows/release.yml", "utf8");
  const runs = [...wf.matchAll(/^\s+(?:- )?run: (?:\|\n)?\s*(.+)$/gm)].map((m) => m[1]!.trim());

  it("runs only for v* tags and only once NPM_PUBLISH is true", () => {
    expect(wf).toMatch(/^on:\n {2}push:\n {4}tags: \["v\*"\]\n\n/m);
    expect(wf).not.toMatch(/pull_request|workflow_dispatch|branches:/);
    expect(wf).toContain("    if: vars.NPM_PUBLISH == 'true'\n");
  });

  it("publishes through OIDC with no stored token", () => {
    expect(wf).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(wf).toMatch(/^ {4}permissions:\n {6}contents: read\n {6}id-token: write/m);
    expect(wf.match(/id-token: write/g)).toHaveLength(1);
    expect(wf).not.toMatch(/secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN/);
  });

  it("checks the tag and runs every check before publishing", () => {
    const publish = runs.findIndex((r) => r.startsWith("npm publish"));
    expect(publish).toBe(runs.length - 1);
    for (const step of ["npm ci", "release-check.ts", "npm run typecheck", "npm test", "npm run build", "dist/bin.js --version"]) {
      expect(runs.slice(0, publish).some((r) => r.includes(step)), step).toBe(true);
    }
  });
});
