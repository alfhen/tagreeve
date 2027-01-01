# Plan for 0.17.1

> **Status, 2027-01-02:** 0.17.0 is released. This plan takes one entry, R171: the release prep for 0.17.1, a patch after 0.17.0 that ships the `tagScriptFailed` fix for covered loads the browser ends with no response (#1947). The fix is merged on `main`, so the release is built from it. It has no release candidate, as 0.14.1, 0.15.1 and 0.15.2 were released. `AGENTS.md` keeps pointing at `docs/plan-0.18.0.md`, so this plan does not change the current-plan line.

0.17.1 is a patch release after 0.17.0. `tagScriptFailed` counted a script the server answered with an error status, but not a covered script the browser ended with no response. Chromium ends a load from a `serverHosts` or built-in vendor host with `net::ERR_BLOCKED_BY_ORB` and keeps no response when the host answers with an HTML or JSON page, or plain text with `nosniff`. 0.17.0 therefore passed a run whose tag script failed. 0.17.1 counts such a load as loaded and failed, with the status unknown, and its passing `--json` result names the counted hosts. Other browser-blocked requests are not counted. It adds no command, option, check, output shape or record field.

## Goals this release serves

From `docs/goals.md`. Checked against the goals and non-goals before this plan was written.

- **Report which tag manager tags fired or failed.** A covered script that the browser ends with no response is now a failed load for the `tagScriptFailed` check, where 0.17.0 passed it. The check warns, and a run with that check set to fail fails.
- **Be safe by default.** A run that loads a broken covered tag script is flagged by default, not only when its server answered with an error status.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** No key is added or removed. The passing `tagScriptFailed` result in `--json` names the counted hosts.
- **Non-goals.** None touched. The release changes no command, option or record, adds no hosted service, and adds no second interface.

No entry widens the product or touches a non-goal.

## Decisions

1. **Scope.** One entry, R171: the release prep for 0.17.1. The fix itself is already on `main` (#1947, commit `f3175ab`), so this plan adds no code change to the CLI.
2. **Release.** `0.17.1` under `latest`, with no release candidate, as 0.14.1, 0.15.1 and 0.15.2. Gated: the maintainer merges, and CI publishes.
3. **No new surface.** 0.17.1 adds no command, option, check, output shape or record field. A change that would need one waits for 0.18.0.
4. **No 0.18.0 code on `main` until 0.17.1 is published.** The 0.18.0 entries in `docs/plan-0.18.0.md` wait for the 0.17.1 release, not only for its version bump to merge. If 0.18.0 code lands on `main` first, the bump and release text are dropped and the fix ships alone under the next release.
5. **`tldts`.** 7.6.10 was published on 2026-12-19 at 22:11 UTC, which is under two weeks old at the release prep (2027-01-01, 23:49 UTC). The two-week rule therefore leaves 7.6.9 in place, and the PR says no `tldts` bump was due.
6. **`node-forge` exception.** The `node-forge@1.5.0` exclude in `pnpm-workspace.yaml` stays. It ends on 2027-01-10, which is after this release prep, so the PR says the exclude was not due for removal (#1914).

## Order

```mermaid
flowchart LR
  F["#1947 fix on main (f3175ab)"] --> R["R171: release prep for 0.17.1"]
  R --> M["Maintainer merge, then CI publishes 0.17.1"]
  M --> N["0.18.0 code reaches main"]
```

R171 merges after the fix, which is already on `main`. 0.18.0 code stays off `main` until 0.17.1 is published, not only until the version bump merges.

## R171 Release prep for 0.17.1

**Touches:** `package.json` (gated), `README.md`, `docs/cli.md`, `docs/design.md`, `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, and `site/demo/` only if `pnpm docs:test` shows a change. `pnpm-workspace.yaml` and `pnpm-lock.yaml` stay as they are (decisions 5 and 6). Gated: the maintainer merges it.

**Behaviour:** `scripts/bump-version.sh 0.17.1` sets the four version fields it names. The README `In 0.17.1` line, the `## 0.17.1` section of `CHANGELOG.md` and the design revision 68 and its milestone text are written by hand. The `## 0.17.1` section has three parts in this order. **Fixed in 0.17.1** names the blocked-load fix (#1947) and the new pass message. **Upgrading from 0.17.0** says a run that loads a tag script the browser blocked now warns, and fails where `tagScriptFailed` is set to fail. **Known in 0.17.1** names the read-only limit that stays until 0.18.0 (#1940, #1941). The marker test checks the section, its parts and the fix.

**Acceptance:**

| ID | Kind | Check | Command |
| --- | --- | --- | --- |
| R171-1 | behaviour | In a throwaway copy of the pre-bump parent `f3175ab` (as R170F-1 starts from its parent), `scripts/bump-version.sh 0.17.1` changes exactly four version fields: `version` in package.json, the README Status line, the current-release sentence in docs/cli.md and line 3 of docs/design.md, compared field by field in the diff. In a copy already at 0.17.1, a request for 0.17.0 is refused, and the file contents before and after match byte for byte. | `scripts/bump-version.sh` in throwaway copies, `git diff` and a before/after comparison of the copy |
| R171-2 | behaviour | The packed release installs from its absolute tarball path into a throwaway folder and `tagreeve --version` prints 0.17.1; `node-forge` resolves to 1.5.0 only. | `pnpm build`, `pnpm pack`, then `npm i` of the tarball in a throwaway folder, `./node_modules/.bin/tagreeve --version` and `npm ls node-forge` |
| R171-3 | behaviour | On the packed build, against the fixture's tag-scripts page in stub mode, a blocked HTML 404 script gives a `tagScriptFailed` result that warns with `blocked by the browser, status unknown`, and the run exits 0; with `tagScriptFailed` set to fail, the result fails and the run exits non-zero; a page whose scripts all load gives a passing result whose `--json` message names the counted hosts. Plain output is not the evidence for the pass message. | The packed CLI with `--json` on `fixtures/site`, reading the `tagScriptFailed` result and the exit code, once per setting |
| R171-4 | behaviour | The `## 0.17.1` section is above `## 0.17.0`, has the install line, its three parts in order, and names #1947 and the blocked-load message. | `pnpm test` on `scripts/changelog-markers.test.ts` |
| R171-5 | regression | `tldts` stays at 7.6.9 in the three packages, the `node-forge@1.5.0` exclude stays, and the PR says why each was or was not due. | Read `package.json`, `packages/recorder/package.json`, `packages/expect/package.json` and `pnpm-workspace.yaml`, and the npm publish dates of `tldts` 7.6.10 and `node-forge` 1.5.0 |
| R171-6 | gate | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e`, `pnpm docs:build` and `pnpm docs:test` pass on the release-prep commit. | The six commands |

**Steps after merge, once CI publishes:** `node scripts/check-npm-dist-tag.ts 0.17.1`, then two installs, each in its own disposable prefix: `npm i -g tagreeve` (the npm latest install) and `npm i -g --install-links github:alfhen/tagreeve#v0.17.1` (the Git-tag install in `AGENTS.md`). Each is followed by `tagreeve --version`, which must print 0.17.1. These run after CI publishes, so they are not checks on this PR. Until they pass, 0.17.1 is not verified as released.

**Issues:** #1947 is closed by the fix commit on `main`. This PR closes no issue. #1914 stays open until the `node-forge` exclude is removed on or after 2027-01-10.
