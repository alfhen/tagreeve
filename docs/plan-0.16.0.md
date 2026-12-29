# Plan for 0.16.0

> **Status, 2026-12-29:** 0.15.1 is released, tag `v0.15.1`. This plan is the current plan. It holds one entry so far, C160, the study result for the partly silent server container (issue #1902). The other 0.16.0 items (#1868 to #1871, #1898 and #1899) join this plan in their own plan PRs. This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

## Goals this release serves

From `docs/goals.md`. C160 was checked against it before this plan entry was written.

- **Express expected behaviour as data, and report pass or fail with evidence.** A server-side `mustNot` rule passes on no evidence when one destination of the container never loaded. C160 gives the run a record of how each load was answered, and a reference to compare it against.
- **Make it easy to change a GTM config reliably.** A person who changes a container learns that a destination stopped loading, and not only that the run passed.
- **Be safe by default.** C160 adds counts only. No header, body, URL, container log line or value is kept.
- **Keep the core platform-neutral.** C160 names no platform.

No entry widens the product or touches a non-goal. Checked against the non-goals of `docs/goals.md`: C160 is not a production monitor, a schema registry, a trigger explanation or a change to GTM containers. It reads what the user's own local container does on a recorded run.

## Decisions

Taken by the captain on the study of issue #1902 (the S160 study, from the field test of 0.15.0-rc.1), unless noted.

1. **Parts (captain's answer: load answers, a new warning and a baseline destination count).** The other answer was load answers and the warning only. It was not chosen, because it cannot see a load that never reached the proxy, and the two field runs were of that kind. The study did not tell a load the container never requested from one whose tunnel failed first, so the field cause stays unproven, as Decision 4 says.
2. **GTM diagnostic pings (captain's answer: leave them out and name their count in the message).** A GTM diagnostic ping is a browser request to a `serverHosts` host whose path after the host path prefix is `/a` and whose `id` query starts with `GTM-`. It is not a hit. `serverContainerRejected` and `serverContainerSilent` leave pings out of both counts, the rejected message names how many were left out, and the pings stay in the record. The other answer was to count them as today. It was not chosen.
3. **Second fixture ID (maintainer's call, yes).** The fixture gets a second GA4 property, `G-PWTEST0002`. `AGENTS.md` lists it with the other fixture IDs in this plan PR. The other answer was `AW-000000001` as the second destination. It was not chosen, because the field case is two GA4 properties.
4. **What the study found.** The recording proxy counts a forward when it arrives, before the answer. So a 500, a reset and a held answer all read `passThrough.destination` 2, like a good run. A prototype that counts each forward's answer per class told every failure apart, idle and under load. A load that never reached the proxy reads destination 1 and cannot be seen in one record, so only a reference flags it. In both field runs the second destination load did not reach the proxy as a request. The container may never have asked, or its tunnel may have failed first, and a tunnel failure would show as `tlsError` or `connectionError` in the diagnostics C160 keeps. The lab used a stand-in that is not Google's image, so the field cause stays unproven.
5. **Record and schema.** One new optional field on the server container record, and one new optional field in the baseline. Neither is read as an error by older records. `baselineSchemaVersion` stays at 1 and the record schema version at 5, as optional fields did in `docs/plan-0.15.0.md`. A 0.15.1 record, baseline or config reads as before.
6. **Build shape.** One reviewed PR for C160, as `AGENTS.md` requires for each plan entry. Its design edit is a gated path, so the maintainer merges it, as they do this plan PR.
7. **Issue.** C160 closes #1902 when it ships. The PR body has the keyword on its own line.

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

## Out of scope

| Item | Why it waits |
| --- | --- |
| Proving the field cause | The study used a stand-in, not Google's image. C160 warns on what the proxy sees, whatever the cause. |
| A per-property `must` rule as a built-in | It works today: `{ vendor: ga4, sentBy: server, params: { tid: ... } }`. C160 adds no new rule form. |
| #1868 to #1871, #1898 and #1899 | Other 0.16.0 items. Each joins this plan in its own plan PR. |
