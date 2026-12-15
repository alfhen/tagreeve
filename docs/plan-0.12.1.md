# Plan for 0.12.1

0.12.1 is a patch release after 0.12.0. It fixes three items that the 0.12.0 release candidates left open and that "Known in 0.12.0" lists: #1805, #1800 and #1787.

- **Warn when no request reaches the server container (#1805).** A run with `--server-container` in which no browser request to `serverHosts` was routed to the container prints a warning. A `tag` rule with `side: server` then says that no request reached the container, and no longer names a config that serves the published version as the likely cause.
- **Point drift lines at a blocked vendor host (#1800).** In text output, a `removed` drift line whose vendor has a `vendorHostBlocked` flag in the same run ends with `(vendor host blocked)`. JSON does not change.
- **Docker permission errors get their own message (#1787).** A Docker that refuses access no longer gets the "start Docker" message.

The plan was written from `main` at `4b4f0d3` ("Release prep for 0.12.0-rc.3 (#1804)"). The entries start from `main` after #1806, the release prep for 0.12.0 (R120 of `docs/plan-0.12.0.md`), has merged and CI has published 0.12.0.

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.12.1` under `latest`, with no release candidate, as for 0.11.1 to 0.11.3.

## Goals this release serves

From `docs/goals.md`:

- **Report which tag manager tags fired or failed, per event, without a signed-in person.** S121 makes the message of a `side: server` tag rule with no report name the cause the record shows: no request reached the container.
- **Compare two runs, or a run against a saved baseline, per vendor and per event.** B121 joins a drift line to the flag that may explain it.
- **Make it easy to change a GTM config reliably. Every change gets trusted signals that tracking still works as intended.** S121 removes a wrong hint after a site moves its server container to a new host.
- **A new user starts with one simple setup prompt to their agent.** D121 gives the right fix when Docker refuses access during the server container setup.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** No entry adds or removes a JSON field. B121 is text only. S121 changes one result message, which is free text.
- **Keep the core platform-neutral.** All three entries are platform-neutral.

Non-goals this release comes close to:

- **Explaining why a tag did not fire.** S121 does not explain a trigger. It states a fact from the record: no browser request to `serverHosts` was routed to the container, so the container had nothing to run on.
- **Output tuned for people first.** B121 changes text only. `run --json` and `suite.json` keep `baseline.changes` as they are.

No entry widens the product or touches a non-goal.

## Triage

Each claim about the code was checked against `main` at `4b4f0d3`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1805 no request reaches the server container | 0.12.1 | S121 | A wrong cause in a message, found in the rc.3 field test. Small: one count, one warning and one message. |
| #1800 drift lines could point at a `vendorHostBlocked` flag | 0.12.1 | B121 | Seen again in the rc.3 field test. Text only, no JSON change. |
| #1787 Docker permission errors get the "start Docker" message | 0.12.1 | D121 | Wrong advice on a setup path. One message and two error cases in one file. |
| #1785 a way to pass a Chromium flag | not built | none | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |
| #1442 the dataLayer tally and page code that sabotages itself | not built | none | A known limit, not a bug with a fix. Not patch scope. |
| #935 value classes in dataLayer shapes | not built | none | A new feature that changes the shapes. Not patch scope. |
| #938 link a dataLayer push to its tag reports and hits | not built | none | A new feature. Not patch scope. |
| #939 compare dataLayer values of non-identity keys | not built | none | A new feature. Not patch scope. |
| #362 an MCP server | not built | none | Excluded by the CLI-only rule of `AGENTS.md` and the non-goals. |
| #1499 pipeline ledger | not a release item | none | The pipeline's own run log, not product work. |

### Code facts

Checked against `main` at `4b4f0d3`.

- **`serverContainer.calls` counts the wrong thing for #1805.** `serverContainerOf` in `packages/cli/src/summary.ts` (line 121) sets `calls` to the hits that `isServerHit` marks, the vendor calls the container sent on. It does not count browser requests that reached the container. `ServerContainerRecord.requests` in `packages/core/src/records.ts` (line 60) also counts the container's own calls: `recordServerContainer` in `packages/recorder/src/recorder.ts` (line 871) sets it to the requests with `captured: 'serverContainer'`. A container that got requests and sent nothing on also has `calls: 0`, and for that run the published-version cause can be right. So 0 calls is not the signal. The signal is the number of browser requests that `isServerContainerRequest` in `packages/core/src/server-hosts.ts` matches.
- **Routing.** `handleRoute` in `recorder.ts` (line 747) sends a request to the local container when `isServerContainerRequest(record, serverHosts)` holds: a request to a `serverHosts` host that is not a library load and not a script, stylesheet, font or document load. Such a browser request has no `captured` field.
- **The count that exists.** `serverContainerRejected` in `packages/expect/src/server-container-rejected.ts` counts browser requests with the same test, but leaves out `passed`, `unload` and `redirect` requests, for its rate. With none it passes with `No requests to the server container to check.` It returns no count.
- **The message.** `evaluateTagRule` in `packages/expect/src/tags.ts` (lines 77 to 90) returns, for a `side: server` rule with no server report and `input.serverContainerRan` true, `cannot evaluate: the server container ran and sent no tag report from <from> on the server side. The likely cause is a config that serves the published version, not the workspace preview.`, with `note: 'noServerTagReports'`. `evaluate` in `packages/expect/src/evaluate.ts` sets `containerRan` (line 129: `Run.serverContainer` or `Run.testServerContainer`, and no `serverContainer.error`), puts it in the context (line 154), turns it off when `serverContainerRejected` fails (line 175), and passes it to `evaluateTagRule` in the `tag` branch (line 372). `scenario.options.serverHosts` is in reach there (line 173).
- **The note text.** `NOTE_TEXT.noServerTagReports` in `packages/cli/src/report/model.ts` (line 116) is fixed per note. It names both fixes: install the server reporter and run with `--server-container`, and use a config from the workspace preview environment.
- **Where run and suite warn.** `resolveNetwork` in `packages/cli/src/run.ts` (line 129) prints `Warning: server mode. ...` before the run. `executeRun` (line 292) passes the recorder a `warn` callback (line 354) and returns `RunOutcome` (`code`, `path`, `summary`, `error`, line 119). `runCommand` prints the summary to stdout (line 520). The cell loop of `suiteCommand` in `packages/cli/src/suite.ts` prints `Warning: <cell>: <detail>` on stderr for each `vendorHostBlocked` flag of `outcome.summary` (lines 567 to 569), in text and `--json` mode.
- **The stand-in container.** With `TAGREEVE_TEST_SERVER_CONTAINER_CMD`, `--server-container` runs the fixture's stand-in, and the record has `Run.serverContainer` and `Run.testServerContainer` (`e2e/server-container.e2e.test.ts`, line 87). `resolveStandInCommand` in `packages/recorder/src/server-container/runner.ts` (line 102) needs, at line 119, every `serverHosts` host to be loopback: `localhost`, `127.0.0.1` or `::1`. `e2e/server-tag-reports.e2e.test.ts` sets up the env (stand-in, upstream, fixture config, test GTM origin), and its scenario `server-tag-reports-off.yml` sends one POST to `window.__PW_FIXTURE.sgtmUrl` with `serverHosts: [127.0.0.1]`.
- **First-party hosts are already listed.** `buildFlags` in `packages/recorder/src/flags.ts` flags a data-carrying request that no decoder matches as `firstPartySubdomain` on a first-party subdomain (line 90) and as `unknownDestination` on another host. The text summary groups both by host. A decoded request shows as a hit.
- **The `vendorHostBlocked` detail.** `vendorHostBlockedFlags` in `flags.ts` (line 136) writes `<host> (<vendor keys joined by ", ">): <counts>. A DNS or ad-block filter on this machine may block it.` The vendor keys come from `vendorsOfHost` in `packages/decoders/src/vendor-hosts.ts`, and a tracker list vendor matches `^[a-z0-9][a-z0-9-]*$`. `buildSummary` keeps the detail as it is, because `PROSE_KINDS` in `summary.ts` (line 234) holds `vendorHostBlocked`. `Summary.flags` is `{ kind, detail }[]`, with no vendor field.
- **The change lines.** `describeDiff` in `packages/cli/src/baseline.ts` (line 134) writes `removed <vendor> <event> [epoch ...]: <tuple>` for a whole key, `removed tuple <vendor> ...` for one tuple, and `added ...` and `count ...` lines. The vendor is `hit.vendor` (`groupHits` in `packages/expect/src/diff.ts`). `compareBaseline` (line 179) puts the lines in `BaselineSummary.changes`, which `run --json` prints and `suite.json` keeps as `baseline.changes`.
- **Where change lines print.** `formatSummary` in `summary.ts` prints each of `b.changes` (line 393). `formatSuiteTable` in `suite.ts` (line 205) prints up to `MAX_CHANGE_LINES` (20) of `cell.baseline.changes` under each drifted cell in the "Baseline drift" block (lines 229 to 238). It reads only the manifest, which holds no flags, and the cell loop is the only place that has a cell's flags. The suite HTML report lists every change line (`packages/cli/src/report/suite.ts`, line 443).
- **Docker.** `runDocker` in `packages/recorder/src/server-container/image.ts` (line 99) sets `missing` only when the spawn error code is `ENOENT`. Any other spawn error, such as `EACCES` for a `docker` file that is not executable, becomes `code: 1, missing: false`. `checkDockerPresent` (line 130) returns `{ ok, missing, serverVersion }`. `dockerUnavailableMessage` (line 125) returns `DOCKER_NEEDED_MESSAGE` when `missing`, else `DOCKER_NOT_RUNNING_MESSAGE` (line 115): `Docker is installed, but its engine does not answer. Start Docker and try again.` `buildImage` (line 162, the check at line 166) and `checkServerContainerHost` in `runner.ts` (line 272, the check at lines 274 and 275) use it, both with the error class `dockerMissing`. Neither prints Docker's stderr. `image.test.ts` (line 82) and `runner.test.ts` (line 216) make a fake `docker` with an inline shell script.
- **Docs.** `docs/cli.md` describes the container-ran message in the `Rules on tags` bullet (line 287), the Docker messages in the `tagreeve server-container build` section (line 509), and `vendorHostBlocked` in the "Blocked vendor hosts:" paragraph (line 66). The run baseline paragraph (line 372), the suite `--baseline` row (line 395) and the suite `baseline` field paragraph (line 456) say the suite change lines are the lines `run --baseline` prints. `docs/guide/server-container.md` step 1 names the two Docker messages. `docs/guide/tag-reports.md` (line 129) names the container-ran message.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #1805, #1800 and #1787. No other issue is built. See Triage.
2. **Patch rules.** No new command, option, check, note value, flag kind, JSON field or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. No entry changes a verdict, drift or an exit code.
3. **S121, the signal.** The count of browser requests that `isServerContainerRequest` matches for the run's `serverHosts`, with no `captured` field and an outcome other than `passed`. One new function, `serverHostRequestCount(requests, serverHosts)`, in `server-container-rejected.ts`, gives it to both the warning and the message. A `passed` request never reached the container, because a service worker took it, so it is left out, as `serverContainerRejected` leaves it out. A run where a service worker took every request to a `serverHosts` host therefore gets the warning. Every other outcome counts, so a request the container failed to answer still counts as one that was routed to it. `unload` and `redirect` requests count too: they reached the container, and only the rejected rate leaves them out. `serverContainer.calls` is not used (see Code facts).
4. **S121, the warning.** When the run had a server container (`Run.serverContainer`, the stand-in included) with no `error`, and the count is 0, the run gets one warning: `No request reached the server container. No request to serverHosts (<hosts>) was routed to it. Check that the site still sends to that host.` With two or more hosts the end reads `to those hosts`. When `Run.consentCell` is `reject`, a suite `--consent` cell, the warning ends with one more sentence: `A reject cell may send nothing by design.` `<hosts>` are the `serverHosts` patterns joined by `, `, as the server mode warning already prints them. It holds no URL, path or config. `executeRun` returns it in a new optional field of `RunOutcome`, `serverContainerWarning`. `RunOutcome` is internal, not JSON. `run` prints `Warning: <text>` on stderr, and the suite prints `Warning: <cell>: <text>`, next to its `vendorHostBlocked` lines, in text and `--json` mode. A run whose container failed gets no such warning: its error already says why.
5. **S121, the message.** `TagRuleInput` gains `serverContainerIdle?: boolean`, set in `evaluate` when `containerRan` holds and the count is 0. A `side: server` rule with no server report and `serverContainerIdle` gets `cannot evaluate: no request reached the server container, so there is no tag report from <from> on the server side. Check that options.serverHosts names the host the site sends to.` This is checked before `serverContainerRan`. `TagRuleInput` also gains `rejectCell?: boolean`, set from `Run.consentCell === 'reject'`, and then the message ends with the same `A reject cell may send nothing by design.` A `--consent` suite drops the rules of every cell but the scenario's own consent state (`withConsent` in `packages/expect/src/consent-matrix.ts`), so the rule sees a reject cell only when the scenario's own state is reject. The note stays `noServerTagReports`, and `NOTE_TEXT.noServerTagReports` does not change: it lists both fixes and names no cause.
6. **S121, naming the new host stays out.** The issue's further step, naming the first-party hosts that got collection-like requests, is not built. It needs a new rule for "collection-like" on unknown first-party paths, which `isServerContainerRequest` avoids on purpose, and a wrong guess would send the reader to the wrong host. The run already shows the host: as hits when a decoder matched its requests, as `firstPartySubdomain` on a first-party subdomain, or as `unknownDestination`. The docs say where to look. It is small text, but not safe.
7. **B121, the mark.** In `run --baseline` text and in the suite "Baseline drift" block, a whole-key `removed <vendor> ...` line whose vendor is named in a `vendorHostBlocked` flag of the same run ends with ` (vendor host blocked)`. A `removed tuple`, `added` or `count` line gets no mark: the key still has hits of that vendor, so the block did not stop them all. The vendors come from the flag detail, read by one function, `blockedVendorsOf(flags)`, and the line's vendor by `markBlockedRemovals(changes, vendors)`, both in `packages/cli/src/diff.ts` next to `foldRunPathWarnings`. A detail or line that does not parse gets no mark.
8. **B121, JSON stays as is.** `run --json` `baseline.changes`, `suite.json` and the suite `--json` manifest `baseline.changes` hold the lines unmarked. `formatSummary` and `formatSuiteTable` mark a copy and never change the summary or the manifest. The HTML report does not change. The docs stop saying the suite text lines are exactly the `run --baseline` lines and say that the text adds the mark.
9. **D121, one new message.** `checkDockerPresent` reports `denied: true` when `docker version` fails to start with `EACCES`, or exits non-zero with a stderr that matches `/permission denied|access is denied/i`. Then `dockerUnavailableMessage` returns `DOCKER_NO_ACCESS_MESSAGE`: `Docker is installed, but it refused access. Check that this user may run the docker command and use the Docker socket, then try again.` The stderr is matched and dropped: it is never stored, printed or put in a message. The error class stays `dockerMissing`. Every other failure keeps its message.
10. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and R121 writes the section.
11. **Closing keywords.** S121 closes #1805, B121 closes #1800 and D121 closes #1787, each on its own line. The plan PR has no closing keyword.
12. **Release.** `0.12.1` under `latest`, with no release candidate. This plan PR points the current-plan line of `AGENTS.md` here.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: S121, D121"] --> W2["Wave 2: B121"]
  W2 --> R["R121: release prep for 0.12.1"]
```

Two waves, then the release prep.

- **Wave 1 holds S121 and D121.** They share `docs/cli.md` and `docs/guide/server-container.md` in different parts: S121 edits the `--server-container` row, the `Rules on tags` note bullet and the "Read the results" section of the guide; D121 edits the `tagreeve server-container build` section and step 1 of the guide. No code file is shared.
- **B121 is in wave 2.** It and S121 both add lines after `deps.run` in the cell loop of `suiteCommand`, next to the `vendorHostBlocked` warning. That is the same part of `suite.ts`, so they are in different waves.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.12.1:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool, its server hosting provider or its text. Tests use fixture terms only, such as `shop.example`. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Patch rules.** No new command, option, check, note value, flag kind, JSON field or schema version. No verdict, drift or exit code changes.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**S121 Warn when no request reaches the server container (#1805).** Round cap 3. Touches: in `packages/expect/src/server-container-rejected.ts` a new exported `serverHostRequestCount` beside `serverContainerRejected` (not that function), with cases in `server-container-rejected.test.ts`; `TagRuleInput` and the no-report branch of `evaluateTagRule` in `packages/expect/src/tags.ts` (not `summarizeTags` or the hint constants), with cases in `tags.test.ts`; in `packages/expect/src/evaluate.ts` the `Context` type (one field), the lines of `evaluate` that set `containerRan` and build the context, and the `tag` branch that builds `TagRuleInput` (not `findForeignData` or `builtInChecks`), with a new `describe` block in `evaluate.test.ts`; in `packages/cli/src/run.ts` `RunOutcome` (one optional field), a new exported `idleContainerWarning`, the success return of `executeRun` and the stderr line before the stdout write in `runCommand`, with cases in `run.test.ts`, the reject case included; in `packages/cli/src/suite.ts` one stderr line after the `vendorHostBlocked` loop in the cell loop of `suiteCommand`, with a case in `suite.test.ts`; `e2e/server-container-idle.e2e.test.ts` (new) and `e2e/scenarios/server-container-idle.yml` (new); in `docs/cli.md` the `--server-container` row of the `run` options and the `side: server` sentences of the `Rules on tags` note bullet; the "Read the results" section of `docs/guide/server-container.md`; the `noServerTagReports` sentences of `docs/guide/tag-reports.md` under "Fail a run on one tag".
Closes #1805
- Follows Decisions 3 to 6.
- `serverHostRequestCount(requests, serverHosts)` counts the requests with no `captured` field and an outcome other than `passed` that `isServerContainerRequest` matches.
- `evaluate` sets `serverContainerIdle` when `containerRan` holds and the count is 0, and `rejectCell` from `Run.consentCell`. `evaluateTagRule` gives the idle message for a `side: server` rule with no report, before the container-ran message, with the reject sentence when `rejectCell` holds.
- `idleContainerWarning(records, serverHosts)` returns the warning text when `records.run.serverContainer` is set with no `error` and the count is 0, with the reject sentence when `records.run.consentCell` is `reject`, and undefined otherwise. `executeRun` puts it in `RunOutcome.serverContainerWarning`.
- `run` prints `Warning: <text>` on stderr. The suite prints `Warning: <cell>: <text>` on stderr. Both do so in text and `--json` mode.
- The new scenario starts at `/container/tags`, sends one POST to `window.__PW_FIXTURE.sgtmUrl` as `server-tag-reports-off.yml` does, and has `serverHosts` set to a loopback host the page never sends to, such as `::1`. This is the issue's repro in fixture terms: the site sends to a host that `serverHosts` does not list. It has a `side: server` tag rule.
- The docs say when the warning prints, that a `passed` request does not count, what the message says, what a reject cell adds, and where a run shows the host the site sends to now: hits, `firstPartySubdomain` or `unknownDestination`.
Invariants: No JSON field, note value or flag kind is added. `serverContainer.calls`, `Run.serverContainer` and the `serverContainerRejected` result are unchanged. A run with a browser request routed to the container prints no new warning and keeps every message as on `main`. A run without `--server-container`, or whose container failed, prints no new warning. The warning holds only the `serverHosts` patterns: no URL, path, query or config.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| S121-1 | behaviour | `evaluateTagRule` for a `side: server` rule with no server report and `serverContainerIdle: true` returns `pass: false`, `note: 'noServerTagReports'` and a message that starts `cannot evaluate: no request reached the server container` and holds no `published version` and no reject sentence. With `rejectCell: true` too, the message ends `A reject cell may send nothing by design.` With `serverContainerIdle` absent and `serverContainerRan: true` the message equals the one on `main`. | `pnpm exec vitest run --project unit packages/expect/src/tags.test.ts`. The idle case fails on `main`. |
| S121-2 | behaviour | `evaluate` on records with `Run.serverContainer` and no request to a `serverHosts` host gives the idle message. The same records with one browser `fetch` to a `serverHosts` host, answered 200, give the container-ran message. A `side: web` rule keeps `noTagReports`. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. The first case fails on `main`. |
| S121-3 | behaviour | `serverHostRequestCount` counts a `fetch` and a `ping` to a `serverHosts` host, a `failed` one included, and not a `passed` one, a `script` load from it, a request to another host or a request with `captured: 'serverContainer'`. | `pnpm exec vitest run --project unit packages/expect/src/server-container-rejected.test.ts`. |
| S121-4 | error path | `idleContainerWarning` returns `No request reached the server container. No request to serverHosts (old.shop.example) was routed to it. Check that the site still sends to that host.` for one host and 0 requests, ends `to those hosts.` for two, and returns undefined with 1 request, with `serverContainer.error` set and with no `serverContainer`. | `pnpm exec vitest run --project unit packages/cli/src/run.test.ts`. The case fails on `main`. |
| S121-5 | behaviour | With `consentCell: 'reject'` on the run record, `idleContainerWarning` ends `A reject cell may send nothing by design.`, and with `accept` or no `consentCell` it does not. A suite cell whose `RunOutcome` has `serverContainerWarning` prints `Warning: <cell>: <text>` on stderr in text and `--json` mode, and the stdout manifest equals the one without it. | `pnpm exec vitest run --project unit packages/cli/src/run.test.ts packages/cli/src/suite.test.ts`. The reject case fails on `main`. |
| S121-6 | behaviour | With the stand-in env of `server-tag-reports.e2e.test.ts`, `run` of `server-container-idle.yml` with `--server-container` exits 1, because its `side: server` must rule fails, as on `main`. It has `serverContainer.calls: 0`, prints `Warning: No request reached the server container. No request to serverHosts (::1) was routed to it.` on stderr in text and `--json` mode, and its `side: server` rule has `note: noServerTagReports` and the idle message. The test first checks that the record has a browser request to `sgtmUrl` and none to a `serverHosts` host. `server-tag-reports-off.yml` in the same env prints no such warning and keeps the container-ran message. | `e2e/server-container-idle.e2e.test.ts`. It fails on `main`. |
| S121-7 | privacy | The stderr and stdout of S121-6 hold no form of the fixture config or `gtmAuth`, and the warning line holds no `http`, `/` or `?`. | The same file, with the config forms of `server-tag-reports.e2e.test.ts`. |

Acceptance: S121-1 and S121-6 pass and fail on `main`.
QA: with the stand-in env of `e2e/server-tag-reports.e2e.test.ts`, run `server-container-idle.yml` on the fixture site with `--server-container`, in text and `--json`, then `server-tag-reports-off.yml`, then a one-cell suite of the idle scenario with `--json`. Check the stderr warning and the rule message of each against `docs/cli.md`, and check that the record shows where the page sent its request.

**D121 Docker permission errors get their own message (#1787).** Round cap 2. Touches: in `packages/recorder/src/server-container/image.ts` `DockerResult` and `runDocker` (keep the spawn error code), `DockerCheck`, `checkDockerPresent`, `dockerUnavailableMessage` and a new constant `DOCKER_NO_ACCESS_MESSAGE` next to `DOCKER_NOT_RUNNING_MESSAGE` (not `buildImage` or the build constants), with cases in `image.test.ts`; a case in `packages/recorder/src/server-container/runner.test.ts` next to `classifies a docker whose version command fails as not running`; `fake-docker.test-helper.ts` only if an inline script cannot do it; the Docker sentences of the `tagreeve server-container build` section of `docs/cli.md`; step 1 of "Set up" in `docs/guide/server-container.md`.
Closes #1787
- Follows Decision 9.
- `runDocker` keeps the spawn error code in a new optional field of `DockerResult`, and `missing` stays `ENOENT` only.
- `checkDockerPresent` sets `denied` for a spawn `EACCES`, or a non-zero exit whose stderr matches `/permission denied|access is denied/i`. The stderr is not kept in `DockerCheck`.
- `dockerUnavailableMessage` returns `DOCKER_NEEDED_MESSAGE` when missing, `DOCKER_NO_ACCESS_MESSAGE` when denied, else `DOCKER_NOT_RUNNING_MESSAGE`. `buildImage` and `checkServerContainerHost` need no change.
- The docs list the three messages, and say the access message covers a `docker` command that cannot run and a Docker socket that refuses the user.
Invariants: The error class stays `dockerMissing`, so the record does not change. Docker's stderr never appears in a message, a record, stdout or stderr. A missing `docker` and an engine that does not answer keep their messages.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| D121-1 | behaviour | With a fake `docker` that prints `permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock` on stderr and exits 1, `buildImage` on arm64 returns `{ status: 'dockerMissing', message: DOCKER_NO_ACCESS_MESSAGE }`, the message holds no `docker.sock` and no `permission denied`, and no build runs. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/image.test.ts`. It fails on `main`. |
| D121-2 | error path | With a `docker` file of mode `0644` as the only `docker` on `PATH`, `runDocker(['version'])` reports the spawn code `EACCES` (checked first), and `buildImage` returns the access message. | The same file. It fails on `main`. |
| D121-3 | behaviour | `checkServerContainerHost` with the fake of D121-1 throws `ServerContainerError` with `errorClass: 'dockerMissing'` and the access message, holding no `docker.sock`. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/runner.test.ts`. It fails on `main`. |
| D121-4 | regression | A fake that prints `Cannot connect to the Docker daemon` and exits 1 still gives `DOCKER_NOT_RUNNING_MESSAGE`, and an empty `PATH` still gives `DOCKER_NEEDED_MESSAGE`, in both test files. | Both files. The existing cases pass unchanged. |

Acceptance: D121-1, D121-2 and D121-3 pass and fail on `main`, and D121-4 passes. No e2e: no test may need Docker, and the fixture site has no Docker path. The unit tests run the real `runDocker` with fake commands.
QA: put a fake `docker` first on `PATH` that prints a permission-denied line on stderr and exits 1, give a fixture config file of mode 0600, and run `tagreeve run` of a fixture server scenario with `--network server --server-container --server-container-config <file>`. Then try a `docker` file that is not executable, then a fake that prints `Cannot connect to the Docker daemon`, and, on arm64, `tagreeve server-container build` with each. Check each message against `docs/cli.md`, and that no text of the fake's stderr is printed.

### Wave 2

**B121 Point drift lines at a blocked vendor host (#1800).** Round cap 3. Touches: in `packages/cli/src/diff.ts` new exported `blockedVendorsOf` and `markBlockedRemovals` next to `foldRunPathWarnings`, with cases in `diff.test.ts`; the `b.changes` loop of `formatSummary` in `packages/cli/src/summary.ts` (not the `Baseline:` line, the warnings loop or the `Result` count), with cases in `summary.test.ts`; in `packages/cli/src/suite.ts` a new optional parameter of `formatSuiteTable` and the change-line map of its "Baseline drift" block, the lines after `deps.run` in the cell loop of `suiteCommand` that collect each cell's blocked vendors, and the `formatSuiteTable` call at the end of `suiteCommand`, with cases in `suite.test.ts`; a new fixture page `fixtures/site/public/vendor-blocked-hit.html`, its route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md` (each appended at the end); `e2e/scenarios/baseline-blocked-mark.yml` (new); `e2e/baseline-blocked-mark.e2e.test.ts` (new); in `docs/cli.md` one sentence at the end of the "Blocked vendor hosts:" paragraph, the change-line sentences of the run baseline paragraph, the change-line sentences of the suite `--baseline` row and of the suite `baseline` field paragraph.
Closes #1800
- Follows Decisions 7 and 8.
- `blockedVendorsOf(flags)` reads the vendor keys of each `vendorHostBlocked` detail, `<host> (<keys>): ...`, and ignores other kinds and a detail that does not parse.
- `markBlockedRemovals(changes, vendors)` returns a copy in which each `removed <vendor> ...` line, not `removed tuple`, whose vendor is in the set ends with ` (vendor host blocked)`.
- `formatSummary` prints the marked copy of `b.changes`, using `summary.flags`.
- The cell loop keeps a map from the done cell object (the `SuiteCell` it pushes to `cells`, which the manifest holds) to its blocked vendors, from `outcome.summary.flags`, as `notCompared` is keyed. `formatSuiteTable` gets it as a new optional parameter and marks the lines it shows under "Baseline drift". The `and <n> more` count does not change.
- The new page loads a script from `http://blocked.localhost:<port>/lib.js`. When the script loads, it sends one collection request to the same host, which the tracker list entry of the test turns into a hit. The e2e test starts its own HTTP server on a loopback port and serves `lib.js` from it for the baseline run, then closes that same server and port for the compared run, so the load fails with `net::ERR_CONNECTION_REFUSED`. `e2e/vendor-host-blocked.e2e.test.ts` only closes a port and never serves the script, so the new test adds the serving part. The `?port=` query is part of the page URL. The test keeps the port the same in both runs and saves the baseline without `--by-page`, so the page does not split the keys.
- The docs say which lines get the mark, that it is in text output only, and that `baseline.changes` in `--json` and `suite.json` stays unmarked.
Invariants: `BaselineSummary`, `run --json`, `suite.json`, the suite `--json` manifest and the HTML report are unchanged. Drift, the counts, the `Result` line and exit codes are unchanged. A run with no `vendorHostBlocked` flag prints the same text as on `main`. The mark holds no host.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| B121-1 | behaviour | `markBlockedRemovals` with the vendor set `{fixture-vendor}` marks a `removed fixture-vendor ...` line and leaves a `removed tuple fixture-vendor ...` line, an `added fixture-vendor ...` line, a `count fixture-vendor ...` line and a `removed ga4 ...` line as they are. The lines are made by `describeDiff`, so a change of the line format fails the test. | `pnpm exec vitest run --project unit packages/cli/src/diff.test.ts`. |
| B121-2 | behaviour | `blockedVendorsOf` gives `{fixture-vendor}` for a detail made by recorder's `buildFlags` with one failed request to a tracker list host, and `{ga4, google-ads}` for a `www.googletagmanager.com` detail. It gives an empty set for other flag kinds. | The same file. |
| B121-3 | error path | `blockedVendorsOf` gives an empty set for a `vendorHostBlocked` detail with no `(`, and for one with `()`. `markBlockedRemovals` leaves a line that does not start with `removed `, or has no vendor after it, as it is. Each input is checked first not to parse. | The same file. |
| B121-4 | behaviour | `formatSummary` with a `vendorHostBlocked` flag for `fixture-vendor` and a removed `fixture-vendor` key prints that line with ` (vendor host blocked)`, and `summary.baseline.changes` equals the input after the call. Without the flag the text equals the one on `main`. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts`. The first case fails on `main`. |
| B121-5 | behaviour | A suite cell whose outcome has the flag and a drifted baseline prints the marked line under "Baseline drift" in text mode. In `--json` mode stdout holds the unmarked line, and `suite.json` equals the `--json` manifest. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts`. The text case fails on `main`. |
| B121-6 | behaviour | A baseline saved from a run of the new scenario with the script served, then a run with the port closed and the same tracker list, against it: the text holds `vendorHostBlocked: blocked.localhost` and a `removed fixture-vendor` line that ends `(vendor host blocked)`. `--json` holds the same line in `baseline.changes` without the mark. The test first checks that the baseline has a `fixture-vendor` key and that the second record has a failed request to `blocked.localhost`. | `e2e/baseline-blocked-mark.e2e.test.ts`. It fails on `main`. |

Acceptance: B121-4 and B121-6 pass and fail on `main`.
QA: on the fixture site, serve the script of the new page on a loopback port, save a baseline without `--by-page` from the new scenario with the test's tracker list, close that same port, and run the scenario with the same `port` against the baseline in text and `--json`. Then run a one-cell `suite --baseline` in text and `--json`. Check where the mark shows and where it does not against `docs/cli.md`.

## Release

**R121 Release prep for 0.12.1.** Round cap 2. Written as its own entry after S121, D121 and B121 have merged. It runs `scripts/bump-version.sh 0.12.1`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.12.1` section of `CHANGELOG.md` from the PR lines, as the 0.11.3 section does:

- An opening paragraph: `npm i -g tagreeve` installs this release; a patch release after 0.12.0 with three fixes from the 0.12.0 release candidate field tests; no new command, option, check, flag kind or record field; the record stays at schema version 5 and `suite.json` at `suiteSchemaVersion: 3`; a 0.12.0 record reads as before.
- **Fixes in 0.12.1**, one item per issue, each naming its issue and PR.
- **Upgrading from 0.12.0**, with every upgrade note under Flagged concerns, and the server image note: on arm64, run `tagreeve server-container build` after `npm i -g tagreeve`.
- **Known in 0.12.1**: the items under "Known in 0.12.0" that still hold. The items for #1787, #1800 and #1805 are fixed and leave the list. The other items, which name #1760 and #1785, stay as they are.

It updates the README status and adds an "In 0.12.1" block. It writes `docs/design.md`: the revision line (the next revision after the one #1806 sets), §15 item 12 (the version, and the three fixes in one sentence), a "0.12.1" bullet in §15.12, one sentence on the drift-line mark in the `vendorHostBlocked` flag paragraph, and the access message in the "Messages (0.12.0-rc.2)" bullet of §15.12. It adds a `describe('0.12.1')` block to `scripts/changelog-markers.test.ts`, as the 0.11.3 block does: the section is above `0.12.0` with the final install line and no `@next`, and says `schema version 5`; Fixes names #1787, #1800 and #1805; Upgrading has the warning text, `(vendor host blocked)` and `tagreeve server-container build`; Known says `except #1787, #1800 and #1805` and names #1760 and #1785; the marker check passes; the package version is at least 0.12.1. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so the maintainer merges it, and CI publishes it under `latest`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.12.1` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass.

## After the PRs

After CI publishes 0.12.1, run `node scripts/check-npm-dist-tag.ts 0.12.1` and the install check in `AGENTS.md`: `npm i -g tagreeve`, then `npm i -g --install-links github:alfhen/tagreeve#v0.12.1` and `tagreeve --version`.

There is no release candidate and no field test before the release. The next supervised field test checks, on a real store:

- **S121.** A `--server-container` run with a `serverHosts` host the store no longer sends to prints the warning, and its `side: server` rule says no request reached the container.
- **B121.** With a vendor host blocked on the test machine, the drift line of that vendor ends with `(vendor host blocked)` in `run` and in the suite "Baseline drift" block.

## Flagged concerns

Upgrade notes (the release notes list these):

- **A new stderr warning.** A `--server-container` run in which no browser request to `serverHosts` was routed to the container prints `Warning: No request reached the server container. ...`, and a suite prints it per cell, with `A reject cell may send nothing by design.` for a reject cell. A script that treats any stderr output as a failure sees a new line. The exit code and stdout do not change.
- **A changed rule message.** A `side: server` tag rule with no server report, on a run in which no request reached the container, says so instead of naming the published-version config. The note stays `noServerTagReports`. A script that matches the message changes.
- **A mark on drift lines in text.** A `removed` line whose vendor host was blocked ends with ` (vendor host blocked)` in `run --baseline` text and in the suite "Baseline drift" block. `--json`, `suite.json` and the HTML report keep the line as it was, so text lines and `baseline.changes` can differ by the mark.
- **A new Docker message.** When Docker refuses access, `run --server-container` and `server-container build` say `Docker is installed, but it refused access. ...` instead of asking you to start Docker. The error class stays `dockerMissing`.

Risks and decisions the maintainer should look at:

- **S121 warns on a scenario that sends nothing to the container by design,** for example a site that sends nothing before consent. The warning is a hint and changes no result. A suite `reject` cell is known from `Run.consentCell`, so its warning and rule message say a reject cell may send nothing by design. The warning is not left out for that cell, because a reject cell can still be meant to send cookieless hits. A plain `run` of a scenario that rejects has no `consentCell`, so it gets the plain warning.
- **S121's signal is on stderr and in a message, not in `--json` fields.** An agent that reads only stdout sees `serverContainer.calls: 0` and the rule message. A field such as `serverContainer.browserRequests` would be a JSON addition, left for a minor release.
- **S121 keeps `NOTE_TEXT.noServerTagReports`.** The `note:` line still lists the preview config as one of the fixes, above the message that names the real cause. Changing the fixed note text was weighed and refused: it is shared by every `side: server` result.
- **B121 reads text.** It parses the `vendorHostBlocked` detail and the change lines. A later change of either format would drop the mark without an error. B121-1 and B121-2 build their input with the real formatters, so such a change fails a test.
- **B121 marks every removed key of a vendor when one of its hosts was blocked.** A blocked `www.googletagmanager.com` marks `ga4` and `google-ads` lines. The mark says the host was blocked, not that the block caused the removal.
- **D121 matches Docker's stderr.** A Docker version that words the error another way falls back to the "start Docker" message, as on `main`.

## Out of scope

| Item | Why it waits |
| --- | --- |
| Naming the first-party hosts that got collection-like requests (#1805, the further step) | Needs a new guess about unknown first-party paths, and a wrong guess misleads. The run already shows the host. See Decision 6. |
| A JSON field for the idle container or the blocked mark | A JSON addition. Not patch scope. |
| The mark in the HTML report | #1800 asks for text output only. |
| A mark on `removed tuple`, `added` or `count` lines | The key still has hits of that vendor, so the block did not stop them all. |
| #1785 a way to pass a Chromium flag | Changes the browser flag rule of `AGENTS.md`. Needs the maintainer's decision. |
| #1760 more Microsoft UET paths | No Microsoft doc names them. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939 | A known limit and three new features. Not patch scope. |
| #362 an MCP server | `AGENTS.md`: CLI only. A non-goal. |
