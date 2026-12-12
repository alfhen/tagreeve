# Plan for 0.12.0

0.12.0 is a minor release after 0.11.3. It builds the four field-test items that 0.11 left for later. Each one adds an option or an output field, so none fit a patch release:

- **Drifted keys in the suite (#1735).** `suite --baseline` lists the drifted keys of each cell, as `run --baseline` does, in the text output, `suite.json` and the HTML report.
- **Grouped `possibleRealData` findings (#1758).** The check message groups findings by field and host, with a count, so one value copied to many requests shows where it went.
- **A pause between suite cells (#1737).** `suite --pause <duration>` waits between cells, for a store that rate-limits its cart requests.
- **The `withdraw` gap (#1738).** A scenario option sets the wait between accept and the withdraw click in the consent matrix `withdraw` cell.

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.12.0-rc.1`, field-tested, and then released as `0.12.0`.

0.12.0 starts from `main` at `79ddd25` ("Release prep for 0.11.3 (#1773)").

## Goals this release serves

From `docs/goals.md`:

- **Compare two runs, or a run against a saved baseline, per vendor and per event.** K120 shows which keys drifted in each suite cell, without a rerun.
- **Be safe by default: fake identities, … every unknown destination flagged.** G120 makes a `possibleRealData` finding say where a value went, still with no value printed.
- **Record what a site sends to each tracking vendor, for a scripted visitor, at each consent state.** W120 lets the `withdraw` cell wait long enough that a tag the accept triggered is not counted as sent after the withdraw.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** K120 adds the key lines to `suite.json`. G120 adds a structured field to the flag in the record, so the grouping does not parse text. The `--json` summary keeps flags as `{ kind, detail }`. P120 lets a suite run, such as one in a CI job, finish on a store that rate-limits its cart.
- **Keep the core platform-neutral.** None of the four is platform-specific. K120-5 runs on the fixture's plain GTM shop (`/plain/*`), and the field check of rc.1 covers one plain GTM setup besides any Shopify store.

Non-goals this release comes close to:

- **Output tuned for people first.** K120 and G120 change text output. Both also add structured fields, and `--json` keeps every field it has.
- **Legal advice.** W120 changes when the cell withdraws, not what counts as a failure to honour the withdraw.

No entry widens the product or touches a non-goal.

## Triage

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1735 drifted keys in the suite output | 0.12.0 | K120 | The lines exist (`describeDiff`). The suite drops them. |
| #1758 group `possibleRealData` findings | 0.12.0 | G120 | Needs a structured field on the flag, which a minor release can add within record schema version 5. |
| #1737 rate limit on cart requests fails later cells | 0.12.0 | P120 | A pause option. The docs already say how to space runs. |
| #1738 `withdraw` cell gap | 0.12.0 | W120 | A scenario option. The docs already say the gap is 1 s. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939, #362 | not in this release | none | Not from a field test. #362 is a non-goal unless the maintainer changes it. |

### Code facts

Checked against `main` at `79ddd25`.

- **K120.** `compareBaseline` in `packages/cli/src/baseline.ts` returns `changes: describeDiff(diff)`: one line per added key or tuple, removed key or tuple, and count change. A line names the vendor, event, epoch, page path (with `--by-page`), the consent fields and the ID names. It holds no value. `applyBaseline` attaches these lines to the run summary, and `formatSummary` in `packages/cli/src/summary.ts` prints them. In `packages/cli/src/suite.ts` the cell loop keeps only `drift`, `added`, `removed` and `countChanges` in `CellBaseline`, and `formatSuiteTable` prints one count line per drifted cell under "Baseline drift". The suite HTML report (`packages/cli/src/report/suite.ts`) prints the same counts in the cell title. `suite.json` is `suiteSchemaVersion: 3`. `tagreeve report` reads an old `suite.json` through `isManifest` and `isBaselineField` in `packages/cli/src/report/suite.ts`. Design §15.3 says `suite.json` holds names and counts and no path. With a baseline saved by `baseline save --by-page`, the change lines hold the masked page path, as the baseline file itself does. 0.8.0-rc.1 added the optional `consentMatrix` to version 3 without a bump.
- **G120.** `findForeignData` in `packages/expect/src/evaluate.ts` builds one `ForeignData` per request with a text `detail` (request ID, step, kinds, places and host). The places are `the URL`, `the body` or a guarded field name (`guardFieldName`). The host is `requestHost`, which masks value-like labels. The recorder (`packages/recorder/src/flags.ts`) stores each finding as a `possibleRealData` flag with `detail` only. A push finding uses the place `the push`. The check in `evaluate` joins the details of the flags and of its own scan, shows `MAX_LISTED` of them and adds `; and <n> more`. The recorder decides first party by the rule of design §5.3 (the registrable domain of `--site` plus `options.firstPartyHosts`): `isFirstPartyHost` in `flags.ts` and `isFirstParty` in `canary-routes.ts`. The evaluate context holds neither the site nor `firstPartyHosts`. `Flag` in `packages/core/src/records.ts` has one optional field, `route`, added within version 5 in 0.8.0-rc.1.
- **P120.** The suite cell loop in `packages/cli/src/suite.ts` runs each cell right after the last one. `parseDuration` in `packages/expect/src/scenario.ts` reads `4s`, `500ms`, `2m` or a number of milliseconds. A bare number is read as milliseconds. Suite flags are parsed in `packages/cli/src/args.ts`. `SuiteDeps` in `suite.ts` already lets a test replace `run`.
- **W120.** `withConsent` in `packages/expect/src/consent-matrix.ts` inserts `wait` with the fixed value `1000` before the `withdrawWith` click. `withdrawWith` is a scenario option (`OPTION_KEYS` and the option parser in `packages/expect/src/scenario.ts`). Duration options go through the generic duration branch of the option parser, with `durationAt`, which has no range check. The one range-limited duration, `optionalTimeout`, adds its own message, `must be from 100ms to 30s`.

## Decisions

Taken by the plan author on the maintainer's instruction to go with the recommendations. The maintainer may change any of them at the plan review.

1. **Scope.** #1735, #1737, #1738 and #1758. #1760 stays in Backlog.
2. **Versions.** The record stays at schema version 5, with one new optional field (Decision 4). `suite.json` stays at version 3, with one new optional field (Decision 3). `baselineSchemaVersion` and `configSchemaVersion` stay 1.
3. **K120: the lines `run --baseline` prints.** `CellBaseline` gains an optional `changes?: string[]`, the `changes` of `compareBaseline`, set on every compared cell. A `suite.json` from 0.11 has none and still reads. The text output prints them, indented, under the cell's count line in "Baseline drift", at most 20 lines per cell, then `and <n> more`. The HTML report lists all of them under the drift box. Both show drifted cells only, so the count-only lines of a cell without drift are in `suite.json` and `--json` only. Count-change lines are listed too, as `run --baseline` does. A line holds names, never a value. With a `--by-page` baseline it holds the masked page path, the same text the baseline file and `run --json` hold. That changes the rule that `suite.json` holds no path: the docs and design say so, and the release notes list it.
4. **G120: a structured field, then groups.** `Flag` gains an optional `realData: { host?: string; places: string[]; firstParty: boolean }` on a `possibleRealData` flag: the masked host, every place the finding names (all of them, before the cap of five in `detail`), and whether the request host is first party. A `possibleRealDataPush` flag gets no `realData`. `ForeignData` gets the same fields. First party follows design §5.3: the registrable domain of `--site` plus `options.firstPartyHosts`. The helper moves to `@tagreeve/expect`, which already depends on `tldts`, and the recorder and `evaluate` both use it. `findForeignData` computes it on the raw URL, not the masked host. It gets the site host and `firstPartyHosts` in a new optional trailing options argument; without it nothing is first party, so existing callers such as `identity-values.test.ts` keep working unedited. A group is first party only when all its findings are. `isLoaderHost` in `recorder/src/gtm-override.ts`, which has its own loopback case, stays as it is. The check groups the findings by place and host. A finding with several places counts once in each of its groups. A group reads `<place> at <host> x<count>` (no ` at` when there is no host), and groups are sorted by count, then by text. The message shows the number of findings, then `MAX_LISTED` groups and `and <n> more groups`. A group whose findings are all first party and whose place is `the URL` ends with `(first party)`, and the message then ends with one sentence: a value in a first-party URL may come from the landing URL. A flag without `realData` (a record from 0.11) is its own group, shown with its `detail`. No value is printed. The flag `detail`, the finding count, the evidence and the exit code do not change.
5. **P120: `--pause <duration>`, no retry.** A suite flag. It takes `<n>ms`, `<n>s` or `<n>m`, from `0` to `10m`. A bare number is refused, so `--pause 30` is not read as 30 ms. The suite waits that long before each cell that runs, except the first, and prints `Pausing <duration> before <cell>.` to stderr. Skipped cells do not wait. `suite.json` does not record it. No retry on a 429: a retry would hide the store's answer, and the addToCart message already names the 429.
6. **W120: `options.withdrawWait`.** A scenario duration option, from `0` to `60s`, default `1s`. The `withdraw` cell waits that long between `consent: accept` and the `withdrawWith` click. It has no effect outside a `withdraw` cell. A value that is not a duration fails with the duration message. A duration out of range fails with `must be from 0 to 60s`, as `optionalTimeout` does for its range. No mark on hits: the gap is the user's choice.
7. **Docs owners.** Each entry edits the doc lines of its own change, named on its Touches line. RC120 writes `docs/design.md` (§15.12 and the sections the entries change) and the release docs.
8. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and RC120 writes the section.
9. **Closing keywords.** K120 closes #1735, G120 #1758, P120 #1737, W120 #1738. The plan PR has no closing keyword.
10. **Release.** `0.12.0-rc.1` under `next`, a supervised field test, then `0.12.0`, as for every earlier minor release.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: K120, G120, W120"] --> W2["Wave 2: P120"]
  W2 --> RC["RC120: release prep for 0.12.0-rc.1"]
  RC --> R["R120: release prep for 0.12.0"]
```

Two waves, then the release candidate and the release.

- **Wave 1 holds three entries.** Shared files, by part: `docs/cli.md` (K120 the suite `--baseline` row and the `suite.json` paragraph; G120 the `possibleRealData` lines; W120 the `withdraw` cell paragraph and the options table row). No two entries edit the same part.
- **P120 after wave 1.** It edits the cell loop of `packages/cli/src/suite.ts`, which K120 also edits, and the suite paragraph of `docs/cli.md` next to K120's lines.

## Rules for every PR

The rules in `AGENTS.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode; context-level hooks only; third-party code unmodified.

More for 0.12.0:

- **No store data.** The field tests ran on real stores. No issue, PR, commit, test or doc names a store, its hosts, its container, its workspace or tag numbers, its consent tool or its text. Tests use fixture terms only. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**K120 The suite lists the drifted keys of each cell (#1735).** Round cap 3. Touches: `CellBaseline` and its doc comment, the compare lines of the cell loop and the "Baseline drift" block of `formatSuiteTable` in `packages/cli/src/suite.ts`; `packages/cli/src/suite.test.ts`; `isBaselineField` and the drifted cell part of `packages/cli/src/report/suite.ts`, and new cases in `packages/cli/src/report/suite.test.ts` (the existing 0.11-shaped fixture near line 562 stays unedited); `e2e/suite-baseline-keys.e2e.test.ts` (new), on the plain GTM shop; in `docs/cli.md` the suite `--baseline` row, and the `suite.json` paragraph, with a sentence that says a `--by-page` baseline puts the masked page path in `changes`.
Closes #1735
- Follows Decision 3. A compared cell has `baseline.changes`, the same lines `run --baseline` prints for the same record and baseline.
- The text output prints the lines under the cell's count line, at most 20, then `and <n> more`. `--json` and the HTML report hold every line.
Invariants: `suiteSchemaVersion` stays 3. A 0.11 `suite.json` still renders. A cell that is not compared has no `baseline` field. No value is printed. `run --baseline` is unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| K120-1 | behaviour | A suite cell compared with a baseline that differs by one added and one removed key has `baseline.changes` equal to `compareBaseline(...).changes`, and the text output prints both lines under the count line. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts`. The case fails on `main`. |
| K120-2 | behaviour | With 25 change lines, the text output shows 20 and `and 5 more`, and `--json` holds 25. | The same file. |
| K120-3 | behaviour | The suite HTML report lists each change line of a drifted cell, escaped. | `pnpm exec vitest run --project unit packages/cli/src/report/suite.test.ts`. |
| K120-4 | error path | A cell with no baseline, and a cell whose run exits 2, have no `baseline` field and print no change line. | `packages/cli/src/suite.test.ts`. |
| K120-5 | behaviour | A suite run on the fixture's plain GTM shop with a baseline missing one key prints that key's line under "Baseline drift" and writes it to `suite.json`. | `e2e/suite-baseline-keys.e2e.test.ts`. It fails on `main`. |
| K120-6 | error path | `tagreeve report` on a `suite.json` whose drifted cell has no `changes` renders the count box with no list. One with `changes: 5` exits 2 with `is not a suite manifest`. | `packages/cli/src/report/suite.test.ts`. |

Acceptance: K120-1 and K120-5 pass and fail on `main`.

**G120 possibleRealData groups its findings by field and host (#1758).** Round cap 4. Touches: `Flag` in `packages/core/src/records.ts` (the optional `realData` field, its doc comment and a `0.12.0 adds, within version 5, ...` line in the version comment); the first-party helper, moved into `packages/expect/src/hosts.ts` (already exported) with cases in its test; `isFirstPartyHost` in `packages/recorder/src/flags.ts`, the `possibleRealData` flag line there and its test; `isFirstParty` in `packages/recorder/src/canary-routes.ts` (it calls the moved helper); `ForeignData`, the signature and end of `findForeignData`, the evaluate context type and the line that builds it, and the `possibleRealData` check in `packages/expect/src/evaluate.ts` (not the other checks); the `findForeignData` and `possibleRealData` cases of `packages/expect/src/evaluate.test.ts`; existing tests, e2e files and `site/demo/` records that state the old check message; the `possibleRealData` lines of `docs/cli.md`.
Closes #1758
- Follows Decision 4. Findings group by place and host with a count. A finding with several places counts in each group.
- The first-party mark and its one sentence appear only for `the URL` on a first-party host, by the rule of design §5.3.
- A 0.11 record, whose flags have no `realData`, still evaluates, with one group per flag.
Invariants: No value, full URL or path is printed. The flag `detail`, the finding count, the evidence and the exit code are unchanged. `possibleRealDataPush` is unchanged. Every other first-party decision of the recorder is unchanged. A host keeps the masking of `requestHost`.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| G120-1 | behaviour | One planted fake hash in a query parameter of six fixture requests, three to one host and three to another, gives a message with two groups, each `x3`, and no hash. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. The case fails on `main`. |
| G120-2 | behaviour | A `possibleRealData` flag written by the recorder has `realData.host` and `realData.places` equal to the host and places in its `detail`. | `packages/recorder/src/flags.test.ts`. |
| G120-3 | behaviour | With site `https://www.shop.example`, a finding in `the URL` of a request to `shop.example` or `sgtm.shop.example` is marked `(first party)`, and the message ends with the landing URL sentence. A finding on `tracker.example` is not marked. | `packages/expect/src/evaluate.test.ts`. |
| G120-4 | error path | A flag without `realData` is shown with its `detail` as its own group, and the check result is the same as on `main`. | The same file. |
| G120-5 | regression | The finding count, evidence and pass or fail of every existing `possibleRealData` case are unchanged. | The same file, evidence assertions unedited. |

Acceptance: G120-1 passes and fails on `main`.

**W120 A scenario option for the withdraw gap (#1738).** Round cap 3. Touches: `OPTION_KEYS`, the generic duration branch of the option parser (with a range check for `withdrawWait`) and the `ScenarioOptions` type in `packages/expect/src/scenario.ts`, and `packages/expect/src/scenario.test.ts`; `withConsent` in `packages/expect/src/consent-matrix.ts` and its test; in `docs/cli.md` the `withdraw` cell paragraph and the options table row; the `withdraw` paragraphs of `docs/guide/consent-audit.md`.
Closes #1738
- Follows Decision 6. `options.withdrawWait` takes a duration from `0` to `60s`. The `withdraw` cell's `wait` step uses it, and `1s` without it.
- The docs say what the gap is for: a tag the accept triggered can send after the withdraw, and a longer gap keeps it out of the withdrawn epoch.
Invariants: Without the option every cell is the same as on `main`. Other cells ignore it.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| W120-1 | behaviour | `withConsent` for `withdraw` with `withdrawWait: 3s` inserts a `wait` of 3000 ms. Without it, 1000 ms. | `pnpm exec vitest run --project unit packages/expect/src/consent-matrix.test.ts`. The case fails on `main`. |
| W120-2 | error path | `withdrawWait: abc` fails the scenario parse with the duration message at `options.withdrawWait`. `withdrawWait: 61s` fails with `must be from 0 to 60s`. | `packages/expect/src/scenario.test.ts`. |
| W120-3 | regression | The `accept`, `reject` and `none` cells are unchanged with the option set. | `packages/expect/src/consent-matrix.test.ts`. |

Acceptance: W120-1 passes and fails on `main`.

### Wave 2

**P120 A pause between suite cells (#1737).** Round cap 3. Touches: the suite flag parsing and usage text in `packages/cli/src/args.ts` and `args.test.ts`; a `sleep` member of `SuiteDeps` and the cell loop of `packages/cli/src/suite.ts` (the wait before a cell runs, not the compare lines) and `packages/cli/src/suite.test.ts`; the suite options table and the rate-limit sentences of the suite paragraph in `docs/cli.md`.
Closes #1737
- Follows Decision 5. `--pause <duration>` waits before each cell that runs, except the first. The wait goes through `SuiteDeps.sleep`, so no test sleeps. Each wait prints one stderr line.
- The docs say to use `--pause` for a store that rate-limits cart requests, and keep the advice to rerun a failed cell later.
Invariants: Without `--pause` the suite runs as on `main`. `suite.json` is unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| P120-1 | behaviour | A suite of three running cells with `--pause 30s` waits 30 000 ms twice: before the second and the third cell. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts` with a fake clock. The case fails on `main`. |
| P120-2 | behaviour | A skipped handoff cell does not wait. | The same file. |
| P120-3 | error path | `--pause 11m`, `--pause 30`, `--pause abc` and `--pause` with no value exit 2 with a usage message that names `--pause`, before any browser starts. | `pnpm exec vitest run --project unit packages/cli/src/args.test.ts`. |

Acceptance: P120-1 passes and fails on `main`.

## Release

**RC120 Release prep for 0.12.0-rc.1.** Written as its own entry after every entry above has merged. It runs `scripts/bump-version.sh 0.12.0-rc.1`, writes the `## 0.12.0-rc.1` section of `CHANGELOG.md` from the PR lines with an Upgrading part, updates the README status and an "In 0.12.0-rc.1" block, and writes `docs/design.md`: the version line, §15 item 12, a new §15.12, and the sections the entries change: §12 (the `suite.json` cell `baseline` field and the `--pause` suite flag), §15.3 (the `suite.json` no-path rule and its `--by-page` exception), §13 for `possibleRealData`, the §11 paragraph on `withdrawWith` (the gap is `withdrawWait`), and `Flag.realData` in the §15.12 record note, since §4 lists no flag fields. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so the maintainer merges it, and CI publishes it under `next`.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.12.0-rc.1` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass.

**R120 Release prep for 0.12.0.** After the field test of rc.1 and any fixes it needs. The same files, for `0.12.0`, with the field test results in general words.

Acceptance: the same as RC120.

## After the PRs

After CI publishes each version, run `node scripts/check-npm-dist-tag.ts <version>` and the install check in `AGENTS.md`.

A short field check of rc.1, supervised by the maintainer, on one plain GTM setup besides any Shopify store. If no plain GTM site is at hand, the field notes say that the fixture's plain GTM shop was the only plain case:

- **K120.** A `suite --baseline` run with drift lists the keys under each drifted cell.
- **G120.** A planted landing URL value gives a short grouped message that shows each host it reached.
- **P120.** `suite --pause` lets every cell pass on a store that rate-limits its cart.
- **W120.** With `withdrawWait: 3s`, a tag the accept triggered is not counted in the withdrawn epoch.

## Flagged concerns

Upgrade notes (the release notes list these):

- **The `possibleRealData` message changes.** A script that matches its text changes. The finding count and exit code do not.
- **`suite.json` cells and `possibleRealData` flags get a new optional field.** A reader that rejects unknown keys changes.
- **The suite text output is longer on drift.** It prints up to 20 key lines per drifted cell.
- **`suite.json` can hold a masked page path.** With a `--by-page` baseline, the change lines name the page path, as the baseline file does. Before 0.12.0 `suite.json` held no path.
- **`suite --pause` refuses a bare number.** Give a unit.

Risks:

- **A finding with many places adds many groups.** The message still shows `MAX_LISTED` groups.
- **A long `--pause` makes a suite slow.** The limit is 10 minutes per pause.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A retry on a 429 | It would hide the store's answer. `--pause` spaces the cells. |
| A mark on withdrawn-epoch hits whose trigger came before the withdraw | Needs trigger data GTM does not expose outside its debugger. |
| #1760 more Microsoft UET paths | No Microsoft doc names them. |
