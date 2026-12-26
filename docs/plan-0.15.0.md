# Plan for 0.15.0

> **Status, 2026-12-22:** 0.14.2 is tagged as `v0.14.2` at `2cb4f4e` (the release commit). Its parent `21f0409` on `main` holds the merged 0.14.2 release prep (ALFH-58). The two commits differ only in `package.json` and `dist/`, so the code facts below hold on both. This plan is written from the tag. The plan PR starts from `main` and ships this file and the pointer in `AGENTS.md`, which the maintainer merges. The answers to the three questions of the plan card are written in Decisions 10, 12 and 13, and the entries they shape.

> **Field test of 0.14.2, triaged 2026-12-22:** a good release, with no regression and no 0.14.3. Its one new gap, a server container run that sends no vendor call and passes on no evidence, becomes S150 in wave 2. The three smaller hash-rule gaps go to 0.15.1 as E151, each with an issue. The triage is under "Field test of 0.14.2" below, and the answers are in Decisions 17 to 21.

> **Field test of 0.15.0-rc.1, triaged 2026-12-26:** no regression. Two code fixes go into an rc.2 before the release, as Decision 24 records: the hit wait ends one grace window after its hit (#1890, H150), and an international phone number classes as `phone` (#1891, V150). The other findings go to 0.15.1 or 0.16.0. The triage is under "Field test of 0.15.0-rc.1" below.

0.15.0 is a minor release after 0.14.2. It takes the field-feedback issues that the triage of #1863 to #1871 kept, and #1854 with #1864 merged into it. Each item is one PR. The release was planned as `0.15.0-rc.1` under `next`, field-tested read-only, and then as `0.15.0` under `latest`. Decision 24 changed that: after the rc.1 field test, this amendment, two fixes and a `0.15.0-rc.2` under `next` come first, and the rc.2 check passes before `0.15.0` under `latest`.

- **W150, wait for a recorded hit (#1863).** A consent click can beat GTM's first `page_view`. A baseline then shows the timing as drift. A `wait` step can now wait for a hit.
- **C150, expect rules on value classes (#1866).** A class change is only a baseline warning, so a product ID that turns into free text passes CI. A `must` rule can now name the class of a path.
- **X150, scoped exceptions with an expiry (#1865).** The only lever on a false alarm turns `possibleRealData` to warn for every request. An exception now names one check, one host and an optional path, with a reason and a date.
- **B150, optional baseline keys from several records (#1854, #1864).** A hit the site sends only sometimes fails the baseline. A save from several records can mark such a key optional.
- **O150, read-only mode (#1869).** A form submit on a live site sends the fake identity there. A read-only run blocks writes to any host its guard routes. Before any real-store run, a local proof shows that the guard prevents prohibited writes on the paths Playwright's route handler misses, not only that it flags them.
- **M150, a step that changes pushes (#1867).** Proving that a suite catches a break needs a hand-written `evaluate` step. A step can now change matching pushes inside the hook.
- **I150, identity export (#1871).** A downstream check needs the run's fake identity and IDs, found today by hand. A run can write them to an owner-only file.
- **G150, a visitor's region (#1870).** A scenario tests only the region of the machine it runs on. A run can set a locale and a time zone, and a CLI-only proxy.
- **S150, a silent server container (0.14.2 field test, #1879).** A server container run can answer every browser request and send no vendor call that Tagreeve decodes. Nothing said so, and the server-side `mustNot` rules passed on no evidence. S150 warns when that happens, and those rules read cannot evaluate.
- **H150, the hit wait ends after its grace window (#1890, field test of 0.15.0-rc.1).** A hit that lands inside the grace window of a consent step counts after consent, so a fast consent click can fail a rule falsely. The wait now ends one grace window after its hit.
- **V150, a phone number with a plus sign (#1891, field test of 0.15.0-rc.1).** An international number such as `+4512345678` classes as `numeric`, so a `phone` rule can never pass for it. It now classes as `phone`.

## Goals this release serves

From `docs/goals.md`.

- **Express expected behaviour as data, and report pass or fail with evidence.** C150 makes a value class a rule. W150 makes a timing wait a step. X150 writes a waiver down with a reason and a date. S150 turns a silent server container into a warning, not a pass on no evidence.
- **Make it easy to change a GTM config reliably.** W150 and B150 remove drift that is timing, not change. M150 lets a suite prove that it catches a break.
- **Be safe by default.** O150 guards writes to live sites, and is opt-in. X150 narrows a waiver to one host and path, and it expires. G150 keeps a proxy URL secret. I150 writes identity values only to a file the user names.
- **Keep the core platform-neutral.** No entry adds a platform rule.

No entry widens the product or touches a non-goal. The entries that come close were checked against the non-goals list:

- **Production monitoring of real visitor traffic.** I150 queries no downstream system. No entry runs on a schedule.
- **A hosted service.** G150's proxy is the user's own, set on the command line. Read-only, the identity file and the region run on the user's machine.
- **Changing GTM containers.** M150 changes pushes inside the test browser, in the hook every run uses. It does not change a container.
- **A second interface.** The `afterRun` hook is declined. The project config cannot widen what a run may do.

## Triage

Each claim about the code was checked against the v0.14.2 tag at `2cb4f4e`. The issues use fixture terms only. Evidence read: the issue texts of #1854 and #1863 to #1871, the triage comment on #1864, and the triage's calls, sizes and risks.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1863 wait for a recorded hit | 0.15.0 | W150 | Fixes the race at its cause. Small, low risk. |
| #1866 rules on value classes | 0.15.0 | C150 | The field test the 0.14.0 plan waited for has run. Small, low risk. |
| #1865 scoped exceptions | 0.15.0 | X150 | For `possibleRealData` first. Both of its examples are fixed in 0.14.2 (#1853 and E142). Medium size and risk. |
| #1854 optional baseline keys | 0.15.0 | B150 | Plan first. Takes the route of #1864: save from several records, and mark a key missing from some as optional. |
| #1864 repeat runs | closed | B150 | Merged into #1854. No `--repeat` runner. |
| #1869 read-only guard | 0.15.0 | O150 | Plan first. This plan picks the scope: every host, because the site's own host alone misses third-party form services. Medium size and risk. |
| #1867 step that changes pushes | 0.15.0 | M150 | Plan first. It sits in the dataLayer hook every run uses. Medium size and risk. |
| #1871 identity export | 0.15.0 | I150 | Plan first. Small, medium risk. The `afterRun` hook is declined. |
| #1870 visitor region | 0.15.0 | G150 | Plan first. Large, high risk. Locale and time zone first; a proxy only as a CLI flag whose URL is a secret. |
| #1868 diff two suite folders | 0.16.0 | none | Build in 0.16.0. Medium size, low risk. |

### Field test of 0.14.2

Triaged 2026-12-22 from the tester's report on 0.14.2, which ran against one development store, two production stores as a visitor, and a local page with 34 requests. Every run was repeated with 0.14.1 within minutes. Each point of the report has a row. The code facts for the new entries are under "Code facts for the field-test entries" below.

| Point of the report | Call | Entry | Why |
| --- | --- | --- | --- |
| Verdict: good release, no regression, no 0.14.3 | none | none | The tester's verdict holds. Nothing regressed. |
| Hashed-folder script on the development store, new app version (#1872) | fixed in 0.14.2 | none | 0.14.1 failed all seven runs; 0.14.2 passes. Script, module script, modulepreload, preload `as=script` and stylesheet pass. |
| JSON list of strings holding JSON body (#1853) | fixed in 0.14.2 | none | Fails on 0.14.1 and passes on 0.14.2 on the real request body. |
| Other hash cases: a hash in a query, a bare hash folder, `uid=<hash>/`, an email in a path, the same folder on image, fetch and beacon | still reported | none | Still flagged, as designed. |
| The #1853 controls: another parameter in the URL, a hash or email beside it, another host or path, another parameter name, and the URL as a JSON key | still reported | none | Still flagged, as designed. The 0.14.2 negative controls for #1853. |
| Both production stores, the consent matrix, and the server container (20 and 10 calls, none unlinked) | same as 0.14.1 | none | No change in any rule result. |
| One incident in 27 server container runs, on 0.14.1, with no vendor call: 11 browser requests answered 200 or 204, the container sent 5 calls to a custom first-party endpoint and 0 of its usual 10 GA4 calls, `serverContainer.calls` was 0 with no error, `serverContainerRejected` read `0 of 9 requests to the server container were rejected`, and both server-side `mustNot` rules passed. Cause unknown (#1879). The other 26 runs did not show it. Four repeats of the incident's setup across both versions were normal. The 0.14.1 summary is the field report's, not a reproduction. | 0.15.0 wave 2 | S150 | The server-side `mustNot` rules passed on no evidence. S150 warns, and those rules read cannot evaluate. The fixed diagnostic categories and counts are how the next run gets explained. A unit run at `d54e46b` reproduces the summary, but it is not the field run. |
| A once-encoded config URL in a `?u=` query value or a URLSearchParams form body (#1882) | 0.15.1 | E151 | Still flagged. Chosen: decode once (Decision 19). |
| A newline-separated JSON body holding the config URL (#1880) | 0.15.1 | E151 | Still flagged. No store sent this shape. |
| A `<link rel="prefetch">` of a script in a hashed folder, type `other` (#1881) | 0.15.1 | E151 | Still flagged. Not seen on a real store. |
| A twice-encoded value, an encoded config URL inside longer text, another hash beside it under another name, a prefetch of another file type | still reported | none | Kept reported by design. The E151 spec says which shapes stay flagged. |
| Not tested: a logged-in customer, a checkout or a payment, a plain GTM setup without a shop platform | not triaged | none | Carried as flagged concerns and in the field test list below. |

### Field test of 0.15.0-rc.1

Triaged 2026-12-26 from the captain's field test of 0.15.0-rc.1, on real stores and a local page, and from the crew's field test of the hit wait (#1890). Each point has a row. The issues use fixture terms only.

| Point of the report | Call | Entry | Why |
| --- | --- | --- | --- |
| Hit wait: a consent click that follows a fast banner loses a hit inside the grace window (#1890, crew field test) | 0.15.0 via rc.2 | H150 | On the fixture's `/plain/product`, a rule `page_view` before `consent` fails although the hit is sent. The wait returns at the first matching hit, inside the grace window. Reliability. |
| 1. An international phone number is never classed `phone` (#1891) | 0.15.0 via rc.2 | V150 | `+4512345678` reads `numeric`, because the numeric pattern runs before the phone check. Present since classes shipped in 0.14.0-rc.1. A class change in a baseline is a warning, never drift. |
| 2. A partly silent server container passes unnoticed | 0.16.0 | study, then a warning | A destination load that fails is not recorded, and the log categories are dropped on such a run. The cause is not proven and the study comes first. A new warning is a 0.16.0 change. Still open for the study: whether the browser's GTM diagnostic pings, answered 400, should count in `serverContainerRejected`. |
| 3. A `[*]` path in `has`, `types` or `classes` reads only the items that hold the key | 0.15.1 docs, then 0.16.0 | D151, then the 0.16.0 plan | The docs say so in 0.15.1. The captain chose that every item must hold the path for types and classes, from 0.16.0. |
| 4. A failed hit wait with `--json` prints nothing on stdout | 0.16.0 | 0.16.0 plan | A new output shape. A patch adds no output shape. Still open for the study: a suite cell reads `ERROR (exit 1)` and `suite.json` has no reason, so the JSON result must name the step. |
| 5. The save warning for differing tuples gives no hint toward the hit wait | 0.15.1 | D151 | The hint is true only once H150 has shipped. |
| 6. `docs/cli.md` describes an `evaluate` command that does not exist | 0.15.1 | D151 | Wording only. |

### Code facts

Checked against the v0.14.2 tag, commit `2cb4f4e`. Paths are repository paths. Line numbers are at `2cb4f4e`.

What 0.14.2 changed that these facts reach: E142 renamed `scannedUrl` to `scannedUrls` in `packages/expect/src/evaluate.ts` and added `NAMED_HASH_IN_FOLDER`. It returns a `stable` URL and a `scan` URL. The `possibleRealData` paragraph of `docs/cli.md` now names the folder gap. No other fact below changed between `fb3662b` and `2cb4f4e`.

- **Waits.** The `wait` member of `StepBody` (`packages/expect/src/scenario.ts`, line 97) takes a number, a locator or `{ url, timeout? }`. `case 'wait'` of `parseStep` is at line 720, and `parseStep` at line 505. A duration is read by `parseDuration` (line 262), which takes `ms`, `s` or `m`, so `2s`, `90s` and `2m` are durations. In `packages/recorder/src/steps.ts`, `waitForUrl` (line 413) polls every 100 ms with `recorder.wait(100)` (line 422) until its deadline. `runStep` (line 449) has `case 'wait'` at line 495.
- **Hits.** The recorder decodes hits at close, with `decodeRequest` over all requests (`packages/recorder/src/recorder.ts`, line 1226). `stepActivity` (line 1051) gives the requests and responses of one step so far, matched by step ID. The hit `Filter` (`scenario.ts`, lines 20 to 30) matches `vendor`, `event` and `host` as lists.
- **Value classes.** `VALUE_CLASSES` in `packages/expect/src/value-class.ts` (line 3) has 13 classes: empty, gid variant, gid product, gid other, uuid, hash, email, url, date, currency code, numeric, phone, text. `valueClass` (line 6) is applied to string leaves only, in `packages/expect/src/push-shape.ts` (line 100).
- **Push rules.** `parseRule` (`scenario.ts`, line 848) refuses `types` under `mustNot` (line 976), so `types` is valid under `must` only. `PUSH_SELECTOR_KEYS` is at line 219 and `parsePushSelector` at line 800. `evaluatePushRule` (`packages/expect/src/push-rules.ts`, line 67) requires every selected push to hold each path with the given type, and an absent path counts as `absent` and fails a `types` rule. `types` cannot name `absent` itself: its parser accepts only `PUSH_TYPES` (`scenario.ts`, lines 833 to 834). `pushShapeOf` (`push-shape.ts`, line 178) returns key paths and types only. The value classes come from `pushShapes`.
- **possibleRealData.** `builtInChecks` in `packages/expect/src/evaluate.ts` (line 1179) makes the `possibleRealData` result (lines 1280 to 1305) from recorder flags, and from `findForeignData` leaks grouped by place and host. `Result` has `severity` and `note` (`packages/core/src/records.ts`, lines 379 to 381). `ResultNote` is at line 384.
- **Host lists.** `identifierRouteAllow` (`scenario.ts`, line 140 for the type, line 231 in `OPTION_KEYS`, line 413 in parsing) takes hosts or `*.domain` wildcards. A wildcard matches subdomains, not the bare domain.
- **Baselines.** `validKey` in `packages/cli/src/baseline.ts` (line 55) reads the fields it needs and ignores extra ones, so 0.14 reads a key marked optional and stays strict. `buildBaseline` is at line 41, `parseBaseline` at line 90, `compareBaseline` at line 179 and `baselineCommand` at line 213. The usage `baseline save <run.jsonl> [<baseline.json>] [--by-page]` is in `packages/cli/src/args.ts` (line 128). `BASELINE_USAGE` is at line 228. `BASELINE_SCHEMA_VERSION` is 1 (line 12).
- **Routes.** `handleRoute` (`packages/recorder/src/recorder.ts`, line 743) first passes a GTM load to `routeGtm` and a request to a local server container to `routeToContainer`, both before the stub check. Outside `live` mode it then stubs collection requests (line 751, through `isStubbedCollection` at line 805). Other requests in that mode go through `routeWithRedirectCheck`. The rest go to the network. `platformHosts` is the list of platform telemetry hosts, exported from `packages/decoders`.
- **dataLayer hook.** `dataLayerInitScript` in `packages/recorder/src/datalayer.ts` (line 19) wraps `push` on each hooked layer and posts through the binding `__tagreeveDataLayer` (`DATALAYER_BINDING`, line 4). The recorder adds it with `context.addInitScript` (`recorder.ts`, line 392).
- **Context.** The recorder calls `browser.newContext({ userAgent, serviceWorkers, viewport })` (`recorder.ts`, line 319), with `viewport` only when it is set. Playwright's `newContext` takes `locale`, `timezoneId` and `proxy` per context.
- **Config.** `packages/expect/src/project-config.ts` holds the config keys. `CONFIG_KEYS` (line 22) is `configSchemaVersion`, `site`, `out` and `options`. `CONFIG_OPTION_KEYS` (line 24) lists the scenario options a project may share. `REFUSED_KEYS` (line 26) refuses `network`, `serverContainer`, `serverContainerConfig`, `allowTestPayment` and `gtmOverride`, with the refusal at line 104. `mergeOptions` is at line 135. An unknown key is an error that lists the allowed keys.
- **Stores.** `STORE_KEYS` in `packages/cli/src/stores.ts` (line 7) is `name`, `site`, `vars`, `country` and `autoconsentRules`. `storesSchemaVersion` must be 1 (line 42).
- **Args.** All commands share one option table, `OPTIONS`, in `packages/cli/src/args.ts` (line 333).
- **Schemas.** `RECORD_SCHEMA_VERSION` is 5 (`packages/core/src/records.ts`, line 44). `consentCell` is at line 135. `configSchemaVersion` is 1. `suiteSchemaVersion` is read as 1 to 3 (`packages/cli/src/report/suite.ts`, line 210).
- **Suite.** The suite builds each cell's file stem from the scenario and store names (`packages/cli/src/suite.ts`, line 570). `labelRecord` (`packages/cli/src/run.ts`, line 256) then renames a record that has a variant to that stem plus the optional consent state and the variant, as `<stem>.<state>.<variant>.jsonl`. Cells are scenario × store × consent × variant.
- **Fixtures.** `/delayed-hit` serves `delayed-hit.html`, which sends a GA4 `page_view` after `?delay=` ms (`fixtures/site/src/index.ts`, line 77, and `fixtures/site/README.md`, line 166). `/datalayer-classes` serves `datalayer-classes.html`, which pushes a `purchase` whose item ID is a GID or, with `?build=b`, numeric (`index.ts`, line 140, and `README.md`, line 279).

### Code facts for the field-test entries

Checked at `d54e46b`, the commit the field-test triage read, and rechecked on `main` at `6da9baa`. Paths are repository paths. Where a line differs on `main`, both are given.

- **Server verdicts.** `serverContainerRejected` is in `packages/expect/src/server-container-rejected.ts`. In `packages/expect/src/evaluate.ts` the rule loop starts at line 181. Its server-verdict branch is the `if` at line 189, which turns a passing server `mustNot` into a WARN, cannot evaluate, when the container rejected most requests. `DEFAULT_SEVERITY` is at line 1177, `builtInChecks` at line 1179, and its `serverContainerRejected` result at line 1318. The same lines on `main`.
- **Built-in names.** `BUILTIN_NAMES` in `packages/expect/src/scenario.ts` is at line 186 at `d54e46b` and at line 196 on `main`. The `builtins` comment is at line 163 at `d54e46b` and at line 173 on `main`. The lines moved between the two commits, and `main` has two later commits, `0156268` and `6da9baa`.
- **Records.** `ServerContainerRecord` is at line 56 of `packages/core/src/records.ts`, and `ResultNote` at line 384. `RECORD_SCHEMA_VERSION` is 5 (line 44). The server container runner keeps the last 20 scrubbed log lines (`LOG_LINES = 20` at line 41 of `packages/recorder/src/server-container/runner.ts`, and `logTail()` at line 148). `ServerContainerSession` in `packages/recorder/src/server-container/capture.ts` (line 152) has no `logTail` yet. S150 writes no log text into the record (Decision 22).
- **Report text.** `NOTE_TEXT` is at line 108 of `packages/cli/src/report/model.ts`, and `CANNOT_EVALUATE_NOTES` at line 122.
- **Recorder.** `recordServerContainer` is at line 871 of `packages/recorder/src/recorder.ts`. `close` is at line 1195 at `d54e46b` and at line 1205 on `main`. S150 reads the fixed diagnostics from the session inside `close`, before the session stops. The runner's in-memory tail does not cross the new diagnostics interface (Decision 22).
- **Stand-in.** On `main`, the stand-in reads a `reject` query value at line 311 of `fixtures/site/src/stand-in-container.ts`.
- **Hash rules.** `blankedConfigPairs` is at line 2011 of `packages/expect/src/evaluate.ts`, `withoutMetaConfigHash` at line 2027, and `scannedUrls` at line 1606. All three are at the same lines on `main`. `blankedConfigJson` is at line 1994 of `evaluate.ts`, the same on `main`. It already blanks a whole JSON body and a string value that holds JSON, at any depth. E151 reuses it for each line of a newline-separated body and adds no helper.
- **Findings.** `findForeignData` (in `evaluate.ts`) flags, at `d54e46b`, the once-encoded `?u=` value (at `u`), a URLSearchParams form body and a newline-separated JSON body (at `script_url`), and an `other`-type prefetch (at the URL). It does not flag the plain forms that 0.14.2 covers.
- **Reproduction.** A unit run of `evaluate` at `d54e46b`, with 9 browser requests answered 200 or 204, 5 container calls and no decoded vendor call: both server `mustNot` rules read PASS, `found none`, and `serverContainerRejected` reads PASS, `0 of 9 requests to the server container were rejected`. This matches the field report.
- **Prefetch.** Playwright 1.64.1 with its Chromium reports a `<link rel="prefetch">` of a script as type `other`, with `sec-purpose: prefetch`. A preload with `as=script` is type `script`.
- **Certificates.** 2,000 TLS handshakes with leaf certificates from 400 per-run CAs, for five hosts, gave no failure. A certificate cause like #1550 is unlikely. The field cause is still unknown.
- **Goals check.** S150 adds one warning and no output value. E151 changes what a finding is for a value encoded once in a config URL. It adds no destination, no hosted part and no non-goal. Its decode-once rule narrows a finding, which is why it is flagged below.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review. Decisions 10, 12 and 13 are the captain's answers to the three questions on the plan card, written in as given.

1. **Scope.** The eight entries below. #1868 waits for 0.16.0. #1864 is closed into #1854.
2. **Separate pieces.** One PR per entry. `AGENTS.md` makes each plan entry its own reviewed PR, and the gated PRs need the maintainer's merge.
3. **Version and schemas.** 0.15.0, a minor release, because it adds options, a step, a rule key, a flag kind and a note. The record stays at schema version 5 with optional fields, as `consentCell` was added. `baselineSchemaVersion`, `configSchemaVersion` and the stores schema stay at 1.
4. **W150, the wait.** `wait: { hit: { vendor, event?, host? }, timeout? }`. Each key is a string or a list, matched as in hit rules. It counts browser hits whose request started at or after the start of the step before the wait. The default limit is the step timeout. Server container sends are decoded at close, so the wait cannot see them.
5. **C150, class rules.** `classes: { <path>: <class or list> }` in a dataLayer rule, under `must` only, beside `types`. Every selected push must hold the path, as for `types`. Each string leaf there must have a listed class. A non-string leaf fails, naming its type.
6. **X150, matching.** `exceptions: [{ check, host, path?, reason, until }]` in scenario options and the project config. The two lists are joined, not replaced. `check` must be `possibleRealData` in 0.15.0. `host` uses the `identifierRouteAllow` format. `path` is a glob on the request path, where `*` matches any run of characters.
7. **X150, results and expiry.** Matched findings leave the check and go into one WARN result per exception, with the note `exception`, its reason and count. `until` is required: a date at most 366 days after the run date. After that day the exception stops applying, and the run prints one warning naming it.
8. **B150, optional keys.** `--with <run.jsonl>`, repeatable, adds records to `baseline save`. A key missing from any record is saved with `optional: true`. Its tuples come from the first record that has it. A missing optional key is a note, not drift. Push groups do not change.
9. **O150, scope.** A write request (any method but GET, HEAD and OPTIONS) that would leave the machine is blocked on any host. It passes when it is a tracker collection request, platform telemetry, the cart request or a `readOnlyAllow` entry. Read-only is refused with a payment step, a handoff step or `--allow-test-payment`. The site's own host alone is not the scope, because third-party form services would pass. The guard is a route-handler check. Design §5.3 names requests that the route handler does not see: a redirect hop after a navigation, a child frame or a cross-origin start, and early requests of a sandboxed `srcdoc` iframe. O150-7 proves, locally and before the real-store test, that the guard prevents a prohibited write on those paths. A flag that names the request is a diagnostic only and does not count as prevention. The approved opt-in default is unchanged.
10. **O150, read-only default (captain's answer: opt-in).** Read-only is opt-in: `--read-only` on the command line, or `readOnly: true` per store in `stores.json`. A run is read-only only when one of these is set. There is no hosted default, and no `--allow-writes` flag. The field test counts false blocks on every store, and a later release decides on that count whether read-only becomes the default.
11. **M150, mutation.** `mutatePushes: { event?, rename?, drop?, set? }` changes matching pushes inside the hook, before GTM sees them, from that step to the end of the run. It is refused unless the network mode is `stub`. `baseline save` refuses a mutated record.
12. **I150, identity export (captain's answer: build).** `run --identity-out <file>` writes an owner-only JSON file. It holds only the site host, the run window, the fake identity's email and phone with their SHA-256 hashes, and the identifier and event ID values of decoded hits. Its keys are exactly that list. The identity values in the file (the fake email and phone, their hashes, the GA4 client ID, and the decoded identifier and event ID values) appear in none of stdout, `--json` or the HTML report. The HTML report keeps the site host and run start it already shows, from that run's own record (`packages/cli/src/report/model.ts`, `packages/cli/src/report/render.ts`). Stdout and `--json` keep their existing fields, and `--json` adds only the file's path. The file is never echoed.
13. **G150, region (captain's answer: locale, time zone and a CLI-only proxy).** `options.region` is a preset name or `{ locale, timezone }`. Presets live in a top-level `regions` key of the project config. `--region-proxy <region>=<ENV>` reads the proxy URL from an environment variable, on the command line only. A proxy in the project config or a scenario is refused, since the project config cannot widen a run and a proxy URL is a secret.
14. **CHANGELOG and design.** No entry edits `CHANGELOG.md` or `docs/design.md`. Each PR body ends with `CHANGELOG: <one line>`. R150 writes the section and the design text.
15. **Closing keywords.** W150 closes #1863, C150 #1866, X150 #1865, B150 #1854, O150 #1869, M150 #1867, I150 #1871 and G150 #1870. Each is on its own line. The plan PR has none.
16. **Release (the rc.1 path; Decision 24 amends it).** `0.15.0-rc.1` under `next`, the field test, then `0.15.0` under `latest`. The plan PR points the current-plan line of `AGENTS.md` here. Decision 24 adds the rc.2 path: this amendment, both fixes, the `0.15.0-rc.2` candidate and its check come before `0.15.0`.
17. **Silent container (captain's answer: 0.15.0 wave 2).** S150 is a check in `--json` that also flags server rules. It is in wave 2 beside O150 and waits for X150. Its round cap is 2, and it gets a careful review, as the captain chose. Exit codes stay as they are. The other answers were a printed warning in 0.15.1, and the full check in 0.15.1 with the patch rules waived. The chosen answer adds a result, a rule verdict and a record field in a minor release, which a patch plan does not allow. It gives up an unchanged 0.15.0 plan, and the rc.1 date does not move.
18. **Hash-rule gaps (captain's answer: 0.15.1).** Newline-separated JSON, the other-type prefetch and the once-encoded config URL go to 0.15.1 as E151, with whatever the rc.1 field test finds. No store has sent these shapes, so nothing is lost by waiting. E151 is not in 0.15.0, so 0.15.0 has no entry that waits on X150 for it. It gets a careful review, as the captain chose. Its spec is copied whole below, under the 0.15.1 items.
19. **Config URL encoded once (captain's answer: decode once).** A query value or one-line form value that is not a config URL as written is decoded once, and then the plain whole-value check applies. This reverses the choice of the #1853 fix, Decision 3 of `docs/plan-0.14.2.md`, which did no percent-decoding after its multi-layer decoding failed three reviews. E151 has a review cap of 2. If the decode-once part fails two reviews, it drops and the value stays reported. The newline-separated JSON and prefetch parts stay in the 0.15.1 plan.
20. **Silent container, server rules (the captain did not answer; the proposed default applies).** When S150 does not pass, a server-side `mustNot` that passed reads WARN, cannot evaluate, in every cell, as it does for a rejecting container. A `must` keeps its verdict, because a missing server hit is then real evidence. `sentBy: browser` rules keep theirs. The other answer kept PASS. That changes no verdict, and it still passes on no evidence.
21. **Prefetch of a hashed folder (kept from the 0.14.2 choice).** A prefetch of a `.js`, `.mjs`, `.css`, `.woff`, `.woff2`, `.ttf` or `.otf` file is read as the matching load, by file name and folder rules only. This extends the 0.14.2 folder rule (Decision 5 of `docs/plan-0.14.2.md`), which already covers any script, stylesheet or font load, and it changes no other request type.

22. **Container log text (captain's answer: keep only fixed diagnostic categories and counts).** S150 keeps no free text from the container's log, in the record or in any printed output. The record holds fixed diagnostic categories, each with a count, which the builder defines in the code. The alternatives were keeping the last 20 lines of the tail, which keeps detail at the cost of privacy, and shipping the warning with no diagnostics. Scrubbing does not settle what unknown text may be persisted, so no log line is kept as text. S150-6 checks that fixture secrets and unrecognized free text reach neither the record nor the printed reports. This amends the copied S150 spec where it names the tail: its Touches, its Record paragraph, its messages sentence, S150-1, S150-2 and the field-test line. The rest of the card's text stands.
23. **Candidate check (captain's answer: a local stand-in).** The installed candidate is checked with a loopback smoke test: a local stand-in server container, run with `--server-container`. The S150 result must be present and PASS in the normal case. A stub-mode run cannot show it, because `resolveNetwork` rejects `--server-container` in stub mode, so a stub run is not server-container evidence. The smoke test proves the packaged check, not a hosted container. The hosted field test stays read-only and in stub mode, as AGENTS.md says.

24. **Field test of 0.15.0-rc.1: placement (captain's answer: 0.15.0, through a new 0.15.0-rc.2 with both fixes).** The hit-wait fix (#1890, H150) and the phone class (#1891, V150) ship in 0.15.0 through a new `0.15.0-rc.2` under `next`, before the release. The other answer was 0.15.1 for both fixes, which sets rule R150F aside for them. The rc.2 path adds four steps and four merges before the release, about one to two days. The captain chose it because the hit wait keeps its promise in its first release, and the class change lands in a minor release, not a patch. It gives up a quicker 0.15.0. Rule R150F still applies: a problem the field test finds is fixed first, in a new candidate. The rc.2 fixes are exempt from two original rules: Decision 14 for H150's one `docs/design.md` line, and the opt-in rule for V150's class change, which is the fix itself. Nothing else in those rules changes. The findings that are not in this choice keep the placement in the triage table.

## Order and waves

```mermaid
flowchart LR
  T["v0.14.2 tagged"] --> P["Plan PR"]
  P --> W1["Wave 1: W150, C150, X150, B150 (in rc.1)"]
  W1 --> W2["Wave 2: S150 (in rc.1), O150 (not in rc.1)"]
  W2 --> W3["Wave 3: M150 (in rc.1), I150 (not in rc.1)"]
  W3 --> W4["Wave 4: G150 (not in rc.1)"]
  W4 --> R["R150: release prep for 0.15.0-rc.1"]
  R --> FT["Field test"]
  FT --> A["A150: this plan amendment"]
  A --> H["H150 and V150: the two fixes"]
  H --> C2["R150C2: release prep for 0.15.0-rc.2"]
  C2 --> F2["FT150C2: check of the installed rc.2"]
  F2 --> RF["R150F: release prep for 0.15.0"]
```

Summary: 0.14.2 is tagged first. Then come the plan PR, four waves, the candidate, its field test and the final release. The rc.1 candidate shipped W150, C150, X150, B150, M150 and S150. O150, I150 and G150 were not in it. The rc.2 path adds the two fixes, an rc.2 candidate and its fixture check before the final release.

- **O150 waits for X150 and B150.** It shares `OPTION_KEYS` and `parseOptions` with X150, and the option table in `args.ts` with B150.
- **S150 waits for X150 and for the plan amendment.** It edits the same `ResultNote` list and `NOTE_TEXT` table that X150 edits, so it starts from `main` after X150 merges. It runs beside O150 in wave 2, and adds no wave.
- **M150 waits for W150, B150 and O150.** It shares `StepBody` and `parseStep` with W150, `baselineCommand` with B150, and the `Run` interface with O150.
- **I150 waits for O150.** Both add to the option table in `args.ts`.
- **G150 waits for O150, M150 and I150.** It shares `OPTION_KEYS`, the `Run` interface and the option table with them.
- **H150 and V150 wait for this amendment.** Each starts from `main` after this plan PR merges. They touch different files, so they run in parallel, and neither waits for the other.
- **R150C2 waits for H150 and V150.** The version bump releases `main` as it stands.
- **FT150C2 waits for R150C2, for the `v0.15.0-rc.2` tag and for CI to publish the candidate.** `node scripts/check-npm-dist-tag.ts 0.15.0-rc.2` must exit 0 before the check runs.
- **R150F waits for FT150C2.** The release is cut from the field-tested rc.2 line.
- **R150 waited for the entries in rc.1 (rc.1 path, historical).** rc.1 shipped W150, C150, X150, B150, M150 and S150. O150, I150 and G150 were not in it, and 0.15.0 does not include them unless the maintainer decides otherwise. On the rc.2 path, R150C2 waits for H150 and V150, and R150F waits for FT150C2.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.15.0:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool or its text. Tests use fixture terms such as `shop.example`.
- **Opt-in.** Without its new option, step, flag or key, every run behaves as on 0.14.2. Each entry has a regression row for this.
- **No values in new output.** New messages name keys, paths, classes, hosts and counts, never a value. I150's file is the one exception.
- **Each PR adds the tests its acceptance names.** Each new test is seen to fail with the behaviour broken. The PR body says which line was reverted.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test whose expected result the entry alters. An entry that changes what an existing test states says so in the commit message and the PR body.
- **The PR body ends with `CHANGELOG: <one line>`.**
- **Before asking to merge,** the builder and the reviewer run `node scripts/gated-paths.ts origin/main`.

## PRs

### Wave 1

**W150 Wait for a recorded hit (#1863).** Round cap 2. Touches: in `packages/expect/src/scenario.ts` the `wait` member of `StepBody` and `case 'wait'` of `parseStep`; in `packages/recorder/src/steps.ts` `case 'wait'` of `runStep` and a new `waitForHit` beside `waitForUrl`, with the hit-wait timeout marked on its `StepError`; in `packages/recorder/src/recorder.ts` one new method that decodes the browser requests recorded since a time; in `packages/cli/src/run.ts` the error path of `failed` (line 349, which returns 2 for every `StepError` today) so that only a marked hit-wait timeout exits 1, and every other wait keeps exit 2; tests beside each; a new `e2e/wait-hit.e2e.test.ts`; the `wait` paragraph of `docs/cli.md` and the docs site page that lists `wait` forms.
Closes #1863

- **Invariants.** The record's hits are still decoded at close, as on `main`. Number, locator and URL waits behave as on `main`. No message holds a value.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| W150-1 | behaviour | On `delayed-hit.html?delay=1500` in stub mode, `goto`, then `wait: { hit: { vendor: ga4, event: page_view } }`, then `click` passes. The GA4 `page_view` starts before the click. | `e2e/wait-hit.e2e.test.ts`. It fails on `main`. |
| W150-2 | error path | With `?delay=5000` and `timeout: 1s`, the step fails with a message that names `ga4 page_view` and `1s`. The run exits 1, the one exit 1 the step's failure gets, and no other `wait` changes its exit code. The message holds no URL query. | The same file. |
| W150-3 | behaviour | A matching hit that started before the previous step began does not end the wait. A hit on another host does not end a wait with `host`. | A unit test of the matcher on recorded requests with fixed times. |
| W150-4 | error path | `hit: {}`, an unknown key, `hit` with `url`, and a timeout under 100 ms each exit 2 and name the key. | `scenario.test.ts`. |
| W150-5 | regression | Every existing `wait` test passes unchanged. | `pnpm test` and the `wait` e2e tests. |

Acceptance: W150-1 passes and fails on `main`, and W150-2 to W150-5 pass.

**C150 Expect rules on value classes (#1866).** Round cap 2. Touches: in `packages/expect/src/scenario.ts` `PushSelector`, `PUSH_SELECTOR_KEYS`, `parsePushSelector` and the `must`-only check in `parseRule`; in `packages/expect/src/push-rules.ts` a `classes` block after the `types` block of `evaluatePushRule`, reading classes with `valueClass`; tests beside each; one case in `e2e/datalayer-rules.e2e.test.ts`; the section "Rules on dataLayer pushes" of `docs/cli.md` and its docs site page.
Closes #1866

- **Invariants.** `pushShapeOf` and baseline class warnings behave as on `main`. `types` rules behave as on `main`.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| C150-1 | behaviour | On `datalayer-classes.html`, a `must` rule for `purchase` with `classes: { 'ecommerce.items[*].item_id': gid variant }` passes. With `?build=b` it fails and names the path, `numeric` and one push, never the value. | `e2e/datalayer-rules.e2e.test.ts`. It fails on `main`. |
| C150-2 | behaviour | A number leaf at the path fails and names `number`. An absent path fails and names `absent`. A list of classes passes when every found class is listed. | `push-rules.test.ts`, on the fixture's purchase push. |
| C150-3 | error path | `classes` under `mustNot`, an unknown class name, an empty list and a value that is not a map each exit 2. The unknown-name message lists the 13 classes. | `scenario.test.ts`. |
| C150-4 | regression | Every existing push rule and baseline test passes unchanged. | `pnpm test`. |

Acceptance: C150-1 passes and fails on `main`, and C150-2 to C150-4 pass.

**X150 Scoped exceptions for possibleRealData (#1865).** Round cap 3. Touches: in `packages/expect/src/scenario.ts` `OPTION_KEYS`, `ScenarioOptions` and an `exceptions` branch of `parseOptions`; in `packages/expect/src/project-config.ts` `CONFIG_OPTION_KEYS` and `mergeOptions`; in `packages/expect/src/evaluate.ts` the `possibleRealData` block of `builtInChecks`; in `packages/core/src/records.ts` `ResultNote`; the run text and `--json` output in `packages/cli`; tests beside each; a new `e2e/exceptions.e2e.test.ts` and, if needed, one fixture page; in `docs/cli.md` the scenario options table, the Project config section and the `possibleRealData` paragraph, with their docs site pages.
Closes #1865

- **Invariants.** Without `exceptions`, the `possibleRealData` result, message and exit code are as on `main`. No other check changes. Matched findings keep their evidence. The folder-hash rule of E142 stays as 0.14.2 built it, and the builder re-reads `scannedUrls` before editing the block.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| X150-1 | behaviour | A fixture page sends a hash that is not the run identity's to two paths on the fixture host. An exception for one path leaves one finding in `possibleRealData`, which fails. A WARN result with note `exception` names the reason, host, path and 1 match. | `e2e/exceptions.e2e.test.ts`. It fails on `main`. |
| X150-2 | behaviour | With the second request gone, `possibleRealData` passes, the WARN stays, and the run exits 0. | The same file. |
| X150-3 | error path | An exception whose `until` is before the run date is not applied. The run prints one warning naming its check, host, path and date. `possibleRealData` fails as on `main`. | A unit test with a fixed clock. |
| X150-4 | error path | A missing `reason` or `until`, a date more than 366 days ahead, another `check`, and a host that is not a host each exit 2 and name the key. | `scenario.test.ts` and `project-config.test.ts`. |
| X150-5 | behaviour | Config and scenario exceptions are joined. `--json` lists each one with its source, match count and `expired`. | Unit tests of `mergeOptions` and the JSON output. |
| X150-6 | regression | Every existing `possibleRealData` test passes unchanged. | `pnpm test`. |

Acceptance: X150-1 passes and fails on `main`, and X150-2 to X150-6 pass.

**B150 Optional baseline keys from several records (#1854, #1864).** Round cap 3. Touches: in `packages/cli/src/baseline.ts` `buildBaseline`, `validKey`, `parseBaseline`, `compareBaseline` and `baselineCommand`; in `packages/cli/src/args.ts` the option table, the `baseline` branch and `BASELINE_USAGE`; the baseline notes in run and suite output; tests beside each; new cases in `e2e/baseline.e2e.test.ts`; the "baseline save" section of `docs/cli.md` and its docs site page.
Closes #1854

- **Invariants.** A one-record save writes the same file as on `main`. A baseline without `optional` compares as on `main`. Notes hold no identifier value.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| B150-1 | behaviour | The fixture case of #1854: two accept records, one without the undecided GA4 `page_view`. `baseline save a.jsonl out.json --with b.jsonl` marks that key optional. A third run without it passes with a note. | `baseline.test.ts` and `e2e/baseline.e2e.test.ts`. It fails on `main`. |
| B150-2 | behaviour | A present optional key with another consent tuple is drift. A new key in another epoch is drift. A missing required key is drift. | `baseline.test.ts`. |
| B150-3 | behaviour | A key marked `optional: true` by hand is read. `--json` has `optionalMissing` with vendor, event, epoch and page. | The same file. |
| B150-4 | error path | Records of another scenario, store, variant or consent cell exit 2. Differing tuples for one key print a save warning that names the key. | The same file. |
| B150-5 | regression | A one-record save matches `main` byte for byte. | The same file, against a file saved by `main`. |

Acceptance: B150-1 passes and fails on `main`, and B150-2 to B150-5 pass.

### Wave 2

**O150 Read-only mode (#1869).** Round cap 3. Touches: in `packages/recorder/src/recorder.ts` `handleRoute` and the recorder options; a new `packages/recorder/src/read-only.ts` with the decision; in `packages/core/src/records.ts` `FlagKind` (`readOnlyBlocked`) and `Run` (`readOnly`); in `packages/expect/src/scenario.ts` `OPTION_KEYS` and `parseOptions` (`readOnlyAllow`); in `packages/expect/src/project-config.ts` `REFUSED_KEYS`; in `packages/cli/src/args.ts` the option table; in `packages/cli/src/stores.ts` `STORE_KEYS` (`readOnly`); in `packages/cli/src/run.ts` and `packages/cli/src/suite.ts` the `--read-only` flag and the per-store setting, wired into the run and into each suite cell; the step failure in `packages/recorder/src/steps.ts`; tests beside each; a new `e2e/read-only.e2e.test.ts` and a fixture form page; in `fixtures/site` a redirect from a navigation, from a child frame and from a cross-origin start to a form POST, and a sandboxed `srcdoc` iframe that posts while it loads, with their README paragraph, and a fixture receiver that counts the prohibited writes it gets; `docs/cli.md` run options, scenario options, stores and flags, with their docs site pages.
Closes #1869

- **Invariants.** Without read-only, every route decision is as on `main`. A blocked request's body and query never appear anywhere. Digit runs of six or more and hash-like path parts read `(hidden)`.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| O150-1 | behaviour | With `--read-only`, a click that posts the fixture form to the fixture host is blocked. The step fails with the method, host and path. One `readOnlyBlocked` flag is recorded. The fixture server never receives the POST. | `e2e/read-only.e2e.test.ts`. It fails on `main`. |
| O150-2 | behaviour | A POST to a second loopback host, standing in for a third-party form service, is blocked the same way. | The same file. |
| O150-3 | behaviour | With `--read-only`, stubbed GA4 hits, the `addToCart` request on the fixture cart page and a `readOnlyAllow` path pass. The hits match a run without read-only. | The same file. |
| O150-4 | error path | Read-only with `--allow-test-payment`, a payment step or a handoff step exits 2. `readOnlyAllow` in the project config exits 2. A `readOnly` that is not `true` in `stores.json` exits 2. | Unit tests. |
| O150-5 | regression | Without read-only, every existing route and e2e test passes unchanged. | `pnpm test` and `pnpm e2e`. |
| O150-6 | regression | Opt-in holds in `suite` as in `run`. Three suite runs of the fixture form: with `--read-only`, every store's POST is blocked; with one store that sets `readOnly: true` and no flag, only that store's POST is blocked; with neither, every POST goes through as on `main`. | The same e2e file, through `suite`. |
| O150-7 | error path | The local proof of prevention, run before any real-store run. For each case, the guard off, the request reaches the fixture receiver, which shows the case is live. The guard on, the receiver gets zero prohibited writes. The cases are a POST reached through a redirect hop from a navigation, through a redirect hop from a child frame, through a redirect hop from a cross-origin start (Decision 9), and a POST sent by a `srcdoc` iframe while it loads. A flag such as `stubBypass` or `possibleRedirectHop` on a request that reaches the receiver is a diagnostic and does not pass the case. A case that reaches the receiver with the guard on fails O150-7, and O150 is fixed before the field test, not described as covered. | `e2e/read-only.e2e.test.ts`, with the same fixture. |

Acceptance: O150-1 passes and fails on `main`, and O150-2 to O150-6 pass. O150-7 passes locally, by prevention, before any real-store run.

**S150 waits for X150 and for the plan amendment.** Its spec is copied from the field-test triage with two amendments the captain approved: the fixed diagnostics replace the log tail (Decision 22), and the candidate check is a loopback smoke test (Decision 23). Its Touches, its Record paragraph, its messages sentence, S150-1, S150-2 and the field-test line carry the first amendment, and S150-6 is added for it. Every other word matches the card's text. It runs in wave 2 beside O150. Its round cap is 2.

**S150 Warn when the server container sends no vendor call (new issue, from the 0.14.2 field test).** Round cap 2. If the review still finds a blocker after round 2, S150 leaves 0.15.0 by the maintainer's word, and R150 releases without it. Code facts are at `d54e46b` on `main`.

**Touches:** in `packages/expect/src/server-container-rejected.ts` a new `serverContainerSilent` beside `serverContainerRejected`; in `packages/expect/src/evaluate.ts` the server-verdict branch of the rule loop (line 189), `DEFAULT_SEVERITY` (line 1177) and one result beside the `serverContainerRejected` result in `builtInChecks` (line 1318); in `packages/expect/src/scenario.ts` `BUILTIN_NAMES` (line 186) and the `builtins` comment (line 163); in `packages/core/src/records.ts` `ResultNote`, `ServerContainerRecord` (line 56, new optional `diagnostics`, which holds fixed categories and counts only) and the 0.15.0 line of the version comment; in `packages/cli/src/report/model.ts` `NOTE_TEXT` (line 108) and `CANNOT_EVALUATE_NOTES` (line 122); in `packages/recorder/src/server-container/capture.ts` a `diagnostics()` on `ServerContainerSession`, which returns fixed categories and counts only, never log text; in `packages/recorder/src/recorder.ts` `close` (line 1195, read the diagnostics before the session stops) and `recordServerContainer` (line 871); in `fixtures/site/src/stand-in-container.ts` a `send` query value (`none`, `ga4`, `custom`) beside `reject` (line 311); in `fixtures/site/public/server-container-link.html` passing `send` on; the `/server-container-link` paragraph of `fixtures/site/README.md`; tests beside each; a new `e2e/server-container-silent.e2e.test.ts`; in `docs/cli.md` the `builtins` row, the server-verdict paragraph of the rules section and a new `### serverContainerSilent` after `### serverContainerRejected`; `docs/guide/what-it-checks.md` and `docs/guide/server-container.md`.

**The check.** It counts the browser requests that `serverContainerRejected` counts. It warns when all of these hold: the container ran with no error; at least one counted request was answered below 400; `serverContainerRejected` passed; and no hit was decoded from the container's own calls (the hits `isServerHit` marks, the summary's `calls`). Its default severity is `warn`, and `builtins: { serverContainerSilent: fail }` makes it fail. It is added only where `serverContainerRejected` is added.

**Messages**, counts only. Warn: `The server container answered <n> of <m> browser requests and sent no vendor call that Tagreeve decodes (<k> other calls).` In a reject cell it adds `A reject cell may send nothing by design.` When the record keeps diagnostics, it adds `The record keeps fixed diagnostic categories and counts.` Pass: `The server container sent <n> vendor calls.`, `No requests to the server container to check.`, or `Not judged: the server container rejected most browser requests.` The evidence is the answered request IDs.

**Rules** (third question, recommended answer). When the check does not pass, a `mustNot` that passed, with `sentBy: server` or no `sentBy`, and that is not a tag, dataLayer or cookie rule and has no note of its own, reads WARN. Its note is `serverContainerSilent` and its message `cannot evaluate: the server container sent no vendor call`. A `must` keeps its verdict, because a missing server hit is then real evidence. `sentBy: browser` rules keep their verdicts. With the answer "keep PASS", no rule verdict changes.

**Record.** When no hit was decoded from the container's calls, `run.serverContainer.diagnostics` holds fixed diagnostic categories, each with a count, which the builder defines in the code (Decision 22). No free text from the container's log is kept, scrubbed or not, because a scrubber removes only the secrets it knows. No log line is printed in stdout, `--json` or the HTML report. It is an optional field in record schema 5.

**Invariants.** Without `--server-container`, nothing changes. A container that sent a decoded vendor call gives the results of `main` plus one passing result. `serverContainerRejected` and the idle-container warning behave as on `main`. No message holds a URL, host, path, ID or value.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| S150-1 | behaviour | `/server-container-link?n=5&send=none` in server mode with the stand-in gives one WARN `builtin: serverContainerSilent` with counts only. A `mustNot` with `sentBy: server` reads WARN with the note. The run exits 0. The stand-in writes one known diagnostic line twice, which the builder's category table maps to one fixed category. The record's diagnostics must hold that category with count 2, so an empty diagnostics object fails the check. The record's diagnostics hold fixed categories and counts only, and none of the fixture config, the `gtm_auth` value, the access token, the proxy credential, a URL path or a line the stand-in wrote. | `e2e/server-container-silent.e2e.test.ts`. It fails on `main`. |
| S150-2 | behaviour | With `send=ga4`, one GA4 call per hit, the check passes and names the count. The `mustNot` passes. The record has no diagnostics field. | The same file. |
| S150-3 | behaviour | With `send=custom`, one call per hit to a host no decoder matches, the check warns and counts the other calls. | The same file. |
| S150-4 | error path | A rejected-check warning gives "Not judged" and one conversion only. A reject cell adds its sentence. No counted request passes. A failing `must` on server hits stays FAIL. A `sentBy: browser` `mustNot` keeps PASS. Severity `fail` exits 1. | Unit tests on records shaped as in `server-container-rejected.test.ts`. |
| S150-5 | regression | Every existing server container unit and e2e test passes unchanged. A run without `--server-container` has no new result. `evaluate` of a 0.14.2 record works. | `pnpm test` and the server container e2e tests. |
| S150-6 | error path | Fixture secrets and an unrecognized free-text line that the stand-in writes to its log reach neither the record nor stdout, `--json` or the HTML report. | `e2e/server-container-silent.e2e.test.ts`. |

Acceptance: S150-1 passes and fails on `main`, and S150-2 to S150-6 pass. The PR closes the new issue on its own line.


### Wave 3

**M150 A step that changes pushes (#1867).** Round cap 3. Touches: in `packages/expect/src/scenario.ts` a new `mutatePushes` member of `StepBody`, `STEP_KINDS` and `parseStep`; in `packages/recorder/src/datalayer.ts` `dataLayerInitScript`; in `fixtures/site/public/datalayer-classes.html` a consumer that writes the pushed item ID into the page, so the page reads what GTM reads, with the fixture README paragraph for it; in `packages/recorder/src/steps.ts` a `mutatePushes` case of `runStep`; in `packages/core/src/records.ts` `Run` (`mutatedPushes`, the count of changed pushes); in `packages/cli/src/baseline.ts` `baselineCommand`; tests beside each; a new `e2e/mutate-pushes.e2e.test.ts`; the steps section of `docs/cli.md` and its docs site page.
Closes #1867

- **Invariants.** Without the step, the hook passes every push through as on `main`. The step reaches later documents through a context init script and the current ones as the `evaluate` step does.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| M150-1 | behaviour | On `datalayer-classes.html`, a `mutatePushes` step before `goto` sets `ecommerce.items[*].item_id` to the numeric string `40000000001`. The recorded push has class `numeric` there, and the page's consumer shows `40000000001` as the item ID it read, so the change reaches a page consumer before GTM sees the push and is not a rewrite of the record alone. A baseline from an unchanged run warns of the class change. `Run.mutatedPushes` is 1. | `e2e/mutate-pushes.e2e.test.ts`. It fails on `main`. |
| M150-2 | behaviour | `rename` and `drop` change the matching push. Pushes of other events are unchanged. A mutation that matches nothing leaves the count at 0, and the run prints a warning. | Unit tests of the hook. |
| M150-3 | error path | The step in `live` or `server` mode exits 2. `baseline save` of a mutated record exits 2 and says why. An unknown key or a bad path exits 2. | Unit tests. |
| M150-4 | regression | Without the step, every dataLayer test passes unchanged. This guards the hook every run uses. | `pnpm test` and the dataLayer e2e tests. |

Acceptance: M150-1 passes and fails on `main`, and M150-2 to M150-4 pass.

**I150 Identity export (#1871).** Round cap 2. Touches: in `packages/cli/src/args.ts` the option table (`--identity-out`) and the run usage; the run command in `packages/cli`; a new `packages/cli/src/identity-out.ts`; tests beside each; a new `e2e/identity-out.e2e.test.ts`; the run options of `docs/cli.md` and one short section that says to keep the file out of the repository, with their docs site pages. The report code in `packages/cli/src/report` is not changed: it keeps the host and run start it shows today.
Closes #1871

- **Invariants.** The file is written only when asked for, with owner-only access. Stdout, `--json` and the HTML report hold none of its identity values. The HTML report keeps the site host and run start it already shows, from the run's own record. Stdout and `--json` keep their existing fields, and `--json` adds only the file's path.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| I150-1 | behaviour | A stub-mode run of the fixture's GA4 page with `--identity-out` writes a file with mode 0600. It holds the site host, the run window, the fake email, its SHA-256 hash and the GA4 client ID seen in hits. | `e2e/identity-out.e2e.test.ts`. It fails on `main`. |
| I150-2 | behaviour | Stdout, `--json` and the HTML report of that run hold none of the identity values: the email, the phone, their hashes, the GA4 client ID and the decoded identifier and event ID values. The HTML report keeps its site host and run start, and stdout and `--json` keep their existing fields, plus the export path. The test searches each output for each protected value, and checks that the HTML report still shows a site host and a run start. It does not compare timestamps between runs. | The same file. |
| I150-3 | behaviour | The file's keys are exactly the documented list. | A unit test. |
| I150-4 | error path | A path in a missing folder, or a path that is a folder, exits 2 before the run starts. | A unit test. |

Acceptance: I150-1 passes and fails on `main`, and I150-2 to I150-4 pass.

### Wave 4

**G150 A visitor's region (#1870).** Round cap 3. Touches: in `packages/expect/src/scenario.ts` `OPTION_KEYS` and `parseOptions` (`region`); in `packages/expect/src/project-config.ts` `CONFIG_KEYS` (`regions`) and the refusal of a proxy; in `packages/cli/src/args.ts` the option table (`--region`, `--regions` and `--region-proxy`); in `packages/recorder/src/recorder.ts` the `newContext` call; in `packages/cli/src/suite.ts` the cells, record names and baseline paths; in `packages/cli/src/baseline.ts` `baselineFileName`, `baselineCommand` and the baseline lookup, so a region's baseline is saved and found under its own name; in `packages/cli/src/run.ts` `labelRecord`, so a region's record gets its region part, and the automatic baseline selection (`args.baselineDefault`, which builds the default file name from the scenario alone and so ignores store and region today) so that it adds the region part; in `packages/core/src/records.ts` `Run` (`region`); tests beside each; a new `e2e/region.e2e.test.ts` and a fixture page that pushes its language and time zone; `docs/cli.md` and its docs site pages.
Closes #1870

- **Invariants.** Without a region, `newContext` gets the same options as on `main`. `Run.region` holds a name, locale and time zone, and never a proxy URL. A region adds a part to record names as `<scenario>[.<store>][.<region>].<state>.<variant>` and to baseline file names.
- **Proxy.** The builder checks that the context's proxy `bypass` rule can include loopback, since Chromium skips a proxy for loopback hosts by default. If it cannot, G150-4 becomes a unit test of the context options, and the PR says so.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| G150-1 | behaviour | `run --region eu`, with `regions: { eu: { locale: de-DE, timezone: Europe/Berlin } }`, gives a page whose language is `de-DE` and whose time zone is `Europe/Berlin`. `Accept-Language` starts with `de-DE`. | `e2e/region.e2e.test.ts`. It fails on `main`. |
| G150-2 | behaviour | `suite --regions eu,us` makes one cell, record name and baseline file per region. With `--consent`, the cells multiply. `baseline save` of a region's record writes that region's file. A run with bare `--baseline` and `--region eu` reads the eu file, and with `--region us` reads the us file, with no explicit path, in `run` and in `suite`. Each region's file is distinct, so a run that reads another region's file, or the file of no region, fails. The suite table, consent matrix and variant diffs show each region on its own row or column, not collapsed under the scenario and store. | The same file, `suite.test.ts` and `baseline.test.ts`. |
| G150-3 | error path | An unknown region, a bad locale and a bad time zone each exit 2. | Unit tests. |
| G150-4 | behaviour | `--region-proxy eu=TAGREEVE_TEST_PROXY` sends the fixture page through a loopback stand-in proxy that the test starts. The URL and credential appear in no record, log, error or output. A proxy in the config or a scenario exits 2. An unset variable exits 2 and names only the variable. | `e2e/region.e2e.test.ts`. |
| G150-5 | regression | Without a region, every existing suite and e2e test passes unchanged. | `pnpm test` and `pnpm e2e`. |

Acceptance: G150-1 passes and fails on `main`, and G150-2 to G150-5 pass.

### rc.2 fixes and check (field test of 0.15.0-rc.1)

**H150 The hit wait ends after its grace window (#1890).** Touches: `waitForHit` in `packages/recorder/src/steps.ts`; the recorder only to read the run's grace window; the wait paragraph of `docs/cli.md`; the "Wait for a hit" line of `docs/design.md` (gated); `e2e/wait-hit.e2e.test.ts` with a new scenario; and `steps.test.ts`. Once a matching hit is found, the wait ends no earlier than that hit's request start plus the run's grace window plus 1 ms, on the recorder's clock. The grace window is the scenario's `graceWindow` or the 50 ms default, never a typed 50. If that time has passed, the wait ends at once. The limit still applies to finding the hit. No verdict, exit code or record field changes. The trial diff in the crew's field-test evidence is a start; it reads the option through a cast, which the build replaces. H150 edits the "Wait for a hit" line of `docs/design.md`, which Decision 14 bars for entries in the original wave. Decision 24 exempts that one line for this rc.2 fix; nothing else in `docs/design.md` changes for H150.

Closes #1890

Acceptance: on `fixtures/site` `/plain/product` in stub mode, a hit wait then consent: accept keeps `{ vendor: ga4, event: page_view, before: consent }` passing, with the page view more than 50 ms before the consent epoch. It fails on `main`. With `graceWindow: 200ms` the gap is more than 200 ms. A page whose banner answers at once, as in #1890, is the fixture case.

**V150 Class an international phone number as `phone` (#1891).** Touches: `packages/expect/src/value-class.ts` and its tests; a push-rules test; a baseline test; and the push-shapes classes sentence of `docs/cli.md`. A string of `+` and 8 to 15 digits is `phone`, tested before `numeric`. `4512345678` stays numeric. The PR body names the baseline class warning for the changelog. V150 changes the class of `+` numbers on purpose. Decision 24 exempts it from the opt-in rule under Rules for every PR, since the class change is the fix; an older baseline warns of the change and never drifts.

Closes #1891

Acceptance: `+4512345678` and `+46701740620` are `phone`. `4512345678`, `+1234567` and a 16-digit `+` value are `numeric`. A `classes: phone` rule passes on a `+` phone push and fails on `main`. An older baseline warns of a class change, with no drift.

**R150C2 Release prep for 0.15.0-rc.2.** Round cap 2. Written after H150 and V150 have merged. It runs `scripts/bump-version.sh 0.15.0-rc.2`. It writes the `## 0.15.0-rc.2` section of `CHANGELOG.md` from the PR lines. The section names the hit-wait fix and the phone class, says that an older baseline warns of a class change, and says that `npm i -g tagreeve@next` installs the candidate. Gated: the maintainer merges it, and CI publishes the candidate under `next`. Touches: the same files as R150, with the `## 0.15.0-rc.2` section in place of the rc.1 one.

**FT150C2 Check the installed 0.15.0-rc.2 on the fixture.** Starts after R150C2 merges, the tag `^v0\.15\.0-rc\.2$` holds that work, and `node scripts/check-npm-dist-tag.ts 0.15.0-rc.2` exits 0. Fixture only, in `stub` mode, with no store visit. It checks: the published version, by a disposable global install from the npm dist-tag, whose `tagreeve --version` reads `0.15.0-rc.2`; the Git-tag install in `AGENTS.md`, `npm i -g --install-links github:alfhen/tagreeve#v0.15.0-rc.2`, whose `tagreeve --version` reads `0.15.0-rc.2`; ten runs of the hit wait then consent on `/plain/product`, the page of #1890 whose banner answers at once, where accept keeps `{ vendor: ga4, event: page_view, before: consent }` passing with the page view more than 50 ms before the consent epoch; a baseline saved by the rc.1 build that warns of the class change for a `+` value and shows no drift; and a `mutatePushes` step that sets a `+` phone under a `classes: { phone: phone }` rule, which passes. The results are recorded in fixture terms. ALFH-73 waits for this check in its recorded task dependency, and R150F waits for it too.

### Release

**R150 Release prep for 0.15.0-rc.1 (rc.1 path, historical: released).** Round cap 2. Written after the entries of the rc.1 candidate had merged: W150, C150, X150, B150, M150 and S150. O150, I150 and G150 were not in it. It runs `scripts/bump-version.sh 0.15.0-rc.1`. It writes the `## 0.15.0-rc.1` section of `CHANGELOG.md` from the PR lines. The section says that `npm i -g tagreeve@next` installs the candidate, and that a 0.14.2 record, baseline and config read as before. Gated: the maintainer merges it, and CI publishes the candidate. Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md` (each new feature, and the line that lists a visitor's region as not built), the `## 0.15.0-rc.1` section of `CHANGELOG.md`, a block in `scripts/changelog-markers.test.ts`, and `site/demo/` only if `pnpm docs:test` shows a change. The Public Suffix List step of `docs/release.md` (its section "Public Suffix List") applies: bump `tldts` to the newest version at least two weeks old in the root `package.json`, `packages/recorder/package.json` and `packages/expect/package.json`, and let `pnpm-lock.yaml` change with them, as R142 did.

**R150F Release prep for 0.15.0.** Round cap 2. Written after the field test. The same steps for `0.15.0`, with a `Field test of 0.15.0-rc.1` block in fixture terms. Its `## 0.15.0` changelog section lists what 0.15.0 ships: what rc.1 shipped, plus the hit-wait fix (#1890), the phone class (#1891) and the baseline class warning, which an older baseline shows for a value that changes class. It waits for FT150C2. A problem the field test finds is fixed first, in a new candidate when the fix changes code. For the rc.1 findings, Decision 24 applies this: both fixes go into `0.15.0-rc.2`, and FT150C2 must pass before this release is cut. The Public Suffix List step of `docs/release.md` applies again, with the same files as R150.


### 0.15.1 items

Planned after 0.15.0 ships, as 0.14.2's plan was. The 0.15.1 plan is written then. Its entry is listed here now, so its issues and spec are settled.

E151 is the card's E150, placed in 0.15.1 (Decision 18). It needs nothing from 0.15.0, and it is numbered E151 there. Its three gaps have one issue each: #1880 (newline-separated JSON), #1881 (the prefetch) and #1882 (the encoded config URL). The encoded-once bullet applies, since the answer is yes (Decision 19). Its spec is copied whole from the field-test triage. The wave-2 wait in its first line does not apply to 0.15.1.

**E150 Close three gaps in the 0.14.2 build-hash rules (new issue, from the 0.14.2 field test).** Round cap 2. In 0.15.0 it waits for X150, which edits the same `possibleRealData` paragraph of `docs/cli.md`. In 0.15.1 it is numbered E151 and needs nothing.

**Touches:** in `packages/expect/src/evaluate.ts` `blankedConfigPairs` (line 2011, one decode only), `withoutMetaConfigHash` (line 2027) and `scannedUrls` (line 1606); tests in `evaluate.test.ts` beside the E141 and E142 blocks; in `fixtures/site/public/shared-hashes.html` a `?prefetch=folder` variant with a `<link rel="prefetch">` of a hashed-folder script on the third-party host; the `/shared-hashes` paragraph of `fixtures/site/README.md`; one focused test in `e2e/stable-ids.e2e.test.ts`; the `possibleRealData` paragraph of `docs/cli.md`.

- **Encoded once**, only if the third question is answered yes. A query value or one-line form value that is not a config URL as written is decoded once. If the decoded text is a whole config URL, the 64 hex characters after `hme%3D` or `hme=` in the raw value become 64 `x`. The hex is never percent-encoded, so the text keeps its length.

- **Newline-separated JSON.** A body of two or more lines, each of which parses as JSON, is blanked line by line with `blankedConfigJson`. Otherwise the body takes today's path.

- **Prefetch.** An `other` GET request with a `sec-purpose` header that starts with `prefetch`, whose file ends in `.js`, `.mjs`, `.css`, `.woff`, `.woff2`, `.ttf` or `.otf`, is read as a script, stylesheet or font load by the file-name and folder rules only. Everything else reads it as `other`.

- **Still reported:** a value encoded once, if the third question is answered no; a value encoded twice; an encoded config URL inside longer text; another hash beside it under another name; an `other` request without `sec-purpose`; a prefetch of another file type; a newline body with one line that does not parse; the same folder on `fetch`.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| E150-1 | behaviour | `possibleRealData` passes for a two-line JSON body holding the config URL, and an `other` prefetch of the E142 folder-hash URL. With one decode chosen, it also passes for the config URL encoded once by `URLSearchParams` in `?u=` and in a form body. Each input is first checked to hold the 64 hex characters. | Unit, `evaluate.test.ts`. It fails on `main`. |
| E150-2 | error path | Each "still reported" shape above gives its finding and names its place. | The same file. |
| E150-3 | behaviour | `/shared-hashes?prefetch=folder` records one `other` request with `sec-purpose: prefetch`, and `shared-hashes` finds none. This pins what Chromium reports. | `e2e/stable-ids.e2e.test.ts`. It fails on `main`. |
| E150-4 | regression | Every E141 and E142 test passes unchanged. | `pnpm test` and `pnpm e2e` on `stable-ids`. |

Acceptance: E150-1 and E150-3 pass and fail on `main`, and E150-2 and E150-4 pass.

## After the PRs

After CI publishes the candidate, run `node scripts/check-npm-dist-tag.ts 0.15.0-rc.1` and the install check in `AGENTS.md`.

The field test of the candidate is read-only. An agent visits the maintainer's stores as a visitor in `stub` mode, with no log-in and no payment. It checks:

- **W150.** On the accept run that showed #1863, the GA4 `page_view` is present in each of ten runs.
- **C150.** A class rule on item IDs and currency passes on two unchanged runs.
- **X150.** An exception applies, and a past `until` prints the warning.
- **B150.** A baseline from three records passes a fourth run.
- **O150.** Only after O150-7 passes locally, by zero prohibited writes at the receiver. Every store's scenarios run with `--read-only`. The test counts false blocks and names them in fixture terms.
- **M150.** A mutated run fails a saved baseline.
- **I150.** The file holds only the listed fields.
- **G150.** One run per region preset, and through a proxy only if one is at hand.
- **S150.** The installed candidate is checked with a loopback smoke test: a local stand-in server container, run with `--server-container` (Decision 23). The S150 result must be present and PASS in the normal case, and a warning fails the smoke test. A run that warns has its fixed categories and counts read, and its cause is named in fixture terms only where the evidence supports it. A stub-mode field run cannot show this check, so it is not server-container evidence. The plain GTM setup stays required.

The field test covers one plain GTM setup besides any shop platform. Findings are filed as issues in fixture terms.

## Flagged concerns

- **Read-only meets real stores first in the field test.** A false block fails a step. That count decides whether a later release makes read-only the default. The default stays opt-in in 0.15.0 (Decision 10).
- **Read-only is proved locally before the field test.** The route-handler guard misses the paths design §5.3 names: a redirect hop after a navigation or a child frame, and early requests of a sandboxed `srcdoc` iframe. O150-7 proves each of them locally, by prevention, before any real store is run. A detection flag does not count as prevention. A field test that reads a store as read-only claims nothing about a path that O150-7 did not cover.
- **Read-only cannot log in.** It is refused with a handoff step in 0.15.0. A later release can let a person's own log-in through.
- **The hit wait sees browser hits only.** A server container send is decoded at close.
- **Chromium skips a proxy for loopback hosts by default.** The G150 builder checks that the context's proxy `bypass` rule can include loopback, as above.
- **The identity file can be committed by mistake.** The docs say to keep it out of the repository. It is the one file that holds identity values (Decision 12).
- **M150 edits the hook every run uses.** M150-4 guards it.
- **The 0.14.2 wording is now on `main`.** `docs/plan-0.14.2.md` shipped with 0.14.2. E142 changed `scannedUrl` to `scannedUrls` and added the folder gap to `docs/cli.md`. X150 touches the `possibleRealData` block that E142 changed, so its builder re-reads that block before editing.
- **A container whose only vendor Tagreeve does not decode warns on every run.** S150 counts only the vendor calls that Tagreeve decodes. A container that sends only other calls gets the warning on each run. It is a warning, not a fail, and its message says the calls are other calls.
- **Two field tests in a row ran no plain GTM setup.** The 0.14.2 field test ran shop stores and a local page only. The rc.1 field test must run a plain GTM setup, as the field test list above says.
- **E151's decode once passes a config URL encoded once.** A visitor's hash sent that way would also pass. The values still reported are the twice-encoded ones and an encoded config URL inside longer text. If the decode-once part fails two reviews, it drops and the value stays reported (Decision 19). The other two E151 parts stay in the 0.15.1 plan.

## Out of scope

| Item | Why it waits |
| --- | --- |
| #1868 diff two suite folders | 0.16.0, by the triage. |
| A `--repeat` runner | #1864 is merged into #1854, which saves from several records instead. |
| An `afterRun` hook | The project config cannot widen what a run may do. |
| Exceptions for other checks | `possibleRealData` first, by the triage. |
| A proxy in the config or a scenario | The project config cannot widen a run, and a proxy URL is a secret. |
| A hosted default for read-only | Decision 10: opt-in for 0.15.0. The field test count decides a later release. |
| A read-only log-in | Read-only is refused with a handoff step in 0.15.0. |
| An identity file from `suite` | One run first. |
| Class changes as baseline drift | They stay warnings. C150 is the way to fail on one. |
| Cannot evaluate for a container that got no request | The stderr warning for that case has covered it since 0.12.1 (#1805). S150 covers only a container that answered requests and sent no vendor call. |
| Container log text in the record or any printed output | Only fixed diagnostic categories and counts are kept (Decision 22). No log text is printed in stdout, `--json` or the HTML report. |
| The 0.15.1 items (E151 and its issues) | Their plan is written after 0.15.0 ships, as 0.14.2's was. |
