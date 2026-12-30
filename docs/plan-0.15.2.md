# Plan for 0.15.2

> **Status, 2026-12-30:** 0.15.1 is released. This plan takes one entry, R152: the `node-forge` update and the release prep for 0.15.2. It is a patch release after 0.15.1 and has no release candidate, as 0.14.1 and 0.15.1 were released. `AGENTS.md` keeps pointing at `docs/plan-0.16.0.md`, so this plan does not change the current-plan line.

0.15.2 is a patch release after 0.15.1. It takes `node-forge` 1.5.0 in place of 1.4.5, because `npm audit` on a fresh install of 0.15.1 reports 14 advisories for 1.4.5, and 1.5.0 has none. It also takes `tldts` 7.6.9, the newest version at least two weeks old on the release prep. It adds no command, option, check, output shape or record field.

## Goals this release serves

From `docs/goals.md`. Checked against the goals and non-goals before this plan was written.

- **Be safe by default.** The `node-forge` update removes a high-severity audit failure from users' CI installs. Tagreeve uses `node-forge` only to make and sign the short-lived local certificate of a server container run, and calls none of the affected verify, TLS or PKCS#12 code.
- **Keep the core platform-neutral.** No entry names a platform.

No entry widens the product or touches a non-goal.

## Decisions

1. **Scope (ALFH-143 part 1: build now, with a careful review).** The triage choice was made automatically under the captain decision-cards setting, not by the maintainer. One entry, R152. No 0.16.0 code reaches `main` until 0.15.2 is published. If 0.16.0 code lands on `main` before the bump merges, the bump and release text are dropped and the pin ships alone for 0.16.0. A breach after the bump merges is a release recovery issue, not this fallback, because CI can publish from a newer `main` commit.
2. **Exception.** `node-forge` 1.5.0 is published on 2026-12-27, so it is inside the two-week `minimumReleaseAge` until 2027-01-10. The one-package exception in `pnpm-workspace.yaml` replaces the `node-forge@1.4.5` exclude from 0.14.1 with `node-forge@1.5.0`, with a comment that ends it two weeks after the pinned version's publish date, which for 1.5.0 is 2027-01-10. The exception covers no other package.
3. **Version.** 1.5.0 is the oldest version with no advisory. 1.6.0 is clean too, but the exception covers the least new code at 1.5.0. If an advisory covers 1.5.0 when the release is built, the build takes the oldest version with none under the same exception, its end date is two weeks after that version's publish date, and the pull request says so.
4. **`tldts`.** 7.6.9 was published on 2026-12-15, so it passes the two-week rule without an exception.
5. **Release.** `0.15.2` under `latest`, with no release candidate. Gated: the maintainer merges, and CI publishes.

## Order

```mermaid
flowchart LR
  R["R152: node-forge 1.5.0, tldts 7.6.9 and release prep for 0.15.2"] --> M["Maintainer merge, then CI publishes 0.15.2"]
  M --> G["0.16.0 code reaches main"]
```

R152 merges before any 0.16.0 entry merges, and 0.16.0 code stays off `main` until 0.15.2 is published, not only until the version bump merges.

## R152 Update `node-forge` to 1.5.0 and prepare 0.15.2

**Touches:** `package.json`, `packages/recorder/package.json`, `packages/expect/package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `CHANGELOG.md`, `README.md`, `docs/cli.md`, `docs/design.md`, `scripts/changelog-markers.test.ts`. Gated: the maintainer merges it.

**Behaviour:** Both `package.json` files pin `node-forge` at 1.5.0. `@types/node-forge` stays at 1.3.14. The lockfile resolves 1.5.0 and no 1.4.5. In `pnpm-workspace.yaml`, `node-forge@1.5.0` replaces `node-forge@1.4.5` in `minimumReleaseAgeExclude`, with a comment giving the pinned version's end date, two weeks after its publish date (2027-01-10 for 1.5.0). If an advisory covers 1.5.0 at build time, the oldest clean version takes its place under the same exclude, as Decision 3 says. `tldts` is 7.6.9 in all three packages. `scripts/bump-version.sh 0.15.2` sets the version, and the changelog, README and design text say what changed.

**Acceptance:**

| ID | Kind | Check | Command |
| --- | --- | --- | --- |
| R152-1 | behaviour | Both manifests pin `node-forge` at the version Decision 3 selects, 1.5.0 unless a build-time advisory moves it, the lockfile holds no other version, the exclude names only that version with a comment giving its two-week end date (2027-01-10 for 1.5.0) and no 1.4.5, and the frozen install passes with the exclude in place. | `pnpm install --frozen-lockfile` |
| R152-2 | behaviour | The packed release, built with `pnpm build` and packed with `pnpm pack`, installs from its absolute tarball path into a disposable local project. `npm audit` run in that project reports 0 vulnerabilities, and `node_modules/.bin/tagreeve --version` in that project prints 0.15.2. | `pnpm build`, then `pnpm pack`, then in a throwaway folder `npm init -y`, `npm i <absolute path to the tarball>`, `npm audit` and `./node_modules/.bin/tagreeve --version` |
| R152-3 | behaviour | The server-container certificate tests pass on the `node-forge` version Decision 3 selects. | `pnpm e2e` on the server-container tests |
| R152-4 | behaviour | The `## 0.15.2` section has four parts in this order. **Fixes** names only the changes that shipped in 0.15.2: the `node-forge` pin of the version Decision 3 selects, with its reason (the npm audit advisories on 1.4.5), and the `tldts` 7.6.9 update. **Field test of 0.15.1** names the confirmed fixes of the 0.15.1 field test in fixture terms, keeps each field observation apart from each fixture check, says by kind where each ran, names no store, container ID or account, states no cause the run did not establish (including for an absent container call), and lists as not tested: checkout, purchases, login, live mode, Linux and Windows. **Upgrading from 0.15.1** says what a user on 0.15.1 changes, and says no configuration change where none is needed. **Known in 0.15.2** names field-test findings 1 and 3 as not fixed in 0.15.2, planned for 0.16.0 as V160 and L160, and names the one-package exception for the pinned `node-forge` version, which ends two weeks after its publish date (2027-01-10 for 1.5.0; #1914). The marker test checks all four parts, the pin and its reason. | `pnpm test` on `scripts/changelog-markers.test.ts` |
| R152-5 | gate | `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. | the three commands |

**Steps for the first mate after merge:** `node scripts/check-npm-dist-tag.ts 0.15.2`, then the Git-tag install in `AGENTS.md`. These run after CI publishes, so they are not part of this PR's checks.

**Issues:** #1913 (the next release, closed by the release pull request) and #1914 (remove the exception after its two-week end date, 2027-01-10 for 1.5.0).
