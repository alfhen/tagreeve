# Plan for 0.11.0

0.11.0 is a minor release after 0.10.3. It adds the server tag reporter and fixes three open bugs. The e2e image change of #1574 is already done:

- **Server tag reporter (#1722).** A server tag template, shipped as a file, reports which server-side tags fired or failed to the local recording proxy of `--server-container`. A new command form, `tagreeve template server`, prints it. Six entries, the last one closes the issue.
- **Baseline gcd split (#1599).** A split like `p x1` becoming `q x1` plus `r x1` is a gcd-letter change plus a count change. It is no longer drift.
- **One vendor name table (#1485).** `VENDOR_NAMES` moves to `@tagreeve/core`. The hash messages use the full vendor names.
- **Flaky unload-gap e2e (#1608).** The page already sends a per-document token with every push. Node binds each token to a document when it first sees it, so a push made before a navigation is not counted with the next document.
- **CI e2e image (#1574).** Done: PR #1721 merged on 2026-12-03 as `c387c08`. No entry.

Each item is one PR, except #1722, which is six. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.11.0-rc.1`, field-tested, and then released as `0.11.0`.

0.11.0 starts from `main` at `c387c08` ("CI: run the e2e shards in the Playwright image (#1574) (#1721)"), which follows the 0.10.3 release prep. 0.10.3 is released.

## Goals this release serves

From `docs/goals.md`:

- **Record what a site sends to each tracking vendor, for a scripted visitor, at each consent state.** The server tag reporter adds the one thing a `--server-container` run cannot see today: whether each server tag ran, failed or timed out. This is the second goal in `docs/goals.md`.
- **Express expected behaviour as data, and report pass or fail with evidence.** `tag` rules with `side: server` can now fail a run on a server tag that did not run. B110 removes a wrong drift verdict, so a baseline fails only on real drift.
- **Make it easy to change a GTM config reliably. Every change gets trusted signals that tracking still works as intended.** A server tag that fails after a config change shows in the same summary as a web tag does.
- **Be safe by default.** The server template reports only for a run of Tagreeve, only to a reserved host, and never carries event data. K110 keeps the `unloadGap` warning from being lost on a real store.
- **Keep the core platform-neutral.** V110 puts the vendor names in `@tagreeve/core`, where every layer can read them.

Non-goals this release comes close to:

- **Changing GTM containers, a hosted service, a second interface.** The template is a file. Tagreeve never installs or publishes it and never calls the GTM API. The report goes to a host that does not resolve (`.invalid`), answered by the proxy on the user's machine. The only new interface is a form of the existing `template` command.
- **Production monitoring.** Unchanged. The template reports only when a Tagreeve run adds its marker header (see Decisions). A template published by mistake does nothing.
- **Legal advice or legal responsibility.** The report holds no consent state in 0.11.

No entry widens the product or touches a non-goal. The checks above found nothing that stops the plan.

## Triage

Each issue was read on 2026-12-03 against `main` at `c387c08`. The maintainer set the scope: exactly #1722, #1599, #1485, #1608, and #1574 only if #1721 has not merged. `gh pr view 1721` shows it merged on 2026-12-03 (`c387c08`) and #1574 closed, so #1574 is done and has no entry.

| Issue | Kind | Status on main | Entry | Where in the code |
| --- | --- | --- | --- | --- |
| #1722 | feature (new template, new command form, new report path) | Open. Design §8.3 sketches it, §15 lists it under Later. `TagReport.side` and `client` exist in schema 5, and `tag` rules accept `side: server`, but no code writes a server report. `docs/plan-0.6.0-rc.2.md` OPEN 1, O07 and O08 deferred an earlier draft. | T110, P110, C110, U110, E110, G110 | `packages/recorder/src/gtm-templates/`, `packages/recorder/src/server-container/proxy.ts` and `capture.ts`, `routeToContainer` and `recordTagReport` in `packages/recorder/src/recorder.ts`, `parseTagReport` in `packages/recorder/src/tag-report.ts`, `packages/cli/src/template.ts`, `TAG_REPORTER_HINT` and `summarizeTags` in `packages/expect/src/tags.ts`, `fixtures/site/src/stand-in-container.ts` |
| #1599 | bug (wrong verdict) | Open. 0.9.2 fixed the first two shapes (B92). The related split (`p x1` becomes `q x1` plus `r x1`) still gives `added` and drift, with a gcd note on the same tuple. `diff.test.ts` pins it: "the related split (p x1, then q x1 and r x1) keeps drift with a gcd entry". | B110 | `diffShapes` in `packages/expect/src/diff.ts`, the warning text in `packages/cli/src/baseline.ts` |
| #1485 | cleanup (two tables, two texts) | Open in part. The expect constant is renamed `HASH_MESSAGE_VENDOR_LABELS` and holds `'meta-capi': 'the Conversions API'`. The CLI keeps `VENDOR_NAMES` in `packages/cli/src/report/names.ts` with `'Meta Conversions API'`. The second move to a shared package was not done. | V110 | `packages/cli/src/report/names.ts`, `HASH_MESSAGE_VENDOR_LABELS` in `packages/expect/src/evaluate.ts` and `evaluate.test.ts`, `packages/core/src/` |
| #1608 | flaky test, product cause | Open. The `DATALAYER_BINDING` handler in `recorder.ts` reads `frameDocumentId(source.frame)` when Node handles the call. A push sent before a frame's navigation can be counted with the next document. F92 of 0.9.2 found it was not reproducible locally and the 300 ms fixture wait on `fix/0.9.2-f92-frame-nav-flake` was not merged. The maintainer's comment of 2026-11-27 says: take the document id at push time. | K110 | The `DATALAYER_BINDING` handler and `frameDocumentId` in `packages/recorder/src/recorder.ts`, the init script in `packages/recorder/src/datalayer.ts`, `e2e/unload-gap-frame-nav.e2e.test.ts` |
| #1574 | CI change | Done: PR #1721, `c387c08`. `ci.yml` runs the `e2e-shard` job in the Playwright image and `scripts/ci-workflow.test.ts` exists. | none | none |

The other open issues stay where they are (see Out of scope).

### Dependencies

| Dependency | What it is | Built on main? | Shown by |
| --- | --- | --- | --- |
| Web tag reporter | The `TagReport` record, `parseTagReport`, `tag` rules, `expectedTags` and `summarizeTags`. | Yes, since 0.6.0. | `packages/recorder/src/tag-report.ts`, `packages/expect/src/tags.ts`. |
| Server container recording | The local container, the recording proxy and the stand-in container. | Yes, since 0.5.0. | `packages/recorder/src/server-container/proxy.ts`, `fixtures/site/src/stand-in-container.ts`. |
| `TagReport.side` and `client` | Reserved for the server reporter. | Yes. Schema 5 has both. | `packages/core/src/records.ts`. A `tag` rule with `side: server` already parses. |
| Template shim | A Node shim that runs the shipped web template under its declared permissions. | Yes. | `fixtures/site/src/template-shim.ts`, `packages/recorder/src/gtm-templates/sandbox.test-helper.ts`. |
| Real sGTM behaviour | Whether the reserved host reaches the proxy, the shape of `tags[]`, the value of `getClientName`, whether the marker header is readable, the timing against the close wait (1 s of quiet, at most 5 s), and whether a preview-environment config serves the template. | **Not tested.** Design §8.3 says "Open". | See Decisions. Every entry is built so that the answer changes the field check only. No code waits for it. |

Every build dependency is built. #1722 does not wait for the field test.

## Decisions

Decided by the maintainer (session of 2026-12-03):

1. **The scope is #1722, #1599, #1485 and #1608.** #1574 was in scope only if #1721 had not merged. It merged, so #1574 is done. Nothing else.
2. **0.11.0 is a minor release.** It adds one command form (`tagreeve template server`) and a `side` field on each `tags` summary entry. Each is named in the entry.
3. **#1722 server tag reporter.**
   - The template uses the server `addEventCallback` and `sendHttpRequest` (POST) to a reserved `.invalid` host.
   - The recording proxy answers it 204, parses it with `parseTagReport` as side `server` with `client` from `getClientName`, stores a `TagReport` and no `Request`, and never flags it `unknownDestination`. A bad body becomes an `invalidReport` with no payload.
   - **Marker header.** The recorder adds a non-secret marker header to every request it sends to the local container (in `routeToContainer`). The template reports only when it reads that header (permission `read_request`, for that one header only). This reverses O07 of `docs/plan-0.6.0-rc.2.md`, which had no request header gate, and design §8.3 "No gating". It is **not authentication.** Anyone can send the header, and the marker holds no secret. Its job is that a template published to a real server container by mistake does nothing, because no real visitor request carries it. The docs say so.
   - **No consent state in the report in 0.11.** The §8.3 line "the consent state the server saw" is dropped. An entry edits §8.3.
   - **No server "did not fire" list in 0.11.** `notFired` stays web-only. A `tag` rule with `side: server` catches a missing tag. A server `expectedTags` input is named in Out of scope.
   - **The record stays at schema 5.** `TagReport.side` and `client` exist.
   - **Web and server reports share a container ID** in the fixtures (`GTM-PWTEST1`), so `summarizeTags` and the `tags` part of `--json` are keyed by container and side, with a `side` field on each entry. This is an additive public change: named in U110.
   - **`tagreeve template server [--json]`** is a new public command form: named in C110.
   - **Testing.** Unit tests with a server-API sandbox helper. The e2e runs the shipped template's JavaScript through a Node shim in `fixtures/site/src/stand-in-container.ts`, under its declared permissions, opt-in by query. No Docker and no network.
   - Real sGTM behaviour is the rc field test (After the PRs).
4. **#1599 verdict rule.** A split like `p x1` becoming `q x1` plus `r x1` is a gcd-letter change plus a count change. It is no drift and prints only the gcd note. The test in `packages/expect/src/diff.test.ts` that pins it as drift ("the related split (p x1, then q x1 and r x1) keeps drift with a gcd entry") changes to pin the new rule. B110 names it.
5. **#1485 vendor names.** One `VENDOR_NAMES` table moves to `@tagreeve/core`. `@tagreeve/expect` and the CLI both import it. The local table in `packages/expect/src/evaluate.ts` is removed. Hash messages then use the full vendor names, so their text changes. It is an upgrade note. `packages/expect/package.json` already depends on `@tagreeve/core`, and #1485 itself names core as the place to move it. The builder checks design §3 and says so in the PR.
6. **#1608 is fixed in the product.** The page already sends a per-document token `d` with every push. Node binds each token to a document id, and later pushes of that token use the binding. A token Node first sees after the frame's next navigation was counted is decided by the push time, as K110 says. No new payload field. The 300 ms fixture wait is not used. The acceptance test forces the order of the binding and the request.

Decided in this plan:

- **The reserved host is a path on the existing origin: `https://collector.tagreeve.invalid/server-tag-report`** (choice: maintainer may change). The origin is already reserved (`COLLECTOR_ORIGIN` in `packages/recorder/src/origins.ts`) and is in the template's single `send_http` permission. A second host, `report.tagreeve.invalid`, would add a name to reserve and to test with no gain. The browser side of `COLLECTOR_ORIGIN` is answered by `context.route` and never sees a container call, so the two do not clash. The proxy matches the host and the path.
- **The marker header is `x-tagreeve: 1`** (choice: maintainer may change). The recorder adds it in `routeToContainer`, after it copies the browser's headers. It is not recorded in `Request.headers`, which holds the browser's request. The template reads it with `getRequestHeader('x-tagreeve')` and has `read_request` for that one header name only. The constant has one owner, `packages/recorder/src/server-container/marker.ts` (new). The template text repeats the literal, and a test compares the two.
- **The server report payload** (choice: maintainer may change). `{ v: 1, container, event, gtmUniqueEventId?, version?, client, tags: [{ id, name, status, executionTime }] }`, sent as JSON. It is the web payload plus `client`. `container` is the server container's public ID from `getContainerVersion()`. `client` is `getClientName()`. `tags[].name` is read from the tag metadata key `name`, as in the web template, or `null`. No event data, no consent state, no URL, no cookie and no IP address. The proxy reads it with `parseTagReport(payload, 'server', ctx)`, which gains an optional `client`: a string of at most 256 characters, the rule a tag name already has (`MAX_NAME` in `tag-report.ts`). A client name is the name a user gave the client in the container, so it can hold any character, for example `GA4 (App)`, and is kept as sent. A `client` that is absent or `null` keeps the report, stored with no `client`, as a `null` tag name does. Only a `client` of another type, or a longer one, is an `invalidReport` for the field `client`.
- **A server report is stored, not a request.** The proxy branch answers 204 and returns the parsed body to the recorder through a callback. It does not call `captureServerContainerCall`, so no `Request` exists, and the call is not decoded and not flagged. A call to the path that is not a POST, or whose body is not JSON, is an `invalidReport` with no payload.
- **The server template is its own file and own sections** (choice: maintainer may change). `server-tag-reporter.tpl` has `___SANDBOXED_JS_FOR_SERVER___` and `___SERVER_PERMISSIONS___` sections, and `containerContexts: ["SERVER"]`. `tpl.ts` learns those two sections and a template with no web section. It ships in the package as `templates/tagreeve-server-tag-reporter.tpl`, next to the web file.
- **A server-API sandbox helper** (choice: maintainer may change). `sandbox.test-helper.ts` gets `addEventCallback`, `sendHttpRequest`, `getRequestHeader`, `getClientName`, `getContainerVersion`, and `makeString`. `getAllEventData` is not provided, since the template reads only `event_name`. The helper refuses a call the template has no permission for, so a missing permission fails a unit test. The e2e shim in `stand-in-container.ts` uses the same permission check.
- **Waves are set by the files an entry edits.** `packages/expect/src/tags.ts`, `packages/recorder/src/recorder.ts`, `packages/recorder/src/gtm-templates/` and `docs/cli.md` are shared. Entries that edit the same part are in different waves. Entries in one wave that touch one file edit different functions of it, and the Touches line names them.
- **Docs owners.** Each entry edits the docs of its own change, named on its Touches line. G110 owns the two guides and the design text. RC110 and R110 write the release docs.
- **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and the release entries write the sections from them.
- **Closing keywords.** #1599, #1485 and #1608 are closed by B110, V110 and K110. #1722 is closed by G110, the last server-reporter entry. T110, P110, C110, U110 and E110 say `Part of #1722`. #1574 was closed by PR #1721. The plan PR has no closing keyword.
- **Upgrade notes.** The `## 0.11.0` section of `CHANGELOG.md` has a part called "Upgrading from 0.10" with the items under Flagged concerns.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: B110, V110, K110, T110"] --> W2["Wave 2: P110, C110, U110"]
  W2 --> W3["Wave 3: E110"]
  W3 --> W4["Wave 4: G110"]
  W4 --> RC["RC110: release prep for 0.11.0-rc.1"]
  RC --> R["R110: release prep for 0.11.0"]
```

Four waves, then the release candidate, then the release.

Why the waves are this way:

- **Wave 1 holds four entries that share no file.** B110 edits `diff.ts` and `baseline.ts`. V110 edits `core`, `evaluate.ts` (the hash-message table only) and `report/names.ts`. K110 edits the `DATALAYER_BINDING` handler of `recorder.ts` and `datalayer.ts`. T110 edits `gtm-templates/` and the build.
- **P110, C110 and U110 follow T110.** P110 parses what T110's template sends and edits `recorder.ts` in `routeToContainer`, `recordTagReport` and the server-container hook, a different part from K110's handler. C110 prints the template T110 ships. U110 needs no template but edits `summarizeTags` in `tags.ts`, which C110 shares only through `TAG_REPORTER_HINT` (a different part of the file). The three share no other file.
- **E110 after P110, C110 and U110.** The e2e needs the template (T110), the proxy branch (P110), the side-aware hint (C110) and the summary by side (U110). It edits `stand-in-container.ts`, which no other entry edits.
- **G110 last.** It writes the guides and the design text for what is built, and closes #1722.
- **`fixtures/site/`.** Only E110 adds fixture files in this plan, besides K110, which may add a page. They are in different waves.
- **`e2e/`.** Each entry adds its own new e2e file. An existing e2e file changes only where an entry says so.

## Rules for every PR

The rules in `AGENTS.md` and the earlier plans still hold: CLI only, no MCP server; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, card value, access token, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode (and `server` mode on the fixture's loopback host with the stand-in container), with no Docker and no network; context-level hooks only; third-party code unmodified. Vendor field names and server API names come from the vendor's own docs, which the PR cites. Tracker Radar, EasyPrivacy and Disconnect are not sources.

More for 0.11.0:

- **The record stays at schema version 5.** No entry adds a field to a record. The new `note` value is a result value, not a record field, and C110 names it.
- **Public changes are named.** Three exist: `tagreeve template server [--json]` (C110), a `side` field on each entry of `tags` in `--json` and in the summary, with the server entry under its own key (U110), and a new `note` value, `noServerTagReports`, for a `side: server` tag rule with no server report (C110). No other command, option or record field changes.
- **The server template never carries event data.** It sends the event name, the client name, the container ID and the tag statuses. A test plants a fake value in the event data and asserts it is in the input first and absent from the report.
- **The container config and `gtmAuth` are never printed,** as before. The marker header is not a secret and may be printed.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so.** The commit message lists each such test or says `none`. The PR body names each.
- **New e2e tests go in new files.**
- **CHANGELOG.** The PR body ends with `CHANGELOG: <one line>`.
- **Docs.** An entry edits the doc lines that state what it adds, as its Touches line names. It leaves the rest to G110, RC110 and R110.

## PRs

### Wave 1

**B110 A gcd letter split reports no drift (#1599).** Round cap 3. Touches: `diffShapes` in `packages/expect/src/diff.ts`; `packages/expect/src/diff.test.ts`; `packages/cli/src/baseline.test.ts`; the gcd note text in `packages/cli/src/baseline.ts` only if it must change; the baseline paragraph of `docs/cli.md`.
Closes #1599
- Follows Decisions 4. Once a new tuple is paired with a gone gcd-letter candidate, the rest of the new tuples that the gone one also covers are a count change, not an addition. For `p x1` becoming `q x1` plus `r x1`: one hit changed its letter (`gcdLetters` has one entry for the pair), and the second new tuple is a count change. `--json` has `baseline.drift: false`, `added: 0`, `removed: 0`. The builder picks the `a` and `b` of the count line, states the rule in the PR and pins it in `diff.test.ts`.
- The test "the related split (p x1, then q x1 and r x1) keeps drift with a gcd entry" in `packages/expect/src/diff.test.ts` changes to pin the new rule. The PR body names it.
- A new tuple that differs by gcs, by ids or by more than the gcd letters stays drift, as the existing `test.each` pins. The literal second example of #1599 (`p x1` and `q x1`, then `q x1`) stays drift: no new tuple pairs with the gone one, so it is a removal with no gcd note.
Invariants: No baseline key changes. Real drift (a tuple on one side only with no gcd pair) is unchanged. The first two shapes of B92 give the same result. No record type changes. `diffShapes` never reports drift and the "not drift" note for the same tuple.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| B110-1 | behaviour | Gone `p` x1, new `q` x1 and `r` x1 with the same gcs and IDs: `drift` is false, `added` and `removed` are empty, `gcdLetters` has one entry and a count change names the second tuple. | `pnpm exec vitest run --project unit packages/expect/src/diff.test.ts`. The changed test fails on `main`. |
| B110-2 | behaviour | The shapes of B92 (split with a count change, merge with a count drop, equal count) give the same result as before. A new tuple that differs by gcs, ids or `p` to `t` stays drift. `p` x1 and `q` x1, then `q` x1 stays drift. | The same file, existing cases unedited. |
| B110-3 | regression | `run --baseline` on the input of the issue (`p` x2, then `p` x1 and `q` x3) and on the split prints the gcd note and no drift, and exits 0. | `pnpm exec vitest run --project unit packages/cli/src/baseline.test.ts`. |
| B110-4 | quality bar | A result never has drift and the "not drift" note for one tuple, over every case of the test file. | The same file. |

Acceptance: the changed test in `diff.test.ts` (the related split) passes, and fails on `main`. B110-2 and B110-3 pass.

**V110 One vendor name table (#1485).** Round cap 3. Touches: `packages/core/src/vendor-names.ts` (new) and `packages/core/src/vendor-names.test.ts` (new), with `packages/core/src/index.ts` (one export); `packages/cli/src/report/names.ts` (it imports `VENDOR_NAMES` and `vendorName` keeps its behaviour) and `packages/cli/src/report/names.test.ts`; `HASH_MESSAGE_VENDOR_LABELS` and its use in the hash check of `packages/expect/src/evaluate.ts` (removed), and `packages/expect/src/evaluate.test.ts`; existing tests, e2e files and `site/demo/` records whose hash message text changes, among them `packages/expect/src/evaluate.test.ts` near lines 278, 293, 303 and 317.
Closes #1485
- `VENDOR_NAMES` and a `vendorName(key)` helper (a key with no entry is its own name) move to `@tagreeve/core`. `@tagreeve/expect` and the CLI import them. `report/names.ts` keeps `vendorLabel` and re-exports nothing that has a second owner.
- The hash message uses `vendorName` for every vendor. `meta-capi` reads `Meta Conversions API`, so "ga4 and the Conversions API take these hashed." becomes "Google Analytics 4 and Meta Conversions API take these hashed." (the exact join is the builder's; the PR states it). The builder runs `git grep -n -F "the Conversions API"` and updates every test, record and doc that states the old text, or says why one stays.
- `@tagreeve/expect` already depends on `@tagreeve/core` (Decisions 5). No new package, no new dependency edge.
Invariants: `vendorName` and `vendorLabel` return what they returned for every key in the table and for a key with none. No other message changes. No record type changes.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| V110-1 | behaviour | `VENDOR_NAMES` is exported by `@tagreeve/core` and holds every key the CLI table held, with the same text. `vendorName('meta-capi')` is `Meta Conversions API`. An unknown key returns itself. | `pnpm exec vitest run --project unit packages/core/src/vendor-names.test.ts packages/cli/src/report/names.test.ts`. The core file fails on `main`: it is new. |
| V110-2 | behaviour | The hash message names a hash-required vendor by its full name, and no table in `packages/expect` holds a vendor name. A test fails when a vendor in `HASH_REQUIRED_VENDORS` has no name in core. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. |
| V110-3 | regression | `git grep -n -F "HASH_MESSAGE_VENDOR_LABELS"` finds nothing, `git grep -n -F "the Conversions API"` finds only the places the PR names, and `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts` passes with the hash-message expectations (including those near lines 293 and 303) updated to the full vendor names. | The PR body lists the output. |
| V110-4 | regression | `pnpm lint` and `pnpm typecheck` pass, so no layer imports upward. | CI. |

Acceptance: V110-1 and V110-2 pass, and fail on `main`.

**K110 The unload-gap push keeps the document it was made in (#1608).** Round cap 4. Touches: the `DATALAYER_BINDING` handler and `frameDocumentId` in `packages/recorder/src/recorder.ts` (the handler and the document id helpers only, not `routeToContainer` or `recordTagReport`); `packages/recorder/src/datalayer.ts` and `packages/recorder/src/datalayer.test.ts` only to read the existing token `d` (no new field); `packages/recorder/src/recorder-document.test.ts` (new); `e2e/unload-gap-frame-nav.e2e.test.ts` (existing assertions unchanged); a fixture page only if the new unit test needs one.
Closes #1608
- **The document is bound by the token the page already sends.** The init script sends a per-document token `d` with every push (`datalayer.ts`). Node keeps a map from a token to a document id. A push belongs to the document its token is bound to, even when Node handles it after the next navigation request was counted. `frameDocumentId` stays the one place that names a document for requests, as `<frame>.<navigation count>`. The payload gains no field. The builder states the form in the PR.
- **A new token is decided by the push time (required).** The fixture frame of #1608 (`unload-gap-frame-nav-frame.html`) pushes once and then navigates, so Node first sees its token in the very call that can race the navigation request. Binding on first sight would give that push to document B, which is the bug. So for a token Node has not bound before, when the frame's next navigation request was already counted, the push time `t`, mapped with `pageTimeToEpoch`, decides: `t` before that navigation's start time binds the token to A, `t` at or after it binds the token to B. Otherwise the token binds to the frame's current document. The start time of each counted navigation is kept in the frame's entry beside the navigation count (`recorder.ts`, same helpers). There is no time rule for a token Node already bound.
- `eventFrames` (the document of each embedded-frame push) takes the document this way. `dataLayerReassigns` (`doc`) is unchanged: the reassign post (`datalayer.ts`) carries no token, and K110 adds none.
- The 300 ms wait of `fix/0.9.2-f92-frame-nav-flake` is not used and the fixture is not changed.
- **The test forces the order.** A unit test drives the handler after the navigation request of document B has been counted (the order that loses on a loaded machine) with: (a) two pushes of document A's token, the first seen before B's navigation was counted, the second after, both A; (b) a never-seen token whose first push is handled after B was counted, with `t` before B's navigation start, which is A; (c) a never-seen token handled after B was counted with `t` after B's start, which is B. On `main`, (a) second and (b) go to B. Option 1 alone (first-sight binding) fails (b). It is not a fixture wait and not a sleep.
Invariants: A push belongs to the document whose token it carries. A push from a document whose token is new, made after the navigation started, belongs to the new document. `Request.frame`, `DataLayerEvent.frame` and every record field are unchanged. The payload from the page gains no field, no URL and no value. `unloadGap` flags of existing e2e files are the same.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| K110-1 | behaviour | A push whose token was bound to document A is recorded with A, whether Node handles it before or after B's navigation request was counted. A push with a new token from document B is recorded with B. | `pnpm exec vitest run --project unit packages/recorder/src/recorder-document.test.ts`. It fails on `main`. |
| K110-2 | behaviour | The `unloadGap` result for a frame that pushes and then navigates at once is the same in both orders of the binding and the request: one gap, with the push as evidence. Case (b) above fails with first-sight binding alone. | The same file. |
| K110-3 | regression | The payload holds no new field, and no URL or value is added to any record or output. | The same file, and `datalayer.test.ts`. |
| K110-4 | regression | The two tests of `e2e/unload-gap-frame-nav.e2e.test.ts` pass unedited, and the fixture page has no added wait. | `pnpm build`, then `pnpm exec vitest run --project e2e e2e/unload-gap-frame-nav.e2e.test.ts`. `git diff --stat main -- fixtures/site/public/unload-gap-frame-nav-frame.html` is empty. |
| K110-5 | regression | `e2e/unload-gap.e2e.test.ts` and the other `unload-gap-*` e2e files pass unedited. | `pnpm exec vitest run --project e2e` on the files that match `unload-gap`. |

Acceptance: K110-1 and K110-2 pass, and fail on `main`. K110-4 passes. K110-4 alone does not prove the fix, since it can pass on `main` on an idle machine.

**T110 The server tag reporter template (Part of #1722).** Round cap 4. Touches: `packages/recorder/src/gtm-templates/server-tag-reporter.tpl` (new); `packages/recorder/src/gtm-templates/server-tag-reporter.test.ts` (new); `packages/recorder/src/gtm-templates/sandbox.test-helper.ts` (the server APIs and the permission check); `packages/recorder/src/gtm-templates/tpl.ts` and `tpl.test.ts` (the server sections, and `readServerTagReporterTemplate`); `packages/recorder/src/index.ts` (one export); `packages/recorder/src/server-container/marker.ts` (new, the one constant) and its test; `scripts/build.ts` (copy the file to `templates/tagreeve-server-tag-reporter.tpl`) and `scripts/package-bin.test.ts` (the fake tree at lines 107-121 also writes the server file, and the test pins both copies).
Part of #1722
- The template has `containerContexts: ["SERVER"]`. It reads `getRequestHeader('x-tagreeve')` and does nothing else (`data.gtmOnSuccess()`) when the header is missing or its value is not `1`. When the value is `1`, it calls `addEventCallback`, then calls `data.gtmOnSuccess()` at once, and in the callback calls `sendHttpRequest('https://collector.tagreeve.invalid/server-tag-report', { method: 'POST', timeout: 2000, headers: { 'content-type': 'application/json' } }, body)`. The tag signals completion before its callback runs because Google runs the server event callback only after every tag of the event has completed, this tag included (server API docs, `addEventCallback`). The body is the server report payload of Decisions. It never calls `getAllEventData` and never reads any other event field than `event_name`.
- Permissions: `read_event_metadata`, `read_request` for the header name `x-tagreeve` only (no other header, no body, no query), `send_http` to exactly that URL, `read_event_data` for `event_name` only, and `read_container_data`. The sandbox helper rejects any call outside them.
- `readServerTagReporterTemplate()` reads the file the way `readWebTagReporterTemplate()` does. The build copies it to `templates/tagreeve-server-tag-reporter.tpl` and `package-bin.test.ts` pins the copy, as it does for the web file.
- A test asserts the header name `x-tagreeve` and the value `1` in the template equal the constants in `marker.ts`.
Invariants: The web template and `readWebTagReporterTemplate()` are unchanged, and so are their tests. The template sends no event data, no consent state, no URL, no cookie and no IP address. No code reads the template at run time yet (P110 and C110 do). No record type changes.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| T110-1 | behaviour | With the marker header, an event with two tags (one `success`, one `failure`) sends one POST to the reserved URL with `container`, `event`, `client`, and `tags` of `id`, `name`, `status` and `executionTime`. `gtmOnSuccess` is called after the callback is registered and before it runs: the sandbox helper runs event callbacks only after every tag of the event, this one included, has called `gtmOnSuccess` or `gtmOnFailure`. | `pnpm exec vitest run --project unit packages/recorder/src/gtm-templates/server-tag-reporter.test.ts`. It fails on `main`: the file is new. |
| T110-2 | behaviour | Without the marker header, or with another value, the template sends nothing and still calls `gtmOnSuccess`. Each case asserts the callback was registered or not as the rule says. | The same file. |
| T110-3 | quality bar | A planted fake value in the event data, the request path, the query and another header is in the input first and absent from the sent body. | The same file. |
| T110-4 | behaviour | The sandbox helper refuses a `send_http` to any other URL, a header other than `x-tagreeve`, an `event_data` key other than `event_name`, and an API the template has no permission for. The template passes its own check. | The same file. |
| T110-5 | regression | The web template tests pass unchanged, and the built package holds both files. | `pnpm exec vitest run --project unit packages/recorder/src/gtm-templates scripts/package-bin.test.ts`. |
| T110-6 | regression | The header name `x-tagreeve` and the value `1` in the template equal the marker constants. | `tpl.test.ts` or the template test. |

QA: Run `pnpm build` into a temporary output directory, then `cmp` the built `templates/tagreeve-server-tag-reporter.tpl` against `server-tag-reporter.tpl`, and `cmp` the built web file against its source (unchanged). Expect no output from both and both files present. The run only reads and builds into the temporary directory.

Acceptance: T110-1, T110-2 and T110-3 pass, and fail on `main`.

### Wave 2

**P110 Server tag reports through the recording proxy (Part of #1722).** Round cap 4. Touches: `packages/recorder/src/server-container/proxy.ts` and `proxy.test.ts` (the report path branch); `packages/recorder/src/server-container/capture.ts` and `capture.test.ts` (the report branch and a callback in the capture options); `packages/recorder/src/tag-report.ts` and `tag-report.test.ts` (`parseTagReport` takes a `client` for side `server`); in `packages/recorder/src/recorder.ts` `routeToContainer` (the marker header), a method that stores a server report beside `recordTagReport`, and the wiring of the callback to the server container capture; `packages/recorder/src/recorder-server-report.test.ts` (new).
Part of #1722
- A POST to `https://collector.tagreeve.invalid/server-tag-report` that reaches the proxy is answered 204. Its body is parsed with `parseTagReport(payload, 'server', ctx)`, with `client` from the payload. The result is a `TagReport` with `side: "server"` and `client`, stored in `tagReports`, and no `Request`. It is never `unknownDestination` and never decoded. A bad body, a body that is not JSON, or a method other than POST is an `invalidReport` with no payload, as the web path does, and is still answered 204 so the container is not held up.
- `routeToContainer` adds `x-tagreeve: 1` (the constant of `marker.ts`) to the headers it sends to the container, after it copies the browser's headers. The header is not in `Request.headers` of the recorded browser request.
- The recorder's close wait covers a server report. After the last container call, A report that arrives during the run, or before the close wait ends, is stored. The close wait ends when the container has made no call for `QUIET_MS` (1 s), counted from the later of its last call and the start of the wait, and after `MAX_QUIET_WAIT_MS` (5 s) at most. A later report is lost. The report branch does not set `lastCallAt`: a report is not a container call and does not restart the wait. Whether real sGTM sends it inside the wait is a field check.
- `recordTagReport` and the web path are not changed.
Invariants: A vendor call to any other host is captured as before, as a `Request` with `captured: "serverContainer"`. A run without `--server-container` has no server report. The server report holds no consent state and no event data. No record type changes.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| P110-1 | behaviour | A valid POST is answered 204 and gives a `TagReport` with `side: "server"`, `client`, the container and the tags. It gives no `Request`. A `client` with spaces and parentheses (`GA4 (App)`) is kept as sent. A `client` of `null` keeps the report with no `client`. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/capture.test.ts packages/recorder/src/server-container/proxy.test.ts packages/recorder/src/recorder-server-report.test.ts`. It fails on `main`: the call is a `Request`. |
| P110-2 | behaviour | The call is never flagged `unknownDestination`. A GET, a body that is not JSON, a bad container ID and a `client` that is neither a string nor `null`, or is over 256 characters, each give an `invalidReport` that names the field and holds none of the payload, and are answered 204. | The same files. |
| P110-3 | behaviour | `routeToContainer` sends `x-tagreeve: 1` to the container. A request that the browser sends to a vendor, with no container, has no such header. The header is absent from the recorded `Request.headers`. | `recorder-server-report.test.ts`. |
| P110-4 | quality bar | A planted fake value in the posted body outside the known keys is in the input first and absent from the record, `--json` and the output. | The same files. |
| P110-5 | regression | The existing capture, proxy and server-container recorder tests pass unedited. | `pnpm exec vitest run --project unit packages/recorder/src/server-container`. |

Acceptance: P110-1 and P110-2 pass, and fail on `main`.

**C110 The server template command and side-aware hints (Part of #1722).** Round cap 3. Touches: `packages/cli/src/template.ts` and `template.test.ts` (`serverTemplateJson`, the `server` name); `packages/cli/src/args.ts` and `args.test.ts` (the `template` parser takes `web` or `server`, the usage text, the `Command` type); `packages/cli/src/main.ts` if it dispatches by name; `TAG_REPORTER_HINT` and the code in `evaluateTagRule` that chooses the note in `packages/expect/src/tags.ts` (these only, not `summarizeTags`) and `packages/expect/src/tags.test.ts`; the `ResultNote` type in `packages/core/src/records.ts` (one new value); `NOTE_TEXT` and `CANNOT_EVALUATE_NOTES` in `packages/cli/src/report/model.ts` and `model.test.ts`; the `NOTE_TEXT` lookup in `packages/cli/src/summary.ts` only if it needs the new value (not `tagsLine` or the `tags` field); `docs/cli.md` (the `template` section and the list of `note` values). Existing tests whose expected result changes, named: `packages/cli/src/args.test.ts` near line 57 (`template server` no longer throws), `packages/cli/src/template.test.ts` near line 63 (`template server` no longer exits 2), `packages/expect/src/tags.test.ts` near line 56 (a `side: server` rule with no server report gives `noServerTagReports`), `packages/cli/src/report/model.test.ts` near line 511.
Part of #1722
- **New public command form: `tagreeve template server [--json]`.** Without `--json` it prints the template text. With `--json` it prints one object, `{ templateVersion: 1, name: 'server', fileName, template, setup, steps }`. `setup` has the trigger (`allEvents`), no consent setting and `publish: false`. `steps` are short sentences: import the template into a server container workspace, add one tag of that type with the trigger All events, never publish the version, run with `--server-container`, and check that `tags[<container>/server].reports` is greater than 0. One step says the config file is a secret. `name` other than `web` or `server` is a usage error that names both.
- `tagreeve template web` is unchanged, byte for byte.
- **New `note` value: `noServerTagReports`.** The text of a note is fixed per `ResultNote` (`NOTE_TEXT`), so a server text needs its own value. `evaluateTagRule` returns `noServerTagReports` for a `side: server` rule with no server report. Its text names `tagreeve template server --json` and `--server-container`, not `--gtm-override`. It is a `cannot evaluate` note like `noTagReports` (in `CANNOT_EVALUATE_NOTES`). A rule without a side, or with `side: web`, keeps `noTagReports` and its text. `TAG_REPORTER_HINT` stays the web hint, and a server hint constant is added beside it. This is the third public change, additive.
Invariants: `template web` output, its JSON and its tests are unchanged. `noTagReports` and its text are unchanged and still pin the web case (`e2e/tag-rules.e2e.test.ts`, `model.test.ts`). Only a `side: server` rule with no report gets the new note. No record type changes: `ResultNote` gains one value. The exit codes of `template` are unchanged (0, and 2 for a usage error). No GTM API is called and no `gtmAuth` value is printed.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| C110-1 | behaviour | `template server` prints the template text and exits 0. `--json` gives the object above with the file text of T110 and `publish: false`. It holds no run ID, no `gtmAuth` and no GTM ID other than the fake `GTM-PWTEST1`. | `pnpm exec vitest run --project unit packages/cli/src/template.test.ts packages/cli/src/args.test.ts`. It exits 2 on `main`. |
| C110-2 | error path | `template` with no name, and `template other`, exit 2 and the message names `web` and `server`. | The same files. |
| C110-3 | behaviour | A `tag` rule with `side: server` and no server report gives `cannot evaluate` with `note: noServerTagReports` and the server text, in the summary and the HTML report. One without a side or with `side: web` keeps `noTagReports` and the web text. | `pnpm exec vitest run --project unit packages/expect/src/tags.test.ts packages/cli/src/report/model.test.ts`. |
| C110-4 | regression | `template web` and `template web --json` output is byte for byte the same as on `main`. | `template.test.ts` against a stored copy. |

Acceptance: C110-1 passes, and exits 2 on the old code. C110-4 passes.

**U110 The tags summary is keyed by container and side (Part of #1722).** Round cap 3. Touches: `summarizeTags` and `TagsContainerSummary` in `packages/expect/src/tags.ts` and `packages/expect/src/tags.test.ts` (not `TAG_REPORTER_HINT`); `packages/expect/src/index.ts` if a type is exported; `tagsLine` and the `tags` field in `packages/cli/src/summary.ts` and its tests; the report model and view that read the summary, if they do; `docs/cli.md` (the `tags` part of the `--json` output and the summary text); existing tests and `site/demo/` records that state the old shape, named: `e2e/tag-rules.e2e.test.ts` near lines 134-136 and `packages/cli/src/summary.test.ts` near lines 674-680 (the `tags` entries gain the `side` field).
Part of #1722
- **Additive public change: each entry of `tags` has a `side` field.** A web entry keeps its key, the container ID, and gets `side: "web"`. A server entry has the key `<container>/server` and `side: "server"`. A reader that looks up a container ID finds the web entry, as before. A run with web reports only has the same keys as 0.10, plus `side`.
- A server entry has `reports`, `fired` and `notFired: null`. `notFired` stays web-only (Decisions 3). The expected-tags hint (`reports: 0, hint`) is for the web side only, and has `side: "web"` too.
- The summary text prints a server entry on its own line, with the word `server`. Names are masked as before (`maskTagId`, `maskTagName`, `maskStatus`).
Invariants: A run with no server report has the same `tags` entries as 0.10, with `side: "web"` added. `notFired` is computed from web reports only. No tag name or status is printed unmasked. No record type changes.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| U110-1 | behaviour | Web and server reports for `GTM-PWTEST1` give two entries, `GTM-PWTEST1` with `side: "web"` and `GTM-PWTEST1/server` with `side: "server"`, each with its own counts. | `pnpm exec vitest run --project unit packages/expect/src/tags.test.ts`. It fails on `main`: one merged entry. |
| U110-2 | behaviour | A server report does not change `notFired` of the web entry. A server entry has `notFired: null`. | The same file. |
| U110-3 | regression | A run with web reports only has the same entries as before plus `side: "web"`. Existing summary and report tests change only by that field, and the PR lists each. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts packages/expect/src/tags.test.ts`. |
| U110-4 | quality bar | A planted fake tag name and status are masked in the summary text and the JSON of a server entry. | `summary.test.ts`. |

Acceptance: U110-1 passes, and fails on `main`. U110-3 passes.

### Wave 3

**E110 End to end: the stand-in container runs the server template (Part of #1722).** Round cap 4. Touches: `fixtures/site/src/stand-in-container.ts` and `stand-in-container.test.ts` (a Node shim that runs the shipped template after the vendor calls, under its declared permissions, opt-in by query); `fixtures/site/src/template-shim.ts` and its test only if the server shim shares its permission check; the stand-in rows in `fixtures/site/README.md`; `e2e/server-tag-reports.e2e.test.ts` (new) and the scenarios `e2e/scenarios/server-tag-reports-*.yml` (new).
Part of #1722
- The stand-in runs the text of `readServerTagReporterTemplate()` in a sandbox of the server APIs, with the permission check of T110. It gives the template the marker header from the request it got, so the shim shows the header gate works, and a request with no header is not reported. The report goes through the proxy, as a real container's `sendHttpRequest` would. Opt-in is by a query value on the request, so every existing server-container e2e is unchanged.
- The e2e runs a scenario against `fixtures/site` in `server` mode with the stand-in. The record has server `TagReport`s, with one tag that failed. A `tag` rule with `side: server` passes for the tag that ran and fails for one that did not. `--json` has the `GTM-PWTEST1/server` entry beside the web one. The container config forms never appear in the output.
- No Docker and no network. The test asserts first that the record holds the server reports and no `Request` for the report path.
Invariants: The existing stand-in tests and `e2e/server-container.e2e.test.ts` pass unedited. A run without the query has no server report. The stand-in shim never sends event data, consent state or a config form.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| E110-1 | behaviour | End to end: with the opt-in, the record has at least one `TagReport` with `side: "server"`, `client` set and a `failure` tag. It has no `Request` to the report path and no `unknownDestination` result for it. | `pnpm build`, then `pnpm exec vitest run --project e2e e2e/server-tag-reports.e2e.test.ts`. It fails on `main`: no server reports. |
| E110-2 | behaviour | `tag { side: server }` rules: one for a tag that ran passes, one for a tag the container did not run fails, and a rule with `side: web` is not affected. The tests assert the reports first. | The same file. |
| E110-3 | behaviour | Without the query, the same scenario has no server report and a `side: server` rule says `cannot evaluate` with `noServerTagReports` and the server hint. | The same file. |
| E110-4 | quality bar | A planted fake value in the event and the config is in the input first and absent from the record, `--json` and the output. | The same file. |
| E110-5 | regression | `e2e/server-container.e2e.test.ts` and the stand-in unit tests pass unedited. | `pnpm exec vitest run --project e2e e2e/server-container.e2e.test.ts` and `pnpm exec vitest run --project unit fixtures/site/src/stand-in-container.test.ts`. |

QA: After `pnpm build`, run the real stand-in against `fixtures/site` in `server` mode on the loopback host with the opt-in query, and read the stored record and `--json` only. Expect a server `TagReport` with `client` set, a `failure` tag and no `Request` to the report path. Then run it without the query and expect no server report.

Acceptance: E110-1 and E110-2 pass, and fail on `main`.

### Wave 4

**G110 Guides and design text for the server tag reporter (closes #1722).** Round cap 3. Touches: `docs/guide/tag-reports.md` (a section on the server reporter and what it cannot tell you); `docs/guide/server-container.md` (a section: install the template, the marker header, reading `<container>/server`); `docs/design.md` §3 (the diagram edge and the text that say the reports are "planned"), §8.3 (rewritten to what is built: the destination, the marker header and that it is not authentication, no consent state, no server "did not fire" list), §5.3 (the sentence that a push sent after its own navigation started is grouped with the next document: a push belongs to the document whose token it carries, and a new token is decided by push time), §4 (the `Result` row note list gains `noServerTagReports`), §11 (the tag row: a `side: server` rule with no server report is `cannot evaluate` with `noServerTagReports`; web keeps `noTagReports`), §8.5 (the sentence that says the reporter is planned and not built, and the `expectedTags` paragraph, which says the summary has a `<container>/server` entry with `notFired: null`), §4 (the `TagReport` row: `client` is set by the server reporter), §9 (the "Collector origin" bullet: the recording proxy also answers the path `/server-tag-report` of that origin, for the server reporter; and the "Server reads" bullet: the proxy also writes server `TagReport` records, not only `Request` records), §12 (the `template` command line: `tagreeve template web` and `tagreeve template server`) and §15 (the item for the server reporter moves out of Later); the `site/` page that lists the guides, if it states the reporter is not built.
Closes #1722
- The text says what the report holds (event name, client name, container ID, tag statuses), what it does not (event data, consent state, a list of server tags that did not run), and that the marker header is not a secret and not authentication.
- The text says the real sGTM behaviour is not yet tested: the field checks of this plan are named as open until the rc field test answers them.
- `docs/design.md` is a gated path and a maintainer merge. The entry edits only the lines above, which include the design lines that K110 and C110 make stale. No other entry edits `docs/design.md`.
Invariants: No code changes. Every command and option the guides name exists on the branch. The docs build and `pnpm docs:test` pass.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| G110-1 | behaviour | `git grep -n -F "planned and not built"` and the §3 "planned" labels for the server reporter are gone. §8.3 matches the built behaviour of T110 to E110. §4 no longer says `client` is reserved, §9 names the proxy path and the server reports, and §12 names `template server`. | `git grep -n` on `docs/design.md`, and the PR reads each. |
| G110-2 | regression | `pnpm docs:build` and `pnpm docs:test` pass. Every number and ID in `site/demo/*.reply.md` is in its record. | `pnpm docs:test`. |
| G110-3 | quality bar | The guides use plain, short sentences, no em dashes, and fake IDs only. | `pnpm lint`, and review. |

Acceptance: G110-2 passes. G110-1 holds on the PR head.

## Release

**RC110 Release prep for 0.11.0-rc.1.** Written as its own entry after every entry above has merged. The PR runs `scripts/bump-version.sh 0.11.0-rc.1`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.11.0-rc.1` section of `CHANGELOG.md` from the PR lines, the README "In 0.11.0-rc.1" line, design §15 item 11 and a new §15.11 "Differences in 0.11", and re-records `site/demo/` if `pnpm docs:test` shows a change. The release notes carry the part "Upgrading from 0.10" (see Flagged concerns for what it lists). `package.json` is gated, so the maintainer merges it, and CI publishes the release under `next`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, the "In 0.11.0-rc.1" line of `README.md`, the version lines of `README.md`, `docs/cli.md` and `docs/design.md`, the `## 0.11.0-rc.1` section of `CHANGELOG.md`, `docs/design.md` §15, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts` and `pnpm docs:test` pass on the release-prep PR.

**R110 Release prep for 0.11.0.** Written after the rc.1 field test and any fix PRs. A reporter field check fails when its answer differs from what T110, P110 and U110 assume: no report arrives, `tags[]` lacks `id`, `status` or `executionTime`, the marker header is unreadable, a report is lost inside the close wait, the template sends without the marker, or the summary lacks the server key. A failed check blocks R110 until a fix PR passes a retest of that check, or the maintainer records in the release notes a decision to ship with the named limit. Baseline drift found by the last check blocks R110 the same way, unless it is the gcd split of B110. R110 adds the field check results to the `## 0.11.0` section, as results only (After the PRs). It runs `scripts/bump-version.sh 0.11.0`, turns the `## 0.11.0-rc.1` section into `## 0.11.0` with the fix lines added, and updates the README line and design §15. It follows the same rules as RC110. CI publishes it under `latest` after the maintainer merges.

Touches: `package.json`, the "In 0.11.0" line and the version lines of `README.md`, the version lines of `docs/cli.md` and `docs/design.md`, the `## 0.11.0` section of `CHANGELOG.md`, `docs/design.md` §15, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts` and `pnpm docs:test` pass on the release-prep PR.

## After the PRs

After CI publishes each of 0.11.0-rc.1 and 0.11.0, run `node scripts/check-npm-dist-tag.ts <version>` and the install check in `AGENTS.md`.

The maintainer field-tests 0.11.0-rc.1 in `stub` mode with `--server-container`, supervised, with Docker. No agent does this. The list below is the field check for the server reporter. Each answer goes into the release notes as a result only: no real container ID, client name, tag name or other store value, as `AGENTS.md` rules. Where a value matters, the notes say its shape (for example "a name with spaces and parentheses") or use the fake IDs.

- **Does the reserved host reach the proxy?** With the local container, a `sendHttpRequest` to `collector.tagreeve.invalid` should go through the container's proxy settings to the recording proxy. Say whether a report arrives. If it does not, say what the container did with the host.
- **What does `tags[]` hold in the server `addEventCallback`?** Say whether each entry has `id`, `status` and `executionTime`, and whether `name` is available from tag metadata.
- **What does `getClientName()` return?** Say whether it is set for a GA4 client request and for another client, whether it is ever empty, and whether a client name with spaces or parentheses arrives as written.
- **Is the marker header readable?** Say whether `getRequestHeader('x-tagreeve')` returns the header that `routeToContainer` sent, and whether the container passes it through to the template with its own header names in lower case.
- **Timing.** Say whether the report arrives inside the close wait, within 1 s (`QUIET_MS`) of the later of the container's last call and the start of the close wait, and 5 s (`MAX_QUIET_WAIT_MS`) at most, on a slow event, and whether a report is lost at the end of a run.
- **Does a preview-environment config serve the template?** Run once with the live config and once with `--server-container` and a workspace preview config. Say which one serves a tag of the imported template.
- **A template published by mistake.** Confirm, with a normal request that carries no marker header, that the template sends nothing.
- **Read the tags summary.** Say whether `tags` shows both `<web container>` and `<server container>/server` for a run with both reporters (a real web and server container have different IDs), and whether the counts match GTM Preview.
- **Run a baseline made with 0.10.3 against 0.11.0-rc.1.** The baseline drift should be none, except a gcd split that was drift (B110). Read any drift.

## Flagged concerns

Upgrade notes (the "Upgrading from 0.10" part of the release notes lists these):

- **One new command form, `tagreeve template server [--json]`.** `template web` is unchanged. A script that calls `template` with no name still exits 2.
- **`tags` in `--json` and in the summary has a `side` field on each entry.** A web entry keeps its key and gets `side: "web"`. A server entry has the key `<container>/server`. A script that reads every key of `tags` as a container ID sees the new key on a run with server reports only.
- **Hash messages use the full vendor names.** A message that read "the Conversions API" now reads "Meta Conversions API" (#1485). A script that matches that text changes.
- **A gcd split with a count change is not drift.** A `run --baseline` that reported drift and exited 1 for `p x1` becoming `q x1` plus `r x1` now has no drift and exits 0. It still prints the gcd note (#1599).
- **The `unloadGap` flag can appear where it was lost.** A push a frame makes and then navigates at once is now kept with its own document. A run on a busy machine that lost the warning now has it (#1608).
- **The record stays at schema version 5.** No field is added. A 0.10 record reads as before.

Risks:

- **The marker header is not authentication.** Anyone who can send a request to a container can send `x-tagreeve: 1`. Its only job is that a template published by mistake sends nothing for real visitors. The report goes to a host that does not resolve and holds no event data, so a forged header exposes nothing beyond the tag statuses of that event.
- **Real sGTM behaviour is untested.** Whether `sendHttpRequest` reaches the proxy for a `.invalid` host, what the server `addEventCallback` reports, and whether `getClientName` holds anything are the open checks of design §8.3. The unit tests and the stand-in e2e prove the code against the documented API, not against Google's container. The rc field test answers them, and a failed check blocks R110 (see R110). A wrong answer changes the template, not the record.
- **A report can arrive after the close wait.** The recorder stops waiting after 1 s with no container call (`QUIET_MS`), and after 5 s in all at most. A tag that times out later is not reported, and a `tag` rule with `side: server` then says `cannot evaluate` or fails on a missing tag. The docs say so.
- **A server tag that sends no report looks the same as a template that is not installed.** For a `side: server` rule, `noServerTagReports` covers both, and its text names `tagreeve template server`.
- **`tag` rules with `side: server` are the only "did not fire" check.** Without a server `expectedTags`, the summary cannot list the tags that were expected and did not run. It lists only those that reported.
- **K110 changes what a document is for a push.** The token the page sends decides it, not the order in which Node handles the call. A token Node first sees after the next navigation was counted may use the push time (the named fallback), and the PR says whether that was needed. An unload-time send (`UNLOAD_BINDING`) is made after the navigation started by design, so it keeps the rule it has.
- **V110 changes message text.** Any user script that matches the old text breaks. It is an upgrade note.
- **A flaky test is reported, not patched.** `runner.test.ts`, `image.test.ts`, `run.test.ts`, `scripts/release-*.test.ts` and a timing case in `diff.test.ts` time out on some machines. #1680 is a flaky e2e test that this plan does not touch.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A server `expectedTags` input and a server "did not fire" list | The maintainer ruled it out of 0.11. `notFired` stays web-only, and `tag` rules with `side: server` catch a missing tag. A later release can add a server `expectedTags` if the field test shows a need. |
| The consent state the server saw, in the report | Dropped from design §8.3 for 0.11. G110 edits the text. The template would need a consent API of the server container whose output is not tested. |
| The server container's own outgoing requests in the report | The reporter shows only whether tags succeeded. The recording proxy already records the requests (§8.5). |
| Authentication for the marker header | The header is a gate for a template published by mistake, not a secret. A shared secret between the recorder and the container would need to reach the template, and the template file is public. |
| A second reserved host (`report.tagreeve.invalid`) | One path on the existing origin does the job (Decisions). |
| Installing or publishing the template through the GTM API | A non-goal. Tagreeve never calls the GTM API. |
| #362 an MCP server | A non-goal. AGENTS.md: CLI only. |
| #1680 flaky e2e test | In Backlog. A flaky test is reported, not patched. |
| The related cases of #1599 beyond the split | A gone tuple that splits into two different new tuples is the case B110 fixes. A gcd note with a real removal stays as the tests pin it. |
| The retry or a wait in the fixture for #1608 | The product fix (K110) replaces it. |
| Other Backlog issues | Not in the scope the maintainer set on 2026-12-03. |
