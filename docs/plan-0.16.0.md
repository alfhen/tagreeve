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

1. **Parts (captain's answer: load answers, a new warning and a baseline destination count).** The other answer was load answers and the warning only. It was not chosen, because it cannot see a load that was never asked for, and the two field runs were of that kind.
2. **GTM diagnostic pings (captain's answer: leave them out and name their count in the message).** The browser's GTM diagnostic pings (`/a?id=GTM-...&v=3&t=t`) are not hits. They no longer count toward `serverContainerRejected` or `serverContainerSilent`, and each message names how many pings were left out. The other answer was to count them as today. It was not chosen.
3. **Second fixture ID (maintainer's call, yes).** The fixture gets a second GA4 property, `G-PWTEST0002`. `AGENTS.md` lists it with the other fixture IDs in this plan PR. The other answer was `AW-000000001` as the second destination. It was not chosen, because the field case is two GA4 properties.
4. **What the study found.** The recording proxy counts a forward when it arrives, before the answer. So a 500, a reset and a held answer all read `passThrough.destination` 2, like a good run. A prototype that counts each forward's answer per class told every failure apart, idle and under load. A load that was never asked for reads destination 1 and cannot be seen in one record, so only a reference flags it. Both field runs read destination 1. The lab used a stand-in that is not Google's image, so the field cause stays unproven.
5. **Record and schema.** One new optional field on the server container record, and one new optional field in the baseline. Neither is read as an error by older records. `baselineSchemaVersion` stays at 1 and the record schema version at 5, as optional fields did in `docs/plan-0.15.0.md`. A 0.15.1 record, baseline or config reads as before.
6. **Build shape.** One reviewed PR for C160, as `AGENTS.md` requires for each plan entry. The plan PR is the maintainer's merge. The build PR is merged by an agent at green unless it touches a gated path (`node scripts/gated-paths.ts origin/main`).
7. **Issue.** C160 closes #1902 when it ships. The PR body has the keyword on its own line.

## C160 Load answers, a warning and a baseline destination count

**C160 Partly silent server container (issue #1902, study S160).** Round cap 2. Starts when this plan PR merges. Touches: in `packages/recorder/src/server-container/proxy.ts` the forward path and a new `forwardAnswers()`; in `packages/recorder/src/server-container/capture.ts` the session handle; in `packages/recorder/src/recorder.ts` the container record built at session stop (the `diagnostics` condition and the new field); in `packages/core/src/records.ts` the `ServerContainerRecord` type; a new built-in check `serverContainerForward` in `packages/expect/src/`, registered where `serverContainerRejected` and `serverContainerSilent` are (`evaluate.ts`, `scenario.ts`); the ping exclusion in `server-container-rejected.ts` and its silent counterpart; in `packages/cli/src/baseline.ts` the optional destination count and its `run` and `suite` warning, and the report text in `packages/cli/src/report/model.ts`; the stand-in server container of the fixture and `fixtures/site` for a second GA4 property `G-PWTEST0002`; `docs/cli.md`, `docs/guide/server-container.md`, `docs/guide/what-it-checks.md` and the CHANGELOG notes of the release PR. Closes #1902.

- **(1) Load answers.** The proxy counts each forward's answer per class (`serverjs`, `config`, `destination`) as `ok` (status below 400), `errorStatus` (400 or more), `failed` (the forward threw, such as a reset) and `unanswered` (counted on arrival, no answer yet). It keeps counts only. `run.serverContainer.passThroughAnswers` holds them, set whenever the container ran. A forward still open when the session stops is aborted, so a held answer cannot keep the CLI open for the 30 s limit (the lab showed about 32 s against 3.1 to 3.7 s). Such a forward reads `unanswered`, or `failed` when the limit ended it first.
- **(2) The warning `serverContainerForward`.** A new built-in check, `warn` by default and `builtins: { serverContainerForward: fail }` makes it fail. It warns when a `destination` forward ended as `errorStatus`, `failed` or `unanswered`. Its message gives counts only. When it does not pass, a `mustNot` that passed, with `sentBy: server` or no `sentBy`, no note of its own, and a vendor of `ga4`, `google-ads` or none, reads `cannot evaluate` with the note `serverContainerForward`, as `serverContainerSilent` does. A `must` and a `sentBy: browser` rule keep their verdicts. When several checks apply, `serverContainerRejected` wins, then `serverContainerSilent`, then this one, and the rule converts once.
- **(3) Diagnostics on every container run.** `run.serverContainer.diagnostics` is kept on every container run that logged a line, not only on a silent one, as added context. It is not a signal by itself.
- **(4) Pings left out.** The GTM diagnostic pings are left out of the counted browser requests of `serverContainerRejected` and `serverContainerSilent`. Each message names how many pings it left out, as in `(5 GTM diagnostic pings not counted)`, and the count is in `--json`. A run with no pings reads as before.
- **(5) Baseline destination count.** `baseline save` may keep `serverContainer.destination`, the number of destination forwards of the saved run, for the whole run, as an optional field. `run` and `suite` with `--baseline` warn when a container run's `passThrough.destination` is below the baseline's, with the two counts in the message and no other value. A baseline without the field, and a run without a container, are not compared. Nothing else in the baseline changes, and the warning changes no exit code.
- **(6) The stand-in.** The fixture's stand-in server container reads `destinations=` from its configuration answer, so a test can start it with two destinations, `G-PWTEST0001` and `G-PWTEST0002`, and with a destination that fails.

Acceptance, one test per row. Each negative test checks its input first, and each new test is seen to fail with its behaviour reverted:

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| C160-1 | behaviour | A forward answered 200, 500, reset and held reads `ok`, `errorStatus`, `failed` and `unanswered` or `failed`, and the CLI stops within seconds, not after the limit. | Unit, `proxy.test.ts` with a test upstream. It fails on `v0.15.1`. |
| C160-2 | behaviour | `serverContainerForward` warns for each of the three failures and passes for a good run; a passed server `mustNot` reads `cannot evaluate`. | Unit beside `server-container-silent.test.ts`. |
| C160-3 | error path | A destination never asked for gives no `serverContainerForward` warning, and a `sentBy: browser` rule and a `must` keep their verdicts. | The same file. |
| C160-4 | behaviour | Pings are not counted and their count is named; a run with none reads as today. | Unit in the rejected and silent checks' tests. |
| C160-5 | behaviour | A run with destination 1 against a baseline of 2 warns with both counts; destination 2, no field and no container do not. | Unit, `baseline.test.ts`. |
| C160-6 | end to end | With `G-PWTEST0001` and `G-PWTEST0002` and the second failing, `run` warns and the good run does not. | `e2e/server-container-silent.e2e.test.ts`, stub mode, no Docker. |
| C160-7 | regression | Every existing server container test passes unchanged except where a ping is excluded. | `pnpm test` and `pnpm e2e`. |

## Out of scope

| Item | Why it waits |
| --- | --- |
| Proving the field cause | The study used a stand-in, not Google's image. C160 warns on what the proxy sees, whatever the cause. |
| A per-property `must` rule as a built-in | It works today: `{ vendor: ga4, sentBy: server, params: { tid: ... } }`. C160 adds no new rule form. |
| #1868 to #1871, #1898 and #1899 | Other 0.16.0 items. Each joins this plan in its own plan PR. |
