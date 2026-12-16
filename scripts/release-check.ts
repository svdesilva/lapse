// Refuses to publish unless the pushed tag, package.json and CHANGELOG.md agree.
// Usage: npx tsx scripts/release-check.ts [tag]   (defaults to $GITHUB_REF_NAME)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface ReleasePackage {
  name?: string;
  version?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  publishConfig?: { access?: string };
}

/** Problems that should stop a release of `tag`; empty when it may go out. */
export function releaseProblems(tag: string | undefined, pkg: ReleasePackage, changelog: string): string[] {
  const m = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag ?? "");
  if (!m) return [`tag ${JSON.stringify(tag ?? "")} is not v<semver>, such as v0.2.0`];
  const version = m[1]!;
  const problems: string[] = [];
  if (pkg.version !== version) problems.push(`tag ${tag} does not match package.json version ${pkg.version}`);
  if (pkg.private) problems.push("package.json is private");
  if (pkg.publishConfig?.access !== "public") problems.push('a scoped package needs "publishConfig": { "access": "public" }');
  const deps = Object.keys(pkg.dependencies ?? {});
  if (deps.length) problems.push(`lapse ships with zero runtime dependencies, but package.json lists ${deps.join(", ")}`);
  const escaped = version.replace(/[.+-]/g, "\\$&");
  if (!new RegExp(`^## \\[${escaped}\\]`, "m").test(changelog)) problems.push(`CHANGELOG.md has no "## [${version}]" section`);
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME;
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as ReleasePackage;
  const problems = releaseProblems(tag, pkg, readFileSync("CHANGELOG.md", "utf8"));
  if (problems.length) {
    for (const p of problems) console.error(`release-check: ${p}`);
    process.exit(1);
  }
  console.log(`release-check: ${pkg.name}@${pkg.version} is ready to publish`);
}
