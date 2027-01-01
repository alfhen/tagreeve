# Plan for 0.18.0

> **Status, 2027-01-01:** 0.17.0 is released, tag `v0.17.0`. This plan is the current plan for 0.18.0. It holds three builds: O180, the read-only fix from the 0.17.0-rc.1 field test (#1940, #1941), and the two entries parked out of 0.17.0, A160 (#1898) and J160 (#1899), each restarted from main on a simpler design. It adds the release entries R180C1 (the rc.1 prep), FT180 (the field test) and R180F (the final prep). 0.17.1, a patch from the 0.17.0 field test, is published before any 0.18.0 build merges (Decision 14). This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

## Goals this release serves

From `docs/goals.md`. O180, A160 and J160 were checked against the goals and non-goals of `docs/goals.md` when this plan was written.

- **Be safe by default.** O180 keeps every write of a read-only run from leaving the browser, as O160 does, and lets a store visit run to its last step. Read-only stays opt-in.
- **Express expected behaviour as data, and report pass or fail with evidence.** A160 makes a `[*]` rule hold for every item of an array, so one item without its key no longer passes. O180 reports blocked writes as a check with counts.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** J160 prints one JSON object for a run that fails after it starts, with a fixed reason and the step.
- **Make it easy to change a GTM config reliably.** A failed run names its reason and step (J160), and a `[*]` rule catches an item without its ID (A160).
- **Keep the core platform-neutral.** O180's one Shopify path is a platform entry for read-only runs only, marked as Shopify's. The rest of O180 works on any site.
- **Non-goals.** None is touched. No entry is a production monitor, a schema registry, a trigger explanation, a change to GTM containers, a hosted service or a second interface. O180 sends nothing a run did not send before.

## Decisions

1. **0.18.0 is a minor release, with 0.18.0-rc.1 and a field test first.** It adds a check (O180), a new `--json` output for failed runs (J160) and a rule change that may make rules fail on upgrade (A160). R180C1 is the rc.1 prep, FT180 the field test and R180F the final prep. A defect FT180 finds in a 0.18.0 feature is fixed in 0.18.0-rc.2 before R180F.
2. **A blocked background write (captain's answer on the plan card).** In a read-only run, a blocked write that is not a top-frame navigation is aborted and counted, and no longer fails its step. A blocked top-frame navigation still fails its step. This changes O160's rule that every block fails its step, approved on the 0.16.0 plan card. The other answer, a `readOnlyAllow` that names other hosts, was not chosen: each listed write would be sent to that host.
3. **Shopify telemetry on the store's own origin (captain's answer on the plan card).** In a read-only run, a write to `/.well-known/shopify/monorail/unstable/produce_batch` on the `--site` origin gets a local 204, as a write to a Shopify telemetry host does. No `shopify.dev` or `help.shopify.com` page names this path; its source is the 0.17.0-rc.1 field test (#1940). The path is not added to `platformHosts`, so the source rule of design §10.1 for that list is unchanged; R180C1's design line records the exception for read-only runs.
4. **Read-only stays opt-in.** Decision 10 of `docs/plan-0.15.0.md` holds. FT180 counts blocks on every store, for a later release to decide on the default.
5. **Stop rule (captain's answer on the plan card).** Every build has a round cap of 2. 0.18.0 waits for O180: R180C1 does not start until O180 has cleared review. A160 or J160 that has not cleared review after its cap leaves 0.18.0, and its issue stays open. The first mate decides that without a card, and R180C1 starts without it. If O180 misses its cap, 0.18.0 stops, and the missed build comes to the captain on a card, offering another round, a restart or leaving 0.18.0 as it is.
6. **A160 restarts from main.** All five of its reviews found false passes, all in one place: the node list with position IDs, placeholder items and the ancestry test that match a glob against whole paths. A160 now reads the path level by level from each item, so no match is credited to an item it does not start from. A prototype on main passed the 82 A160 unit tests of `f1d1f64` and both review cases, which fail on `f1d1f64`, with about 150 added product lines against 195, and the shape walker unchanged. The parse, the tests, the message tally, the fixture and the docs are reused.
7. **J160 restarts from main.** Its repairs patched one exit path at a time, and each review found another that skipped the JSON result: the identity file, then the record finalization, then the results append. Main's 0.17.0 rewrote the same block (I170's identity write and O160's close failure), so `#1909` conflicts in `run.ts`, `run.test.ts`, `suite.ts` and `steps.ts`. J160 now routes every exit after the run starts through one function. The parts the reviews cleared are reused. PR #1909 is closed, with a link to the new PR, once the new PR is open.
8. **Build shape.** Separate pieces: one reviewed PR per entry, as `AGENTS.md` requires, plus the plan PR (P180). The plan PR, R180C1 and R180F touch gated paths and are merged by the maintainer. O180, A160 and J160 touch none.
9. **Careful review.** O180 gets one, because it guards live stores, as O160 did. A160 and J160 do not.
10. **Design text.** Every build's `docs/design.md` line goes into R180C1, as in 0.17.0.
11. **Waves.** O180 and A160 are wave 1 and start when this plan PR merges. J160 is wave 2 and starts once O180 has merged, on O180's approved code, because both edit `playScenario` and `recordScenario` in `steps.ts`, and J160 adds the `readOnlyBlocked` reason for the failure O180 keeps.
12. **A late identity-file failure with `--json`.** J160 prints `{ "error": { "reason": "identityOut" }, "record": "<path>" }`, the stderr line as on main and exit 2. Decisions 6 and 10 of `docs/plan-0.17.0.md` left `--json` empty there only while J160 was parked. Text output does not change.
13. **Issues and labels.** The plan PR adds `build-0.18.0` to #1898, #1899, #1940 and #1941. O180 closes #1940 and #1941, A160 closes #1898 and J160 closes #1899. #1914 (the `node-forge@1.5.0` exclude) is folded into R180C1 or R180F, whichever is the first on or after 2027-01-10.
14. **0.17.1 ships first.** The captain cut 0.17.1 from the 0.17.0 field test, to fix a false pass of `tagScriptFailed`. No 0.18.0 build or release prep merges to main until 0.17.1 is published (npm `latest` serves 0.17.1 and its tag is verified), as 0.15.2 did before 0.16.0. Builds and reviews go on meanwhile; only their merges wait. This plan PR is docs and may merge first. The `AGENTS.md` pointer names this plan, as the 0.16.0 pointer did while 0.15.2 shipped.
15. **Not taken.** A `readOnlyAllow` that names other hosts. Answering every blocked write with a local 204, since a faked success could hide a blocked cart add. Read-only as the default. Continuing the A160 and J160 branches.

## O180 Read-only store visits finish without sending a write (#1940, #1941)

**O180 Read-only store visits finish without sending a write (#1940, #1941).** Round cap 2. Wave 1. Starts when this plan PR merges. It adds a check and changes when a read-only block fails a step, so a minor-release item. Careful review (Decision 9). Closes #1940 and #1941.

**Why.** In the field test of 0.17.0-rc.1, read-only blocked 115 writes in 4 store runs and sent none, but 0 of 4 runs got past the `start` step. A storefront sends writes of its own while a page loads: Shopify's telemetry to its own origin (32), reads and analytics on its own origin (18), its API on other hosts (42) and third-party services (23). Each block failed the running step. With the telemetry path alone fixed, the next block still came 0.3 to 3.7 s later.

**Behaviour.**

- **The guard does not change.** The same writes are aborted, nothing new is sent, and `readOnlyAllow` keeps its path globs on the `--site` origin.
- **A blocked background write does not fail its step (Decision 2).** A fetch, XHR, beacon or other subresource write from any frame, and a child frame's document request, is aborted as today, counted in its `readOnlyBlocked` flag, and the step goes on.
- **A blocked top-frame navigation fails its step,** with O160's message: a form post, another write-method document request of the top frame, and a write-keeping redirect of one. The page the next step expects never loads.
- **A step that fails for its own reason** while a write was blocked in it keeps its own failure and exit code, so a hit wait that times out stays exit 1. Its message adds `(read-only mode blocked <METHOD> <host><path> in this step)` for the first block.
- **A block while the browser closes** is counted and no longer fails the run. `ReadOnlyFailure` goes.
- **Shopify telemetry on the site origin (Decision 3).** A write to `/.well-known/shopify/monorail/unstable/produce_batch` on the `--site` origin gets a local 204 and is recorded as stubbed. Read-only runs only: without `--read-only` it is sent as today.
- **A count of writes answered in the page.** The run summary of a read-only run counts the writes it blocked and the writes the unload hook answered in the page without sending them, such as a popup's POST while the page hides. The second count is only the writes the unload hook observed and answered: a write the hook cannot record, such as one from a frame that cannot report or replay, is not counted, and route-level stubs such as the telemetry path are not counted either. Text: `Read-only: 3 writes blocked, 2 answered in the page.` `--json`: `readOnly: { blocked: 3, answeredInPage: 2 }`, counts only, present on every read-only run. It is a new output key, so a minor-release item. The record keeps its requests and flags as today.
- **New built-in check `readOnlyBlocked`,** warn by default, judged only on a read-only run. It warns with the count and one clause per masked host and path, at most 10, then `and N more`: `3 writes were blocked and not sent: 127.0.0.1/api/graphql.json POST x2, ...`. It passes with `No write was blocked.` `options.builtins.readOnlyBlocked: fail` fails the run, exit 1, after every step has run.
- **Docs.** The `--read-only` row drops the 0.17.0 limit paragraph and says what fails a step and what does not. The run-start coverage line does not change.

**Touches.**

- `packages/recorder/src/recorder.ts`: `routeReadOnlyWrite` (the site-origin telemetry path), `blockWrite` and `takeReadOnlyFailure` (a failure only for a top-frame navigation, and the first block of a step for its note), and the redirect block in the response handler.
- `packages/recorder/src/read-only.ts`: the telemetry path and the navigation test.
- `packages/recorder/src/steps.ts`: `playScenario` (the block note; a failure only for a navigation block), `recordScenario` (no close-time failure), and `ReadOnlyFailure`, which goes.
- `packages/cli/src/run.ts`: the `ReadOnlyFailure` branch of the `executeRun` catch. `packages/cli/src/summary.ts`: the `readOnly` counts in `buildSummary` and the text line.
- A new `packages/expect/src/read-only-blocked.ts` and its test; `packages/expect/src/evaluate.ts` (`builtInChecks`, `DEFAULT_SEVERITY`); `packages/expect/src/scenario.ts` (`BUILTIN_NAMES`).
- `fixtures/site`: a page that sends a fetch POST with a JSON GraphQL body to a second loopback host while it loads and has a button for a later step; a page that sends a beacon to the telemetry path on its own origin; a page that sends a fetch POST while it hides; the receiver counts; the fixture's expectation config allows the second loopback host for `unknownDestination`, so that check isolates `readOnlyBlocked` and no network guard is weakened; `fixtures/site/README.md`.
- `e2e/read-only.e2e.test.ts`.
- Docs: the `--read-only` and `readOnlyAllow` rows and the built-in checks part of `docs/cli.md`, the read-only and check pages of `docs/guide` and `site/`, and the README check list. Design line into R180C1.

**Acceptance.** All e2e tests run on `fixtures/site` in stub mode. Each new test is seen to fail with its behaviour broken.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| O180-1 | behaviour | The #1941 case: a page sends a GraphQL POST to a second loopback host while it loads, then a click step runs. With `--read-only`, every step runs, the second host gets 0, the flag counts 1, `readOnlyBlocked` warns naming the masked host and path, and the result is pass with 1 warning, exit 0. On `v0.17.0` the `start` step fails, exit 2. The fixture's `unknownDestination` allows the second host, so it does not fail the result. | `e2e/read-only.e2e.test.ts` |
| O180-2 | behaviour | The #1940 case: a beacon to the telemetry path on the page's own origin is recorded as stubbed, with no flag and no block, and the page's server gets 0. A fetch to the same path reads 204 in the page. Blocked controls: the same path on another origin is blocked and counted, and a non-matching path on the site origin is blocked and counted. Without `--read-only` the server gets 1, as on `v0.17.0`. It fails on `v0.17.0`. | The same file |
| O180-3 | behaviour | A top-frame form POST still fails its step with the O160 message, and the receiver gets 0. | The same file |
| O180-4 | behaviour | A `wait: { hit }` that times out in a step where a fetch was blocked exits 1 with the hit wait failure and the block note. | `steps.test.ts` |
| O180-5 | behaviour | With `readOnlyBlocked: fail`, the O180-1 run exits 1 and every step ran. | `e2e/read-only.e2e.test.ts` |
| O180-6 | error path | Prevention: every O160-3 case still sends nothing, guard off then on (`srcdoc` early write; 307 from an allowed path; a redirect hop after a navigation, a child frame and a cross-origin start; unload beacon, keepalive, fetch and XHR from the top and sandboxed frames; `fetchLater`). Guard-off positive controls and exact receiver counts stay. Each case's status and record assertion follow the approved rule: a background write is blocked and the step goes on, and a top-frame navigation fails its step. Run 10 times. | The same file |
| O180-7 | privacy | The check message, the flag, stdout, `--json`, `suite.json` and the HTML report hold no query, body or header of a blocked write, and a value-like path segment reads `(hidden)`. The test first finds each value in the page's request. | The same file |
| O180-8 | regression | Without read-only there is no `readOnlyBlocked` result, and result lists, records and the telemetry send match `v0.17.0`. | `pnpm test`, `pnpm e2e` |
| O180-9 | behaviour | In `suite`, a read-only store cell with a blocked fetch reads WARN and runs every step. A cell without read-only does not change (O160-6 holds). | `e2e/read-only.e2e.test.ts` |
| O180-10 | behaviour | A page that sends a fetch POST while it hides, and a blocked fetch while it loads: the summary reads `1 write blocked, 1 answered in the page`, `--json` has `readOnly: { blocked: 1, answeredInPage: 1 }`, and the receiver gets 0. A run without `--read-only` has no `readOnly` key. It fails on `v0.17.0`, which has no key. | `e2e/read-only.e2e.test.ts` and `summary.test.ts` |

**Reuse.** O160's guard, its fixture pages, receiver and prevention cases stay as they are. Their status and record assertions change only where the approved background-versus-navigation rule changes them, such as the shared assertion that expects exit 2 for a background request.

## A160 Every item of a [*] path in types and classes (#1898)

**A160 Every item of a `[*]` path in types and classes (#1898).** Round cap 2. Wave 1. Starts when this plan PR merges, on a new branch from main (Decision 6). Rules may start to fail on upgrade, so a minor-release item, named in the changelog's upgrade section. Closes #1898. Decision 2 of `docs/plan-0.15.1.md`.

**Why.** A `types` or `classes` rule on `ecommerce.items[*].item_id` passes today when any item holds the key, so a purchase with one item missing its ID passes.

**Behaviour.**

- In `types` and `classes`, a path with `[*]` must be held by every item of each array it walks, in each selected push. An item without it reads absent. An empty array reads absent.
- **Level by level.** The part before the first `[*]` names arrays from the push's top, as a path does today. From each item of those arrays, the next part names the next arrays, matched from that item. The last part is read from each last-level item. An item that holds no array of the next level reads absent. A match is never credited to an item it does not start from.
- `[*]` stands for exactly one array level. A `*` or `**` inside a part may cross other arrays, which are then not walked.
- `absent` may be listed: in a `classes` list, and in a `types` value, which may now be a list such as `[string, absent]`. A single type keeps its meaning.
- `has` keeps its meaning: a push holds the path when any item does.
- The message names counts only: `ecommerce.items[*].item_id should be numeric, found absent in 1 push (1 of 3 items)`, `(0 of 1 item, 1 empty array)` and `1 push with no items`.
- Push shapes, diff and baselines do not change. The shape walker's output does not change: A160 reads the push's values through the argument selection of `collectPaths`, split out as `pushRootsOf`. A path without `[*]` reads as today, with no second walk.

**Touches.** `packages/expect/src/push-shape.ts` (`pushRootsOf` split out of `collectPaths`; `safeKey` and `typeOf` exported); `packages/expect/src/push-rules.ts` (a level reader beside `typesAt` and `leafKindsAt`, and one tally for the `types` and `classes` blocks of `evaluatePushRule`); `packages/expect/src/scenario.ts` (the `types` and `classes` parse); `push-rules.test.ts` and `scenario.test.ts`; one case in `e2e/datalayer-classes.e2e.test.ts` with a fixture page variant whose purchase push has one item without `item_id`; the `types`, `classes` and `has` paragraphs of `docs/cli.md` (the first two say the list and `absent` forms are now valid), the array example of `docs/guide/reading-results.md`, and their site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| A160-1 | behaviour | A purchase push with 3 items, one without `item_id`: `classes: { "ecommerce.items[*].item_id": numeric }` fails and names 1 of 3 items. It passes on `v0.17.0`, so the test fails there. | Unit and the e2e case |
| A160-2 | behaviour | `[numeric, absent]` passes; `types: { path: [string, absent] }` passes; `types: { path: string }` fails. | Unit |
| A160-3 | behaviour | Nested arrays are walked per item; an empty items array reads absent; `has` still passes when one item holds the path. | Unit |
| A160-4 | regression | Push shapes and every other push rule test pass unchanged. | `pnpm test`, `pnpm e2e` |
| A160-5 | behaviour | The two review cases at `f1d1f64`: `**.items[*].parts[*].id` on `items: [{ items: [{ parts: [{ id: 1 }] }] }]` fails under `types` and `classes`, and `*[*].id` on the gtag call `['event', 'purchase', [{ id: 1 }], []]` fails. Each passes on `f1d1f64`. The `classes` control uses the string `'1'` as the value, so it fails for absence and not for the wrong type. | Unit |
| A160-6 | behaviour | The earlier review cases hold: equal indexes of different arrays, arrays below another array under a glob, two keys that mask to one path, the same path in two arguments, a valid nested item beside an outer item without the key, a glob match through an outer item, an empty array beside items of another array, and counts that do not depend on push order. | Unit, carried from `f1d1f64` |
| A160-7 | privacy | No message holds a pushed value, or a key that reads `(other)` in the shapes. | Unit |

**Reuse.** From `f1d1f64`: the `types` and `classes` parse of `scenario.ts` and its tests; the A160 tests of `push-rules.test.ts`; `checkPath` with its tally and message; the fixture variant and the e2e case; the docs lines. Drop `pushNodesOf`, `PushNode`, `PushElement`, the position IDs, the placeholder items and their ancestry test, and `arrayGlob`.

## J160 A JSON result for a failed run (#1899)

**J160 A JSON result for a failed run (#1899).** Round cap 2. Wave 2, on O180's approved code (Decision 11). Starts once O180 has merged, on a new branch from main (Decision 7). A new output shape, so a minor-release item. Closes #1899.

**Why.** With `--json`, a run that fails after it starts prints nothing on stdout, so an agent must read stderr text to learn why. A suite cell reads `ERROR (exit 1)` with no reason.

**Behaviour.**

- With `--json`, a run that fails from the recorder launch attempt after preflight prints one object on stdout: `{ error: { reason, step?, wait? }, record? }`. Exit codes and stderr do not change. A finished run that fails an expectation keeps its existing summary, exit 1, and prints no error object.
- `reason` is fixed: `hitWaitTimeout`, `stepFailed`, `readOnlyBlocked` (a blocked top-frame navigation failed the step, O180), `gtmOverride`, `serverContainer`, `browserMissing`, `identityOut` (the identity file could not be written after the run) or `runFailed`, the fallback for an error no other reason names. No error message is copied, since it can hold a URL or a value.
- `step` is the step label. `wait` holds the hit wait's `vendor`, `event` and `host` lists as written, and its limit in ms. `record` is the kept record's path, given only when that file exists at that path after the run's last write.
- **One exit point.** Every return of `run` from the recorder launch attempt after preflight goes through one function that prints either the summary or the error object. The results append, the record label and rename, the canary scrub, the identity write and the baseline read all fail into it.
- `browserMissing` only when Chromium's launch, which starts after preflight, reports a missing executable. Any other failure in the run that has no reason of its own reads `runFailed`. A step's failure keeps its own reason.
- A late identity-file failure with `--json` prints the `identityOut` object with its record, the stderr line as on main, and exits 2 (Decision 12). Text output does not change.
- A usage error before the run stays on stderr only.
- **Suite.** An error cell carries the same error in `suite.json` and `--json`. The text cell reads `ERROR (exit 1, hitWaitTimeout at wait-2)`. A cell whose record was not kept has no `record`, and the suite still writes its manifest and runs the other cells. The report loader leaves out an `error` field it cannot read, instead of refusing the manifest. The suite schema version does not change; the field is optional.
- **Redaction.** Keys and reasons are fixed. `step`, the `wait` lists and `record` are scrubbed against the GTM auth of every variant, and a scrub never rewrites a key or a reason.
- `run --help` and the docs say what `--json` prints for a failed run.

**Touches.** `packages/recorder/src/steps.ts` (`HitWaitTimeout` keeps its wait, `StepError.wait`, the `playScenario` catch after O180's change, `BrowserMissingError` at the browser launch only); `packages/recorder/src/recorder.ts` (the Chromium launch, if the missing-executable test moves there); `packages/cli/src/run.ts` (the `executeRun` catch and finalization, `RunOutcome.failure`, the one exit point of `runCommand`, the identity block); `packages/cli/src/suite.ts` (`SuiteCell.error`, `cellText`, the redaction); `packages/cli/src/report/suite.ts` (`isManifest`, the error view); `packages/cli/src/args.ts` (the run help); tests beside each; `e2e/wait-hit.e2e.test.ts`, `e2e/gtm-override.e2e.test.ts`, `e2e/test-payment-declared.e2e.test.ts`, `e2e/identity-out.e2e.test.ts`, and the scenarios `click-missing.yml` and `wait-hit-purchase-timeout.yml`; the run output, suite manifest and exit code parts of `docs/cli.md` and their site pages.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| J160-1 | behaviour | On `fixtures/site`, a hit wait for `ga4` purchase that never fires: `run --json` stdout parses to the object above with `reason: hitWaitTimeout`, the step label, the wait as written and the record path, which exists, and the exit code is 1. On `v0.17.0` stdout is empty. | `e2e/wait-hit.e2e.test.ts` |
| J160-2 | behaviour | A suite with that scenario: the cell has the same error in `suite.json`, and the text names the reason and step. | The same file, and `suite.test.ts` |
| J160-3 | privacy | The stdout of J160-1, of a failed click and of a suite with two variants holds no `http`, no fixture page path, no fake identity value and no GTM auth of any variant. The test first finds each value in the record or the override. | The same file |
| J160-4 | behaviour | A click on a missing locator gives `stepFailed` with its step label and exit 2. | `run.test.ts` |
| J160-5 | error path | A results append that fails prints one error object with `runFailed`, exit 2, and names `record` only when the file exists. With `--json`, stdout is never empty after the run starts. It fails on `v0.17.0`. | Unit |
| J160-6 | error path | A label or rename failure in one cell of a two-variant suite: that cell has no `record`, the manifest is written, and the other variant runs. | Unit |
| J160-7 | behaviour | A late identity-file failure with `--json` prints the `identityOut` object with its record, the stderr line as on main, and exit 2. Text output is as on main. | Unit |
| J160-8 | behaviour | A blocked top-frame form post in a read-only run gives `readOnlyBlocked` with its step label and exit 2. | `e2e/read-only.e2e.test.ts` |
| J160-9 | regression | A suite report whose `error` field cannot be read still loads and shows the cell without it. Every existing test passes. | `report/suite.test.ts`, `pnpm test`, `pnpm e2e` |

**Reuse.** From `1b3cc56`: `FAILURE_REASONS` (plus `readOnlyBlocked` and `identityOut`), `redactFailure`, `failureOf`, `HitWaitFailure` and `StepError.wait`, `BrowserMissingError`, `SuiteCell.error` and `cellText`, the loader's error view, the two e2e scenarios and their cases, and `run-finalize.test.ts` and `run-identity-failure.test.ts` as starting points. Drop the `printFailure` closure and the try and catch blocks around `labelRecord`. Write the exit point fresh on main's identity block.

## R180C1 Release prep for 0.18.0-rc.1

**R180C1 Release prep for 0.18.0-rc.1.** Round cap 2. Starts after every build that stays in 0.18.0 has merged; O180 must have cleared review (Decision 5).

**Behaviour.** It runs `scripts/bump-version.sh 0.18.0-rc.1`. By hand, it writes the `## 0.18.0-rc.1` section of `CHANGELOG.md` from the PR lines. Its upgrade section says, for each build that ships: A160 may make a `types` or `classes` rule with `[*]` fail on upgrade, because every item must now hold the path, and `absent` in the list allows gaps; J160 prints an error object on stdout for a failed run with `--json`, where stdout was empty, including a late identity-file failure; O180 no longer fails a step on a blocked background write, warns with the new `readOnlyBlocked` check, adds the `readOnly` counts to the run summary, and a scenario that needs a block to fail the run sets `readOnlyBlocked: fail`. It also says that a 0.17.0 record, baseline, suite manifest and config read as before. It writes the README `In 0.18.0-rc.1` line above the `In 0.17.0` line. It writes the `docs/design.md` lines of every build that ships, the read-only exception for the telemetry path (Decision 3), the revision line and the §15 milestone line. It adds a `describe('0.18.0-rc.1')` block to `scripts/changelog-markers.test.ts`. It removes the `node-forge@1.5.0` exclude from `pnpm-workspace.yaml` only on or after 2027-01-10 (#1914); before that date the PR says the exclude stays. The Public Suffix List step of `docs/release.md` bumps `tldts` only when a newer version at least two weeks old exists. `site/demo/` is re-recorded only if `pnpm docs:test` shows a change.

**Touches.** As R170C1, for 0.18.0-rc.1: `package.json` (gated); `packages/recorder/package.json`, `packages/expect/package.json` and `pnpm-lock.yaml` (only if the `tldts` step is due; gated); `pnpm-workspace.yaml` (only if the exclude is due; gated); `README.md`; `docs/cli.md`; `docs/design.md`; `CHANGELOG.md`; `scripts/changelog-markers.test.ts`; `site/demo/` only if `pnpm docs:test` shows a change.

**Acceptance.** R170C1-1 to R170C1-5 of `docs/plan-0.17.0.md`, read for 0.18.0-rc.1 against 0.17.0, with the upgrade section above. R180C1-5 (the npm `next` tag, the tag's parent against the tested SHA, the release-prep ancestry and the Git-tag install) is required after publication and is not a check on this PR.

**Merge.** Gated: the maintainer merges it, and CI publishes under `next`.

## FT180 Field test of 0.18.0-rc.1

**FT180 Field test of 0.18.0-rc.1.** Starts when R180C1-5 passes. Read-only; ships nothing. It visits the two stores allowed for the field test only after the captain allows the visits on its own card, at most 15 visits per store, in stub mode as a visitor (no log-in, cart change, form, checkout or payment).

**Behaviour.** It installs the npm candidate and the Git tag in throwaway folders and checks `tagreeve --version`. On both stores it runs the same scenarios as a suite with 0.17.0 and 0.18.0-rc.1 and reads the pair with `diff`. It runs only the checks of builds the candidate ships; a cut build is named as not shipped. Where they ship: O180 runs each store's scenarios with `--read-only` and counts the runs that finish every step, the blocked writes by kind, the writes sent while blocked, the telemetry path's local answers, and the hits of each read-only run against its plain run, each difference explained in fixture terms; A160 lists each `[*]` rule whose verdict changed between the versions, with its reason; J160 runs a hit wait for an event that never fires, on the fixture and on one store page, and reads the `--json` error object. Findings go into issues in fixture terms.

**Touches.** None in the repository.

**Acceptance.**

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| FT180-1 | behaviour | The npm candidate and the Git-tag install print `tagreeve --version` as 0.18.0-rc.1. | The two installs in `AGENTS.md` |
| FT180-2 | regression | The 0.17.0 and 0.18.0-rc.1 suites differ only where a shipped 0.18.0 entry says they do, or where the 0.17.1 patch (Decision 14) changes `tagScriptFailed`. Each 0.17.1 difference is named as such before the rest is judged against 0.18.0. | `diff` of the two suite folders |
| FT180-3 | behaviour | If O180 ships: every read-only store run finishes every step (4 of 4), no blocked write was sent, and each count is reported. A run that still stops is an issue in fixture terms before R180F. | The read-only runs |
| FT180-4 | privacy | If O180 ships: no blocked write kept a query, body or header in the record, stdout or `--json`. | The read-only records |
| FT180-5 | behaviour | If A160 ships: each changed `[*]` verdict is listed with its reason, and each wrong one is an issue before R180F. | The suite diff |
| FT180-6 | behaviour | If J160 ships: the failed hit wait prints the error object with its reason, step, wait and an existing record path, on the fixture and on the store page. | The two runs |

## R180F Release prep for 0.18.0

**R180F Release prep for 0.18.0.** Round cap 2. Starts after FT180 (and any later candidate's check) passes.

**Behaviour.** The same steps as R180C1 for 0.18.0: `scripts/bump-version.sh 0.18.0`, the README lines, the `## 0.18.0` section of `CHANGELOG.md` with a `Field test of 0.18.0-rc.1` block in fixture terms, the design lines, the §15 milestone line and the `describe('0.18.0')` block. The `tldts` step is conditional, and the `node-forge@1.5.0` exclude goes here if R180C1 did not remove it and the date has come (#1914). Then the crew runs `node scripts/check-npm-dist-tag.ts 0.18.0` and the Git-tag install in `AGENTS.md`.

**Acceptance.** R170F-1 to R170F-6 of `docs/plan-0.17.0.md`, read for 0.18.0 against 0.18.0-rc.1. R180F-5 is required after publication.

**Merge.** Gated: the maintainer merges it, and CI publishes under `latest`.

## Order

| Entry | Starts | Gate |
| --- | --- | --- |
| 0.17.1 | under way, from the 0.17.0 field test | no 0.18.0 build or release prep merges until 0.17.1 is published (Decision 14) |
| O180 | when this plan PR merges | none (wave 1); merges after 0.17.1 is published |
| A160 | when this plan PR merges | none (wave 1); merges after 0.17.1 is published |
| J160 | once O180 has merged, from main, on O180's approved code | O180 merged (Decision 11) |
| R180C1 | after every build that stays in 0.18.0 has merged, and after 0.17.1 is published | O180 must clear review first (Decision 5) |
| FT180 | when R180C1-5 passes | the candidate's shipping builds |
| R180F | after FT180 passes | FT180 |

```mermaid
flowchart LR
  P180[P180 plan PR merged] --> O180[O180 read-only fix]
  P180 --> A160[A160 every item]
  P171[0.17.1 published] ==>|mandatory: before any 0.18.0 merge| O180
  P171 ==>|mandatory| A160
  P171 ==>|mandatory| J160
  P171 ==>|mandatory| R180C1
  O180 -->|merged, code approved| J160[J160 JSON result]
  O180 -->|merged| R180C1[R180C1 rc.1 prep]
  A160 -.->|merged, if it ships| R180C1
  J160 -.->|merged, if it ships| R180C1
  R180C1 -->|R180C1-5 passes| FT180[FT180 field test]
  FT180 --> R180F[R180F final prep]
```

The chart shows the same gates as the table. Where the two differ, the table governs. Thick edges from 0.17.1 are mandatory: Decision 14 holds every 0.18.0 merge and release prep until 0.17.1 is published. Solid edges are gates. Dashed edges apply only when the optional build ships in 0.18.0, and they wait for its merge, not its review.

## Rules for every PR

- One reviewed PR per entry. The plan PR is its own PR (P180).
- Each PR body puts each `Closes #N` on its own line. The plan PR has none. Each PR body ends with `CHANGELOG: <one line>`.
- Each PR runs `pnpm lint`, `pnpm typecheck`, `pnpm test` and the e2e tests it touches, as `AGENTS.md` requires.
- A PR that touches a gated path is merged by the maintainer. `node scripts/gated-paths.ts origin/main` prints the paths.
- Design text for every build goes into R180C1.
- A build that has not cleared review after its round cap of 2 leaves 0.18.0 (Decision 5), except O180, which 0.18.0 waits for.
- O180 is built under a careful review (Decision 9).
- A new test is seen to fail with its behaviour broken before its PR is offered.

## Code facts checked at main

Checked at `31b6db4`, main when this plan was written.

- `packages/recorder/src/recorder.ts` line 822 holds `routeReadOnlyWrite`, line 890 `blockWrite`, which sets the one failure that `takeReadOnlyFailure` (line 901) hands to the running step, and line 1112 the redirect block.
- `packages/recorder/src/steps.ts` lines 645 and 650 fail the step on any block; line 697 fails the run on a close-time block with `ReadOnlyFailure` (line 125).
- `packages/decoders/src/platform-hosts.ts` lists two telemetry hosts and no path.
- `packages/cli/src/run.ts` line 431 is the `executeRun` catch. `labelRecord` (defined at line 271, called at line 448) and `appendFile` (line 461) sit outside any catch. Lines 621 to 657 hold the identity block, which prints nothing on stdout with `--json` on a late failure.
- `packages/expect/src/push-rules.ts` line 63 `typesAt` and line 70 `leafKindsAt` read any item. `packages/expect/src/push-shape.ts` line 154 `collectPaths` holds the argument selection that A160 splits out.
- `packages/expect/src/evaluate.ts` line 1230 holds `DEFAULT_SEVERITY`, and `packages/expect/src/scenario.ts` line 249 `BUILTIN_NAMES`.
- The A160 branch at `f1d1f64` merges into main with no conflict. The J160 branch at `1b3cc56` (#1909) conflicts in `run.ts` (3 hunks), `run.test.ts` (2), `suite.ts` (1) and `steps.ts` (1).
- `pnpm-workspace.yaml` lines 6 to 8 hold the `node-forge@1.5.0` exclude, which ends on 2027-01-10. #1914 is open.
- `v0.17.0` is a tag on `5f0b4b9`, the release commit that CI made on top of main's `31b6db4`, so the tag is not on main itself.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A `readOnlyAllow` that names other hosts | Each listed write would be sent to that host (Decision 2). |
| Read-only as the default | Decision 10 of `docs/plan-0.15.0.md`: FT180's counts feed a later decision. |
| A local 204 for every blocked write | A faked success could hide a blocked cart add (Decision 15). |
| WebSocket, WebRTC and service worker traffic in read-only | Coverage is unchanged from O160. |
| Other findings of the 0.17.0 field test | Their triage sent them to 0.17.1, the docs or a later release. Its one 0.18.0 item, the count of writes answered in the page, is in O180. |
