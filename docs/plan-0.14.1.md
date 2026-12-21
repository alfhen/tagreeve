# Plan for 0.14.1

> **Status, 2026-12-21:** the captain chose to release 0.14.1 without #1853. E141 moves to 0.14.2 and is not part of 0.14.1; its entry is under Deferred to 0.14.2. This plan file ships in the R141 PR. The node-forge pin ships now under a one-package exception to `minimumReleaseAge` (1.4.5 is inside the two-week rule until 2026-12-28), and the field test of 0.13.1 ships in the notes (#1849). R141 does not wait for E141.

0.14.1 is a patch release after 0.14.0. It takes the `node-forge` update and the release text that #1849 asks for. The fix for one false alarm of `possibleRealData`, #1853, moves to 0.14.2.

- **Deferred to 0.14.2: ignore the build hash of Meta's config URL in a site's own telemetry (#1853).** `possibleRealData` can fail at random when a request copies the URL of Meta's config script into a field. The `hme` value on that URL is a build hash, not a visitor's data.
- **Update `node-forge` to 1.4.5 and add the field test of 0.13.1 to the notes (#1849).** 1.4.5 fixes advisories that cover 1.4.4. The two-week rule would allow it from 2026-12-28. The captain chose to release on 2026-12-21 under a one-package exception.

The plan was written from `main` at `5ada344` ("chore: release 0.14.0"), after `v0.14.0` shipped.

Each item is one PR. A PR is done when its acceptance tests pass in CI, a second agent's review reports no blockers or majors, and it is squash-merged. The release is cut as `0.14.1` under `latest`, with no release candidate, like 0.12.1, 0.12.2 and 0.13.1.

## Goals this release serves

From `docs/goals.md`. The E141 goals (a steady `possibleRealData`) belong to 0.14.2 and are not served by this release.

- **Express expected behaviour as data, and report pass or fail with evidence.** R141 checks the packed release with `npm audit` and shows which tldts suffix rules change.
- **Make it easy to change a GTM config reliably.** R141 changes no check, so every check on a site behaves as it did on 0.14.0, apart from the suffix rules named in the changelog.
- **Be safe by default.** R141 keeps `npm audit` clean after an install.
- **Keep the core platform-neutral.** R141 adds no platform-specific rule.

No entry widens the product or touches a non-goal.

## Triage

Each claim about the code was checked against `main` at `5ada344`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1853 `possibleRealData` flags Meta's build hash in first-party telemetry | 0.14.2 | E141 | Moved from 0.14.1 by the captain's choice. A random failure makes a CI run unreliable. The issue's fixture body reproduces it on `main`. |
| #1849 `node-forge` 1.4.5 and the field test of 0.13.1 in the notes | 0.14.1 | R141 | The pin and the release prep are both gated. 1.4.5 is past the two-week rule from 2026-12-28. The captain's exception releases it on 2026-12-21. |
| #1854 optional keys in saved baselines | next minor | none | It adds an opt-in marker to the baseline format. That is new interface, not a fix. |
| #939 compare values of non-identity keys | not built | none | A new feature. It needs the value classes of 0.14.0 in use first. |
| #938 link a `dataLayer` push to its tag reports and hits | not built | none | A feature of its own size. |
| #1760 more Microsoft UET paths | not built | none | Tracker entries link to the vendor's docs, and no Microsoft doc names the paths. |
| #1442 a page can hide the untrapped list | not built | none | A known limit. Revisit only when a real site hides the signal by accident. |
| #362 an MCP server | not built | none | `AGENTS.md`: CLI only. |
| #1499 pipeline ledger | not built | none | Not product work. |

### Code facts

Checked against `main` at `5ada344`.

- **The scan.** `findForeignData` in `packages/expect/src/evaluate.ts` scans the URL and the body of each request for an email, a phone or a hash that is not the run identity's. `bodyTexts` gives the whole body as one text and each JSON or form leaf as another. A JSON string that holds JSON is one leaf. The scan reads percent-encoded layers and JSON escapes (`percentLayers`, `jsonUnescaped`), so a value must be blanked in the raw text before `bodyTexts` reads it.
- **The library load.** A `script` request whose path passes `isLibraryLoadPath` (`packages/core/src/library.ts`, which names `signals/config/<id>`) is skipped whole. Any other request to the same URL is scanned, `hme` included.
- **The error report.** `withoutMetaBuildHash` (0.13.1, #1839) blanks the 64 hex characters after `hme=` in the query of a request to `connect.facebook.net` with the path `/log/error`. It returns early for any other host or path, and it never reads a body. `withoutPluginEventId` is the model for blanking a body before the scan. `stable` keeps the texts before any blanking, because `findStableHashes` must not change.
- **The reproduction.** On `main`, a `POST` to `http://localhost:3000/api/event/collect` with the body of #1853 gives one finding: one hash in `payload.listener_registrations[]` at `localhost`. With another hash in `payload.email_hash` it gives two. The same URL as a plain JSON field, with `\/` escapes, as a form field and as the URL of a `fetch` request gives one finding each.
- **Tests that state the old behaviour.** "possibleRealData ignores hashes in script load URLs" in `evaluate.test.ts` expects an `image` request to the config URL with `hme` to fail. The `describe` block "the build hash in an error report of Meta's library" holds the 0.13.1 cases. Its "in a body" case expects a config URL inside a stack trace in a `POST` body to be reported.
- **Docs.** The `possibleRealData` paragraph of `docs/cli.md` names the `/log/error` rule. The `possibleRealData` item of `docs/guide/reading-results.md` says that a platform's telemetry can copy script URLs into its body, and that the check can start failing with no change on the site (#1799). `docs/design.md` §13 has "The build hash in an error report of Meta's library".
- **`node-forge`.** `packages/recorder/src/server-container/ca.ts` is the only import. `package.json` and `packages/recorder/package.json` pin 1.4.4, and `deps.test.ts` checks that the two agree. `@types/node-forge` is 1.3.14. `minimumReleaseAge` in `pnpm-workspace.yaml` is 20160 minutes, two weeks. 1.4.5 is the newest version. It was published on 2026-12-14, so pnpm takes it from 2026-12-28. On 2026-12-20, GitHub's advisory database lists no advisory against 1.4.4.
- **Release text.** "Known in 0.14.0" points at "Known in 0.14.0-rc.1", which still holds the `node-forge` item and the item "The build hash rule trusts the name `hme`". No changelog section holds the field test of 0.13.1. `scripts/changelog-markers.test.ts` has one `describe` block per release.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #1849 for 0.14.1. #1853 (E141) moves to 0.14.2 and is not built here. No other issue is built. See Triage.
2. **Patch rules (0.14.1).** No new command, option, check, note value, vendor key, flag kind, JSON field or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. **(0.14.2)** One change can show on a site: E141 can pass a run that failed at random. E141 cannot make a run fail that passed on 0.14.0.
3. **E141 (0.14.2), where the hash is ignored.** A config URL is `http` or `https`, the host `connect.facebook.net` in any letter case, the path `/signals/config/<digits>`, and a query. Before the scan, the 64 hex characters after `hme=` in its query are blanked when the config URL is a whole value:
   - the request URL, for a request that is not already skipped as a library load;
   - the whole value of a query parameter, a form field or a multipart text field;
   - the whole value of a JSON string at any depth, also inside a JSON string that holds JSON, as in #1853.

   The URL may be written with `\/` for `/`, or percent-encoded once or twice. The `=` and the `&` may be plain or percent-encoded once or twice, as the `/log/error` rule reads them.
4. **E141 (0.14.2), what is still reported.** Every other parameter of the same URL, so a hash under another name on that URL is found. Another host, such as `connect.facebook.net.shop.example`. Another path. Another name, such as `xhme` or `hmx`. A config URL inside longer text, such as a stack trace: whole values follow the words of #1853 and keep every 0.13.1 case of the `/log/error` rule. A longer hex run is not a finding, as on `main`, which matches exactly 64 hex characters; the 0.14.0 result is kept. The `/log/error` rule and the `script` library rule do not change.
5. **E141 (0.14.2), stable hashes.** `stable` keeps the texts before the blanking, so `findStableHashes` does not change.
6. **E141 (0.14.2), the existing control.** The `image` case of "possibleRealData ignores hashes in script load URLs" changes on purpose. Its URL gets a second hash under another name, and the `script` case gets the same URL with the same second hash, so the two cases together prove that only a `script` load is skipped whole. The commit message and the PR body say so.
7. **R141, the version.** `node-forge` goes to 1.4.5 in both `package.json` files and the lockfile, as its own commit. The start date is 2026-12-21 under the captain's one-package exception, not 2026-12-28. If a newer version is out and past the two-week rule by then, the builder checks its advisories, takes it and says so in the PR body. `@types/node-forge` stays. The dependency files and the release prep are both gated, so one PR saves the maintainer a merge, as R131 did.
8. **R141, the release text.** The `## 0.14.1` section has a part "Field test of 0.13.1" from #1849, in fixture terms, with what was not tested. "Known in 0.14.1" names its open items itself, from 0.14.0 and 0.14.0-rc.1, and points at no other `Known in` section, because those carry the `node-forge` item. It holds neither the `node-forge` item nor a line that says no field test of 0.13.1 has run. It names #1853 as moved to 0.14.2, and nothing else about the build hash. The Fixes part holds no #1853 entry.
9. **CHANGELOG and design.** E141 (0.14.2) does not edit `CHANGELOG.md` or `docs/design.md`. Its PR body ends with `CHANGELOG: <one line>`. R141 writes the section and the design text.
10. **Closing keywords.** E141, in its 0.14.2 PR, closes #1853. R141 closes #1849. Each is on its own line. The plan PR has no closing keyword.
11. **Release.** `0.14.1` under `latest`, with no release candidate. This plan PR points the current-plan line of `AGENTS.md` here.

## Order and waves

```mermaid
flowchart LR
  P["Plan PR"] --> R["R141: node-forge and release prep for 0.14.1, on 2026-12-21"]
  R --> N["0.14.2: E141, not built for 0.14.1"]
```

The plan PR, then the one release entry, R141. E141 is for 0.14.2.

- **0.14.1 is R141 alone.** The captain chose to release without #1853, so no E141 change is built or merged for this release.
- **R141 does not wait for a date or for E141.** The captain chose to ship now, and the one-package exception to `minimumReleaseAge` covers node-forge 1.4.5. The version bump releases `main` as it stands, so no #1853 change may land on `main` before 0.14.1 is published.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.14.1:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool or its text. Tests use fixture terms only, such as `shop.example`.
- **Patch rules.** See Decision 2.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test whose expected result the entry alters.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **The PR body ends with `CHANGELOG: <one line>`.**
- **Before asking to merge,** the builder and the reviewer run `node scripts/gated-paths.ts origin/main`.

## PRs

### Deferred to 0.14.2

**E141 Ignore the build hash of Meta's config URL (#1853).** Moved to 0.14.2 by the captain's choice; not built for 0.14.1. Round cap 2. Touches: in `packages/expect/src/evaluate.ts` one new helper beside `withoutMetaBuildHash` and the `blanked` line in `findForeignData`; in `evaluate.test.ts` a new `describe` block after "the build hash in an error report of Meta's library", and the `image` and `script` cases of "possibleRealData ignores hashes in script load URLs", which share one config URL with the same second hash; one sentence in the `possibleRealData` paragraph of `docs/cli.md`, after the `/log/error` sentences; the platform telemetry sentences of the `possibleRealData` item in `docs/guide/reading-results.md`.
Closes #1853 in its 0.14.2 PR
- Follows Decisions 3 to 6.

Invariants: every finding in a request without an exact config URL is as on `main`. The `script` library rule, the `/log/error` rule, the plugin event ID rule, the inner names and `findStableHashes` behave as on `main`. No value is printed.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| E141-1 | behaviour | `findForeignData` finds nothing in a `POST` to `http://localhost:3000/api/event/collect` with the body of #1853: `schema_id` is `storefront_observer_events/1.1`, and `payload.listener_registrations[]` holds one JSON string whose `source.script_url` is `https://connect.facebook.net/signals/config/100000000000001?v=2.9.451&r=stable&domain=localhost&hme=<64 hex>`. The same holds for the URL as a plain JSON field, with `\/` escapes, as a form field percent-encoded once or twice, as a multipart text field, as a whole query value and as the URL of a `fetch` request. `possibleRealData` passes for each. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| E141-2 | error path | With another hash in `payload.email_hash`, the body of #1853 gives one finding of one hash, in `payload.email_hash` only. A hash under another name on the same config URL is found. The hash is still found on `connect.facebook.net.shop.example`, on `/signals/other/<id>`, under `xhme` and `hmx`, and inside longer text such as `at load (<config URL>:1:2)`. Each input is first checked to hold the 64 hex characters. A 65-character hex run gives the same findings as on `main`. | The same file. |
| E141-3 | regression | Every case of "the build hash in an error report of Meta's library" passes unchanged, its "in a body" case included. A `script` request to the config URL is skipped as before. | The same file. |
| E141-4 | regression | The `image` case of "possibleRealData ignores hashes in script load URLs" and the `script` case of the same test, both on the config URL with the same second hash under another name, behave as follows: the `image` case still fails `possibleRealData`, and the `script` case passes. | The same file. |

Acceptance: E141-1 passes and fails on `main`, and E141-2 to E141-4 pass.

### Release

**R141 Update `node-forge` and prepare 0.14.1 (#1849).** Round cap 2. Written on 2026-12-21, with this plan file. It does not wait for E141, which moved to 0.14.2. Gated: the maintainer merges it, and the merge publishes 0.14.1. Touches: `package.json`, `packages/recorder/package.json` and `pnpm-lock.yaml` (`node-forge` at the version Decision 7 selects, its own commit); and, as a separate commit only when R141-5 finds a newer eligible version, `tldts` in the three manifests `package.json`, `packages/recorder/package.json` and `packages/expect/package.json`, with `pnpm-lock.yaml`; the files `scripts/bump-version.sh 0.14.1` writes; the `## 0.14.1` section of `CHANGELOG.md`; the README status line and one "In 0.14.1" entry; `docs/design.md` (the revision line, §15 item 14 and §15.14); `pnpm-workspace.yaml` (the exception and its comment); `docs/plan-0.14.1.md` (this file, which the captain chose to include); a `describe('0.14.1')` block in `scripts/changelog-markers.test.ts`; `site/demo/` only if `pnpm docs:test` shows a change.
Closes #1849

- The CHANGELOG section has an opening paragraph, Fixes, Field test of 0.13.1, Upgrading from 0.14.0 and Known in 0.14.1.
- **Fixes:** `node-forge` at the version Decision 7 selects, under the one-package exception, and `tldts` 7.6.6.
- **Field test of 0.13.1:** the results and the not-tested list of #1849, in fixture terms.
- **Upgrading from 0.14.0:** the 51 private suffix rules that `tldts` 7.6.6 changes, named in full, with the example of a host that changes its registrable domain. On arm64, run `tagreeve server-container build` after the upgrade.
- **Known in 0.14.1:** see Decision 8.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R141-1 | behaviour | Both `package.json` files pin `node-forge` at the version Decision 7 selects, the lockfile holds no other version, and the certificate tests pass. | `pnpm install --frozen-lockfile && pnpm exec vitest run --project unit packages/recorder/src/server-container`. |
| R141-2 | behaviour | An install of the packed release in a new folder gives an `npm audit` with no `node-forge` finding. The `npm ls` output of `node-forge` and `tldts` is kept with it, so the audit names the installed versions. | `pnpm build`, then `pnpm pack` as CI does (`.github/workflows/ci.yml`), then `npm i <tarball>` and `npm audit --json` in a temporary folder. It needs the network, so it is a check by hand and not a test. |
| R141-3 | behaviour | The `0.14.1` section has the part "Field test of 0.13.1". Its "Fixes" part holds no `#1853` entry. "Known in 0.14.1" names its open items itself: it holds neither the `node-forge` item, nor a line that says no field test of 0.13.1 has run, nor a `Known in` reference to another section. | The new block in `scripts/changelog-markers.test.ts`. |
| R141-4 | behaviour | The release and docs checks pass. | `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test`. |
| R141-5 | behaviour | `tldts` in the root, `packages/recorder` and `packages/expect` package files pins the newest version that is at least two weeks old during release prep. If a newer eligible version exists, R141 takes it in those three files and the lockfile, as its own commit; if not, current pins stay as they are. No explanation waives a due update. | `npm view tldts time --json` during release prep, compared with the three files. It needs the network, so it is a check by hand and not a test. |
| R141-6 | behaviour | Under `tldts` 7.6.6 with `allowPrivateDomains`, the registrable domain of a host under each of the 51 suffix rules named in CHANGELOG 0.14.1 changes as that section says. No other host of the 9,154 checked changes. | A script that compares the 7.6.4 and 7.6.6 packages on those hosts, with the output kept as evidence with the npm install output. |

Acceptance: R141-1 to R141-6 pass.

## After the PRs

After CI publishes, run `node scripts/check-npm-dist-tag.ts 0.14.1` and the install check in `AGENTS.md`. **(0.14.2)** A later field test checks that no accept run on a store whose telemetry lists loaded scripts fails on `payload.listener_registrations[]`, and covers one plain GTM setup.

## Flagged concerns

- **(0.14.2) No vendor doc names `hme`.** The value is the same on every load and for every visitor, and it never matches the run identity. That is the evidence that it is a build hash. A hash of personal data put under `hme` on that exact URL would be missed.
- **(0.14.2) A config URL inside longer text is still counted.** A site's own error telemetry with a stack trace that names the URL can still fail at random. Widen the rule only when a real site shows it.
- **R141 needed the exception.** pnpm refuses 1.4.5 before 2026-12-28. The captain's one-package exception lets 0.14.1 ship on 2026-12-21.
- **`npm audit` on 0.14.0 may report 1.4.4.** The 0.14.0 notes already say why Tagreeve is not exposed. 0.14.1 ships 1.4.5.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A config URL inside longer text | No real site has shown it. |
| #1853 | E141, moved to 0.14.2 by the captain's choice. |
| #1854 | New interface, for the next minor. |
| #938, #939, #1760, #1442, #362, #1499 | See Triage. |
