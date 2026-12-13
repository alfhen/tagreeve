# Plan for 0.12.0-rc.2

0.12.0-rc.2 fixes what the 0.12.0-rc.1 field test found. The field test ran on real stores and filed six issues, #1780 to #1785. Five are built here. #1785 changes a rule in `AGENTS.md`, so it waits for the maintainer. #1760 stays not built.

- **A blocked vendor host (#1780).** A run says when requests to a known vendor host failed on this machine, so a missing hit is not read as a broken tag.
- **Frame moves in a baseline (#1781).** A dataLayer event that moved to another frame prints one line, not a removed line and a new line.
- **The first-party mark (#1782).** `(first party)` marks every first-party group of `possibleRealData`, whatever the place.
- **`withdrawWait` needs a unit (#1783).** A bare number is refused, as `--pause` refuses one.
- **Wording (#1784).** Five small text fixes, spread over the entries that touch the same code.

0.12.0-rc.2 starts from `main` at `72395ad` ("Release prep for 0.12.0-rc.1 (#1779)"). `docs/plan-0.12.0.md` stays the plan for 0.12.0: R120 there is the final release entry, and it runs after this plan.

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.12.0-rc.2`.

## Goals this release serves

From `docs/goals.md`:

- **Record what a site sends to each tracking vendor, for a scripted visitor, at each consent state.** B122 says when the browser could not reach a vendor host, so the record shows why a vendor's hits are missing.
- **Compare two runs, or a run against a saved baseline, per vendor and per event.** F122 prints a frame move as one line. C122 stops the `Baseline` line from reading count changes as drift.
- **Be safe by default: fake identities, … every unknown destination flagged.** G122 lets a reader tell a first-party echo of the landing URL from a third-party leak without opening the JSON.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** B122 adds one flag kind, which `--json` lists in `flags`. F122 and C122 change text output only: `--json` keeps every line and field. W122 and P122 refuse a duration whose unit is unclear, rather than guess.
- **Report which tag manager tags fired or failed, per event, without a signed-in person.** D122 tells a user of the server container feature, which records the container's vendor calls and server tag reports, that Docker is installed but not running.
- **Keep the core platform-neutral.** No entry is platform-specific. The e2e tests run on plain fixture pages.

Non-goals this release comes close to:

- **Output tuned for people first.** F122, G122 and C122 change text. `--json` keeps every field and line it has.
- **A hosted service.** B122 reads only the error code the browser reports. Tagreeve makes no DNS lookup of its own.

No entry widens the product or touches a non-goal. #1785 would change the browser flag rule in `AGENTS.md`, so it is out of scope (Flagged concerns).

## Triage

The field test notes are not in the repo: they name real stores. The issues restate each finding with fixture terms only. Each claim about the code was checked against `main` at `72395ad`.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1780 a blocked vendor host looks like a broken tag | rc.2 | B122 | The record holds the failed requests. Nothing reads them. |
| #1781 a frame move prints two baseline lines per event | rc.2 | F122 | 125 of 130 warning lines in a 4-cell suite. `diff --across-frames` already has a one-line form. |
| #1782 `(first party)` marks only `the URL` | rc.2 | G122 | One condition in the grouping. The JSON already has `realData.firstParty`. |
| #1783 `withdrawWait: 3` waits 3 ms | rc.2 | W122 | The option is new in 0.12.0, so no released version reads a bare number. |
| #1784 bullet 1, the `--pause 0` message | rc.2 | P122 | One message text. |
| #1784 bullet 2, `and 1 more groups` | rc.2 | G122 | The same message as #1782. |
| #1784 bullet 3, `--pause -1s` is "ambiguous" | rc.2 | P122 | The argument parser refuses the value before `parsePause` sees it. |
| #1784 bullet 4, `count changes` in the drift total | rc.2 | C122 | Text only. Edits the lines F122 edits, so it is in wave 2. |
| #1784 bullet 5, Docker installed but not running | rc.2 | D122 | One check that cannot tell the two cases apart. |
| #1785 a way to pass a Chromium flag | not built | none | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |

### Code facts

Checked against `main` at `72395ad`.

- **B122.** `context.on('requestfailed')` in `Recorder` (`packages/recorder/src/recorder.ts`) sets `Request.outcome` to `failed` and `Request.failure` to Playwright's `errorText`, such as `net::ERR_CONNECTION_REFUSED`. No other code reads `failure` except the `possibleRedirectHop` rule in `buildFlags` (`packages/recorder/src/flags.ts`), which reads `net::ERR_FAILED`. The recorder uses context-level hooks only, so a host that a DNS filter maps to `0.0.0.0` shows only as the error code, never as an address. In `stub` mode a known collection path is answered locally and never fails. The library load reaches the network: for Microsoft UET that is `bat.bing.com/bat.js`, and the tracker list entry for `bat.bing.com` lists only the path `/action/0`, so `trackerFor` does not match the library load. A match by host, whatever the path, is needed. The code has no "vendor catalog". The nearest lists are `VENDOR_DOMAINS` in `packages/expect/src/hosts.ts` (Google, Meta and Pinterest domains, used by `isSpecificServerHost` to refuse a vendor host in `serverHosts`) and the tracker list in force: `Recorder` sets `this.trackers` to the `--tracker-list` entries plus the built-in `trackerList`. `VENDOR_DOMAINS` holds no vendor key. `buildFlags` gets `trackers` and every request. `Flag.kind` is `FlagKind` in `packages/core/src/records.ts`, an open union: 0.6.1 added `possibleRealDataPush` within version 5. `formatFlags` in `packages/cli/src/summary.ts` prints an ungrouped flag as `  <kind>: <detail>`. `redactFlagDetail` masks a URL at the end of the detail of any kind not in `PROSE_KINDS`. The HTML report lists flags by kind and host through `flagViews` in `packages/cli/src/report/model.ts`, for any kind. In `suite`, `executeRun` returns `RunOutcome.summary` with `flags`, and the suite prints no per-cell flag today. `baselineCommand` in `packages/cli/src/baseline.ts` reads the record and prints only a truncation warning. In `stub` mode a cross-origin library load is not a collection endpoint, so the recorder lets Chromium send it (`route.continue()`), and Chromium resolves its host through the machine's resolver. A `.invalid` host therefore depends on that resolver, and an offline machine gives `net::ERR_INTERNET_DISCONNECTED`. Chromium resolves `*.localhost` itself, to loopback, and a closed loopback port gives `net::ERR_CONNECTION_REFUSED` (probed). The library hosts of the built-in vendors are not all in `VENDOR_DOMAINS`: `s.pinimg.com` (Pinterest), `snap.licdn.com` (LinkedIn) and `www.redditstatic.com` (Reddit) are missing, and `--tracker-list` refuses a built-in decoder key such as `pinterest`, so a user cannot add them. `@tagreeve/expect` depends on `@tagreeve/decoders` (`hosts.ts` already imports `trackerList` from it), and `@tagreeve/decoders` depends only on `@tagreeve/core`.
- **F122.** `compareBaseline` in `packages/cli/src/baseline.ts` calls `diffPushes` without `acrossFrames` and turns each line of `describePushDiff` (`packages/cli/src/diff.ts`) into a warning with the prefix `dataLayer `. A push that moved frame is a `removed event <event> [epoch <e>, frame <f>, kind <k>]` line and a `new event <event> [epoch <e>, frame <g>, kind <k>]` line. `describePushDiff` already prints `moved event <event> from frame <f> to <g> [epoch <e>]` for a `PushMove` of kind `frame`, which only `diff --across-frames` produces. Frame kinds are `main`, `embedded` and `unknown` (`PUSH_FRAME_KINDS`). #1736 (PR #1772) folded the per-path warnings in `suite` text mode only: `PATH_WARNINGS` and `foldPathWarnings` in `packages/cli/src/suite.ts` count them by prefix into one `dataLayer paths changed: ...` line per cell. `--json`, `suite.json` and `run --baseline` kept every line. `formatSummary` in `packages/cli/src/summary.ts` prints every `baseline.warnings` line and counts them in the `Result` line. `e2e/datalayer-diff.e2e.test.ts` has the scenarios `datalayer-build-a` and `datalayer-build-b`, where `add_to_cart` moves from the embedded frame to the main frame.
- **G122.** `groupRealData` in `packages/expect/src/evaluate.ts` marks a group `(first party)` only when every finding is first party and the place is `the URL`. The `possibleRealData` check then adds ` A value in a first-party URL may come from the landing URL.` when a shown group is marked, and `; and <n> more groups` past `MAX_LISTED`, also for one. The HTML report shows a result's `message` only for a passing built-in result with a not-judged note (`ExpectationView.message` and `hasNotJudgedNote` in `packages/cli/src/report/model.ts`). A failed built-in check shows its status, note and evidence, and no message. `docs/guide/reading-results.md` does not say so.
- **W122.** `parseDuration` in `packages/expect/src/scenario.ts` reads a number, or a string with no unit, as milliseconds. `withdrawWait` goes through the generic duration branch of the option parser (`durationAt`), then its own range check, `must be from 0 to 60s`. `parsePause` in `packages/cli/src/args.ts` refuses a value without `ms`, `s` or `m`. The generic branch calls `durationAt` first, so `withdrawWait: abc` fails there with the generic `must be a duration such as 4s, 500ms or 2m` before the range check runs. `docs/guide/consent-audit.md` gives the default in its cell sentence (line 28) and the range `from 0 to 60s` in its withdrawn-epoch paragraph (line 36). The `withdrawWait` row of `docs/cli.md` says `from 0 to 60s`, and its `suite --consent` paragraph (line 418) says `up to 60s`. `consent-matrix.test.ts` has a case `withdrawWait 0 waits 0` that writes a bare `0`.
- **P122.** `parsePause` throws `--pause takes <n>ms, <n>s or <n>m, from 0 to 10m, got "<text>"` for every refused value, `0` included. `docs/cli.md` already says `from 0s to 10m`. `parseCommand` calls Node's `parseArgs` from `node:util` in strict mode. It refuses a string option whose value is a separate word that starts with `-`, with "argument is ambiguous", so `-1s` never reaches `parsePause`. `--pause=-1s` does reach it. `markBareBaseline` already rewrites argv before `parseArgs` for a bare `--baseline`.
- **C122.** `describeDiff` in `packages/cli/src/baseline.ts` ends every count change line with `(not drift)`, and `ShapeDiff` says a count change is never drift. So `countChanges` counts only `(not drift)` lines. `formatSummary` prints `Baseline: <drift|no drift> (<a> added, <r> removed, <c> count changes)`. `formatSuiteTable` in `packages/cli/src/suite.ts` prints `<cell>: <file>: <a> added, <r> removed, <c> count changes` under "Baseline drift", and the suite HTML report (`packages/cli/src/report/suite.ts`) prints the same counts in the drift box. `e2e/baseline.e2e.test.ts` matches the `Baseline:` line with a regular expression.
- **D122.** `checkDockerPresent` in `packages/recorder/src/server-container/image.ts` runs `docker version --format {{.Server.Version}}` through `runDocker`, which captures stdout and stderr and sets `missing` only for `ENOENT`. `checkDockerPresent` returns `ok: false` both when the command is missing and when the engine does not answer. `buildImage` then returns `dockerMissing` with `DOCKER_NEEDED_MESSAGE`, `Docker is needed for --server-container. Install it from https://docs.docker.com/get-docker/`, and `buildCommand` in `packages/cli/src/main.ts` prints only that. `checkServerContainerHost` in `runner.ts` throws the same message for `run --server-container`. Neither path prints Docker's stderr. `fake-docker.test-helper.ts` lets a unit test run these functions with a fake `docker`.

## Decisions

Taken by the plan author on the maintainer's instruction to go with the recommendations. The maintainer may change any of them at the plan review.

1. **Scope.** #1780, #1781, #1782, #1783 and #1784. #1785 and #1760 are not built.
2. **Versions.** The record stays at schema version 5, with one new flag kind, `vendorHostBlocked` (Decision 3). No record field is added. `suiteSchemaVersion` stays 3, `baselineSchemaVersion` and `configSchemaVersion` stay 1.
3. **B122: a record flag, `vendorHostBlocked`.** The warning is a flag, not a check and not a summary-only line. The record is what `run`, `suite`, `baseline save` and `report` all read, so one flag reaches all four, also for a record read later. A flag never fails a run, so no exit code changes. A check would add a result to every run and change the `Result` line. A summary-only warning would be lost to `baseline save` and the HTML report. A new flag kind within version 5 has a precedent (`possibleRealDataPush` in 0.6.1).
   - **The vendor catalog** is one keyed table in `@tagreeve/decoders`, next to `trackerList`, plus the hosts of the tracker list in force (built-in and `--tracker-list`), matched by host whatever the path. The table maps a domain to the vendor keys whose hits or libraries use it, typed against `vendorKeys` and the tracker list keys: the domains of today's `VENDOR_DOMAINS`, such as `google-analytics.com` for `ga4` and `googletagmanager.com` for `ga4, google-ads`, plus three library domains, `pinimg.com` for `pinterest`, `licdn.com` for `linkedin` and `redditstatic.com` for `reddit`. In `stub` mode only a library load can fail, so the library domains matter most. Each entry has a mark, `refusedAsServerHost`. All ten domains of today's `VENDOR_DOMAINS` keep it, the library domains `googletagmanager.com` and `facebook.net` too. The three new library domains do not have it, so `isSpecificServerHost` in `@tagreeve/expect`, which now reads the marked domains from this table, refuses exactly the hosts it refuses on `main`. The import is legal: `@tagreeve/expect` already depends on `@tagreeve/decoders`. A new helper next to the table, `vendorsOfHost(host, trackers)`, returns the keys, or none.
   - **The codes** are `net::ERR_CONNECTION_REFUSED`, `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_ADDRESS_INVALID` and `net::ERR_BLOCKED_BY_CLIENT`. Any other failure, such as `net::ERR_ABORTED`, is not counted.
   - **One flag per host**, with the IDs of its failed requests in `recordIds`. Its detail reads `<host> (<vendor keys>): <n> request(s) failed with <code>. A DNS or ad-block filter on this machine may block it.` With several codes, each code is listed once with its count. The detail holds the host and vendor keys, never a path, a query or a URL. Browser requests only: a server container call is answered by the proxy and is never counted. Every network mode.
   - **Where it shows.** `run` prints it under `Flags` and `--json` has it in `flags`. `suite` prints `Warning: <cell>: <detail>` on stderr for each such flag of a cell that ran. `baseline save` prints `Warning: <detail>` on stderr and a line that the baseline saves those hits as missing, then still writes the file and exits 0. A record from 0.12.0-rc.1 has no such flag and gets no warning.
4. **F122: a frame move is one line in text, and `--json` keeps both.** A new function next to `describePushDiff`, `foldFrameMoves(warnings)`, pairs a `dataLayer removed event` line and a `dataLayer new event` line with the same event, epoch and push kind (or both without a kind) and a different frame. A pair forms only when exactly one removed line and one new line match, so baseline pairing is stricter than `diff --across-frames`, which merges every frame of an event. The pair prints as `dataLayer moved event <event> from frame <f> to <g> [epoch <e>]`, the same words `diff --across-frames` prints, in place of the removed line. `run --baseline` text prints the folded lines, and its `Result` line counts the lines it shows. `suite --baseline` text folds them further: `foldPathWarnings` counts the moved frame lines into one line per cell, with a count for each frame pair, such as `dataLayer events moved frame: 19 from embedded to main, 2 from main to unknown. Run with --json for the events.`, as #1736 did for paths. It counts only `dataLayer moved event <event> from frame ...` lines. An epoch move, `dataLayer moved event <event> from epoch ...`, stays its own line. `--json`, `BaselineSummary.warnings`, `suite.json` and `tagreeve diff` are unchanged. No drift changes.
5. **G122: the mark follows first party only.** A group whose findings are all first party ends with `(first party)`, whatever its place. The closing sentence becomes ` A value sent to a first-party host may come from the landing URL.`, and it covers every marked group. `; and 1 more group` is singular. The finding count, groups, evidence and exit code do not change. G122 also documents the HTML report gap: it shows no message for a built-in check, only its status, note and evidence.
6. **W122: `withdrawWait` needs a unit.** It leaves the generic duration branch of the option parser and has a branch of its own, so every bad value gets one error, not the generic duration message first. It takes a string `<n>ms`, `<n>s` or `<n>m`, from `0s` to `60s`, the pattern `parsePause` uses. A number, a string without a unit (`3`, `0`) and a value out of range all fail with `must be <n>ms, <n>s or <n>m, from 0s to 60s`. Other scenario durations still read a bare number as milliseconds: changing them would break released scenarios. One strict duration parser shared by `--pause` and `withdrawWait` is later work.
7. **P122: two fixes in `args.ts`.** The `--pause` message says `from 0s to 10m`. Before `parseArgs`, a `--pause` followed by a word that starts with `-` and a digit is joined into `--pause=<word>`, in the way `markBareBaseline` treats a bare `--baseline`. Like `markBareBaseline`, it skips every token after `--`. `--pause -1s` then gets the range message. `--pause --json` keeps the parser's own message, which names `--pause`. No other option changes.
8. **C122: count changes leave the drift total.** Every count change is `(not drift)`, so a total that left them out would always be 0. The text keeps the count and moves it out of the drift part instead: `Baseline: drift (1 added, 2 removed; 2 count changes, not drift)`. The suite "Baseline drift" line and the suite HTML drift box use the same words. `countChanges` in `--json` and `suite.json` is unchanged.
9. **D122: two messages.** `checkDockerPresent` also says whether the `docker` command exists. When it exists and the engine does not answer, `server-container build` and `run --server-container` say `Docker is installed, but its engine does not answer. Start Docker and try again.` When it is missing, the message stays `DOCKER_NEEDED_MESSAGE`. Docker's own stderr is never printed. The error class stays `dockerMissing`, so the record does not change.
10. **Docs owners.** Each entry edits the doc lines of its own change, named on its Touches line. RC122 writes `docs/design.md` and the release docs.
11. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and RC122 writes the section.
12. **Closing keywords.** B122 closes #1780, F122 #1781, G122 #1782, W122 #1783 and C122 #1784. G122, P122 and D122 each say `Refs #1784`, so #1784 closes when its last part lands in wave 2. The plan PR has no closing keyword.
13. **Release.** `0.12.0-rc.2` under `next`, a short supervised field check, then R120 of `docs/plan-0.12.0.md`. This plan PR points the current-plan line of `AGENTS.md` here. The next plan PR moves it, as after 0.11.0-rc.2.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: B122, F122, G122, W122, P122, D122"] --> W2["Wave 2: C122"]
  W2 --> RC["RC122: release prep for 0.12.0-rc.2"]
  RC --> R["R120 of plan-0.12.0.md: release prep for 0.12.0"]
```

Two waves, then the release candidate, then the final release of the 0.12.0 plan.

- **Wave 1 holds six entries.** Shared files, by part: `packages/cli/src/suite.ts` (B122 the lines of the cell loop right after `deps.run` returns, before the baseline compare; F122 `PATH_WARNINGS` and `foldPathWarnings` only); `packages/cli/src/suite.test.ts` (B122 and F122 each a new `describe` block); `packages/cli/src/summary.ts` (B122 `PROSE_KINDS`; F122 the `baseline.warnings` loop and the `warned` count of `formatSummary`, not its `Baseline:` line); `packages/cli/src/summary.test.ts` (B122 one `redactFlagDetail` case; F122 its `formatSummary` cases); `docs/cli.md` (B122 a new paragraph after the "Tracker list:" paragraph and one sentence in the `baseline save` section; F122 the dataLayer sentences of the run baseline paragraph and the suite `--baseline` row; G122 the `possibleRealData` sentences of the `host:` paragraph; W122 the `withdrawWait` row; P122 the `--pause` row; D122 the `server-container build` section); `docs/guide/reading-results.md` (B122 a new section at the end of the file; G122 the `possibleRealData` bullet and one sentence after the built-in check list); `fixtures/site/src/index.ts` and `fixtures/site/README.md` (B122 appends one route line at the end of the `pages` map and one row at the end of the table; G122 inserts its route line right after the first entry of the map and its row right after the table's header row, so the two edit different lines); `packages/cli/src/suite.test.ts` and `summary.test.ts` (new `describe` blocks or cases appended at the end; the land fix keeps both). No two entries edit the same part.
- **C122 after wave 1.** It edits the `Baseline:` line of `formatSummary`, next to F122's lines, and the run baseline paragraph of `docs/cli.md`, one long line that F122 also edits.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for rc.2:

- **No store data.** The field test ran on real stores. No issue, PR, commit, test or doc names a store, its hosts, its container, its workspace or tag numbers, its consent tool, its server hosting provider or its text. Tests use fixture terms only. A public vendor host, such as `bat.bing.com`, may be named. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **The record stays at schema version 5.** No public change other than those named in Decisions.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**B122 Warn when a vendor host is blocked on the test machine (#1780).** Round cap 4. Touches: a new `packages/decoders/src/vendor-hosts.ts` with the keyed domain table and `vendorsOfHost`, and `packages/decoders/src/vendor-hosts.test.ts` (new); the one export line for it in `packages/decoders/src/index.ts`; `VENDOR_DOMAINS` (removed) and the line of `isSpecificServerHost` that reads the domains in `packages/expect/src/hosts.ts`, with existing `hosts.test.ts` cases unedited; `FlagKind` in `packages/core/src/records.ts` (the new kind with a one-line comment, and the `0.12.0 adds, within version 5, ...` line of the version comment); a new function in `packages/recorder/src/flags.ts` and its call at the end of `buildFlags`, with `packages/recorder/src/flags-vendor-blocked.test.ts` (new); `PROSE_KINDS` in `packages/cli/src/summary.ts`; the lines of the cell loop in `packages/cli/src/suite.ts` right after `deps.run` returns, before the baseline compare, with a new `describe` block in `suite.test.ts`; `baselineCommand` in `packages/cli/src/baseline.ts` and a case in `baseline.test.ts`; a new page `fixtures/site/public/vendor-blocked.html` that loads a script from `http://blocked.localhost:<port>/lib.js`, with the port from the page query, its one route line in the `pages` map of `fixtures/site/src/index.ts` (appended after the last entry) and its row in `fixtures/site/README.md` (appended at the end of the table); a scenario for it under `e2e/scenarios/` that takes the port as a `--var`; `e2e/vendor-host-blocked.e2e.test.ts` (new); in `docs/cli.md` a new paragraph after the "Tracker list:" paragraph and one sentence in the `baseline save` section; a new section at the end of `docs/guide/reading-results.md`.
Closes #1780
- Follows Decision 3. A failed browser request to a catalog host with one of the four codes adds to one `vendorHostBlocked` flag per host. The detail names the host, the vendor keys, the count and the codes, and ends `A DNS or ad-block filter on this machine may block it.`
- `run` shows it under `Flags`, `suite` prints it as a `Warning:` line of the cell, and `baseline save` prints it and still writes the file.
- The new reading-results section says: when one vendor's hits are missing on one machine only, look for a `vendorHostBlocked` flag. A DNS filter, a hosts file entry or an ad blocker on that machine may block the host. Run again on a machine without the filter, or allow the host, before saving a baseline.
- The e2e needs no network. It opens a loopback port, closes it, and passes the port to the page. Chromium resolves `blocked.localhost` itself, so the load fails with `net::ERR_CONNECTION_REFUSED` on every machine. The tracker list file of the test lists `blocked.localhost` with no `paths`, so the script load is not stubbed.
Invariants: No result, exit code, hit or drift changes. No CDP session and no browser flag. The detail holds no path, query or URL. `isSpecificServerHost` refuses the same hosts as on `main`. A failure with another code, or on a host outside the catalog, adds no flag.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| B122-1 | behaviour | `buildFlags` with three failed `script` and `image` requests to `bat.bing.com`, two with `net::ERR_CONNECTION_REFUSED` and one with `net::ERR_NAME_NOT_RESOLVED`, gives one `vendorHostBlocked` flag whose detail starts `bat.bing.com (microsoft-uet): 3 requests failed` and names both codes, with the three request IDs. | `pnpm exec vitest run --project unit packages/recorder/src/flags-vendor-blocked.test.ts`. The case fails on `main`. |
| B122-2 | error path | A failure with `net::ERR_ABORTED` on `bat.bing.com`, a refused request to a host outside the catalog, and a passed request to `bat.bing.com` add no flag. | The same file. |
| B122-3 | behaviour | `vendorsOfHost` gives `ga4` for `www.google-analytics.com`, `pinterest` for `s.pinimg.com`, `linkedin` for `snap.licdn.com`, `microsoft-uet` for `bat.bing.com`, the `--tracker-list` vendor for a listed host, and none for `shop.example`. `isSpecificServerHost` still accepts `s.pinimg.com`, as on `main`. It refuses each of the ten domains of today's `VENDOR_DOMAINS` and an exact host under each, in a new case appended to `packages/expect/src/hosts.test.ts`. Every existing `hosts.test.ts` case passes unedited. | `pnpm exec vitest run --project unit packages/decoders/src/vendor-hosts.test.ts packages/expect/src/hosts.test.ts`. |
| B122-4 | behaviour | A suite cell whose summary has a `vendorHostBlocked` flag prints `Warning: <cell>: <detail>` on stderr. `baseline save` on a record with the flag prints the detail on stderr, writes the file and exits 0. | `packages/cli/src/suite.test.ts` with a fake `SuiteDeps.run`, and `packages/cli/src/baseline.test.ts`. |
| B122-5 | behaviour | A `run` of the fixture page, with a closed loopback port and a `--tracker-list` entry for `blocked.localhost`, writes a `vendorHostBlocked` flag naming that host, the vendor and `net::ERR_CONNECTION_REFUSED`, prints it under `Flags`, and `baseline save` on the record prints the warning. The same run without the tracker list has no such flag; the test does not assert its exit code, since other checks may fail it. | `e2e/vendor-host-blocked.e2e.test.ts`. It fails on `main`. |
| B122-6 | regression | `redactFlagDetail` returns the detail unchanged for the new kind. | `packages/cli/src/summary.test.ts`, a new case. |

Acceptance: B122-1 and B122-5 pass and fail on `main`.
QA: run the fixture page as in B122-5, read the text summary, `--json` and `baseline save` as an agent would, and check that each says what to do and names no path or query.

**F122 A dataLayer frame move is one baseline line (#1781).** Round cap 3. Touches: a new `foldFrameMoves` next to `describePushDiff` in `packages/cli/src/diff.ts`, with cases in `packages/cli/src/diff.test.ts` (not `formatDiff`); in `packages/cli/src/summary.ts` the `baseline.warnings` loop and the `warned` count of `formatSummary` (not its `Baseline:` line, not `PROSE_KINDS`), with cases in `summary.test.ts`; `PATH_WARNINGS` and `foldPathWarnings` in `packages/cli/src/suite.ts` (not the cell loop or `formatSuiteTable`), with a new `describe` block in `suite.test.ts`; `e2e/baseline-frame-move.e2e.test.ts` (new), with the existing scenarios `datalayer-build-a` and `datalayer-build-b`; in `docs/cli.md` the dataLayer sentences of the run baseline paragraph (with the sentence that pairing is stricter than `diff --across-frames`) and the suite `--baseline` row.
Closes #1781
- Follows Decision 4. In `run --baseline` text, a removed and a new event line with the same event, epoch and push kind and another frame print as one `dataLayer moved event <event> from frame <f> to <g> [epoch <e>]` line. The `Result` line counts the lines shown.
- In `suite --baseline` text, the moved frame lines of a cell become one count line for the cell, with a count per frame pair, next to the `dataLayer paths changed` line. Epoch moves stay one line each.
- The docs say baseline pairing is stricter than `diff --across-frames`: it refuses an ambiguous pair and leaves both lines.
- `--json` keeps both lines.
Invariants: `BaselineSummary.warnings`, `suite.json`, drift, cell status, exit codes and `tagreeve diff` are unchanged. An event that has a group in both frames on one side, or two candidate partners, is not paired.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| F122-1 | behaviour | `foldFrameMoves` on `dataLayer removed event add_to_cart [epoch undecided, frame embedded, kind object]` and `dataLayer new event add_to_cart [epoch undecided, frame main, kind object]` returns `dataLayer moved event add_to_cart from frame embedded to main [epoch undecided]` and nothing else. | `pnpm exec vitest run --project unit packages/cli/src/diff.test.ts`. The case fails on `main`. |
| F122-2 | error path | Lines with another epoch, another push kind, the same frame, or two new lines for one removed line are returned unchanged. Other warnings keep their order. | The same file. |
| F122-3 | behaviour | `formatSummary` with those two warnings prints one moved line and `Result: pass with 1 warning`. The `--json` summary holds both lines. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts`. |
| F122-4 | behaviour | Suite text mode with 19 frame-move pairs and one epoch move (`dataLayer moved event purchase from epoch undecided to granted [frame main]`) in one cell prints one `dataLayer events moved frame: 19 from embedded to main.` line and the epoch move line unchanged. `--json` prints every line. | `packages/cli/src/suite.test.ts`. |
| F122-5 | behaviour | A baseline saved from `datalayer-build-a` and a `run` of `datalayer-build-b` against it print `dataLayer moved event add_to_cart from frame embedded to main` in text, with no `removed event add_to_cart` line, and `--json` holds the removed and the new line. | `e2e/baseline-frame-move.e2e.test.ts`. It fails on `main`. |

Acceptance: F122-1 and F122-5 pass and fail on `main`.

**G122 possibleRealData marks every first-party group (#1782).** Round cap 3. Touches: `groupRealData` and the message lines of the `possibleRealData` check in `packages/expect/src/evaluate.ts` (not `findForeignData` or other checks); the `possibleRealData` cases of `packages/expect/src/evaluate.test.ts`; a new page `fixtures/site/public/real-data-first-party.html` that sends a planted fake hash in a named JSON body field to the fixture's own origin and in the query of a third-party image, its one route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md` (each appended at the end, after B122's); a scenario for it under `e2e/scenarios/`; `e2e/real-data-first-party.e2e.test.ts` (new); existing tests, e2e files and `site/demo/` records that state the old message; the `possibleRealData` sentences of the `host:` paragraph of `docs/cli.md`; in `docs/guide/reading-results.md` the `possibleRealData` bullet and one sentence after the built-in check list.
Closes #1782
Refs #1784
- Follows Decision 5. Every group whose findings are all first party ends with `(first party)`, and the closing sentence covers them. `and 1 more group` is singular.
- The reading-results guide says the HTML report shows each built-in check's status, note and evidence but not its message, and to read the message in the text summary or `--json`.
Invariants: No value is printed. The finding count, groups and their order, evidence and exit code are unchanged. A group with a third-party finding is never marked. A flag without `realData` is shown as before.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| G122-1 | behaviour | With site `https://www.shop.example`, findings in the field `page_url` of requests to `shop.example` are one group that ends `(first party)`, and the message ends with the landing URL sentence. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. The case fails on `main`. |
| G122-2 | error path | A group with one first-party and one third-party finding is not marked. A message with no marked group shown has no landing URL sentence. | The same file. |
| G122-3 | behaviour | Six groups give `; and 1 more group`. Seven give `; and 2 more groups`. | The same file. The first case fails on `main`. |
| G122-4 | regression | The finding count, evidence and pass or fail of every existing `possibleRealData` case are unchanged. | The same file, evidence assertions unedited. |
| G122-5 | behaviour | A run of the fixture page marks the group of the body field on the fixture's own host `(first party)` and not the group of the third-party image, and prints no hash. | `e2e/real-data-first-party.e2e.test.ts`. It fails on `main`. |

Acceptance: G122-1 and G122-5 pass and fail on `main`.

**W122 withdrawWait needs a unit (#1783).** Round cap 2. Touches: in `packages/expect/src/scenario.ts` the `withdrawWait` key leaves the generic duration branch for a branch of its own (not `parseDuration`, `durationAt` or the other duration options), and `packages/expect/src/scenario.test.ts`; the case `withdrawWait 0 waits 0` in `packages/expect/src/consent-matrix.test.ts`, which writes `0s` after this change; a scenario under `e2e/scenarios/` with `withdrawWait: 3`; `e2e/withdraw-wait-unit.e2e.test.ts` (new); in `docs/cli.md` the `withdrawWait` row and the `withdrawWait` sentence of the `suite --consent` paragraph (line 418); in `docs/guide/consent-audit.md` the `withdraw` cell sentence (line 28) and the `withdrawWait` sentence of the withdrawn-epoch paragraph (line 36).
Closes #1783
- Follows Decision 6. `withdrawWait` takes `<n>ms`, `<n>s` or `<n>m`, from `0s` to `60s`. Anything else fails at `options.withdrawWait` with `must be <n>ms, <n>s or <n>m, from 0s to 60s`.
- The guide and the options row say to give a unit, such as `withdrawWait: 3s`.
Invariants: `withdrawWait: 3s` and the default `1s` work as on `main`. Other duration options still read a bare number as milliseconds.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| W122-1 | error path | `withdrawWait: 3`, `withdrawWait: "3"` and `withdrawWait: 0` fail with the new message at `options.withdrawWait`. | `pnpm exec vitest run --project unit packages/expect/src/scenario.test.ts`. The case fails on `main`. |
| W122-2 | error path | `withdrawWait: 61s` and `withdrawWait: abc` fail with the same message, once each, and not with the generic duration message. | The same file. |
| W122-3 | regression | `withdrawWait: 3s` gives 3000, `withdrawWait: 0s` gives 0, and `consentTimeout: 3000` still parses. | The same file. |
| W122-4 | behaviour | `tagreeve run` on a scenario with `withdrawWait: 3` exits 2 with the message before a browser starts. | `e2e/withdraw-wait-unit.e2e.test.ts`. It fails on `main`. |

Acceptance: W122-1 and W122-4 pass and fail on `main`.

**P122 Clearer --pause messages (#1784, bullets 1 and 3).** Round cap 2. Touches: `parsePause`, a new argv helper next to `markBareBaseline` and the `args:` line of `parseCommand` in `packages/cli/src/args.ts`, with cases in `args.test.ts`; `e2e/pause-message.e2e.test.ts` (new); the `--pause` row of `docs/cli.md`.
Refs #1784
- Follows Decision 7. A refused `--pause` says `from 0s to 10m`. `--pause -1s` and `--pause=-1s` give the same range message.
Invariants: Every value accepted on `main` is accepted. `--pause` with no value, or followed by another option, still exits 2 with a message that names `--pause`. No other option changes.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| P122-1 | error path | `suite --pause -1s` throws a `UsageError` with `--pause takes <n>ms, <n>s or <n>m, from 0s to 10m, got "-1s"`. | `pnpm exec vitest run --project unit packages/cli/src/args.test.ts`. The case fails on `main`. |
| P122-2 | error path | `--pause 0` and `--pause 11m` give the same text with their value. `--pause` at the end and `--pause --json` give a message that names `--pause`. | The same file. |
| P122-3 | regression | `--pause 30s` and `--pause=500ms` parse as on `main`. A `--pause -1s` after `--` is left as it is. | The same file. |
| P122-4 | behaviour | `tagreeve suite` on the fixture scenarios with `--pause -1s` exits 2 with the range message and prints no `Running` line. | `e2e/pause-message.e2e.test.ts`. It fails on `main`. |

Acceptance: P122-1 and P122-4 pass and fail on `main`.

**D122 Docker installed but not running (#1784, bullet 5).** Round cap 2. Touches: `checkDockerPresent`, `buildImage` and a new message constant next to `DOCKER_NEEDED_MESSAGE` in `packages/recorder/src/server-container/image.ts`, with cases in `image.test.ts`; the `dockerMissing` line of `checkServerContainerHost` in `runner.ts`, with a case in `runner.test.ts`; `packages/recorder/src/server-container/fake-docker.test-helper.ts`, if it needs a way to make `version` exit non-zero with a stderr text; the `server-container build` section of `docs/cli.md`; step 1 of `docs/guide/server-container.md`.
Refs #1784
- Follows Decision 9. With a `docker` command that exits non-zero on `version`, both paths say Docker is installed and its engine does not answer. With no `docker` command, both keep `DOCKER_NEEDED_MESSAGE`.
- The tests run the real functions with the fake `docker` of `fake-docker.test-helper.ts`, whose stderr holds a socket error text, and check that the output does not hold it.
- #1784 says the old output also held a raw socket error. The code on `main` prints none, so the builder looks for where that text came from and says so in the PR. If a path does print Docker's stderr, this entry stops it.
Invariants: The error class stays `dockerMissing`. On amd64 `server-container build` asks Docker nothing, as on `main`. No e2e needs Docker.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| D122-1 | behaviour | `buildImage` on arm64 with a fake `docker` that exits 1 on `version` returns `dockerMissing` with the not-running message. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/image.test.ts`. The case fails on `main`. |
| D122-2 | regression | With no `docker` on `PATH`, the message is `DOCKER_NEEDED_MESSAGE`. | The same file. |
| D122-3 | behaviour | `checkServerContainerHost` with the same fake throws `dockerMissing` with the not-running message, and neither message holds the fake's stderr. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/runner.test.ts`. |

Acceptance: D122-1 passes and fails on `main`. No e2e: the e2e suite needs no Docker (`AGENTS.md`).

### Wave 2

**C122 Count changes are not part of the drift total (#1784, bullet 4).** Round cap 2. Touches: the `Baseline:` line of `formatSummary` in `packages/cli/src/summary.ts` and `summary.test.ts`; the count line of the "Baseline drift" block of `formatSuiteTable` in `packages/cli/src/suite.ts` and `suite.test.ts`; the drift box text in `packages/cli/src/report/suite.ts` and `report/suite.test.ts`; existing tests, e2e files and `site/demo/` records that state the old line, among them the `Baseline:` match in `e2e/baseline.e2e.test.ts`; in `docs/cli.md` the sentence of the run baseline paragraph about the `Baseline` block and the suite `baseline` field paragraph.
Closes #1784
- Follows Decision 8. The text reads `(<a> added, <r> removed; <c> count changes, not drift)`, in the run summary, the suite "Baseline drift" block and the suite HTML drift box.
Invariants: `countChanges`, `added`, `removed` and `drift` in `--json` and `suite.json` are unchanged. Drift and exit codes are unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| C122-1 | behaviour | `formatSummary` with drift, 1 added, 2 removed and 2 count changes prints `Baseline: drift (1 added, 2 removed; 2 count changes, not drift)`. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts`. The case fails on `main`. |
| C122-2 | behaviour | `formatSuiteTable` and the suite HTML drift box use the same words for a drifted cell. | `packages/cli/src/suite.test.ts` and `packages/cli/src/report/suite.test.ts`. |
| C122-3 | regression | The `--json` summary of a drifting `run --baseline` has the same `baseline` fields and values as on `main`. | `e2e/baseline.e2e.test.ts`, with only its `Baseline:` text match edited. |

Acceptance: C122-1 passes and fails on `main`.

## Release

**RC122 Release prep for 0.12.0-rc.2.** Written as its own entry after every entry above has merged. It runs `scripts/bump-version.sh 0.12.0-rc.2`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.12.0-rc.2` section of `CHANGELOG.md` from the PR lines, with these parts:

- **Fixes in 0.12.0-rc.2**, one item per entry, each naming its issue.
- **Field test of 0.12.0-rc.1**, in general words: what ran, on how many stores, and the six issues it filed. No store, host, container, consent tool or hosting provider is named.
- **Upgrading from 0.12.0-rc.1**, with every upgrade note under Flagged concerns.
- **Known in 0.12.0-rc.2**: the open issues from "Known in 0.12.0-rc.1" that still hold, less the one G122 fixes, plus #1785 and #1760.

It updates the README status and an "In 0.12.0-rc.2" block, and writes `docs/design.md`: the revision line, §15 item 12, §15.12 (a bullet per entry, and the new flag kind `vendorHostBlocked` in the record note, since §4 lists no flag kinds), and the sections the entries change: §5.3 (the `vendorHostBlocked` flag and the vendor catalog, next to the unknown destination rule), the §11 baseline paragraph (a frame move is one line in text; count changes are outside the drift total), §13 (`possibleRealData` marks every first-party group), the §11 paragraph on `withdrawWith` (`withdrawWait` needs a unit), the §12 `server-container build` text if it names the Docker message, and, in §15.12, that the error class `dockerMissing` now also covers a Docker engine that does not answer. It adds a `describe('0.12.0-rc.2')` block to `scripts/changelog-markers.test.ts`, as the 0.12.0-rc.1 block does: the section is above `0.12.0-rc.1` with the `@next` install line, Fixes names #1780 to #1784, Upgrading has the notes, Known names #1785 and #1760, and the marker check passes. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so the maintainer merges it, and CI publishes it under `next`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.12.0-rc.2` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass.

## After the PRs

After CI publishes 0.12.0-rc.2, run `node scripts/check-npm-dist-tag.ts 0.12.0-rc.2` and the install check in `AGENTS.md`.

A short field check of rc.2, supervised by the maintainer, before R120 of `docs/plan-0.12.0.md`:

- **B122.** With a vendor host blocked by a hosts file entry on the test machine, `run`, `suite` and `baseline save` each name the host, the vendor and the code.
- **F122.** A suite whose pushes moved frame prints one count line per cell, and `run --baseline` one line per event.
- **G122.** First-party groups in named fields are marked.
- **W122 and P122.** `withdrawWait: 3`, `--pause 0` and `--pause -1s` give the range messages.
- **D122.** With Docker installed and stopped, `server-container build` says it is not running.

## Flagged concerns

Upgrade notes (the release notes list these):

- **A new flag kind, `vendorHostBlocked`.** A reader that rejects unknown flag kinds changes. It never fails a run.
- **`withdrawWait` refuses a bare number.** Give a unit: `withdrawWait: 3s`, not `withdrawWait: 3`.
- **Text output changes.** The `possibleRealData` message marks more groups and has a new closing sentence. The `Baseline:` line puts count changes after a semicolon. A frame move is one line in `run --baseline` text and a count line in `suite --baseline` text. A script that matches these texts changes. `--json` does not.
- **The Docker message changes** when Docker is installed but not running.

Risks:

- **The vendor catalog is a fixed list.** A vendor host outside the keyed table and the tracker list gets no flag. A site can add a host of a non-built-in vendor with `--tracker-list`. A library host of a built-in vendor that the table lacks needs a code change, because `--tracker-list` refuses built-in keys.
- **One table now serves two rules.** `isSpecificServerHost` reads only the domains marked `refusedAsServerHost`. A wrong mark would widen or narrow what `serverHosts` refuses. The existing `hosts.test.ts` cases do not guard it, so B122-3 adds a case that does.
- **A failed request is not always a filter.** A vendor outage or a flaky network gives the same codes. The detail says the filter may block it, not that it does.
- **`googletagmanager.com` serves more than `ga4` and `google-ads`.** When it is blocked, the whole container does not load. The docs say so.
- **A frame move pairs by text.** `foldFrameMoves` reads the lines `describePushDiff` writes, as `foldPathWarnings` does. The two live in one file, and the tests cover the format.

Not built, for the maintainer:

- **#1785 a documented way to pass a Chromium flag.** It needs a change to the browser rule of `AGENTS.md`: `--net-log` is the only opt-in browser flag. Only the maintainer changes that rule. Options: keep the rule and leave diagnosis to the `vendorHostBlocked` flag (recommended for now, since B122 names the blocked host without a flag); or allow an opt-in `--browser-arg <flag>` that the record header shows, with a fixed allow list such as `--host-resolver-rules`. A plan entry can follow the decision.

## Out of scope

| Item | Why it waits |
| --- | --- |
| #1785 a way to pass a Chromium flag | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1760 more Microsoft UET paths | No Microsoft doc names them. `--tracker-list` covers a site that needs them. |
| A unit for every scenario duration | Released scenarios use bare numbers. Only `withdrawWait`, new in 0.12.0, changes. |
| Refusing to save a baseline with a blocked host | A warning is enough for a person or an agent to rerun. A refusal needs an override flag. |
| Grouping frame moves in `tagreeve diff` | `diff --across-frames` already does it. |
| A structured field on a `vendorHostBlocked` flag (host, vendors, codes) | The detail holds them today. A field can follow, as `realData` did for `possibleRealData`. |
| One strict duration parser for `--pause` and `withdrawWait` | Each keeps its own check in this release. Sharing one parser is a refactor for later. |
