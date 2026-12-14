# Plan for 0.12.0-rc.3

0.12.0-rc.3 fixes what the 0.12.0-rc.2 field test found in the rc.2 changes. The field test ran on real stores, found no regression, and filed five issues, #1796 to #1800. Four are built here. #1800 is a new feature idea and goes to the backlog.

- **Shorter baseline text (#1796, #1797, #1798).** `run --baseline` text folds new and moved key path lines into one count line. `suite --baseline --json` prints the folded lines on stderr, as its text mode does. The `Baseline:` line leaves out a zero count of count changes.
- **Docs (#1799).** Two notes: platform telemetry can carry vendor library URLs, and a blocked library host also stops its vendor's collection requests.

0.12.0-rc.3 starts from `main` at `290f394` ("Release prep for 0.12.0-rc.2 (#1795)"). `docs/plan-0.12.0.md` stays the plan for 0.12.0: R120 there is the final release entry, and it runs after this plan.

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.12.0-rc.3`.

## Goals this release serves

From `docs/goals.md`:

- **Compare two runs, or a run against a saved baseline, per vendor and per event.** F123 keeps the drift lines of `run --baseline` readable after a site moves its pushes between frames.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** `--json` keeps every warning in `baseline.warnings` of `run`. F123 changes only text and the stderr log of `suite --json`, which is not structured output.
- **Be safe by default: fake identities, … every unknown destination flagged.** N123 tells a reader why `possibleRealData` can start failing with no change on their side.
- **Keep the core platform-neutral.** F123 is platform-neutral. N123 names Shopify's event collection as an example, as the reading-results guide already names Shopify features.

Non-goals this release comes close to:

- **Output tuned for people first.** F123 changes text. `run --json` keeps every line and field.

No entry widens the product or touches a non-goal.

## Triage

The field test notes are not in the repo: they name real stores. The issues restate each finding with fixture terms only. Each claim about the code was checked against `main` at `290f394`.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1796 key path lines flood `run --baseline` text | rc.3 | F123 | 90 of 115 warning lines in one run were `new path` lines. Follows up #1781. |
| #1797 `suite --baseline --json` prints every line on stderr | rc.3 | F123 | Same fold, same code. `suite.json` holds no warnings, so stderr is a log. |
| #1798 `; 0 count changes, not drift` | rc.3 | F123 | Edits the line next to F123's lines in `formatSummary` and the same `docs/cli.md` paragraph, so it is in the same entry. Follows up #1784. |
| #1799 docs notes | rc.3 | N123 | Docs only. Its third note, that path lines are keyed by frame, is dropped: F123 folds those lines. |
| #1800 drift lines could point at a `vendorHostBlocked` flag | backlog | none | A new text feature, not a fix of an rc.2 change. |
| #1785 a way to pass a Chromium flag | not built | none | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1787 a Docker socket permission error | not built | none | Not seen in the field. Stays in Known. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names them. `--tracker-list` covers a site that needs them. |

### Code facts

Checked against `main` at `290f394`.

- **The cause of #1796 differs from the report.** `diffPushes` in `packages/expect/src/diff.ts` keys a push node by epoch, event, push kind and frame (`pushNodes`). A node on one side only gives a `removed event` or `new event` line and no path lines, and `foldFrameMoves` folds such a pair. A path line comes from a node on both sides: `compare` lists each key path the run's node has and the baseline's node lacks. On the field store an event already had a main-frame push in the baseline with fewer key paths. When the full push moved to the main frame, the main-frame node gained every key, and each one printed as `new path ... [epoch <e>, frame main, kind object]`. A probe with two pushes of one event gave exactly that. A comment on #1796 says so.
- **Text folding today.** `formatSummary` in `packages/cli/src/summary.ts` prints `foldFrameMoves(b.warnings)` one line each, then the `changes` lines, and the `warned` count of its `Result` line counts the same folded list. `PATH_WARNINGS` and `foldPathWarnings` in `packages/cli/src/suite.ts` fold the `dataLayer missing path`, `new path`, `moved path` and `type change` lines of a cell into one `dataLayer paths changed: <counts>. Run with --json for the paths.` line, and the frame moves into one `dataLayer events moved frame: ...` line. The cell loop of `suiteCommand` calls `args.json ? result.warnings : foldPathWarnings(result.warnings)` and prints each as `Warning: <cell>: <line>` on stderr. `suite.json` cells hold no warnings.
- **Tests that state the current text.** `e2e/datalayer-diff.e2e.test.ts` expects `dataLayer missing path ecommerce.value` in `run --baseline` text. `packages/cli/src/suite.test.ts` has `suite --baseline --json keeps every per-path warning and the same baseline objects`. `e2e/baseline.e2e.test.ts` matches the `Baseline:` line with a regular expression that needs the count-change part. `e2e/baseline-warning-count.e2e.test.ts` checks that the `Result` line counts the warning lines shown, and its formula changes when the one `new path` line of `datalayer-build-b` folds. Cases that expect `; <n> count changes` with 0 change too: `baseline.test.ts`, `summary.test.ts`, `suite.test.ts` and `report/suite.test.ts` hold such cases. The builder finds the full set by a test run and lists it in the commit message.
- **The `Baseline:` line.** `formatSummary` prints `Baseline: <drift|no drift> (<a> added, <r> removed; <c> count changes, not drift)`, and `1 count changes` for one. `formatSuiteTable` in `suite.ts` prints `<cell>: <file>: <a> added, <r> removed; <c> count changes, not drift` under "Baseline drift". The drift box of the suite HTML report in `packages/cli/src/report/suite.ts` prints `Baseline drift from <file>: <a> added, <r> removed; <c> count changes, not drift.`
- **Fixtures.** `datalayer-build-a` and `datalayer-build-b` give one `dataLayer new path extra.(other)` line, a `missing path ecommerce.value` line and a `type change value` line, and an `add_to_cart` frame move. One new path folds one line into one line, so it shows no shorter output and does not reproduce the #1796 cause.
- **Docs.** The "Blocked vendor hosts:" paragraph of `docs/cli.md` already names `s.pinimg.com` and says a blocked `www.googletagmanager.com` stops the whole container. The `possibleRealData` bullet of `docs/guide/reading-results.md` explains `(first party)`. The suite `baseline` field paragraph of `docs/cli.md` gives the count text `1 added, 2 removed; 2 count changes, not drift`. `bat.bing.com` is a vendor host only through the built-in tracker list, not the decoders table, and it serves both the UET library and its collection requests. Neither doc says that a platform's own telemetry can carry a library URL, or that a blocked library host stops the vendor's collection requests, so the collection host gets no flag.

## Decisions

Taken by the plan author on the maintainer's instruction to put the fixes related to this release in rc.3. The maintainer may change any of them at the plan review.

1. **Scope.** #1796, #1797, #1798 and #1799. #1800 goes to the backlog. #1785, #1787 and #1760 are not built.
2. **Versions.** No record, suite or baseline field changes. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1.
3. **F123, `run --baseline` text: missing paths and type changes stay, new and moved paths fold.** A `missing path` or `type change` line says the page may have stopped sending something a tag reads, so `run` text keeps each one. A `new path` or `moved path` line adds or moves a key, so `run` text folds them into one line, `dataLayer new or moved paths: <n> new, <m> moved. Run with --json for the paths.`, with only the parts whose count is above 0, after the other warning lines. With no such line, nothing is added. Folding every path kind, as the suite does, was weighed and refused: a run of one scenario is where a reader looks for the one missing key. The `Result` line counts the lines shown. `run --json` keeps every line in `baseline.warnings`.
4. **F123, `suite --baseline --json` stderr is folded too.** The cell loop prints `foldPathWarnings(result.warnings)` in both modes. A reader who needs each line runs `run --baseline --json` for the cell. `suite.json` and stdout do not change.
5. **F123, the `Baseline:` line.** #1798 asks only for the 0 case. The singular for 1 is a small fix on the same line, so it is in. With 0 count changes the text reads `(<a> added, <r> removed)`, with no part after a semicolon. With one it reads `1 count change, not drift`. The run summary, the suite "Baseline drift" block and the suite HTML drift box follow the same rule. `countChanges` in `--json` and `suite.json` stays, also when 0.
6. **F123 owns the shared fold code.** `foldPathWarnings` and `PATH_WARNINGS` move from `suite.ts` to `packages/cli/src/diff.ts`, next to `foldFrameMoves`, and the new run fold sits next to them. The text format of each line stays in one file.
7. **N123 is docs only.** It adds one sentence to the "Blocked vendor hosts:" paragraph of `docs/cli.md` and one to the `possibleRealData` bullet of `docs/guide/reading-results.md`.
8. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and RC123 writes the section.
9. **Closing keywords.** F123 closes #1796, #1797 and #1798, each on its own line. N123 closes #1799. The plan PR has no closing keyword.
10. **Release.** `0.12.0-rc.3` under `next`, a short supervised field check, then R120 of `docs/plan-0.12.0.md`. This plan PR points the current-plan line of `AGENTS.md` here.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: F123, N123"] --> RC["RC123: release prep for 0.12.0-rc.3"]
  RC --> R["R120 of plan-0.12.0.md: release prep for 0.12.0"]
```

One wave, then the release candidate, then the final release of the 0.12.0 plan.

- **Wave 1 holds two entries.** They share one file, `docs/cli.md`: F123 edits the run baseline paragraph and the suite `--baseline` row; N123 edits the "Blocked vendor hosts:" paragraph. No other file is shared.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for rc.3:

- **No store data.** The field test ran on real stores. No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool, its server hosting provider or its text. Tests use fixture terms only. A public vendor host, such as `s.pinimg.com`, may be named. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**F123 Shorter baseline text (#1796, #1797, #1798).** Round cap 3. Touches: `foldFrameMoves`'s neighbours in `packages/cli/src/diff.ts` (`PATH_WARNINGS` and `foldPathWarnings` moved in from `suite.ts`, and a new `foldRunPathWarnings`), with cases in `diff.test.ts`; in `packages/cli/src/suite.ts` the removal of `PATH_WARNINGS` and `foldPathWarnings`, their import, the warning line of the cell loop of `suiteCommand`, and the count line of the "Baseline drift" block of `formatSuiteTable`, with cases in `suite.test.ts` (the test `suite --baseline --json keeps every per-path warning and the same baseline objects` is renamed and its stderr assertions changed); in `packages/cli/src/summary.ts` the `Baseline:` line, the `baseline.warnings` loop and the `warned` count of `formatSummary`, with cases in `summary.test.ts`; the drift box text in `packages/cli/src/report/suite.ts` and `report/suite.test.ts`; `e2e/baseline-path-fold.e2e.test.ts` (new) with a new fixture page `fixtures/site/public/datalayer-frame-gain.html`, its route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md` (each appended at the end), and a scenario pair for it under `e2e/scenarios/`; existing tests, e2e files and `site/demo/` records that state the old text, among them the `Baseline:` match in `e2e/baseline.e2e.test.ts`; in `docs/cli.md` the run baseline paragraph (the `Baseline` block sentence and the dataLayer sentences), the suite `--baseline` row and the suite `baseline` field paragraph.
Closes #1796
Closes #1797
Closes #1798
- Follows Decisions 3 to 6.
- `run --baseline` text prints each `dataLayer missing path` and `dataLayer type change` line, and folds the `dataLayer new path` and `dataLayer moved path` lines into one `dataLayer new or moved paths: <n> new, <m> moved. Run with --json for the paths.` line after the other warnings.
- `suite --baseline --json` prints the same folded lines on stderr as its text mode.
- The `Baseline:` line, the suite count line and the HTML drift box leave out the count-change part at 0 and say `1 count change` for one.
- The new fixture page reproduces the #1796 cause: with `?v=a` an event has its full push in an embedded frame and a one-key push in the main frame; with `?v=b` the full push is in the main frame only, with at least two keys more than the one-key push and one key of the old full push dropped.
- The docs say which lines `run` text folds and why, and that `suite --json` stderr is folded and `run --baseline --json` keeps each line.
Invariants: `BaselineSummary.warnings`, `suite.json`, `--json` stdout, drift, cell status and exit codes are unchanged. No key path or value is printed in a folded line. A run with no new or moved path prints no fold line.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| F123-1 | behaviour | `formatSummary` with warnings of 1 missing path, 1 type change, 3 new paths and 1 moved path prints the missing path line, the type change line and `dataLayer new or moved paths: 3 new, 1 moved. Run with --json for the paths.`, and no `new path` or `moved path` line. Its `Result` line counts 3 warnings. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts`. The case fails on `main`. |
| F123-2 | error path | With only missing paths, no fold line is printed. With only new paths, the line reads `dataLayer new or moved paths: 2 new. Run with --json for the paths.` | The same file. |
| F123-3 | behaviour | A suite cell in `--json` mode with path warnings and a frame move (the test adds a baseline push in another frame, since `pathSuite` makes none by itself) prints the same `Warning:` lines on stderr as in text mode, and stdout holds the same manifest as before. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts`. The case fails on `main`. |
| F123-4 | behaviour | With 1 added, 2 removed and 0 count changes, `formatSummary` prints `Baseline: drift (1 added, 2 removed)`, `formatSuiteTable` prints `<cell>: <file>: 1 added, 2 removed` and the HTML drift box ends `1 added, 2 removed.` With 1 count change each says `1 count change, not drift`, and with 3 `3 count changes, not drift`. | `summary.test.ts`, `suite.test.ts` and `report/suite.test.ts`. Each 0 and 1 case fails on `main`. |
| F123-5 | regression | `foldPathWarnings` gives the same lines as on `main` for the cases `suite.test.ts` has today, after the move to `diff.ts`. | `pnpm exec vitest run --project unit packages/cli/src/diff.test.ts packages/cli/src/suite.test.ts`. |
| F123-6 | behaviour | A baseline saved from the `?v=a` scenario of the new page and a `run` of the `?v=b` scenario against it exit 0. The text first holds the `missing path` line of the dropped key, then `dataLayer new or moved paths: <n> new` with `<n>` of 2 or more, and no `new path` line. `--json` holds each `new path` line. | `e2e/baseline-path-fold.e2e.test.ts`. It fails on `main`. |

Acceptance: F123-1 and F123-6 pass and fail on `main`.
QA: save a baseline from one fixture scenario, run a second against it in text and `--json`, then run a one-cell suite with `--json`, and check what each prints on stdout and stderr against `docs/cli.md`.

**N123 Docs: telemetry echoes and blocked library hosts (#1799).** Round cap 2. Touches: one sentence at the end of the "Blocked vendor hosts:" paragraph of `docs/cli.md`; one sentence at the end of the `possibleRealData` bullet of `docs/guide/reading-results.md`.
Closes #1799
- `docs/cli.md`: a blocked library host also stops the vendor's collection requests, so the collection host gets no flag of its own. For example, with `s.pinimg.com` blocked, the Pinterest library never loads and no request reaches `ct.pinterest.com`. Microsoft UET loads its library and sends its hits on one host, `bat.bing.com`, so that host gets the flag.
- `reading-results.md`: a platform's own telemetry, such as Shopify's event collection, can copy the URLs of loaded scripts into its body. A vendor library URL can hold a hashed value, so `possibleRealData` can find it in that body, marked `(first party)`, though the library load itself is not checked. The check can start failing with no change on your side.
Invariants: No code or test changes. The docs build and docs tests pass.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| N123-1 | behaviour | The "Blocked vendor hosts:" paragraph says a blocked library host stops the vendor's collection requests, with `ct.pinterest.com` as the example. | `grep -n "ct.pinterest.com" docs/cli.md` shows the sentence in that paragraph. It finds nothing on `main`. |
| N123-2 | behaviour | The `possibleRealData` bullet says platform telemetry can carry a library URL with a hashed value, and that the library load itself is not checked. | `grep -n "telemetry" docs/guide/reading-results.md` shows the sentence in that bullet. It finds nothing on `main`. |
| N123-3 | regression | `pnpm docs:build` and `pnpm docs:test` pass. | Run both. |

Acceptance: N123-1 and N123-2 pass and find nothing on `main`, and N123-3 passes. No e2e: the entry changes no code.

## Release

**RC123 Release prep for 0.12.0-rc.3.** Written as its own entry after every entry above has merged. It runs `scripts/bump-version.sh 0.12.0-rc.3`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.12.0-rc.3` section of `CHANGELOG.md` from the PR lines, with these parts:

- **Fixes in 0.12.0-rc.3**, one item per issue, each naming its issue and PR.
- **Field test of 0.12.0-rc.2**, in general words: what ran, on how many stores, that it found no regression, which rc.2 changes were checked on a real store, what it could not check (`and 1 more group`, `net::ERR_ADDRESS_INVALID`, `net::ERR_BLOCKED_BY_CLIENT`, one host with two codes, the server reporter in a GTM workspace, #1787), and the five issues it filed. No store, host, container, consent tool or hosting provider is named.
- **Upgrading from 0.12.0-rc.2**, with every upgrade note under Flagged concerns.
- **Known in 0.12.0-rc.3**: the items of "Known in 0.12.0-rc.2" that still hold, plus #1800 as backlog.

It updates the README status and an "In 0.12.0-rc.3" block, and writes `docs/design.md`: the revision line, §15 item 12, §15.12 (a bullet per entry), and the §11 baseline paragraph (which path lines `run` text folds, the folded stderr of `suite --json`, and the `Baseline:` line at 0 and 1 count changes). It adds a `describe('0.12.0-rc.3')` block to `scripts/changelog-markers.test.ts`, as the 0.12.0-rc.2 block does: the section is above `0.12.0-rc.2` with the `@next` install line, Fixes names #1796 to #1799, the field test part names #1796 to #1800, Upgrading has the notes, Known names #1785 and #1760, and the marker check passes. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so the maintainer merges it, and CI publishes it under `next`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.12.0-rc.3` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass.

## After the PRs

After CI publishes 0.12.0-rc.3, run `node scripts/check-npm-dist-tag.ts 0.12.0-rc.3` and the install check in `AGENTS.md`.

A short field check of rc.3, supervised by the maintainer, before R120 of `docs/plan-0.12.0.md`:

- **F123.** On a store whose pushes moved frame, `run --baseline` text prints missing paths one by one and new paths as one count line, and a one-cell `suite --baseline --json` prints the folded lines on stderr.
- **F123.** A drifted run with no count changes prints `Baseline: drift (<a> added, <r> removed)`.

## Flagged concerns

Upgrade notes (the release notes list these):

- **`run --baseline` text folds new and moved key path lines** into one count line. Missing paths and type changes still print one by one. `run --json` keeps every line.
- **`suite --baseline --json` prints the folded lines on stderr**, as text mode does. Run `run --baseline --json` for each line.
- **The `Baseline:` line** leaves out `; 0 count changes, not drift` and says `1 count change` for one. A script that matches these texts changes. `--json` does not.

Risks:

- **A new key path that matters is folded.** A new key a tag needs is shown only as a count in `run` text. The fold line says to run with `--json`, and a missing key, which breaks a tag, still prints by name.
- **`suite --json` stderr loses detail.** A CI job that kept the lines for its log must run `run --baseline --json` for the cell. `suite.json` never held them.

## Out of scope

| Item | Why it waits |
| --- | --- |
| #1800 drift lines that point at a `vendorHostBlocked` flag | A new text feature. Backlog. |
| Comparing an event's key paths across frames in a baseline | `diff --across-frames` does it for two records. In a baseline it would change drift and warning semantics, so it needs its own design. |
| Warnings in `suite.json` | A schema change. `run --baseline --json` has every line. |
| #1785 a way to pass a Chromium flag | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1787 a Docker socket permission error | Not seen in the field. |
| #1760 more Microsoft UET paths | No Microsoft doc names them. `--tracker-list` covers a site that needs them. |
