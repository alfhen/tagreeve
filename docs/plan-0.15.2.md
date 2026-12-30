# Plan for 0.15.2

> **Status, 2026-12-30:** 0.15.1 is released. This plan takes one entry, R152: the `node-forge` update and the release prep for 0.15.2. It is a patch release after 0.15.1 and has no release candidate, as 0.14.1 and 0.15.1 were released. `AGENTS.md` keeps pointing at `docs/plan-0.16.0.md`, so this plan does not change the current-plan line.

0.15.2 is a patch release after 0.15.1. It takes `node-forge` 1.5.0 in place of 1.4.5, because `npm audit` on a fresh install of 0.15.1 reports 14 advisories for 1.4.5, and 1.5.0 has none. It also takes `tldts` 7.6.9, the newest version at least two weeks old on the release prep. It adds no command, option, check, output shape or record field.

## Goals this release serves

From `docs/goals.md`. Checked against the goals and non-goals before this plan was written.

- **Be safe by default.** The `node-forge` update removes a high-severity audit failure from users' CI installs. Tagreeve uses `node-forge` only to make and sign the short-lived local certificate of a server container run, and calls none of the affected verify, TLS or PKCS#12 code.
- **Keep the core platform-neutral.** No entry names a platform.

No entry widens the product or touches a non-goal.

## Decisions

1. **Scope (ALFH-143 part 1: build now, with a careful review).** The triage choice was made automatically under the captain decision-cards setting, not by the maintainer. One entry, R152. No 0.16.0 code reaches `main` until 0.15.2 is published. If 0.16.0 code merges first anyway, the bump and release text are dropped and the pin ships alone for 0.16.0.
2. **Exception.** `node-forge` 1.5.0 is published on 2026-12-27, so it is inside the two-week `minimumReleaseAge` until 2027-01-10. The one-package exception in `pnpm-workspace.yaml` names `node-forge@1.5.0`, with a comment that ends it on 2027-01-10. The exception covers no other package.
3. **Version.** 1.5.0 is the oldest version with no advisory. 1.6.0 is clean too, but the exception covers the least new code at 1.5.0.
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

**Touches:** `package.json`, `packages/recorder/package.json`, `packages/expect/package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `CHANGELOG.md`, `README.md`, `docs/cli.md`, `docs/design.md`, `docs/plan-0.15.2.md`, `scripts/changelog-markers.test.ts`. Gated: the maintainer merges it.

**Behaviour:** Both `package.json` files pin `node-forge` at 1.5.0. `@types/node-forge` stays at 1.3.14. The lockfile resolves 1.5.0 and no 1.4.5. `pnpm-workspace.yaml` names `node-forge@1.5.0` in `minimumReleaseAgeExclude`, with the 2027-01-10 comment. `tldts` is 7.6.9 in all three packages. `scripts/bump-version.sh 0.15.2` sets the version, and the changelog, README and design text say what changed.

**Acceptance:**

| ID | Kind | Check | Command |
| --- | --- | --- | --- |
| R152-1 | behaviour | Both manifests pin `node-forge` 1.5.0, the lockfile holds no other version, and the frozen install passes with the exclude in place. | `pnpm install --frozen-lockfile` |
| R152-2 | behaviour | An install of the packed release in an empty folder gives `npm audit` with 0 vulnerabilities, and `tagreeve --version` prints 0.15.2. | `npm pack`, then `npm i <tarball>`, `npm audit` and `tagreeve --version` in a throwaway folder |
| R152-3 | behaviour | The server-container certificate tests pass on 1.5.0. | `pnpm e2e` on the server-container tests |
| R152-4 | behaviour | The `## 0.15.2` section has four parts in this order. **Fixes** names only the fixes that shipped in 0.15.2. **Field test of 0.15.1** gives the field-test results in fixture terms, keeps each field observation apart from each fixture check and says where each ran by kind, names no store, container ID or account, and states no cause the run did not establish, including for an absent container call. **Upgrading from 0.15.1** says what a user on 0.15.1 changes, and says no configuration change where none is needed. **Known in 0.15.2** names the one-package exception for `node-forge` 1.5.0, which ends on 2027-01-10 (#1914). The marker test checks all four parts. | `pnpm test` on `scripts/changelog-markers.test.ts` |
| R152-5 | gate | `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. | the three commands |

**Steps for the first mate after merge:** `node scripts/check-npm-dist-tag.ts 0.15.2`, then the Git-tag install in `AGENTS.md`. These run after CI publishes, so they are not part of this PR's checks.

**Issues:** #1913 (the next release, closed by the release pull request) and #1914 (remove the exception after 2027-01-10).
