# Releasing

Pushing a `v*` tag publishes `@svdesilva/lapse` to npm from [`.github/workflows/release.yml`](../.github/workflows/release.yml). It uses npm trusted publishing: npm checks GitHub's OIDC token for this workflow, so no npm token is stored in the repository, and every version gets a provenance statement linking it to the commit and run that built it.

## One-time setup

1. Publish the first version by hand (`npm publish --access public`), or create the package on npmjs.com, so that it has settings.
2. On npmjs.com, open the package's **Settings > Trusted publishing** and add a GitHub Actions publisher: owner `svdesilva`, repository `lapse`, workflow `release.yml`.
3. In the repository's **Settings > Secrets and variables > Actions > Variables**, add `NPM_PUBLISH` with the value `true`. Until it exists, tag pushes run nothing, so tags can be pushed safely before setup.
4. Optional hardening: once trusted publishing works, set the package's publishing access on npmjs.com to disallow tokens, and consider a GitHub environment with required reviewers for the publish job.

## Each release

1. Bump `version` in `package.json` and move the `Unreleased` entries in `CHANGELOG.md` under `## [x.y.z] - date`.
2. Merge that to `main`, then tag the merge commit and push the tag:

   ```bash
   git tag v0.2.0 && git push origin v0.2.0
   ```

The workflow refuses to publish when the tag, `package.json` and `CHANGELOG.md` disagree, or when `package.json` lists runtime dependencies (`npx tsx scripts/release-check.ts v0.2.0` runs the same check locally). It then runs the type check, tests, build and a smoke test of the built CLI before `npm publish`.
