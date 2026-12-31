# Plan for 0.17.0

> **Status, 2026-12-31:** 0.16.0 is released, tag `v0.16.0`. This plan is the current plan for 0.17.0. It holds six carried entries from `docs/plan-0.16.0.md`, built unchanged: C160 (#1902), D160 (#1868), G160 (#1870), O160 (#1869), V160 (#1911) and L160 (#1912). J160 (#1899) and A160 (#1898) are parked and do not ship in 0.17.0; their issues stay open. The plan adds I170, the identity file change from the 0.16.0 field test, and its release entries R170C1 (the rc.1 prep), FT170 (the field test) and R170F (the final prep). The identity file docs fix (the phone hash and failed runs) is not in this plan: it merges on its own and ships on the docs site without a release. This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

## Goals this release serves

From `docs/goals.md`. The six carried entries were checked against the goals and non-goals when `docs/plan-0.16.0.md` was written, and their text is unchanged here. I170 was checked against the goals and non-goals of `docs/goals.md` when this plan was written:

- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** I170 adds keys to the identity file, which a downstream check reads, and a run ID that lets that check match the file to its record.
- **Be safe by default.** I170 writes the file owner-only, as I160 does, checks the folder before the run, and prints none of the file's vendor ID or identity values (I170-6).
- **Non-goals.** I170 touches none. It is not a production monitor: the file holds one test run's hits, for a check the caller already runs. It is not a schema registry, a trigger explanation, a change to GTM containers, a hosted service or a second interface.

## Decisions

1. **No 0.16.1.** The field test found no regression, and nothing in it is urgent. The docs fix for the identity file merges and goes live on the docs site, because `docs.yml` deploys from main. No release is needed for it.
2. **0.17.0 is a minor release, with 0.17.0-rc.1 and a field test first.** The identity file gains keys, and this project ships new output keys only in a minor release (Decision 13 of `docs/plan-0.16.0.md`). R170C1 is the rc.1 prep, FT170 the field test and R170F the final prep.
3. **Stop rule.** Decision 12 of `docs/plan-0.16.0.md` holds for every build: a build that has not cleared review after its round cap of 2 leaves 0.17.0, and its issue stays open. The first mate decides without a card, and R170C1 starts without it. A part that waited on it starts from main instead.
4. **V160 is not cut.** The captain's answer on the plan card: 0.17.0 waits for V160 (#1911), which the field test calls the gap that cost the most. If V160 misses its round cap, 0.17.0 keeps its date only if V160 clears review first, and 0.17.0 ships with #1911 closed, possibly some days later. R170C1 does not start until V160 has cleared review.
5. **Careful review.** Two entries get a careful review. I170 gets one, because it writes identity values to a file and adds a write probe in the user's folder. O160 keeps the careful review its entry names (Decision 15 of `docs/plan-0.16.0.md`), because it guards a live store. No other 0.17.0 entry gets one.
6. **I170 starts from main.** The captain parked J160 (#1899, ALFH-134), so it does not ship in 0.17.0. I170 starts after this plan PR merges and after the identity docs fix has merged. Its late write failure prints the text summary and leaves `--json` as main has it.
7. **Carried entries unchanged.** The six entries below are copied from `docs/plan-0.16.0.md` without a change. Their wave labels and their references to Decisions 8 to 21 still point at that plan. The Order section of this plan sets when each one starts.
8. **phoneSha256 keeps its meaning.** It stays the SHA-256 of the E.164 form with its plus sign, which is Google's form. Meta's form is a new key, `phoneDigitsSha256`. Changing `phoneSha256` would break Google lookups and scripts that read it.
9. **Data Client event IDs go into the file only.** The decoder's hits, `ids` flags, params, server links, record and diff do not change. Only the identity file reads the new value. Event IDs in server call links would change verdicts and need their own study.
10. **A late write failure.** The text summary is printed before the stderr line, with the record path, and the exit code is 2. `--json` stays as main has it.
11. **Issues and labels.** Four are filed for I170: #1925 (Data Client event IDs), #1926 (a digits-only phone hash), #1927 (a write check before the run) and #1928 (the run ID and hit times). Each carries `field-feedback` and `build-0.17.0`, and I170 closes all four. Moved to `build-0.17.0`: #1868 (D160), #1869 (O160), #1870 (G160), #1911 (V160) and #1912 (L160), each with `build-0.16.0` removed; and #1902 (C160), which had no `build-0.16.0` label. Not on `build-0.17.0`: #1898 (A160) and #1899 (J160). Both are parked and stay open; their `build-0.16.0` labels were removed in the same change, so neither carries a build label.
12. **Not taken.** Changing `phoneSha256` to the digits form. Event IDs in server call links. A hit ID per entry, since a run ID and a time per hit cover the field test's case.

## Carried entries

The six entries below are copied from `docs/plan-0.16.0.md` unchanged, in that file's order. Their wave labels and decision references point at that plan. The Order section sets the start of each for 0.17.0.

## C160 Load answers, a warning and a baseline destination count

**C160 Warn when the server container's Google loads fail or fall short (issue #1902, study S160).** Round cap 2. Starts when this plan PR merges. It adds a check, a record field and a baseline field, so it is a minor-release item. Closes #1902.

**Why.** In the 0.15.0-rc.1 field test, 2 of 12 container runs sent nothing to one of two GA4 properties. `serverContainerSilent` passed because the other property got calls. The proxy counts each Google load on arrival and keeps no answer. The record keeps diagnostics only on a fully silent run.

**Behaviour.**

- **Record.** `run.serverContainer.passThroughAnswers` holds, for each forward class (`serverjs`, `config`, `destination`), four counts: `ok` (status below 400), `errorStatus` (400 or more), `failed` (no answer: a connection error or the forward's 30 s limit) and `unanswered` (still open when the run read its counts). They add up to the class's `passThrough` count. Counts only: no URL, ID or status code. Optional field in record schema 5.
- **Open loads stop with the session.** When the container session stops, an open forward is aborted and counts as `unanswered`. A held Google answer no longer keeps the CLI open until the 30 s limit.
- **Check `serverContainerForward`.** `warn` by default, judged when a container ran. It warns when any forward, of any class, did not answer `ok`. The message gives counts only, one clause per class with a failure: `1 of 2 destination loads the server container asked Google for did not succeed (error status: 1). A GA4 property whose destination did not load gets no calls.` `failed` reads "no answer" and `unanswered` reads "still open". With diagnostics in the record it adds `The record keeps fixed diagnostic categories and counts.` A pass reads `All 3 Google loads of the server container succeeded.`
- **Server rules.** When `serverContainerForward` warns, a passed server-side `mustNot` whose vendor filter is `ga4` or `google-ads`, or names no vendor, reads WARN with the note `serverContainerForward` and `cannot evaluate: a Google load of the server container failed`. The exclusions of the `serverContainerSilent` note apply: `sentBy: browser`, `tag`, `dataLayer` and `cookie` rules, and a rule's own note. The rejected and silent notes keep their precedence. A `must` is unchanged.
- **Diagnostics on every run.** `run.serverContainer.diagnostics` is kept on every container run that counted a line, not only on a silent one. Decision 22 of `docs/plan-0.15.0.md` holds: fixed categories and counts only, never log text.
- **Baseline.** `baseline save` keeps `serverContainer.destination`, the `passThrough.destination` count, only when every record ran a container and all agree. When they differ it keeps none and warns `The records differ in the server container's destination loads (1, 2); the baseline keeps none.` `run --baseline` and `suite --baseline` print `The server container asked Google for 1 destination; the baseline's records asked for 2.` when a run's count is lower, and carry `baseline.serverContainer: { destination: { run: 1, baseline: 2 } }` in `--json`. It is not drift and changes no exit code. A higher count says nothing. Optional field; `baselineSchemaVersion` stays 1.
- **GTM diagnostic pings.** Decision 2. The ping predicate is shared by both checks, and the rejected message reads `0 of 10 requests to the server container were rejected (13 GTM diagnostic pings left out).`

**Touches.**

- `packages/recorder/src/server-container/proxy.ts`: `dispatch`, the `RecordingProxy` interface (`passThroughAnswers()`) and `close` (abort open forwards).
- `packages/recorder/src/server-container/capture.ts`: `createForward` (a session abort signal beside the 30 s limit), `ServerContainerSession` and `startServerContainerSession`.
- `packages/recorder/src/recorder.ts`: `close` (read the answers with the other counts) and `recordServerContainer`.
- `packages/core/src/records.ts`: `ServerContainerRecord` (`passThroughAnswers`, the diagnostics comment), `ResultNote` and the schema comment.
- `packages/expect/src/server-container-rejected.ts`: the new `serverContainerForward`, the ping rule in `countedRequests` and the rejected message. `packages/expect/src/evaluate.ts`: the rule-loop note, `builtInChecks` and `DEFAULT_SEVERITY`. `packages/expect/src/scenario.ts`: `BUILTIN_NAMES` and the severity comment.
- `packages/cli/src/report/model.ts`: the note text and `CANNOT_EVALUATE_NOTES`. `packages/cli/src/baseline.ts` (file shape, save, check), and the baseline output of `packages/cli/src/run.ts` and `packages/cli/src/suite.ts`.
- `fixtures/site/src/stand-in-container.ts`: it reads a `destinations=` list from the body of its config answer, and loads `G-PWTEST0001` alone when the body names none, so today's tests keep one load. It sends one GA4 call per hit for each destination that answered 200 with a body, and logs the fixed line `TypeError: Cannot read properties of undefined (reading 'data')` for one that did not. `fixtures/site/public/server-container-link.html` gets a `pings=N` option and the stand-in answers `/a` with 400. `fixtures/site/README.md`.
- Tests: `proxy.test.ts`, `capture.test.ts`, the server-container check tests, `baseline.test.ts`, a new `e2e/server-container-forward.e2e.test.ts`, and the exact key lists in `e2e/server-container-rejected.e2e.test.ts` and `e2e/server-host-path.e2e.test.ts`, which need the new field whether or not pings are present.
- Docs: `docs/cli.md` (the new check, the record field, the ping sentence, the baseline line, and that nothing warns without a baseline), `docs/design.md` section 8.5 and the schema line (gated), the built-in check pages of `docs/guide` and `site/`, and `README.md` where it lists checks.

**Merge.** The design edit is a gated path, so the maintainer merges the C160 PR. The plan PR is the maintainer's merge too.

**Acceptance.** All e2e tests run on `fixtures/site` in `server` mode against its loopback host, with the stand-in container and the test's own loopback upstream, as the loopback exception of `AGENTS.md` allows. No test needs Docker or the network. Each new test is seen to fail with its behaviour broken, and each negative test checks its input first.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| C160-1 | behaviour | Error status. The config answer names `G-PWTEST0001` and `G-PWTEST0002`, and the upstream answers the second destination 500. `passThroughAnswers.destination` is `{ ok: 1, errorStatus: 1, failed: 0, unanswered: 0 }`. `serverContainerForward` warns with the message above, `serverContainerSilent` passes, a `mustNot` on the second property with `sentBy: server` reads WARN with the new note, and the exit code is 0. | `e2e/server-container-forward.e2e.test.ts`. It fails on `v0.15.1`. |
| C160-2 | behaviour | Reset and held. A reset gives `failed: 1`. A held answer gives `failed` plus `unanswered` of 1. Both warn. With the held answer the CLI exits before the upstream releases it; on `v0.15.1` it waits for the 30 s limit. | The same file. |
| C160-3 | behaviour | Good. Both answer 200: all `ok`, the check passes with no note, and the field is present. | The same file. |
| C160-4 | behaviour | Never reached the proxy. A baseline saved from two two-destination records; a `run --baseline` and a `suite --baseline` whose config answer names one destination each print the baseline warning, with drift 0 and exit 0, and each `--json` result (the run's, and the suite's own per-cell result) carries the two counts. A baseline from records that differ keeps no count and warns at save. Without a baseline nothing warns. | The same file, and `baseline.test.ts`. |
| C160-5 | privacy | Diagnostics. The C160-1 run keeps `diagnostics` with fixed categories only, and the expected category is present. The marker checks of S150-6 run on it, also on a run where other vendor calls still succeed: no fixture secret or free text in the record, stdout, `--json` or the HTML report. | The same file. |
| C160-6 | behaviour | Pings. `/server-container-link?n=10&pings=13`: `serverContainerRejected` passes with `0 of 10 requests to the server container were rejected (13 GTM diagnostic pings left out)`. On `v0.15.1` it warns with 13 of 23. A ping under a host path prefix is left out too. | The same file and the check's unit test. |
| C160-7 | unit | In `proxy.test.ts`, a forward that throws counts `failed`, one open at read counts `unanswered`, and the four counts add up to `passThrough`. | `proxy.test.ts`. |
| C160-8 | regression | Every existing server container test passes, and the exact key lists of the rejected and host-path e2e tests include the new field. | `pnpm test` and `pnpm e2e`. |

## D160 Diff two suite folders cell by cell (#1868)

**D160 Diff two suite folders cell by cell (#1868).** Round cap 2. Wave 1. Adds a command form, so a minor-release item. Closes #1868.

**Behaviour.**

- `tagreeve diff <a> <b>` compares two suites when both paths are suite folders. It finds each `suite.json` with `resolveSuiteDir` and reads it with `loadSuite` of `packages/cli/src/report/suite.ts`, as `report` does. A folder and a file together exit 2 with a usage message.
- Cells pair by scenario, variant and labels (store, consent). A cell on one side only is listed under `onlyA` or `onlyB`.
- For each pair: the status of each side; each rule or built-in check whose outcome changed (`pass`, `fail`, `warn` or absent), by expectation name only, never a message; and `diffRuns` of the two records with the options given (`--by-page`, `--across-frames`, `--event-map`, `--all-flags`). A cell without a record on a side lists its status only.
- Text: one block per changed cell, headed by the cell key, with the status change, the changed results and the `formatDiff` body. A last line counts the cells that changed, did not change and are on one side only.
- `--json`: `{ a, b, cells: [{ scenario, variant, labels, status: { a, b }, results: [{ expectation, a, b }], diff }], onlyA, onlyB }`. `diff` has the shape of `diff --json`.
- Exit 0 whether or not the suites differ. Exit 2 on an unreadable folder, manifest or record. A record name in `suite.json` that leaves its folder exits 2.

**Touches.** `packages/cli/src/args.ts` (the diff usage and parse); `packages/cli/src/diff.ts` `diffCommand` (the folder dispatch); a new `packages/cli/src/suite-diff.ts` and its test; a new `e2e/suite-diff.e2e.test.ts` with two fixture suites; the diff section of `docs/cli.md` and its site page; `README.md` where it lists commands.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| D160-1 | behaviour | Two suites of `fixtures/site` in stub mode, where suite b's scenario loses one GA4 hit: that cell shows the removed hit and the rule that turned from pass to fail; the other cells show no differences; each cell's diff in `--json` deep-equals `diff --json` of the same two records. It fails on `v0.15.1`, where `diff` refuses a folder. | `e2e/suite-diff.e2e.test.ts` |
| D160-2 | behaviour | A cell only in b is in `onlyB`. An error cell with no record lists its status only. | The same file |
| D160-3 | unit | Pairing by store and consent labels, the results change list, and the refusal of a record name with `..`, which the test checks is present first. | `suite-diff.test.ts` |
| D160-4 | regression | `diff a.jsonl b.jsonl` output is unchanged. | `pnpm test`, `pnpm e2e` |

**Merge.** The crew merges at green. No gated path.

## G160 A visitor's region, run only (#1870)

**G160 A visitor's region, run only (#1870).** Round cap 2. Wave 2, after C160 and I160. Refs #1870, which stays open for `suite --regions` and a proxy.

**Behaviour.**

- The project config gets `regions: { <name>: { locale, timezone } }`. Names match `^[a-z][a-z0-9-]{0,23}$`, so they are always lowercase.
- `run --region <name>` sets the Playwright context's `locale` and `timezoneId`. No browser flag.
- `Run.region` holds `{ name, locale, timezone }`, an optional field; the record schema stays 5. The record file name does not change. The HTML report header shows the region.
- `baseline save` of a regional record writes `tagreeve/baselines/region/<name>/<plain name>`, with `region: <name>` in the file. `baselineSchemaVersion` stays 1. A bare `run --region eu --baseline` reads `region/eu/<scenario>.json`.
- Any baseline whose region differs from the run's exits 2 before the browser starts, whether given by path or not, with a region or without. `suite --baseline` refuses a file that has a region. `baseline save --with` refuses records from different regions.
- `region` in a scenario, `--region` on `suite` and a proxy key are refused like any unknown key or option.
- The docs say a region changes the locale, the time zone and `Accept-Language`, never the IP, so sites that pick a banner by IP need the person's own VPN or a runner in that region.

**Touches.** A new `packages/expect/src/region.ts`; `project-config.ts` (`CONFIG_KEYS`, `regions`); `packages/cli/src/args.ts` (the option table and the run parse); `run.ts` (`runCommand`: resolve the region, then load and check the baseline); `baseline.ts` (`BaselineFile`, `buildBaseline`, `parseBaseline`, `defaultBaselineName`, `cellOf`, a new `checkBaselineRegion`); `suite.ts` (the baseline preload only); `recorder.ts` (the `newContext` call and the run fields); `packages/core/src/records.ts` (`Run`); `report/model.ts` and `render.ts` (the header); the fixture page `/region` and the fixtures README; `e2e/region.e2e.test.ts`; `docs/cli.md` and its site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| G160-1 | behaviour | `run --region eu` (de-DE, Europe/Berlin) gives a page with that language and time zone, and an `Accept-Language` that starts with `de-DE`. `run.region` is set and the record name is unchanged. It fails on main. | `e2e/region.e2e.test.ts` |
| G160-2 | behaviour | Save from an eu record writes `region/eu/<scenario>.json` with `region: eu`. A bare `--baseline` with `--region eu` reads it; without a region it reads the plain file. | `baseline.test.ts`, `run-region.test.ts`, one e2e save then compare |
| G160-3 | error path | An eu file with `--region us`, an eu file with no region, and a plain file with `--region eu`, each given by path, exit 2 before the browser and name both regions. `suite --baseline` with a regional file, and `--with` across regions, exit 2. | Unit |
| G160-4 | error path | An unknown name, `EU`, a bad locale, a bad time zone, `options.region`, a proxy key and `--region` on `suite` each exit 2. Messages name keys, never values. | Unit |
| G160-5 | regression | Without `--region`, `newContext` options and every record and baseline name match main. | `pnpm test`, `pnpm e2e` |

**Reuse.** From `a8f0d79`: the locale and time zone checks and preset parsing of `expect/src/region.ts` (drop the inline form and the separate proxy refusal); the `project-config.ts` regions block; the `--region` part of `args.ts`; the four `recorder.ts` lines; `Run.region`; the report header lines; the region field and `cellOf` in `baseline.ts`; `region.html` and its route; the G150-1 e2e test; most of `region.test.ts` and `run-region.test.ts`. Drop everything in `suite.ts`, `report/suite.ts`, `suite-region.test.ts` and `report/region.test.ts`, plus `findFileCollision`, the region rename in `labelRecord`, `regionInline`, the inline, proxy and suite fixtures, and `region-consent.html`. A test merge conflicts only in `docs/cli.md`.

## V160 Warn when a tag script load answers an error status (#1911)

**V160 Warn when a tag script load answers an error status (#1911).** Round cap 2. Wave 2, on C160's code, because `builtInChecks`, `DEFAULT_SEVERITY` and `BUILTIN_NAMES` are shared. Adds a check, so a minor-release item. Closes #1911. Careful review: none (Decision 21).

**Behaviour.**

- New built-in check `tagScriptFailed`, warn by default. `options.builtins.tagScriptFailed: fail` raises it.
- Counted: a browser request (not captured) of type `script` to a `serverHosts` host (`isServerHostUrl`) or a host of the built-in vendor catalog (`vendorsOfHost` with the built-in list), whose recorded response status is 400 or more. Chromium aborts such a load, so its outcome is `failed` with `net::ERR_ABORTED` beside the status. A script the local container answered counts too.
- Not counted: a request with no response (`vendorHostBlocked` covers those), any other type (a prefetch is `other`), a server container call, and the site's own host unless it is a `serverHosts` entry. Hosts from `--tracker-list` are not counted, because the record does not keep the list.
- Judged only when the run loaded at least one script from such a host. Otherwise there is no result, so result lists of runs without vendor scripts do not change. One recorded error status from such a host is enough to warn: a 200 from another script does not clear it.
- Message: one clause per host, a masked path, the status and a count, for example `2 tag script loads answered an error: sgtm.shop.example/(other).js 404 x2.` A tag whose script did not load sends nothing. A file name is masked as a whole: if `isValueSegment` reads the name, or its stem, as a value, the name shows as `(other)`. Only a plain extension of up to five lowercase letters, such as `.js`, is kept after the mask; any other suffix is masked with the name. Other path segments that `isValueSegment` reads as values show as `(other)`. No query or fragment. Pass: `All 12 tag script loads from vendor and server hosts answered.`
- No recorder, record, baseline or diff change. Exit code unchanged at warn.

**Touches.** A new `packages/expect/src/tag-script-failed.ts` and its test; `evaluate.ts` (`builtInChecks`, `DEFAULT_SEVERITY`); `scenario.ts` (`BUILTIN_NAMES`); a fixture page and route that load scripts with a chosen status from a `*.localhost` host of the fixture, and the fixtures README; a new `e2e/tag-script-failed.e2e.test.ts`; the built-in checks part of `docs/cli.md`, the check pages of `docs/guide` and `site/`, and the README check list. Design line into R160C1.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| V160-1 | behaviour | In stub mode, two scripts from a `serverHosts` loopback host answer 404 and one answers 200. The check warns, naming the host, the masked path, 404 and 2. Result: pass with 1 warning, exit 0. | `e2e/tag-script-failed.e2e.test.ts`. It fails on `v0.15.1`. |
| V160-2 | behaviour | The same 404 script on the site's own host gives no result. | The same file |
| V160-3 | behaviour | With `tagScriptFailed: fail`, exit 1. | The same file |
| V160-4 | unit | Grouping, path masking, and each exclusion in Behaviour. | `tag-script-failed.test.ts` |
| V160-5 | privacy | The message holds no query value, no value-like path segment, and no file name or suffix that is value-like, such as a 32-character hex name ending in `.js`. The test first finds each value in the record's URL. | The same file |
| V160-6 | regression | Every existing test passes. | `pnpm test` and `pnpm e2e` |
| V160-7 | behaviour | Error only: the only script loaded from a `serverHosts` loopback host answers 404. The check warns, naming the host, the masked path, 404 and 1. Result: pass with 1 warning, exit 0. | `e2e/tag-script-failed.e2e.test.ts`. It fails on `v0.15.1`. |

## L160 Count server container calls the recording missed (#1912)

**L160 Count server container calls the recording missed (#1912).** Round cap 2. Wave 2, on C160's code (the same session, record and dispatch). Adds an optional field, so a minor-release item. Closes #1912. Careful review: none (Decision 21).

**Behaviour.**

- `run.serverContainer.unrecorded: { late, incomplete }`, counts only, present on every container run. An optional field in record schema 5.
- `late`: vendor calls the proxy answered after the recording stopped, counted until the container stops. The run's close stops recording once 1 s passes with no call, at most 5 s, as today.
- `incomplete`: vendor-call requests whose connection closed before the proxy read them, so no handler saw them. Requests the session's own stop cuts off are not counted.
- Both counters use the branch test that `dispatch` already applies to the method and URL (`isServerReportUrl`, then `classifyForward`), evaluated before the body is read. A request that test sends to the vendor-call handler counts, and nothing else does: a GET or HEAD to a forward URL is a forward and does not count, while a POST to the same URL is not a forward, so it reaches the handler and counts. Server tag reports never count.
- `recordServerContainer` reads the counts after the session stopped. `Recorder.close` is not touched, so O160 does not wait for L160.
- The text `Server container:` line adds `; 1 call after the recording stopped, not recorded` or `; 1 call cut off before it was read` only when a count is above 0. The `--json` summary carries the field.
- No check, result or exit code changes. A late call stays out of the record (Decision 18).

**Touches.** `proxy.ts` (`dispatch`, the `RecordingProxy` interface); `capture.ts` (`createSessionTaps`, `SessionTaps`, `ServerContainerSession`, the session `startServerContainerSession` returns); `recorder.ts` (`recordServerContainer`); `records.ts` (`ServerContainerRecord`, the schema comment); `summary.ts` (`ServerContainerSummary`, `serverContainerOf`, `serverContainerLines`); tests beside each; the exact key lists in `e2e/server-container-rejected.e2e.test.ts` and `e2e/server-host-path.e2e.test.ts`; the `--server-container` row of `docs/cli.md` and `docs/guide/server-container.md`. Design line into R160C1.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| L160-1 | unit | A call after `stopRecording()` is answered, records nothing and counts `late: 1`. It fails on `v0.15.1`. | `proxy.test.ts` |
| L160-2 | unit | A request whose socket closes mid-body counts `incomplete: 1` and reaches no handler; one cut by the session's stop counts nothing. | `capture.test.ts` and `proxy.test.ts` |
| L160-3 | unit | The summary part appears only with a count above 0. | `summary.test.ts` |
| L160-4 | behaviour | A stand-in container run on loopback reads `{ late: 0, incomplete: 0 }`, and the exact key lists include the field. | `e2e/server-container-rejected.e2e.test.ts` and `e2e/server-host-path.e2e.test.ts` |
| L160-5 | privacy | The field holds counts only, no URL. | The same files |
| L160-6 | regression | Every existing test passes. | `pnpm test` and `pnpm e2e` |
| L160-7 | behaviour | A run with one vendor call after the recording stopped, and one Google forward after it, saves `late: 1` in the record, prints it in the summary and in `--json`, and the forward adds no count. L160-1 to L160-4 alone would pass with a constant zero, so this case is required. | `e2e/server-container-unrecorded.e2e.test.ts`. It fails on `v0.15.1`. |

## O160 Read-only mode that blocks writes (#1869)

**O160 Read-only mode that blocks writes (#1869).** Round cap 2. Wave 3, after C160 (`Recorder.close`) and G160 (option table, `Run`). Careful review. Needs the AGENTS.md exception that P160 adds. Its design text goes into R160C1, so it touches no gated path. Closes #1869.

**Behaviour.**

- Opt-in: `--read-only`, or `readOnly: true` per store (Decision 10 of `docs/plan-0.15.0.md`). Stub mode only. It exits 2 with `--network server` or `live`, with `--allow-test-payment`, and with a payment or handoff step.
- A write is any method but GET, HEAD and OPTIONS. Every routed write is answered by the existing stub; answered locally with 204 for platform telemetry; sent through the existing `routeWithRedirectCheck` when it matches `readOnlyAllow` and is a same-origin fetch or XHR of the top frame; or else aborted. No write reaches `route.continue()` or `routeGtm`.
- `readOnlyAllow` takes path globs on the `--site` origin, as a scenario option only. There is no cart exception; the docs show the Shopify cart paths. A match that is a navigation, a child frame or cross-origin is blocked, and the message says why.
- Redirects: one check blocks a redirect that keeps a write: 307 and 308, and 301 or 302 for any method but POST.
- Browser setting: read-only launches Chromium with Playwright's disabled-feature list plus `IsolateSandboxedIframes`. A second `--disable-features` alone replaces Playwright's list, so the builder passes the merged list.
- Unload writes: in read-only, the unload init script also answers write fetch and XHR while the page hides or unloads, and replaces `fetchLater`. These are never sent; they are recorded as stubbed where the page can report them, and are not blocks.
- A block fails its step with `read-only mode blocked POST <host><masked path>` and adds one `readOnlyBlocked` flag. A block during close fails the run. No query, body or header is kept.
- Coverage, stated in the docs and in the start line: HTTP writes a page sends. Not judged: WebSocket and WebRTC messages, reports the browser sends on its own, and a page that works around the hooks.

**Touches.** `recorder.ts` (launch with the merged list, `handleRoute`, `routeWithRedirectCheck`, the constructor and `close`); `read-only.ts`; `unload.ts`; `steps.ts`; `records.ts` (`FlagKind`, `Run`); `scenario.ts` (`OPTION_KEYS`, `parseOptions`); `project-config.ts` (`REFUSED_KEYS`); `args.ts`; `stores.ts`; `run.ts`; `suite.ts`; `fixtures/site` pages, receiver and README; `e2e/read-only.e2e.test.ts`; `docs/cli.md` and site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| O160-1 | behaviour | A fixture form POST, and a POST to a second loopback host, are blocked. The step fails. The receiver gets 0. It fails on main. | e2e |
| O160-2 | behaviour | GA4 stubs, telemetry and a `readOnlyAllow` fetch pass. The form page's hits match a run without read-only. | e2e |
| O160-3 | error path | Prevention, guard off then on: each case is live without the guard and the receiver gets 0 with it. Cases: `srcdoc` early write; 307 from an allowed path; a redirect hop after a navigation, a child frame and a cross-origin start; unload beacon, keepalive, fetch and XHR from the top and sandboxed frames; `fetchLater`. Run 10 times. | e2e |
| O160-4 | regression | Read-only keeps Playwright's disabled features, so storage stays unpartitioned. A unit test checks the list against the pinned `playwright-core`. | e2e and unit |
| O160-5 | error path | Server, live, a payment step, a handoff step, `--allow-test-payment`, `readOnlyAllow` in the project config, and a `readOnly` that is not true each exit 2. | Unit |
| O160-6 | regression | Opt-in holds in `suite`: with the flag, per store, and with neither. | e2e |
| O160-7 | privacy | No query or body of a blocked write appears in the record, stdout or `--json`. | e2e |
| O160-8 | regression | Without read-only, everything passes as on main. | `pnpm test`, `pnpm e2e` |

**Reuse.** From `ac381a4`, about 650 of its 944 lines: the CLI and options wiring and the refusal helper; the scenario and project-config parsing, with `readOnlyAllow` cut to path globs; `records.ts`; the `steps.ts` failure after close; `maskedLocation`, `blockedText`, `isWriteMethod` and `redirectKeepsWrite`; the fixture receiver and pages; the e2e skeleton. Drop `cart-request.ts`, `routeGuardedWrite`, `containerRedirectBlocked`, and the tracker, telemetry and cart branches of the decider.

## I170 Identity file: Data Client event IDs, a digits-only phone hash, a write check before the run, the run ID and hit times

**I170 Identity file: Data Client event IDs, a digits-only phone hash, a write check before the run, the run ID and hit times (#1925, #1926, #1927, #1928).** Round cap 2. Starts after this plan PR merges and after the identity docs fix has merged; it starts from main (Decision 6). It adds four keys and a check to the identity file, so it is a minor-release item. Careful review (Decision 5). Closes #1925, #1926, #1927 and #1928.

**Why.** The 0.16.0 field test, on production stores, a development store, the server container and local pages, found three gaps in the identity file and proposed a run ID with a time per hit. Each gap costs a lookup or a rerun, never a wrong verdict. A Data Client hit that sends an event ID and no client ID is not in the file. `phoneSha256` is Google's form, and Meta's lookup finds nothing with it. A folder without write access is found only after the whole run. The file also cannot be matched to its record, and two hits with the same vendor and event cannot be told apart.

**Behaviour.**

- **Data Client event ID.** The Data Client (sgtm) row gains `event_id`. `sgtmDataClientHitIds` reads it from the `event_id` query parameter, the JSON body or `dtdc`, in the order it reads `client_id`, direct or behind the Stape loader. The Stape Data Tag sends it as a custom data field, so it appears only when the site's tag adds it.
- **Only the file reads the new value.** The decoder's hits, `ids` flags, params, server links, the record and the diff do not change.
- **Digits-only phone hash.** `identity` gains `phoneDigitsSha256`: the SHA-256 of the phone's digits with the country code and no plus sign. `phoneSha256` is unchanged.
- **Run ID and hit times.** The file gains a top-level `runId`, the record's run ID. Each `hits` entry gains `t`, the hit's recorded time in milliseconds since the epoch.
- **A write check before the run.** `checkIdentityOutPath` also proves that the folder takes a new private file, by creating and removing one as `writeIdentityOut` does. When it cannot, the run exits 2 before the recorder starts, naming the error code only.
- **A late write failure.** A write that still fails after a finished run prints the text summary, with its record path, before the stderr line. `--json` stays as main has it. Exit 2, as today.
- **Docs.** The identity section lists the four new keys and the Data Client `event_id`. The phone sentence names both forms and both keys. The exit-code row for 2 names an identity file that cannot be written. The design line goes into R170C1.

**Touches.**

- `packages/decoders/src/sgtm-data-client.ts` (`DataClientHitIds`, `sgtmDataClientHitIds`).
- `packages/decoders/src/export-ids.ts` (`EXPORT_IDS`, the `sgtm` row at line 16).
- `packages/core/src/identity.ts` (a digits-only phone hash beside `normalizePhone`, line 110).
- `packages/cli/src/identity-out.ts` (`IdentityOut`, `IdentityOutHit`, `buildIdentityOut`, `checkIdentityOutPath`, line 58).
- `packages/cli/src/run.ts` (the identity write block of `runCommand`, lines 465 and 578 to 584 on main).
- Tests beside each of these files.
- `e2e/identity-out.e2e.test.ts`.
- A fixture option for a Data Tag POST with an event ID and no client ID, if no page has one.
- `docs/cli.md` (the identity section, line 59 on main).

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| I170-1 | behaviour | On `/loader-prefix`, the Data Client entry holds `event_id` `pw-eid-prefix-2` beside its `client_id`. A Data Tag POST with an event ID and no client ID gets an entry with `event_id` only. Fails on v0.16.0. | `e2e/identity-out.e2e.test.ts` |
| I170-2 | behaviour | `phoneDigitsSha256` equals the SHA-256 of the fixture identity's digits, computed in the test from the fixture constant. `phoneSha256` is unchanged. | The unit test and the e2e file |
| I170-3 | behaviour | `runId` equals the record's run ID. Each entry's `t` equals its record hit's `t`, and two hits with the same vendor and event keep their own times. | The e2e file |
| I170-4 | error path | A folder that cannot take a file exits 2 before the recorder starts, names the error code and leaves no file. The test injects the error when the runner can write anywhere. | Unit test with a recorder-start spy |
| I170-5 | behaviour | A write that fails after a finished run prints the text summary with the record path, then the stderr line, and exits 2. With `--json`, stdout is as main has it. | Unit test |
| I170-6 | privacy | Text stdout, `--json`, stderr and the report hold none of the file's vendor ID values or identity values: email, phone, their hashes including `phoneDigitsSha256`, and each Data Client `event_id`, a site-supplied custom value that is not always a vendor ID. The run ID and the window stay, since the summary and report already show them. The test first finds each `event_id` and each identity value in the file, then requires that each one is missing from every named output. | The e2e file |
| I170-7 | regression | Decoded hits, the record, links and diff match main. Without the option no file is written. Every existing test passes. | `pnpm test`, `pnpm e2e` |

**Not taken in I170.** Changing `phoneSha256` to the digits form (Decision 8). Data Client event IDs in server call links (Decision 9). A hit ID per entry (Decision 12).

## R170C1 Release prep for 0.17.0-rc.1

**R170C1 Release prep for 0.17.0-rc.1.** Round cap 2. Starts after every build that stays in 0.17.0 has merged; V160 must have cleared review (Decision 4).

**Behaviour.** It runs `scripts/bump-version.sh 0.17.0-rc.1`, which sets `version` in the root `package.json`, rewrites the README Status line, the current-release sentence in `docs/cli.md` and the version in line 3 of `docs/design.md`, and refuses a version that is not higher than the current one. By hand, it writes the `## 0.17.0-rc.1` section of `CHANGELOG.md` from the PR lines. Its upgrade section says, if I170 ships, that the identity file gains four keys, `phoneDigitsSha256`, `runId`, a `t` on each hits entry and the Data Client `event_id`, that no key changes meaning and the change is additive, so a reader that accepts unknown keys needs no change; a reader that enforces an exact key set must add the four keys before it reads a 0.17.0 file, and the section says so, that the new warn check `tagScriptFailed` (V160) warns on a run that loads a broken script, and that a 0.16.0 record, baseline, suite manifest and config read as before. It also says that A160 (the `[*]` rule change, which may make some rules fail on upgrade) is parked and not in 0.17.0, and that its own upgrade warning applies when it ships in a later release. It writes the README `In 0.17.0-rc.1` line above the `In 0.16.0` line, in the same form. It writes the `docs/design.md` lines of every build that ships except C160, which keeps its own, including the design line of I170 if it ships, the revision line and the §15 milestone line. It adds a `describe('0.17.0-rc.1')` block to `scripts/changelog-markers.test.ts`. It removes the `node-forge@1.5.0` exclude from `pnpm-workspace.yaml` (#1914), but only when 1.5.0 is two weeks old: 1.5.0 was published on 2026-12-27, so it is due on or after 2027-01-10. Before that date the PR says the exclude stays. The Public Suffix List step of `docs/release.md` is conditional: it bumps `tldts` only when a newer version at least two weeks old exists, in the root, `packages/recorder` and `packages/expect`, with the lockfile. Otherwise the PR says none was due. `site/demo/` is re-recorded only if `pnpm docs:test` shows a change.

**Touches.** `package.json` (`version`; gated); `packages/recorder/package.json` and `packages/expect/package.json` (`tldts` only if due; gated); `pnpm-lock.yaml` (only if due; gated); `pnpm-workspace.yaml` (the `node-forge@1.5.0` exclude, only if due; gated); `README.md` (the Status line from the script, and the `In 0.17.0-rc.1` line by hand); `docs/cli.md` (the current-release sentence from the script); `docs/design.md` (line 3 from the script, and the section 15 milestone line and build lines by hand); `CHANGELOG.md` (the `## 0.17.0-rc.1` section); `scripts/changelog-markers.test.ts` (the `describe` block); `site/demo/` (only if `pnpm docs:test` shows a change).

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R170C1-1 | behaviour | `scripts/bump-version.sh 0.17.0-rc.1` sets the version in the root `package.json`, the README Status line, `docs/cli.md` and `docs/design.md` line 3, and refuses a version that is not higher than 0.16.0. | Run the script on the branch and read the printed files; run it with a lower version and see the refusal |
| R170C1-2 | behaviour | The README `In 0.17.0-rc.1` line and the `CHANGELOG.md` section exist. The upgrade section names the four identity file keys (if I170 ships), the `tagScriptFailed` check (V160) and the unchanged 0.16.0 record, baseline, suite manifest and config. The changelog lists only the builds that shipped; a cut build is named as not shipped. | Read of `README.md` and `CHANGELOG.md`, and `scripts/changelog-markers.test.ts` |
| R170C1-3 | regression | Each `tldts` version in the three package files is the newest one at least two weeks old, or the PR says none was due. The `node-forge@1.5.0` exclude is removed only on or after 2027-01-10, or the PR says it was not due. | Read the lockfile, `pnpm-workspace.yaml`, and the npm publish dates of `tldts` and `node-forge` 1.5.0 |
| R170C1-4 | regression | `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm docs:test` pass on the release-prep branch. | Those commands |
| R170C1-5 | behaviour | After merge, `tagreeve@next` serves 0.17.0-rc.1, and the tag `v0.17.0-rc.1` points to the release build commit that `release.sh --at` built from the commit CI passed on, whose parent is that tested commit and which includes the release-prep merge. | `node scripts/check-npm-dist-tag.ts 0.17.0-rc.1`; `git rev-parse v0.17.0-rc.1^` against the tag job's `SHA` of the release run; `git merge-base --is-ancestor` of the release-prep merge and that SHA; and the Git-tag install in `AGENTS.md` |

R170C1-5 is required after publication. It cannot run before the merge, because CI publishes only after it, so it is not a check on this PR. Until it passes, 0.17.0-rc.1 is not verified as released.

**Steps after merge, run by the crew:** `node scripts/check-npm-dist-tag.ts 0.17.0-rc.1`; then confirm the tag `v0.17.0-rc.1` points to a release build commit whose parent is the commit the release workflow tested (its tag job's `SHA`), and the release-prep merge is that commit or its ancestor, as `docs/release.md` step 4 allows when main has moved on; then the Git-tag install in `AGENTS.md`, into a disposable prefix, checking that `tagreeve --version` prints 0.17.0-rc.1. These run after CI publishes, so they are not part of this PR's checks.

## FT170 Field test of 0.17.0-rc.1

**FT170 Field test of 0.17.0-rc.1.** Starts when R170C1-5 passes. That row is the only gate: the tag, its parent check against the tested SHA, the release-prep ancestry and `node scripts/check-npm-dist-tag.ts 0.17.0-rc.1` must all pass there. V160 must be in the candidate (Decision 4); L160 and the other builds may be cut, and a cut build is named as not shipped. Read-only; ships nothing.

**Behaviour.** It installs the npm candidate and the Git tag in throwaway folders and checks `tagreeve --version`. On the two stores allowed for the field test, in stub mode as a visitor (no log-in, cart change, form, checkout or payment), it runs the same scenarios as a suite with 0.16.0 and with 0.17.0-rc.1, and reads the pair with D160, which is also the regression check (or, if D160 is cut, the existing suite results of both versions). FT170 runs only the checks of builds the candidate ships. R170C1 names each build merged into 0.17.0-rc.1. A build the stop rule cut has its checks marked not shipped, never passed, and is named in the rc changelog (Decision 3). If D160 is cut, FT170-2 compares the existing suite results of the two versions and names D160 as not shipped. V160 is required and waits (Decision 4). Where they ship, G160 runs one run per region preset, C160 runs with the fixture's stand-in container and two destinations on loopback, O160 runs each store's scenarios with `--read-only` and counts false blocks, and L160 is checked as its row says; a build that does not ship runs none of these. It also rechecks the three open gaps of the field test: #1911 by counting `tagScriptFailed` warnings on each store, #1912 by checking the Meta AddToCart call and `run.serverContainer.unrecorded` on each loopback container accept run, and I170 by reading the identity file on the stores and on the fixture. #1899 is parked and is not rechecked. The plain GTM setup is covered by `e2e/plain-gtm.e2e.test.ts` in CI. Findings go into issues in fixture terms. A regression or a defect in a 0.17.0 feature is fixed in 0.17.0-rc.2 before R170F, as Decision 13 of `docs/plan-0.16.0.md` says.

**Touches.** None in the repository. FT170 runs the candidates in throwaway folders outside the working copy, and files its findings as issues.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| FT170-1 | behaviour | The npm candidate and the Git-tag install, each in a throwaway folder, print `tagreeve --version` as 0.17.0-rc.1. | The two installs in `AGENTS.md` |
| FT170-2 | regression | The 0.16.0 and 0.17.0-rc.1 suites on the two stores differ only where a shipped 0.17.0 entry says they do. | D160's `diff` of the two suite folders, or the existing suite results if D160 is cut |
| FT170-3 | behaviour | Each shipped build among G160, C160 and O160 shows the behaviour its entry's acceptance lines name, on the stores or on loopback as the Behaviour line says; a build that did not ship is named as not shipped. | The runs the Behaviour line lists |
| FT170-4 | privacy | If O160 ships, each false block by `--read-only` on a store is an issue in fixture terms before R170F. | The counts of O160's run on each store |
| FT170-5 | behaviour | Each `tagScriptFailed` warning on each store is counted (#1911), and each false one is an issue in fixture terms before R170F. | The count of V160's warnings on each store, and the issues filed |
| FT170-6 | behaviour | If L160 ships: the Meta AddToCart call is present in each loopback container accept run, and `run.serverContainer.unrecorded` is read on each one; each count above 0 is a finding (#1912). | The loopback container runs of FT170 |
| FT170-7 | behaviour | If I170 ships, on the stores and on the fixture: `event_id` is in the Data Client entries that send one, `phoneDigitsSha256` matches the Meta form of the phone, `runId` matches the record, and each `t` matches its hit's time. | Reading each identity file with the record of its run |

## R170F Release prep for 0.17.0

**R170F Release prep for 0.17.0.** Round cap 2. Starts after FT170 (and any later candidate's check) passes.

**Behaviour.** The same steps as R170C1 for 0.17.0: `scripts/bump-version.sh 0.17.0`, the README Status line from the script and the `In 0.17.0` line by hand, the `## 0.17.0` section of `CHANGELOG.md` listing what 0.17.0 ships, with a `Field test of 0.17.0-rc.1` block in fixture terms, the design lines and the section 15 milestone line, and the `describe('0.17.0')` block. The Public Suffix List step is conditional, as in R170C1. The `node-forge@1.5.0` exclude is removed in R170C1 or here, whichever is the first on or after 2027-01-10 (#1914). Then the crew runs `node scripts/check-npm-dist-tag.ts 0.17.0` and the Git-tag install in `AGENTS.md`.

**Touches.** The same files as R170C1, for 0.17.0: `package.json` (gated), `packages/recorder/package.json`, `packages/expect/package.json` and `pnpm-lock.yaml` (only if the `tldts` step is due; gated), `README.md`, `docs/cli.md`, `docs/design.md`, `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `pnpm-workspace.yaml` (the `node-forge@1.5.0` exclude, only if due; gated), and `site/demo/` only if `pnpm docs:test` shows a change.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R170F-1 | behaviour | `scripts/bump-version.sh 0.17.0` sets the version to 0.17.0 and refuses a version that is not higher than 0.17.0-rc.1. | In a disposable copy of the pre-bump 0.17.0-rc.1 source, a request for 0.17.0-rc.1 is refused with no file changed; then `scripts/bump-version.sh 0.17.0` sets exactly four version fields: `version` in package.json, the README Status line, the current-release sentence in docs/cli.md, and the version in line 3 of docs/design.md |
| R170F-2 | behaviour | The README `In 0.17.0` line, and the `## 0.17.0` section with its `Field test of 0.17.0-rc.1` block, name what 0.17.0 ships and what FT170 found, and name each cut build as not shipped. | Read of `README.md` and `CHANGELOG.md` |
| R170F-3 | regression | Each `tldts` version is the newest one at least two weeks old, or the PR says none was due. | Read the lockfile and the npm publish dates of `tldts` |
| R170F-4 | regression | `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm docs:test` pass on the release-prep branch. | Those commands |
| R170F-5 | behaviour | After merge and publish, `tagreeve@latest` serves 0.17.0, and the tag `v0.17.0` points to a release build commit whose parent is the commit the release workflow tested (its tag job's `SHA`), and the release-prep merge is that commit or its ancestor. | `node scripts/check-npm-dist-tag.ts 0.17.0`; `git rev-parse v0.17.0^` against the tag job's `SHA`; `git merge-base --is-ancestor` of the release-prep merge and that SHA; `tagreeve --version` from a disposable install of `tagreeve@latest` and from the Git-tag install in `AGENTS.md`, each in its own prefix |
| R170F-6 | regression | The `node-forge@1.5.0` exclude is gone from `pnpm-workspace.yaml` on or after 2027-01-10, or the PR says it was not due. | Read `pnpm-workspace.yaml` and the npm publish date of `node-forge` 1.5.0 |

R170F-5 is required after publication. It cannot run before the merge, because CI publishes only after it, so it is not a check on this PR. Until it passes, 0.17.0 is not verified as released.

**Steps after merge, run by the crew:** `node scripts/check-npm-dist-tag.ts 0.17.0`; then confirm the tag `v0.17.0` points to a release build commit whose parent is the commit the release workflow tested (its tag job's `SHA`), and the release-prep merge is that commit or its ancestor; then install `tagreeve@latest` into a disposable prefix and check that `tagreeve --version` prints 0.17.0; then the Git-tag install in `AGENTS.md`, into its own disposable prefix, checking the same. These run after CI publishes, so they are not part of this PR's checks.

**Merge.** Gated: the maintainer merges it, and CI publishes under `latest`.

## Order

Each entry starts when its gate is met. The gates are the approved ones from `docs/plan-0.16.0.md` and this plan.

| Entry | Starts | Gate |
| --- | --- | --- |
| C160 | when this plan PR merges | none (wave 1) |
| D160 | when this plan PR merges | none (wave 1) |
| G160 | after C160 merges | C160 (both edit `BaselineFile`); I160 has shipped (Decision 11 of `docs/plan-0.16.0.md`) |
| V160 | on C160's approved code, before or after C160 merges (from main once C160 has merged) | C160's approved code (`builtInChecks`, `DEFAULT_SEVERITY`, `BUILTIN_NAMES`) (Decision 19 of `docs/plan-0.16.0.md`) |
| L160 | on C160's approved code, before or after C160 merges (from main once C160 has merged) | C160's approved code (the same session, record and dispatch) (Decision 19 of `docs/plan-0.16.0.md`) |
| O160 | after C160 and G160 merge | C160 (`Recorder.close`) and G160 (option table, `Run`) (Decision 11 of `docs/plan-0.16.0.md`) |
| I170 | when this plan PR merges and the identity docs fix has merged | none beyond those; it starts from main (Decision 6) |
| R170C1 | after every build that stays in 0.17.0 has merged | V160 must clear review first (Decision 4) |
| FT170 | when R170C1-5 passes | the candidate's shipping builds (R170C1 names them) |
| R170F | after FT170 passes | FT170 |

```mermaid
flowchart LR
  P170[P170 plan PR] --> C160
  P170 --> D160
  P170 --> I170
  DOC[Identity docs fix merged] --> I170
  C160 --> G160
  C160 -.->|approved code| V160
  C160 -.->|approved code| L160
  C160 --> O160
  G160 --> O160
  C160 --> R170C1
  D160 --> R170C1
  G160 --> R170C1
  O160 --> R170C1
  V160 --> R170C1
  L160 --> R170C1
  I170 --> R170C1
  R170C1 --> FT170
  FT170 --> R170F
```

The mermaid chart shows the same gates. The table above is the order; where the two differ, the table governs.

## Rules for every PR

- One reviewed PR per entry (Decision 8 of `docs/plan-0.16.0.md`). The plan PR is its own PR (P170).
- Each PR body puts each `Closes #N` on its own line. The plan PR has none. Each PR body ends with `CHANGELOG: <one line>` (Decision 14 of `docs/plan-0.15.0.md`).
- Each PR runs `pnpm lint`, `pnpm typecheck`, `pnpm test` and the e2e tests it touches, as `AGENTS.md` requires.
- A PR that touches a gated path is merged by the maintainer. `node scripts/gated-paths.ts origin/main` prints the paths.
- Design text for every 0.17.0 build except C160 goes into R170C1, not into its own PR. C160 keeps its own design edit.
- A build that has not cleared review after its round cap of 2 leaves 0.17.0 (Decision 3), except V160, which 0.17.0 waits for (Decision 4).
- I170 is built under a careful review (Decision 5). Its review covers the identity values it writes and the folder probe it adds.
- A new test is seen to fail with its behaviour broken before its PR is offered.

## Code facts checked at main

Checked at `589e7c0`, main when this plan PR was written. The lines below are the ones I170 and R170C1 change.

- `packages/decoders/src/export-ids.ts` line 16 holds the `sgtm` row, `['client_id', 'user_id']`. I170 adds `event_id` to it. Line 10 imports `sgtmDataClientHitIds`, and line 45 calls it.
- `packages/decoders/src/sgtm-data-client.ts` line 82 holds `DataClientHitIds` and line 90 `sgtmDataClientHitIds`. I170 changes both.
- `packages/core/src/identity.ts` line 110 holds `normalizePhone`, which returns `'+'` followed by the digits. So `phoneSha256` hashes the plus sign. I170 adds the digits-only hash beside it and leaves `phoneSha256` unchanged.
- `packages/cli/src/identity-out.ts` holds `buildIdentityOut` (line 24), `checkIdentityOutPath` (line 58) and `writeIdentityOut` (line 80). I170 changes the first two and the probe in the third's style.
- `packages/cli/src/run.ts` line 465 calls `checkIdentityOutPath` before the run, and lines 578 to 584 hold the identity write after the run. The stderr line `Cannot write the identity file` is at line 584. I170 changes the write block; J160 is parked, so the block is as on main.
- `fixtures/site/public/loader-prefix.html` holds the event ID `pw-eid-prefix-2`, which I170-1 names. `fixtures/site/public/sgtm-data-tag.html` is the Data Tag page. It sends hashed identity fields and no event ID on main, so the fixture option of I170 is needed unless a page gains one.
- `e2e/identity-out.e2e.test.ts` exists and is the file I170 extends.
- `docs/cli.md` line 59 holds the identity section, and line 65 the sentence about the phone's E.164 form, which the docs fix replaces.
- `pnpm-workspace.yaml` lines 6 to 8 hold the `node-forge@1.5.0` exclude, which ends on 2027-01-10. The 1.5.0 release was published on 2026-12-27.
- `#1914` is open and names the exclude's removal after 2027-01-10. R170C1 folds it in.
- `v0.16.0` and `v0.16.0-rc.1` are tags on main. `.github/workflows/docs.yml` deploys the docs site from main.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A160 (#1898), every item of a `[*]` path | Parked after its review ALFH-149 found major false passes in overlapping array matching in two rounds (185d7ee and f1d1f64), the maintainer stop in `AGENTS.md`. Its issue stays open. |
| J160 (#1899), a JSON result for a failed hit wait | Parked by the captain. It does not ship in 0.17.0, and FT170 does not recheck it. Its issue stays open. |
| Proving the field cause of #1902 | The study used a stand-in, not Google's image. C160 warns on what the proxy sees, whatever the cause. |
| Changing `phoneSha256` to the digits form | It would break Google lookups and scripts that read the key (Decision 8). |
| Data Client event IDs in server call links | It would change verdicts and needs its own study (Decision 9). |
| A hit ID per entry | A run ID and a time per hit cover the field test's case (Decision 12). |
| Tag script loads from `--tracker-list` hosts | The record does not keep the list, so V160 cannot tell those hosts apart. |
| `suite --regions` and a region proxy | #1870 stays open for them. G160 ships `run --region` only. |
| The identity file docs fix | Its own change. It merges on its own, with no release. |
