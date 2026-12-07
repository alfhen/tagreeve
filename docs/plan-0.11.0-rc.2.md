# Plan for 0.11.0-rc.2

0.11.0-rc.2 fixes what the 0.11.0-rc.1 field test found. The field test ran on a real store and a real server container. It found no regression against 0.10.3, and all four open checks of the server tag reporter passed. It found eleven rough edges. Seven are fixed here, three wait, and one is docs only. It also adds a decoder for Meta's Conversions API Gateway on AWS hosts.

0.11.0-rc.2 starts from `main` at `c4a1c65` ("Release prep for 0.11.0-rc.1 (#1733)"). 0.11.0-rc.1 is published under `next`. `docs/plan-0.11.0.md` stays the plan for 0.11.0: R110 there is the final release entry, and it runs after this plan.

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.11.0-rc.2`.

## Goals this release serves

From `docs/goals.md`:

- **Record what a site sends to each tracking vendor, for a scripted visitor, at each consent state.** M112 decodes requests to Meta's gateway as their own vendor, `meta-gateway`, so the consent matrix and the rules see them. S112 stops the server reporter from counting itself.
- **Express expected behaviour as data, and report pass or fail with evidence.** S112 makes a `tag` rule on any server tag fail when no other server tag ran. B112 stops a failed suite cell from also reporting drift.
- **Report which tag manager tags fired or failed, and test an unpublished GTM workspace before publishing it.** W112 tells a user on a `--server-container` run that the likely mistake is a live config in place of the workspace preview config, not a missing flag.
- **Be safe by default.** L112 names the host and field of a `possibleRealData` finding, never the value.

Non-goals this release comes close to:

- **Changing GTM containers.** S112 changes the template file and its setup text. Tagreeve still never installs or publishes it and never calls the GTM API.
- **A hosted service.** M112 decodes a request the browser already sends. Like every known collection endpoint, `stub` mode now answers it locally (design §5.3). Tagreeve calls nothing new.

No entry widens the product or touches a non-goal.

## Triage

The field test report was read on 2026-12-07. It is not in the repo: it names a real store. The issues below restate each finding with fixture terms only. Each claim about the code was checked against `main` at `c4a1c65`.

| Rough edge | Issue | Call | Entry | Why |
| --- | --- | --- | --- | --- |
| 1. `suite --baseline` reports drift for a cell whose run failed | #1734 | rc.2 | B112 | A wrong verdict. `run --baseline` already skips it, so the fix is small. |
| 2. `suite --baseline` prints counts, not keys | #1735 | later | none | A new output field and HTML change. Useful, but not a wrong result. `run --baseline` gives the keys today. |
| 3. dataLayer path warnings flood the suite output | #1736 | later | none | Needs an output design (grouping, a flag). Not a wrong result. |
| 4. A store's rate limit fails later suite cells | #1737 | later, docs now | D112 | A pause or retry option is a new interface. The docs say how to space runs now. |
| 5a. The `withdraw` cell waits 1 s after accept | #1738 | later, docs now | D112 | A gap option or a mark on hits is a design choice. The docs say what the 1 s means now. |
| 5b. Meta gateway requests on AWS hosts are not decoded | #1739 | rc.2 | M112 | Asked for by the maintainer. Hits are missing from the matrix, and `stub` mode lets them reach Meta. |
| 6. The server mode warning ignores `--server-container` | #1740 | rc.2 | W112 | A wrong text on a new 0.11 path. |
| 7. `noServerTagReports` asks for a flag the run had | #1740 | rc.2 | W112 | A wrong hint on a new 0.11 path. Same PR as 6. |
| 8. `addToCart` timeout lists no controls | #1741 | rc.2 | L112 | One call site misses an existing helper. |
| 9. `possibleRealData` does not name the host or field | #1742 | rc.2 | L112 | Finding the request needs a script today. Names only, no values. |
| 10. The server reporter counts itself | #1743 | rc.2 | S112 | A rule on any server tag passes when no other tag ran. A wrong verdict on the 0.11 headline feature. |
| 11. No version on a `tagReport`, `gtmUniqueEventId` null on the server side | #1744 | won't fix, docs | D112 | The version is in `Run.containerVersions`, keyed by container. A server container has no dataLayer. Both are by design and need a sentence each. |
| Cosmetic: `pingwrightVersion` in the record | #1744 | won't fix, docs | D112 | Design §4 explains the old name. The record docs should too. |
| Suggested doc: non-event requests give no server report | #1744 | docs | D112 | True and unsaid. |

### Code facts

- **B112.** In `packages/cli/src/suite.ts`, the cell loop compares with the baseline whenever the cell has a record (`if (expected && outcome.path)`), even when `status` is `error`. It stores `baseline` on the cell and prints the cell under "Baseline drift". `run` returns before `applyBaseline` when the run has no summary (`packages/cli/src/run.ts`). The suite `Errors` block already lists the cell as "run did not finish (exit 2)".
- **W112, warning.** `resolveNetwork` in `packages/cli/src/run.ts` prints `Warning: server mode. Requests to <hosts> reach the network.` for every hosted `serverHosts` entry. It already takes `args.serverContainer`. With `--server-container`, `routeToContainer` in `packages/recorder/src/recorder.ts` sends the requests to those hosts to the local container when `isServerContainerRequest` (`packages/core/src/server-hosts.ts`) is true. That leaves out library loads and every request of a load resource type (`script`, `stylesheet`, `font`, `document`), which reach the network, as design §5 and `docs/cli.md` say.
- **W112, note.** `evaluateTagRule` in `packages/expect/src/tags.ts` returns one fixed message for `side: server` with no report. `TagRuleInput` has no field that says the run had a server container. `Run.serverContainer` is set only by `--server-container` (`packages/core/src/records.ts`). The caller is the `tag` branch of `packages/expect/src/evaluate.ts`, which gets only `ctx`. `evaluate` already computes `containerRan` (a server container that ran without error, or the stand-in). `NOTE_TEXT.noServerTagReports` in `packages/cli/src/report/model.ts` says to run with `--server-container`.
- **L112, addToCart.** The `addToCart` case in `packages/recorder/src/steps.ts` calls `page.locator(step.value).first().click({ timeout })` directly. `click` and `wait` go through `withControlList`, which adds the closest controls to a timeout.
- **L112, possibleRealData.** `findForeignData` in `packages/expect/src/evaluate.ts` pushes URL texts with `where: 'the URL'` and the message names only the request ID, the step and `in the URL`. `request.url` is in scope there. For a request no decoder reads, the only place is `the URL`, so naming one query parameter needs the query split into its parameters. Hit params already give named places through `guardFieldName`.
- **M112.** `packages/decoders/src/registry.ts` lists the direct decoders. `sgtm-data-client.ts` matches on the path and a JSON body, which is the pattern M112 follows. Every decoder has `isCollectionEndpoint(req)`, which gets the whole request, body included. `isStubbedCollection` (`packages/recorder/src/stub.ts`) uses it, so a decoder that claims the request makes stub mode answer it locally. Today the gateway host is unknown, so in `stub` mode the POST reaches the real gateway. A decoded request is not flagged `unknownDestination` (`flags.ts`). Meta click IDs are read by `metaClickIds` in `packages/decoders/src/click-ids.ts`, which `clickIdHandover` uses. `doubleSend` (`packages/expect/src/double-send.ts`) groups hits by vendor, tag ID param and event name, and pairs two with equal params within 1 s. Link rule 1 in `packages/recorder/src/server-container/link.ts` reads an event ID from any browser hit (`eventIdOf`: `eventId`, `eid` or `event_id`), so a gateway hit with the pixel's `event_id` would make a server Conversions API call match two hits (`several`) and lose its exact link. Vendor keys follow the endpoint: `vendorKeys` in `decoder.ts`, `VENDOR_NAMES` in `packages/core/src/vendor-names.ts`, `PAGE_FIELDS` in `page-fields.ts` and `VENDORS` in `packages/expect/src/click-id-handover.ts` list them. The gateway request is a POST to `/events` with `content-type: text/plain` and a JSON body whose top-level keys include `event_name`, `event_id`, `fb.pixel_id` (a string of digits), `fb.fbp`, `fb.clickID`, `website_context` and `smart_setup`. The host is the gateway's own AWS name (`<name>.ecs.<region>.on.aws`) or a domain the site maps to it. Vendor doc: https://developers.facebook.com/documentation/ads-commerce/gateway-products/gateway-aws-ecs-express/architecture
- **S112.** `server-tag-reporter.tpl` maps every entry of `eventData.tags` in its `addEventCallback`, and that list holds the reporter tag. The only template parameter is `nameKey`. A template cannot read its own tag ID. Google's monitoring guide singles tags out by Additional Tag Metadata, which arrives as keys on each `eventData.tags` entry: https://developers.google.com/tag-manager/templates/monitoring. `serverTemplateJson` in `packages/cli/src/template.ts` has `setup` with no `tagMetadata`. The stand-in container (`fixtures/site/src/stand-in-container.ts`) fires the event with two tags and no reporter entry, so the e2e cannot see the bug today. The web reporter has the same trait, and `docs/guide/tag-reports.md` says it is kept on purpose. This plan leaves the web reporter alone.

## Decisions

Taken by the plan author on the maintainer's instruction to go with the recommendations. The maintainer may change any of them at the plan review.

1. **Scope.** #1734, #1739, #1740, #1741, #1742, #1743 and #1744, plus the docs parts of #1737 and #1738. #1735, #1736, #1737 and #1738 stay open in Backlog.
2. **The record stays at schema version 5.** No record field is added or changed. `suiteSchemaVersion` stays 3, `baselineSchemaVersion` 1, `configSchemaVersion` 1.
3. **B112: a cell whose run did not finish is not compared.** A cell with exit code 2 gets no `baseline` field, prints no `Warning:` lines from the compare, and is not in "Baseline drift". Its `Errors` line adds `, baseline not compared` when a baseline exists for it. This is what `run --baseline` does. No new field in `suite.json`.
4. **S112: the reporter leaves out the entries marked as itself.** The server template gets a second parameter, `selfKey`, default `tagreeveReporter`. It drops every `eventData.tags` entry whose metadata key `selfKey` has the value `1` (string or number). The step text says only the reporter tag carries that key. `serverTemplateJson` adds `setup.tagMetadata: { key: "tagreeveReporter", value: "1" }` and a step that tells the agent to add that metadata to the reporter tag. A reporter tag without the metadata still counts itself, as in rc.1. The docs say so. The `templateVersion` of the JSON stays 1: the change adds a key. The web reporter is unchanged.
5. **W112: texts, no new note value.** The warning with `--server-container` says that library loads and script, stylesheet, font and document loads from those hosts reach the network, and that other requests to them go to the local container. The builder checks the rule in `isServerContainerRequest` and words the text from it. The `noServerTagReports` note stays. On a run where the server container ran (`containerRan` in `evaluate.ts`: `Run.serverContainer` without an error, or the stand-in), the rule message says the container ran and sent no report, and names the likely cause: the config serves the published version, not the workspace preview. `TagRuleInput` gains an optional `serverContainerRan: boolean`, set from a field on the evaluate context. `NOTE_TEXT.noServerTagReports` names both causes in one text.
6. **L112: names, never values.** The `addToCart` timeout uses `withControlList`. The `possibleRealData` message names the request host and, when the match is in one query parameter or one top-level body field, its name, through the same name guard as the rest (`guardFieldName`). A name the guard calls a value reads `(other)`. The finding's evidence does not change.
7. **M112: its own vendor, matched on the body, not the host.** A new direct decoder named `meta-gateway`, for a new vendor key `meta-gateway`, named `Meta Conversions API Gateway`. Vendor keys follow the endpoint, as `meta` and `meta-capi` do, so a gateway hit is never taken for a pixel hit. It matches a POST whose path is `/events`, whose body parses as a JSON object, and that has a `fb.pixel_id` string of 6 to 20 digits and a string `event_name`. Any host, since a site can map its own domain to the gateway. The hit's event is `event_name`. The params keep the body's own field names. The hit sets `ids.fbp`, `ids.fbc` and `ids.event_id` for presence from `fb.fbp`, `fb.clickID` and `event_id`, as `meta-capi` does. `fb.pixel_id` is a top-level key with a dot in its name, not a nested path. The builder checks that flattening the body (`jsonEntries`, and `bodyEntries` in `canary-routes.ts`) keeps it apart from nested paths such as `website_context.location`, and cites Meta's doc for the `website_context` keys. `isCollectionEndpoint` equals the match, so `stub` mode answers the POST locally (204) and no test run sends a real event to Meta. The new key goes in `vendorKeys`, `VENDOR_NAMES`, `PAGE_FIELDS` (page `website_context.location`, referrer `website_context.referrer`), `clickIdsOf` (`fb.fbp` and `fb.clickID` as Meta click IDs) and the `VENDORS` of `clickIdHandover`. Link rules 1 and 3 never use a gateway hit's event ID: `eventIdOf` gives a `meta-gateway` hit none, so a server Conversions API call keeps its exact link to the pixel hit. `doubleSend` needs no change: it groups by vendor.
8. **No change to the consent matrix wait.** The `withdraw` cell keeps `wait: 1s`. D112 documents it. #1738 decides the option later.
9. **Docs owners.** Each code entry edits the doc lines of its own change, named on its Touches line. D112 writes the rest and the design text. RC2 writes the release docs.
10. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and RC2 writes the section.
11. **Closing keywords.** B112 closes #1734, W112 #1740, L112 #1741 and #1742, M112 #1739, S112 #1743, D112 #1744. D112 says `Refs #1737` and `Refs #1738`, which stay open. The plan PR has no closing keyword.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: B112, W112, L112, M112, S112"] --> W2["Wave 2: D112"]
  W2 --> RC["RC2: release prep for 0.11.0-rc.2"]
```

Two waves, then the release candidate.

- **Wave 1 holds five entries.** Shared files, by part: `packages/expect/src/evaluate.ts` (W112 the `tag` branch, the context type and the line that sets it; L112 `findForeignData`; M112 `VENDOR_IGNORE`); `packages/expect/src/evaluate.test.ts` (W112 and M112 each a new `describe` block; L112 the `findForeignData` cases); `docs/cli.md` (B112 the suite baseline paragraph; W112 the `tag` rule note lines and the server mode warning; L112 the `possibleRealData` lines; M112 the vendor list; S112 the `tagreeve template server` section). No two entries edit the same part.
- **D112 after wave 1.** It edits `docs/guide/tag-reports.md` and `docs/guide/server-container.md` in sections S112 also edits, and `docs/design.md`, which M112 and S112 do not edit.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.11.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode (and `server` mode on the fixture's loopback host with the stand-in container); context-level hooks only; third-party code unmodified. Vendor field names come from the vendor's own docs, which the PR cites.

More for rc.2:

- **No store data.** The field test ran on a real store. No issue, PR, commit, test or doc names that store, its hosts, its container, its workspace or tag numbers, its consent tool or its text. Tests use fixture terms only. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **The record stays at schema version 5.** No public change other than those named in Decisions.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**B112 A suite cell whose run failed is not compared with its baseline (#1734).** Round cap 3. Touches: the cell loop and `formatSuite` (the `Errors` block only) in `packages/cli/src/suite.ts`; `packages/cli/src/suite.test.ts`; the suite baseline paragraph of `docs/cli.md`.
Closes #1734
- Follows Decisions 3. A cell with exit code 2 is not compared, has no `baseline` field, prints no compare warnings and is not under "Baseline drift". Its `Errors` line ends `, baseline not compared` when a baseline for it was loaded.
- A cell with exit 0 or 1 is compared as before, and drift still turns `pass` or `warn` into `fail`.
Invariants: `suite.json` shape unchanged. A cell that finished gives the same `baseline` field as before. `run --baseline` unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| B112-1 | behaviour | A suite with a baseline and a cell whose run exits 2 with a record: the cell has `status: "error"`, no `baseline` field, is not under "Baseline drift", and its `Errors` line ends `, baseline not compared`. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts`. The new case fails on `main`. |
| B112-2 | regression | A finished cell with drift still gets `baseline.drift: true`, `status: "fail"` and exit 1. A finished cell with no drift gets `baseline.drift: false`. | The same file, existing cases unedited. |
| B112-3 | error path | A suite run without `--baseline` and a cell that exits 2 gets no `, baseline not compared` text. | The same file. |

Acceptance: B112-1 passes and fails on `main`.

**W112 Server mode texts know about --server-container (#1740).** Round cap 3. Touches: `resolveNetwork` in `packages/cli/src/run.ts` and its tests in `packages/cli/src/run.test.ts`; `TagRuleInput` and `evaluateTagRule` in `packages/expect/src/tags.ts` (not `summarizeTags` or `TAG_REPORTER_HINT`) and `packages/expect/src/tags.test.ts`; in `packages/expect/src/evaluate.ts` the `tag` branch that builds `TagRuleInput`, the evaluate context type and the line that sets it next to `containerRan` (not `findForeignData`); a new case in `packages/expect/src/evaluate.test.ts` in its own `describe` block; `NOTE_TEXT.noServerTagReports` in `packages/cli/src/report/model.ts` and `model.test.ts`; in `docs/cli.md` the `tag` rule note lines and the server mode warning line.
Closes #1740
- Follows Decisions 5. With `--network server` and `--server-container`, the warning says that library loads and script, stylesheet, font and document loads from the hosted `serverHosts` reach the network, and that other requests to them go to the local container. Without `--server-container` the text is unchanged.
- A `side: server` rule with no server report on a run whose server container ran keeps `note: noServerTagReports`. Its message says the container ran and sent no report, and that the likely cause is a container config from the live config, which serves the published version without the reporter. On a run where no container ran, the message is unchanged.
- `NOTE_TEXT.noServerTagReports` names both fixes: install the server reporter and run with `--server-container`, and use a config from the workspace preview environment.
Invariants: No note value added or removed. No result changes pass or fail. The web `noTagReports` text is unchanged. The container config is never printed.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| W112-1 | behaviour | `resolveNetwork` with `network: server`, a hosted `serverHosts` entry and `serverContainer` set writes a warning that does not say `Requests to <host> reach the network.` and names library loads and the script, stylesheet, font and document load types. Without `serverContainer` the old text is written. | `pnpm exec vitest run --project unit packages/cli/src/run.test.ts`. The new case fails on `main`. |
| W112-2 | behaviour | `evaluateTagRule` for a `side: server` rule with no server report and `serverContainerRan: true` returns `note: noServerTagReports` and a message that names the preview config. With `serverContainerRan` absent the message equals the one on `main`. | `pnpm exec vitest run --project unit packages/expect/src/tags.test.ts`. |
| W112-3 | behaviour | `evaluate` passes `serverContainerRan: true` when the run record has `serverContainer` without an error, and not when `serverContainer.error` is set. | The new `describe` block in `packages/expect/src/evaluate.test.ts`. |
| W112-4 | error path | A run record whose `serverContainer` holds an error gives the old message, not the preview-config hint. | The same `describe` block. |

Acceptance: W112-1 and W112-2 pass and fail on `main`.

**L112 Clearer addToCart timeouts and possibleRealData findings (#1741, #1742).** Round cap 3. Touches: the `addToCart` case in `packages/recorder/src/steps.ts` and its test file; `findForeignData` and its helpers in `packages/expect/src/evaluate.ts` (not the `tag` branch or the evaluate context) and the `findForeignData` cases of `packages/expect/src/evaluate.test.ts` (not W112's new `describe` block); existing tests, e2e files and `site/demo/` records that state the old `possibleRealData` text; the `possibleRealData` lines of `docs/cli.md`; `e2e/add-to-cart-timeout.e2e.test.ts` (new) if a unit test cannot reach the timeout path.
Closes #1741
Closes #1742
- Follows Decisions 6. An `addToCart` step whose selector matches nothing fails with the closest controls listed, as `click` does. Under a handoff it keeps the plain text, as `withControlList` does.
- The `possibleRealData` detail names the host of the request (for a request, not for a push) and, when the match is in one query parameter or one top-level body field, its name. URL texts are split into their query parameters for this. A name that `guardFieldName` calls a value reads `(other)`, and a host label that `isValueSegment` calls a value reads `(other)` too. A match spread over more places keeps the place list it has.
Invariants: No value, no full URL and no path of a request is printed. The finding count, evidence and exit code are unchanged. The `click` and `wait` texts are unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| L112-1 | behaviour | An `addToCart` step whose selector matches nothing on a fixture page fails with a message that lists the closest controls. | A unit test of the step, or the new e2e file. It fails on `main`. |
| L112-2 | behaviour | A request to a fixture host with a planted fake hash in one query parameter gives a `possibleRealData` detail that names the host and the parameter name, and does not hold the hash. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. The case fails on `main`. |
| L112-3 | error path | A parameter name that looks like a value (for example a fake email used as a key) reads `(other)`. | The same file. |
| L112-4 | regression | A push finding keeps its text. The findings count and evidence of the existing cases are unchanged. | The same file, existing evidence assertions unedited. |

Acceptance: L112-1 and L112-2 pass and fail on `main`.

**M112 Decode Meta Conversions API Gateway requests (#1739).** Round cap 4. Touches: `packages/decoders/src/meta-gateway.ts` (new) and `meta-gateway.test.ts` (new); `packages/decoders/src/registry.ts` (`direct`) and its test; the one export line for the new decoder in `packages/decoders/src/index.ts`; `vendorKeys` in `packages/decoders/src/decoder.ts`; `PAGE_FIELDS` in `packages/decoders/src/page-fields.ts`; `clickIdsOf` in `packages/decoders/src/click-ids.ts` and its test; `VENDOR_NAMES` in `packages/core/src/vendor-names.ts` and its test; `VENDORS` in `packages/expect/src/click-id-handover.ts` and its test; `eventIdOf` in `packages/recorder/src/server-container/link.ts` and `link.test.ts`; a `meta-gateway` entry in `VENDOR_IGNORE` of `packages/expect/src/evaluate.ts` (that constant only) for the fields every gateway hit carries (`website_context`, `smart_setup`, `event_meta_info`), with a case in `packages/expect/src/evaluate.test.ts` in its own `describe` block; `packages/decoders/src/tracker-list.ts` only if a decoder needs an entry there to be counted; the vendor list in `docs/cli.md`; one new page under `fixtures/site/public/` that sends the gateway POST to the fixture's own loopback origin, its one route line in the `pages` map of `fixtures/site/src/index.ts`, and its row in `fixtures/site/README.md` (not `fixtures/site/src/stand-in-container.ts`); `e2e/meta-gateway.e2e.test.ts` (new).
Closes #1739
- Follows Decisions 7. The decoder takes a POST to the path `/events` with a JSON object body that has `fb.pixel_id` (6 to 20 digits) and a string `event_name`. Content type is not checked: the browser sends `text/plain`. The decoder cites Meta's doc in a comment on the match rule.
- The hit is vendor `meta-gateway` with the event from `event_name` and params under the body's own field names. `isCollectionEndpoint` equals the match.
- A POST to `/events` without `fb.pixel_id`, with a non-digit `fb.pixel_id`, or with a body that is not JSON is not decoded by it.
- In the e2e, the fixture page sends the POST with the fake pixel `100000000000001`, and the run counts one `meta-gateway` hit.
Invariants: No existing decoder changes what it matches. No host is added to the stub tracker list: the decoder's own match makes stub mode answer it. No real pixel ID in the repo. `double-send.ts` is unchanged. Link rule 1 is unchanged for every other vendor.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| M112-1 | behaviour | A POST to `https://gw.example.com/events` with a `text/plain` JSON body holding `fb.pixel_id: "100000000000001"` and `event_name: "PageView"` decodes to one `meta-gateway` hit with event `PageView` and `ids.fbp`, `ids.fbc` and `ids.event_id` set when the body has them, and `isCollectionEndpoint` is true for it. A body with a nested `fb: { pixel_id }` and no top-level `fb.pixel_id` gives no hit. | `pnpm exec vitest run --project unit packages/decoders/src/meta-gateway.test.ts`. New file. |
| M112-2 | error path | A POST to `/events` with no `fb.pixel_id`, with `fb.pixel_id: "abc"`, a GET to `/events`, or a body that is not JSON gives no hit and `isCollectionEndpoint` false. | The same file. |
| M112-3 | regression | Every existing decoder test passes unedited, and no other decoder claims the gateway request. | `pnpm exec vitest run --project unit packages/decoders`. |
| M112-4 | behaviour | A run on the fixture page in `stub` mode records the gateway POST as a `meta-gateway` hit, and its request has `outcome: "stubbed"`. | `e2e/meta-gateway.e2e.test.ts`. It fails on `main`. |
| M112-5 | behaviour | `clickIdsOf` on a gateway request returns its `fb.fbp` and `fb.clickID` as Meta click IDs. `vendorName('meta-gateway')` is `Meta Conversions API Gateway`. | `pnpm exec vitest run --project unit packages/decoders/src/click-ids.test.ts packages/core/src/vendor-names.test.ts`. |
| M112-6 | behaviour | A server Conversions API hit whose event ID matches one pixel hit and one gateway hit links `exact` to the pixel hit. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/link.test.ts`. The case fails without the `eventIdOf` change. |

Acceptance: M112-1, M112-4 and M112-6 pass and fail on `main`.

**S112 The server reporter leaves itself out (#1743).** Round cap 4. Touches: `packages/recorder/src/gtm-templates/server-tag-reporter.tpl` (the parameter, the filter and nothing in the permissions unless the filter needs one); `packages/recorder/src/gtm-templates/server-tag-reporter.test.ts`; `serverTemplateJson` and `SERVER_STEPS` in `packages/cli/src/template.ts` and `template.test.ts`; `REPORT_TAGS` and the part of `runTemplate` that picks the tag list for an event in `fixtures/site/src/stand-in-container.ts`, with `stand-in-container.test.ts`; `e2e/server-tag-reporter-self.e2e.test.ts` (new); existing tests whose counts change because the stand-in now lists the reporter entry, named in the PR; the `tagreeve template server` section of `docs/cli.md`; the server reporter install steps in `docs/guide/server-container.md` and the "reporter is a tag too" bullet in `docs/guide/tag-reports.md`.
Closes #1743
- Follows Decisions 4. A new text parameter `selfKey`, default `tagreeveReporter`. The callback drops every `eventData.tags` entry where `tag[selfKey]` is `'1'` or `1`, then maps the rest as now.
- `serverTemplateJson().setup.tagMetadata` is `{ key: "tagreeveReporter", value: "1" }`. A new step, after the tag step, says to add that key and value to the reporter tag's Additional Tag Metadata. The step text and `setup` hold no container ID.
- The stand-in fires its event with a third entry, the reporter itself, with the name `Tagreeve reporter` and `tagreeveReporter: "1"`. The report lists the two other tags only. An opt-in query value makes the stand-in fire an event whose only tag is the reporter.
- The tag reports guide says the server reporter leaves out its own entry when its tag carries the metadata, and counts itself without it. The web reporter bullet is unchanged.
Invariants: The template still sends no event data and reports only with the marker header. Permissions widen by nothing beyond what the filter needs. The web template and `webTemplateJson` are unchanged.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| S112-1 | behaviour | Run in the sandbox helper with three tags, one with `tagreeveReporter: "1"`, the template sends a report with the two other tags only. | `pnpm exec vitest run --project unit packages/recorder/src/gtm-templates/server-tag-reporter.test.ts`. The case fails on `main`. |
| S112-2 | behaviour | With `selfKey` set to another key, only an entry with that key and the value `1` is left out. An entry with the key and another value, such as `false`, is kept. With no entry marked, every entry is reported, as on `main`. | The same file. |
| S112-3 | behaviour | `tagreeve template server --json` has `setup.tagMetadata` `{ key: "tagreeveReporter", value: "1" }` and a step that names the key. | `pnpm exec vitest run --project unit packages/cli/src/template.test.ts`. |
| S112-4 | behaviour | A `server` mode run on the fixture with the stand-in reporter gives `tags["GTM-PWTEST1/server"].fired` without the reporter entry, and a `must { tag: { name: "*", side: server } }` rule on an event where only the reporter ran fails with a message that says none was found and no `note` (not `tagNameUnknown`). | `e2e/server-tag-reporter-self.e2e.test.ts`. It fails on `main`. |
| S112-5 | error path | A planted fake value in the event data is absent from the report, as before. | The existing case in `server-tag-reporter.test.ts`, unedited. |

Acceptance: S112-1 and S112-4 pass and fail on `main`.
QA: run `tagreeve template server --json`, read the steps as an agent would, and check the metadata step is clear and names no secret.

### Wave 2

**D112 Docs from the rc.1 field test (#1744).** Round cap 2. Touches: `docs/guide/server-container.md` (the server reporter section: requests that are not events give no report; `gtmUniqueEventId` is null for a server report; the container version is in `Run.containerVersions`); `docs/guide/tag-reports.md` (the record fields part: the version is in `containerVersions`, not in the report); the record field docs of `docs/cli.md` (`pingwrightVersion` keeps its old name), the `withdraw` cell paragraph of `docs/cli.md` (the 1 s gap and what it means) and the suite section (a store can rate-limit cart requests, so space suite runs or rerun a failed cell later); `docs/guide/consent-audit.md` (the `withdraw` gap); in `docs/design.md`: §5.3 (the gateway POST is a known collection endpoint, answered in `stub` mode), §5.4 (`addToCart` lists the closest controls on a timeout), §4 (link rules 1 and 3 read no event ID from a `meta-gateway` hit), §6 (a decoder row for `meta-gateway`, matched by path and body), §8.3 (the `selfKey` parameter, the self filter, the `tagMetadata` step, why the web reporter of §8.1 still keeps its own entry, and the four open checks answered by the rc.1 field test, as results only), §11 if it lists the vendors `clickIdHandover` reads, and §13 (`possibleRealData` names the host and a guarded field name, never a value); the `site/` pages only if they repeat a sentence this entry changes.
Closes #1744
Refs #1737
Refs #1738
- No code change. Every sentence states what the code on `main` does after wave 1, and the docs reviewer checks it against the code.
- The §8.3 results say: the report reaches the proxy, the marker header reaches the template also after a hosting provider's loader unwraps the request, reports arrive 20 to 150 ms after each event, client names arrive as written (with spaces and a hyphen), and a workspace preview config serves the template. No store value, container ID, client name or tag name.
Invariants: No store data. No doc promises an option that #1737 or #1738 has not built.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| D112-1 | behaviour | Each item of #1744, the docs parts of #1737 and #1738, and each design section named on the Touches line is stated in the named file. | The docs reviewer reads each against the code. |
| D112-2 | regression | `pnpm docs:build` and `pnpm docs:test` pass. | Run both. |
| D112-3 | error path | No changed doc names an option for a pause between suite cells or for the `withdraw` gap. The rate-limit and gap text says what to do with the options that exist today. | `git diff origin/main -- docs site` read by the docs reviewer. |

Acceptance: D112-2 passes.

## Release

**RC2 Release prep for 0.11.0-rc.2.** Written as its own entry after every entry above has merged. The PR runs `scripts/bump-version.sh 0.11.0-rc.2`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.11.0-rc.2` section of `CHANGELOG.md` from the PR lines, with a part "Field test of rc.1" that gives the results in Triage and the four server reporter checks as results only, no store values. It updates the README "In 0.11.0-rc.2" line and design §15, and re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so the maintainer merges it, and CI publishes it under `next`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, the "In 0.11.0-rc.2" line and the version lines of `README.md`, the version lines of `docs/cli.md` and `docs/design.md`, the `## 0.11.0-rc.2` section of `CHANGELOG.md`, `docs/design.md` §15, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts` and `pnpm docs:test` pass on the release-prep PR.

## After the PRs

After CI publishes 0.11.0-rc.2, run `node scripts/check-npm-dist-tag.ts 0.11.0-rc.2` and the install check in `AGENTS.md`.

A short field check of rc.2, supervised by the maintainer, before R110 of `docs/plan-0.11.0.md`:

- **S112.** With the reporter tag carrying `tagreeveReporter: 1`, the server summary no longer lists the reporter, and a rule on any server tag fails on an event where only the reporter ran.
- **M112.** On a site with the Meta gateway, the consent matrix has a `meta-gateway` row, and a server Conversions API call still links exact to its pixel hit.
- **W112.** A `--server-container` run prints the new warning, and a run with the live config prints the preview-config hint.
- **B112.** A suite cell that exits 2 prints no drift.

## Flagged concerns

Upgrade notes (the release notes list these):

- **The server reporter template has a new parameter.** Reimport `tagreeve template server` and add the metadata `tagreeveReporter: 1` to the reporter tag. A tag from the rc.1 template keeps working and still counts itself.
- **`suite --baseline` no longer compares a cell whose run did not finish.** A script that read drift on such a cell sees no `baseline` field.
- **Meta gateway requests are a new vendor, `meta-gateway`.** A site with the gateway gets a new `meta-gateway` row in the summary and the consent matrix. `meta` counts do not change. A baseline made with rc.1 on such a site shows the gateway hits as added. In `stub` mode the gateway POST is answered locally, where rc.1 let it reach the gateway, so a gateway host that rc.1 flagged `unknownDestination` is no longer flagged.
- **The `possibleRealData` and `noServerTagReports` texts change.** A script that matches them changes.

Risks:

- **The gateway match is by path and body.** A non-Meta POST to `/events` with a `fb.pixel_id` of digits and an `event_name` would read as the Meta gateway and be stubbed. The dotted key is Meta's own and unlikely elsewhere.
- **A reporter tag without the metadata still counts itself.** The step and the guide say to add it. Tagreeve cannot check the container.
- **A flaky test is reported, not patched.** The known list in `docs/plan-0.11.0.md` holds.

## Out of scope

| Item | Why it waits |
| --- | --- |
| #1735 drift keys in the suite output | A new output field and HTML change. `run --baseline` gives the keys today. |
| #1736 grouped dataLayer path warnings | Needs an output design. |
| #1737 a pause or retry between suite cells | A new option. D112 documents the workaround. |
| #1738 a gap option for the `withdraw` cell | A design choice. D112 documents the 1 s gap. |
| The web reporter counting itself | Kept on purpose, as the tag reports guide says. A later issue can use the same metadata marker. |
| A container version on each `tagReport` | A record change. The version is in `Run.containerVersions`. |
