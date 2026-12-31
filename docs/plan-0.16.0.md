# Plan for 0.16.0

> **Status, 2026-12-30:** 0.15.1 is released, tag `v0.15.1`. This plan is the current plan for 0.16.0. It holds C160 (#1902) and eleven more entries: D160 (#1868), A160 (#1898), J160 (#1899), I160 (#1871), G160 (#1870, run only), V160 (#1911), L160 (#1912), O160 (#1869), R160C1 (the rc.1 prep), FT160 (the field test) and R160F (the final prep). This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

## Goals this release serves

From `docs/goals.md`. C160 was checked against it before this plan entry was written. D160, A160, J160, I160, G160 and O160 were checked against the goals and non-goals of `docs/goals.md` when this plan was written. V160 and L160 were checked the same way when this plan PR was written. The release-prep entries add no product behaviour.

- **Express expected behaviour as data, and report pass or fail with evidence.** C160 gives a run a record of how each Google load was answered. A160 makes a `[*]` rule hold for every item of an array, so one item without its key no longer passes. J160 reports a failed run as one JSON object, with its reason and step. V160 warns when a script the page loads answers an error status (#1911), and L160 counts the server container calls the recording missed (#1912).
- **Compare two runs, or a run against a saved baseline, per vendor and per event.** D160 diffs two suite folders cell by cell. G160 keeps one baseline folder per region, so a regional run compares with its own region.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** D160 and J160 add `--json` output. I160 writes its file and adds one `identityOut` field to `--json`.
- **Be safe by default.** O160 is opt-in and blocks writes in stub mode. I160 writes its file owner-only, prints none of its values and writes nothing without the option. C160 adds counts only.
- **Make it easy to change a GTM config reliably.** D160 shows what a change did to each cell. A failed run now names its reason and step (J160).
- **Record what a site sends to each tracking vendor, for a scripted visitor.** G160 runs the same scenarios as a visitor in a named locale and time zone. It does not change the IP.
- **Keep the core platform-neutral.** None of these entries adds a check that needs one platform. The Shopify cart paths in O160's docs are an example only.

No entry widens the product or touches a non-goal. Checked against the non-goals of `docs/goals.md`: none of these entries is a production monitor, a schema registry, a trigger explanation, a change to GTM containers, a hosted service or a second interface. C160 reads what the user's own local container does on a recorded run. V160 reports the status the record already holds. It does not say why a tag did not fire, so it does not touch that non-goal. L160 counts calls the recording missed and recovers none of them.

## Decisions

Taken by the captain on the study of issue #1902 (the S160 study, from the field test of 0.15.0-rc.1), unless noted.

1. **Parts (captain's answer: load answers, a new warning and a baseline destination count).** The other answer was load answers and the warning only. It was not chosen, because it cannot see a load that never reached the proxy, and the two field runs were of that kind. The study did not tell a load the container never requested from one whose tunnel failed first, so the field cause stays unproven, as Decision 4 says.
2. **GTM diagnostic pings (captain's answer: leave them out and name their count in the message).** A GTM diagnostic ping is a browser request to a `serverHosts` host whose path after the host path prefix is `/a` and whose `id` query starts with `GTM-`. It is not a hit. `serverContainerRejected` and `serverContainerSilent` leave pings out of both counts, the rejected message names how many were left out, and the pings stay in the record. The other answer was to count them as today. It was not chosen.
3. **Second fixture ID (maintainer's call, yes).** The fixture gets a second GA4 property, `G-PWTEST0002`. `AGENTS.md` lists it with the other fixture IDs in this plan PR. The other answer was `AW-000000001` as the second destination. It was not chosen, because the field case is two GA4 properties.
4. **What the study found.** The recording proxy counts a forward when it arrives, before the answer. So a 500, a reset and a held answer all read `passThrough.destination` 2, like a good run. A prototype that counts each forward's answer per class told every failure apart, idle and under load. A load that never reached the proxy reads destination 1 and cannot be seen in one record, so only a reference flags it. In both field runs the second destination load did not reach the proxy as a request. The container may never have asked, or its tunnel may have failed first, and a tunnel failure would show as `tlsError` or `connectionError` in the diagnostics C160 keeps. The lab used a stand-in that is not Google's image, so the field cause stays unproven.
5. **Record and schema.** One new optional field on the server container record, and one new optional field in the baseline. Neither is read as an error by older records. `baselineSchemaVersion` stays at 1 and the record schema version at 5, as optional fields did in `docs/plan-0.15.0.md`. A 0.15.1 record, baseline or config reads as before.
6. **Build shape.** One reviewed PR for C160, as `AGENTS.md` requires for each plan entry. Its design edit is a gated path, so the maintainer merges it, as they do this plan PR.
7. **Issue.** C160 closes #1902 when it ships. The PR body has the keyword on its own line.

Decisions 8 to 15 are the recommendations the captain asked to be taken on the 0.16.0 plan card, taken as proposed.

8. **Build shape.** Separate pieces, one reviewed PR per entry, because `AGENTS.md` requires one PR per plan entry and gated ones need the maintainer's merge.
9. **One plan PR.** One plan PR for every remaining item, not one per item. The status line's "their own plan PRs" meant apart from C160's, and one PR saves five merges.
10. **Design text.** D160, A160, J160, I160, G160 and O160 edit no gated path. Their `docs/design.md` lines go into R160C1, as R150 did. C160 keeps its own design edit, as approved, so the maintainer merges it.
11. **Waves.** Entries that edit the same part of a file go in different waves. G160 waits for C160 (both edit `BaselineFile`) and I160 (the option table). O160 waits for C160 (`Recorder.close`) and G160 (the option table and `Run`).
12. **Stop rule.** A build that has not cleared review after its round cap of 2 leaves 0.16.0, and its issue stays open. The first mate decides without a card, and R160C1 starts without it. A part that waited on it starts from main instead.
13. **Candidate.** 0.16.0 is a minor release, so it gets 0.16.0-rc.1 and a field test first. A defect the field test finds is fixed in 0.16.0-rc.2 before the final release, as 0.15.0 did. The first mate files those without a card, and the maintainer merges the rc.2 prep.
14. **Config URL encoded once.** #1882 loses its `build-0.15.1` label and stays open with no release, under Decision 19 of `docs/plan-0.15.0.md`.
15. **Careful review.** O160 and I160 get a careful review, and no other 0.16.0 entry does. O160 is a safety guard on live stores, and I160 writes a file of identity values.

16. **V160 reads the record (#1911).** V160 is a built-in check, not a flag. The record already holds each script's status, so no recorder or record change is needed, and a scenario can raise it to fail.

17. **V160's hosts.** V160 counts `serverHosts` hosts and the built-in vendor catalog only, so a site's own scripts add no noise. Hosts from `--tracker-list` are not counted, because the record does not keep the list.

18. **L160 counts, it does not recover (#1912).** A late call stays out of the record, because the cause of the missing Meta call is unproven. FT160's counts decide whether a later version records late calls or waits longer.

19. **Waves.** V160 and L160 start on C160's approved code in wave 2. Neither edits `Recorder.close`, so O160 does not wait for them. R160C1 waits for both.

20. **node-forge.** The 0.15.2 release (R152, in its own PR) ships node-forge 1.5.0 under a one-package exception, before any 0.16.0 code merges. R160F removes the `node-forge@1.5.0` exclude if 1.5.0 is two weeks old by then. If 0.16.0 code merges first, R152 drops its version bump and release text and ships the pin alone for 0.16.0; the first mate decides that without a card, and builds start as planned either way.

21. **Careful review for V160 and L160.** R152 gets one, and V160 and L160 do not: one is a warn check, the other a count.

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

## A160 Every item of a [*] path in types and classes (#1898)

**A160 Every item of a `[*]` path in types and classes (#1898).** Round cap 2. Wave 1. Rules may start to fail on upgrade, so a minor-release item, named in the changelog's upgrade section. Closes #1898. Decision 2 of `docs/plan-0.15.1.md`.

**Behaviour.**

- In `types` and `classes`, a path with `[*]` must be held by every item of each array it walks, in each selected push. An item without it reads absent. An empty array reads absent, as today.
- `absent` may be listed to allow gaps: in a `classes` list, and in a `types` value, which may now be a list such as `[string, absent]`. A single type keeps its meaning.
- `has` keeps its meaning: a push holds the path when any item does.
- The message names counts only: `ecommerce.items[*].item_id should be numeric, found absent in 1 push (1 of 3 items)`.
- Push shapes, diff and baselines are unchanged.

**Touches.** `packages/expect/src/push-rules.ts` (`typesAt`, `leafKindsAt`, the `types` and `classes` blocks of `evaluatePushRule`, and a per-item walk of `event.args`); `packages/expect/src/scenario.ts` (the `types` and `classes` parse); `push-rules.test.ts`, `scenario.test.ts`; one case in `e2e/datalayer-classes.e2e.test.ts` with a fixture page variant whose purchase push has one item without `item_id`; the `has` paragraph of `docs/cli.md` (the 0.15.1 sentence is replaced), the array example of `docs/guide/reading-results.md`, and their site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| A160-1 | behaviour | A purchase push with 3 items, one without `item_id`: `classes: { "ecommerce.items[*].item_id": numeric }` fails and names 1 of 3 items. It passes on `v0.15.1`, so the test fails there. | Unit and the e2e case |
| A160-2 | behaviour | `[numeric, absent]` passes; `types: { path: [string, absent] }` passes; `types: { path: string }` fails. | Unit |
| A160-3 | behaviour | Nested arrays are walked per item; an empty items array reads absent; `has` still passes when one item holds the path. | Unit |
| A160-4 | regression | Push shapes and every other push rule test pass unchanged. | `pnpm test`, `pnpm e2e` |

## J160 A JSON result for a failed run (#1899)

**J160 A JSON result for a failed run (#1899).** Round cap 2. Wave 1. A new output shape, so a minor-release item. Closes #1899.

**Behaviour.**

- With `--json`, a run that fails after it starts prints one object on stdout: `{ error: { reason, step?, wait? }, record? }`. Exit codes and stderr are unchanged.
- `reason` is fixed: `hitWaitTimeout`, `stepFailed`, `gtmOverride`, `serverContainer`, `browserMissing` or `runFailed`. No error message is copied, since it can hold a URL or a value.
- `step` is the step label, which the scenario parser limits to letters, digits, dots, dashes and underscores. `wait` holds the hit wait's `vendor`, `event` and `host` lists and its limit, as written in the scenario. `record` is the kept record's path, when one was written.
- A usage error before the run stays on stderr only.
- Suite: an error cell carries the same error in `suite.json` and `--json`. The text cell reads `ERROR (exit 1, hitWaitTimeout at wait-2)`. The suite schema version does not change; the field is optional.

**Touches.** `packages/recorder/src/steps.ts` (`HitWaitTimeout` keeps its wait; `StepError` gets the reason and wait); `packages/cli/src/run.ts` (the catch of `executeRun`, `failed`, and the `--json` output at the end of `runCommand`); `packages/cli/src/suite.ts` (`SuiteCell.error`, `cellText`); `isManifest` of `packages/cli/src/report/suite.ts` if it checks cell keys; tests beside each; a new case in `e2e/wait-hit.e2e.test.ts`; the run output, suite manifest and exit code parts of `docs/cli.md` and their site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| J160-1 | behaviour | On `fixtures/site`, a hit wait for `ga4` purchase that never fires: `run --json` stdout parses to the object above with `reason: hitWaitTimeout`, the step label, the wait as written and the record path, and the exit code is 1. On `v0.15.1` stdout is empty. | `e2e/wait-hit.e2e.test.ts` |
| J160-2 | behaviour | A suite with that scenario: the cell has the same error in `suite.json`, and the text names the reason and step. | The same file, and `suite.test.ts` |
| J160-3 | privacy | The stdout of J160-1 and of a failed click holds no `http`, no fixture page path and no fake identity value, which the test first finds in the record. | The same file |
| J160-4 | behaviour | A click on a missing locator gives `stepFailed` with its step label and exit 2. | `run.test.ts` |

## I160 Identity export with a fixed ID table (#1871)

**I160 Identity export with a fixed ID table (#1871).** Round cap 2. Wave 1. Careful review. Closes #1871. I150 failed review because "every identifier" had no fixed definition.

**Behaviour.**

- `run --identity-out <file>` writes a JSON file with mode 0600 after the run: a new private file renamed over the path.
- Its keys are exactly `host`, `window` (`startedAt`, `endedAt`), `identity` (`email`, `emailSha256`, `phone`, `phoneSha256`, or null) and `hits`.
- `hits` has one entry per recorded hit with at least one listed value: `vendor`, `event` and `ids`. Each key in `ids` holds one string, the value the decoder's reader gives for that hit. Hits pair with their recorded request by `requestId`, as `click-id-handover.ts` does, so a Stape loader copy keeps its IDs.
- The table, and nothing else: GA4, direct or behind the Stape loader: `client_id` (`cid`), `user_id` (`uid`), `gclid`, `event_id` (`ep.event_id`). Data Client, direct or behind the loader: `client_id`, `user_id`. Google Ads: `gclid`, `gbraid`, `wbraid`, `user_id`, `event_id`. Meta pixel, CAPI, gateway and sGTM: `fbp`, `fbc`, `event_id`. Pinterest and Pinterest CAPI: `event_id`. Hashed user data is left out; the `identity` block holds the hashes.
- A recorded hit whose `ids` flag for a table name is true always has that value in the file.
- The export prints no value. The text summary adds `Identity file: <path>`, and `--json` adds `identityOut`. Stdout and `--json` print scenario entries as written, as on main, and the docs say so. The report stays value-free.
- A path in a missing folder, a folder, a link or an empty path exits 2 before the recorder starts. Every other command, suite included, exits 2 on the option. There is no `afterRun` hook.

**Touches.** A new `packages/decoders/src/export-ids.ts` (`EXPORT_IDS` and `exportIdsOf(req, vendor)`) and its export in `index.ts`; `ga4.ts` (`Ga4HitIds` and `ga4HitIds` get `uid`); `google-ads.ts` (a per-hit reader for `gbraid`, `wbraid` and the user ID); `sgtm-data-client.ts` (a per-hit reader that handles the loader); a new `packages/cli/src/identity-out.ts`; `args.ts` (the option table, `RunArgs`, the run usage and the refusal); `run.ts` (the `--identity-out` write after `executeRun` in `runCommand`); `summary.ts` (`Summary.identityOut`, `formatSummary`); tests beside each; a new `e2e/identity-out.e2e.test.ts` on the existing pages `/identifiers?control=1`, `/loader-prefix` and `/meta-gateway`, with no new fixture page; `docs/cli.md` (the run and suite rows, and a section with the table, which says to keep the file out of the repository) and its site page. Not touched: `fields.ts`, `identifiers.ts`, `packages/cli/src/report`, `packages/expect`.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| I160-1 | behaviour | A stub-mode run of those pages writes a 0600 file holding the host, the window, the identity, the fixture's fixed `cid` both direct and behind the loader, the loader's GA4 `event_id` `pw-eid-prefix-1`, the Data Client `client_id` behind the loader, and the gateway's `fbp`, `fbc` and `event_id`. Expected values are fixture constants, never read from the file. It fails on `v0.15.1` with the built CLI. | The e2e file |
| I160-2 | privacy | The scenario names no ID. Text stdout, `--json`, stderr and the report hold none of the file's values. The report shows the run's own host and start. The `--json` results and hit counts match a run without the option. | The same file |
| I160-3 | unit | Each table row gives each hit exactly its own values: GA4 batch lines with different `cid`s, GA4 and Data Client behind the loader, CAPI with two items, Ads with all four IDs. A true `ids` flag for a table name always has a value. File keys and `ids` keys are exactly the documented list. | `export-ids.test.ts`, `identity-out.test.ts` |
| I160-4 | error path | A missing folder, a folder, a link or an empty path exits 2 before the recorder starts. `suite --identity-out` exits 2. | A unit test with a recorder-start spy, and the built CLI for `suite` |
| I160-5 | regression | Without the option, no file is written and every existing test passes. | `pnpm test`, `pnpm e2e` |

**Reuse.** From `fe7cbb6`: `checkIdentityOutPath`, `writeIdentityOut`, the window and identity parts of `buildIdentityOut`, `IdentityOut` with `identifiers` renamed to `ids`, the `args.ts`, `run.ts` and `summary.ts` changes, the writer and path tests, the e2e skeleton, and the docs text without its "never in stdout" sentence. Drop the `WeakMap` and `identifierValuesOf` in `fields.ts`, the `isIdentifierField` scan, the second decode of each request, and the new fixture page, route, README row and scenario file. `git merge-tree` of `main` and `fe7cbb6` shows no conflict.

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

## R160C1 Release prep for 0.16.0-rc.1

**R160C1 Release prep for 0.16.0-rc.1.** Round cap 2. Starts after every build that stays in 0.16.0 has merged.

**Behaviour.** It runs `scripts/bump-version.sh 0.16.0-rc.1`, which sets `version` in the root `package.json`, rewrites the README Status line, the current-release sentence in `docs/cli.md` and the version in line 3 of `docs/design.md`, and refuses a version that is not higher than the current one. By hand, it writes the `## 0.16.0-rc.1` section of `CHANGELOG.md` from the PR lines, with an upgrade section saying that some `[*]` rules can start to fail (A160), that the new warn check `tagScriptFailed` (V160) warns on a run that loads a broken script and passes with that warning unless `options.builtins.tagScriptFailed` is `fail`, and that a 0.15.1 record, baseline, suite manifest and config read as before. It writes the README `In 0.16.0-rc.1` line above the `In 0.15.1` line, in the same form. It writes the `docs/design.md` lines of every build except C160, which keeps its own, including the design lines of V160 and L160, the revision line and the §15 milestone line. It adds a `describe('0.16.0-rc.1')` block to `scripts/changelog-markers.test.ts`. The Public Suffix List step of `docs/release.md` is conditional: it bumps `tldts` only when a newer version at least two weeks old exists, in the root, `packages/recorder` and `packages/expect`, with the lockfile. Otherwise the PR says none was due. `site/demo/` is re-recorded only if `pnpm docs:test` shows a change.

**Touches.** `package.json` (`version`, and `tldts` only if the step is due; gated); `packages/recorder/package.json` and `packages/expect/package.json` (`tldts` only if due; gated); `pnpm-lock.yaml` (only if due; gated); `README.md` (the Status line from the script, and the `In 0.16.0-rc.1` line by hand); `docs/cli.md` (the current-release sentence from the script); `docs/design.md` (line 3 from the script, the section 15 milestone line and the build lines by hand); `CHANGELOG.md` (the `## 0.16.0-rc.1` section); `scripts/changelog-markers.test.ts` (the `describe` block); `site/demo/` (only if `pnpm docs:test` shows a change).

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R160C1-1 | behaviour | `scripts/bump-version.sh 0.16.0-rc.1` sets the version in the root `package.json`, the README Status line, `docs/cli.md` and `docs/design.md` line 3, and refuses a version that is not higher than 0.15.1. | Run the script on the branch and read the printed files; run it with a lower version and see the refusal |
| R160C1-2 | behaviour | The README `In 0.16.0-rc.1` line and the `CHANGELOG.md` section exist, and the upgrade section names A160, the `tagScriptFailed` check (V160) and the unchanged 0.15.1 record, baseline, suite manifest and config. | Read of `README.md` and `CHANGELOG.md`, and `scripts/changelog-markers.test.ts` |
| R160C1-3 | regression | Each `tldts` version in the three package files is the newest one at least two weeks old, or the PR says none was due. | Read the lockfile and the npm publish dates of `tldts` |
| R160C1-4 | regression | `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm docs:test` pass on the release-prep branch. | Those commands |
| R160C1-5 | behaviour | After merge, `tagreeve@next` serves 0.16.0-rc.1 and the tag `v0.16.0-rc.1` holds this commit. | `node scripts/check-npm-dist-tag.ts 0.16.0-rc.1`, and the Git-tag install in `AGENTS.md` |

R160C1-5 is required after publication. It cannot run before the merge, because CI publishes only after it, so it is not a check on this PR. Until it passes, 0.16.0-rc.1 is not verified as released.

**Steps after merge, run by the crew:** `node scripts/check-npm-dist-tag.ts 0.16.0-rc.1`; then confirm the tag `v0.16.0-rc.1` is built from the intended release source, that is, its parent is the released `main` commit; then the Git-tag install in `AGENTS.md`, into a disposable prefix, checking that `tagreeve --version` prints 0.16.0-rc.1. These run after CI publishes, so they are not part of this PR's checks.

## FT160 Field test of 0.16.0-rc.1

**FT160 Field test of 0.16.0-rc.1.** Starts when the tag `v0.16.0-rc.1` holds R160C1 and `node scripts/check-npm-dist-tag.ts 0.16.0-rc.1` exits 0. Read-only; ships nothing.

**Behaviour.** It installs the npm candidate and the Git tag in throwaway folders and checks `tagreeve --version`. On the two stores allowed for the 0.15.0-rc.1 field test, in stub mode as a visitor (no log-in, cart change, form, checkout or payment), it runs the same scenarios as a suite with 0.15.1 and with 0.16.0-rc.1, and reads the pair with D160, which is also the regression check. It checks A160 with a `classes` rule on item arrays, J160 with a hit wait that cannot match, I160 by reading the file's keys, G160 with one run per region preset, O160 by running each store's scenarios with `--read-only` and counting false blocks, V160 by counting `tagScriptFailed` warnings on each store, L160 by reading `run.serverContainer.unrecorded` on each loopback container run, and C160 with the fixture's stand-in container and two destinations on loopback. The plain GTM setup is covered by `e2e/plain-gtm.e2e.test.ts` in CI. Findings go into issues in fixture terms. A regression or a defect in a 0.16.0 feature is fixed in 0.16.0-rc.2 before R160F, as Decision 13 says.

**Touches.** None in the repository. FT160 runs the candidates in throwaway folders outside the working copy, and files its findings as issues.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| FT160-1 | behaviour | The npm candidate and the Git-tag install, each in a throwaway folder, print `tagreeve --version` as 0.16.0-rc.1. | The two installs in `AGENTS.md` |
| FT160-2 | regression | The 0.15.1 and 0.16.0-rc.1 suites on the two stores, read with D160, differ only where a 0.16.0 entry says they do. | D160's `diff` of the two suite folders |
| FT160-3 | behaviour | A160, J160, I160, G160, C160 and O160 each show the behaviour their entry's acceptance lines name, on the stores or on loopback as the Behaviour line says. | The runs the Behaviour line lists |
| FT160-4 | privacy | Each false block by `--read-only` on a store is an issue in fixture terms before R160F. | The counts of O160's run on each store |
| FT160-5 | behaviour | Each `tagScriptFailed` warning on each store is counted, and each false one is an issue in fixture terms before R160F. | The count of V160's warnings on each store, and the issues filed |
| FT160-6 | behaviour | `run.serverContainer.unrecorded` is read on each loopback container run, and each count above 0 is a finding for the field test. | The loopback container runs of FT160 |

**Decision 12 outcome (ALFH-139, 0.16.0-rc.1).** Decision 12 left C160, A160, J160, D160, G160, O160, V160 and L160 out of 0.16.0-rc.1, so this field test covered I160 only. ALFH-139 compared 0.15.2 with 0.16.0-rc.1 through their existing suite results, not 0.15.1 and not D160's diff, and it skipped the checks above for the excluded builds. So R160F's prerequisite does not imply that those builds or the D160 comparison passed. The rows above stay as the plan's record of what FT160 was to check.

## R160F Release prep for 0.16.0

**R160F Release prep for 0.16.0.** Round cap 2. Starts after FT160 (and any later candidate's check) passes.

**Behaviour.** The same steps as R160C1 for 0.16.0: `scripts/bump-version.sh 0.16.0`, the README Status line from the script and the `In 0.16.0` line by hand, the `## 0.16.0` section of `CHANGELOG.md` listing what 0.16.0 ships, with a `Field test of 0.16.0-rc.1` block in fixture terms, the design lines and the section 15 milestone line, and the `describe('0.16.0')` block. The Public Suffix List step is conditional, as in R160C1. It also removes the `node-forge@1.5.0` exclude from `pnpm-workspace.yaml` when 1.5.0 is two weeks old by then; the 0.15.2 PR's comment names that date. Then the crew runs `node scripts/check-npm-dist-tag.ts 0.16.0` and the Git-tag install in `AGENTS.md`.

**Touches.** The same files as R160C1, for 0.16.0: `package.json` (gated), `packages/recorder/package.json`, `packages/expect/package.json` and `pnpm-lock.yaml` (only if the `tldts` step is due; gated), `README.md`, `docs/cli.md`, `docs/design.md`, `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `pnpm-workspace.yaml` (the `node-forge@1.5.0` exclude, only if two weeks old; gated), and `site/demo/` only if `pnpm docs:test` shows a change.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R160F-1 | behaviour | `scripts/bump-version.sh 0.16.0` sets the version to 0.16.0 and refuses a version that is not higher than 0.16.0-rc.1. | In a disposable copy of the pre-bump 0.16.0-rc.1 source (commit 3f55e54), a request for 0.16.0-rc.1 is refused with no file changed; then `scripts/bump-version.sh 0.16.0` sets exactly four version fields: `version` in package.json, the README Status line, the current-release sentence in docs/cli.md, and the version in line 3 of docs/design.md |
| R160F-2 | behaviour | The README `In 0.16.0` line, and the `## 0.16.0` section with its `Field test of 0.16.0-rc.1` block, name what 0.16.0 ships and what FT160 found. | Read of `README.md` and `CHANGELOG.md` |
| R160F-3 | regression | Each `tldts` version is the newest one at least two weeks old, or the PR says none was due. | Read the lockfile and the npm publish dates of `tldts` |
| R160F-4 | regression | `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm docs:test` pass on the release-prep branch. | Those commands |
| R160F-5 | behaviour | After merge and publish, `tagreeve@latest` serves 0.16.0, and the tag `v0.16.0` points to a release build commit whose parent is the merged `main` commit. | `node scripts/check-npm-dist-tag.ts 0.16.0`; the tag's parent; `tagreeve --version` from a disposable install of `tagreeve@latest` and from the Git-tag install in `AGENTS.md`, each in its own prefix |
| R160F-6 | regression | The `node-forge@1.5.0` exclude is gone from `pnpm-workspace.yaml` when 1.5.0 is two weeks old, or the PR says it was not due. | Read `pnpm-workspace.yaml` and the npm publish date of `node-forge` 1.5.0 |

R160F-5 is required after publication. It cannot run before the merge, because CI publishes only after it, so it is not a check on this PR. Until it passes, 0.16.0 is not verified as released.

**Steps after merge, run by the crew:** `node scripts/check-npm-dist-tag.ts 0.16.0`; then confirm the tag `v0.16.0` points to a release build commit whose parent is the merged `main` commit; then install `tagreeve@latest` into a disposable prefix and check that `tagreeve --version` prints 0.16.0; then the Git-tag install in `AGENTS.md`, into its own disposable prefix, checking the same. These run after CI publishes, so they are not part of this PR's checks.

**Merge.** Gated: the maintainer merges it, and CI publishes under `latest`.

## Order

Build C160 now. After the plan PR merges, build D160, A160, J160 and I160 in wave 1. G160, V160 and L160 follow in wave 2, and O160 in wave 3. V160 and L160 build on C160's code. The 0.15.2 PR (R152) merges before any 0.16.0 code reaches main, or drops its bump under Decision 20. Then R160C1 prepares the rc.1 candidate, FT160 tests it, and R160F prepares the final release.

```mermaid
flowchart LR
  P160[P160 plan PR] --> D160
  P160 --> A160
  P160 --> J160
  P160 --> I160
  P160 --> O160
  C160 --> G160
  I160 --> G160
  P160 --> V160
  P160 --> L160
  C160 --> V160
  C160 --> L160
  C160 --> O160
  G160 --> O160
  C160 --> R160C1
  V160 --> R160C1
  L160 --> R160C1
  D160 --> R160C1
  A160 --> R160C1
  J160 --> R160C1
  I160 --> R160C1
  G160 --> R160C1
  O160 --> R160C1
  R160C1 --> FT160
  FT160 --> R160F
```

Text summary: P160 starts the wave-1 builds D160, A160, J160 and I160, with C160 already started. G160, V160 and L160 are wave 2: G160 waits for C160 and I160, and V160 and L160 wait for C160 and P160. O160 waits for C160, G160 and the AGENTS.md exception, and not for V160 or L160. R160C1 starts after every build in 0.16.0 has merged, which includes V160 and L160, then FT160 and R160F follow in order.

## Rules for every PR

- One reviewed PR per entry (Decision 8). The plan PR is its own PR (P160).
- Each PR body puts each `Closes #N` on its own line. The plan PR has none. Each PR body ends with `CHANGELOG: <one line>` (Decision 14 of `docs/plan-0.15.0.md`).
- Each PR runs `pnpm lint`, `pnpm typecheck`, `pnpm test` and the e2e tests it touches, as `AGENTS.md` requires.
- A PR that touches a gated path is merged by the maintainer. `node scripts/gated-paths.ts origin/main` prints the paths.
- Design text for D160, A160, J160, I160, G160, O160, V160 and L160 goes into R160C1, not into their own PRs (Decision 10, and Decisions 16 to 19 for V160 and L160). C160 keeps its own design edit.
- A build that has not cleared review after its round cap of 2 leaves 0.16.0 (Decision 12).
- A new test is seen to fail with its behaviour broken before its PR is offered.

## Code facts checked at main

Checked at `6641f14`, main when this plan PR was edited. Since `e412e16` only `AGENTS.md` and this plan have changed, so the lines below still hold.

- `packages/cli/src/report/suite.ts` holds `resolveSuiteDir` (line 237) and `loadSuite` (line 252), which D160 reads with, and the private `isManifest` (line 206), which J160 may change.
- `packages/cli/src/suite.ts` holds `SuiteCell` (line 20) and `cellText` (line 144). J160 changes both.
- `packages/cli/src/diff.ts` holds `diffCommand` at line 235. D160 changes its folder dispatch.
- `packages/recorder/src/steps.ts` holds `HitWaitTimeout` at line 98 and `StepError` at line 100. J160 changes both.
- `packages/recorder/src/recorder.ts` holds `Recorder.close` at line 1259, `handleRoute` and `routeWithRedirectCheck`. O160 changes them, and C160 and G160 touch `close` and `newContext`.
- `packages/expect/src/push-rules.ts` holds `typesAt` and `leafKindsAt`, which A160 changes.
- `packages/expect/src/scenario.ts` holds `BUILTIN_NAMES` and `OPTION_KEYS`. `packages/expect/src/project-config.ts` holds `CONFIG_KEYS` and `REFUSED_KEYS`. G160 and O160 change them.
- `packages/decoders/src/ga4.ts` holds `ga4HitIds`, which `double-send.ts` and `id-handover.ts` use. I160 changes it.
- `fixtures/site/src/stand-in-container.ts` and `fixtures/site/public/server-container-link.html` exist. C160 changes them.
- Not on main yet, added by these entries: `passThroughAnswers`, `packages/expect/src/region.ts`, `packages/recorder/src/read-only.ts`, `packages/decoders/src/export-ids.ts`, `packages/cli/src/identity-out.ts`, `packages/cli/src/suite-diff.ts`, `packages/expect/src/tag-script-failed.ts` (V160) and the `unrecorded` field of `ServerContainerRecord` (L160).
- Playwright is pinned at `1.64.1` in the root `package.json` and in `packages/recorder/package.json`.
- Branch `fe7cbb6` merges cleanly with main (`git merge-tree`), so I160 reuses it as source. `ac381a4` and `a8f0d79` conflict with main, as expected: O160 and G160 take only the parts the Reuse paragraphs name.
- `packages/expect/src/evaluate.ts` holds `DEFAULT_SEVERITY` (line 1220) and `builtInChecks` (line 1222), which V160 changes. `packages/expect/src/scenario.ts` holds `BUILTIN_NAMES` (line 247), which V160 changes too.
- `packages/recorder/src/flags.ts` holds `BLOCKED_CODES` (line 156), the four network codes that `vendorHostBlocked` reads. V160 does not change it.
- `isServerHostUrl` is in `packages/core/src/server-hosts.ts` (line 66), `vendorsOfHost` in `packages/decoders/src/vendor-hosts.ts` (line 32) and `isValueSegment` in `packages/decoders/src/fields.ts` (line 33). V160 uses all three.
- `packages/core/src/records.ts` holds `ServerContainerRecord` (line 65) and its schema comment (line 40), which L160 changes. `packages/recorder/src/recorder.ts` holds `recordServerContainer` (line 887), called from `Recorder.close` (line 1322). L160 reads its counts after the session stops and does not touch `close`.
- `packages/recorder/src/server-container/proxy.ts` holds `RecordingProxy` (line 54) and `dispatch` (line 156), which L160 changes. `packages/recorder/src/server-container/capture.ts` holds `ServerContainerSession` (line 153), `SessionTaps` (line 174), `createSessionTaps` (line 183) and `startServerContainerSession` (line 213).
- `packages/cli/src/summary.ts` holds `ServerContainerSummary` (line 28), `serverContainerOf` (line 132) and `serverContainerLines` (line 307), which L160 changes.

## Out of scope

| Item | Why it waits |
| --- | --- |
| Proving the field cause | The study used a stand-in, not Google's image. C160 warns on what the proxy sees, whatever the cause. |
| A per-property `must` rule as a built-in | It works today: `{ vendor: ga4, sentBy: server, params: { tid: ... } }`. C160 adds no new rule form. |
| `suite --regions` and a region proxy | #1870 stays open for them. G160 ships `run --region` only, and a suite without a proxy leaves from one IP anyway. |
| #1882, a config URL encoded once | Drops from 0.15.1 under Decision 19 of `docs/plan-0.15.0.md`. Decision 14 removes its `build-0.15.1` label. |
| Masking scenario text in rule labels | It would change a stable `--json` field for every run. |
| ALFH-128 (`fetchLater` in stub mode) and ALFH-129 (case-only scenario names) | Their own tasks. Neither blocks 0.16.0. |
| Recording late calls, or a longer quiet wait | The cause of the missing call is unproven. L160's counts decide first, in FT160. If late calls show up, a later version files the fix. |
| Tag script loads from `--tracker-list` hosts | The record does not keep the list, so V160 cannot tell those hosts apart. Its hosts are `serverHosts` and the built-in vendor catalog only. |
| node-forge 1.6.0 | Also clean, but 1.5.0 is the oldest clean version, so the exception covers the least new code. |
| Waiting for node-forge 1.5.0 to be two weeks old | Users on latest would keep a failing audit for eleven more days, and 0.16.0 would need the same exception anyway. |
