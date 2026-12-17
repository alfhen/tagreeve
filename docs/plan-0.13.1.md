# Plan for 0.13.1

0.13.1 is a patch release after 0.13.0. It fixes what the field test of 0.13.0-rc.1 found: #1838, #1839, #1840, #1841 and #1842. None of them blocked 0.13.0. #1839 was there before 0.13.0.

- **Read the personal fields of a `meta-sgtm` payload (#1838).** `earlyIdentifiers` and `deniedIdentifiers` do not see a raw email, phone, name or address in the payload of a Meta web tag that sends to the server container.
- **Ignore the build hash in an error report of Meta's library (#1839).** `possibleRealData` can fail at random, because the report holds the URL of Meta's config script.
- **Read a Latin-1 payload (#1840).** A base64 payload that plain `btoa` makes from text such as `é` is neither decoded nor flagged, and goes out in `stub` mode.
- **Show the path of an `undecodedPayload` flag in the HTML report (#1841).** The flags table shows only the host.
- **Update `node-forge` (#1842).** `npm audit` reports it after an install.

The plan was written from `main` at `3f88ac0` ("Release prep for 0.13.0 (#1837)").

## Goals this release serves

From `docs/goals.md`:

- **Record what a site sends to each tracking vendor, for a scripted visitor, at each consent state.** I131 reports personal data that a `meta-sgtm` hit carries before an answer or after a reject. L131 decodes hits that pass unseen today.
- **Express expected behaviour as data, and report pass or fail with evidence.** E131 removes a failure that comes and goes with no change on the site.
- **Be safe by default: fake identities, no real payments, known collection endpoints stubbed, and every unknown destination flagged.** L131 stubs or flags a request that goes out with no word today.
- **Keep the core platform-neutral.** No entry depends on a platform.

Non-goals this release comes close to:

- **Output tuned for people first.** P131 changes the HTML report only. The text output and `--json` already hold the same detail, and neither changes.

No entry widens the product or touches a non-goal.

## Triage

Each claim about the code was checked against `main` at `3f88ac0`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1838 identifier checks miss personal fields in a `meta-sgtm` payload | 0.13.1 | I131 | A consent check passes while a raw email goes out. |
| #1839 `possibleRealData` fails at random on Meta's error report | 0.13.1 | E131 | A random failure makes a CI run unreliable. |
| #1840 a Latin-1 payload is not decoded and not flagged | 0.13.1 | L131 | The request goes out in `stub` mode with no flag. |
| #1841 the HTML report shows no path for `undecodedPayload` | 0.13.1 | P131 | The reader needs the path and the parameter to write a tracker list entry. |
| #1842 `npm audit` reports `node-forge` | 0.13.1 | R131 | 1.4.4 fixes every reported advisory. It was published on 2026-11-23, so it is past the two-week rule. The change is in gated files, as the release prep is. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939 | not built | none | A known limit and three new features. Not patch scope. |
| #362 an MCP server | not built | none | Excluded by the CLI-only rule of `AGENTS.md` and the non-goals. |
| #1499 pipeline ledger | not a release item | none | The pipeline's own run log, not product work. |

### Code facts

Checked against `main` at `3f88ac0`.

- **Identifier names.** `packages/decoders/src/identifiers.ts` lists names by class. `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` are on no list. `isIdentifierField(name, value)` is true for a listed name or a value of 64 hex characters. `withFields` in `fields.ts` stores the names that pass it in `Hit.idFields`. Names only are stored, never a value.
- **Identifier classes.** `identifierClass(name)` gives `analytics` for a name on no list. It has two callers: `identifierClasses` in `packages/expect/src/evaluate.ts`, which `deniedIdentifiersCheck` and `earlyIdentifiersCheck` share, and `judge` in `packages/cli/src/report/model.ts`, which marks the cells of the consent matrix and the report. None of them passes the vendor. So 64 hex characters in `email` of a `meta-sgtm` hit are judged by the analytics signal, and a raw `email` is not seen.
- **The payload sends `false`.** The tag sends `email: false` when it has no email. `jsonEntries` turns every leaf into text, so `false` is the text `false` by the time `withFields` sees it. Only the decoder still has the type.
- **The error report.** Meta's library can request `https://connect.facebook.net//log/error?...&s=<stack trace>`, with two slashes. The trace holds the URL of its config script with `hme=<64 hex characters>`. `findForeignData` in `evaluate.ts` skips a `script` request whose path passes `isLibraryLoadPath` (`packages/core/src/library.ts`). This path does not pass, so the parameter `s` is scanned. `withoutPluginEventId` in the same function is the model for blanking one value before the scan. `stable` keeps the texts before the blanking, because `findStableHashes` must not change.
- **Base64 text.** `decodeBase64Text` in `packages/decoders/src/base64.ts` reads the bytes as UTF-8 and returns undefined when the text holds a replacement character. `encodedQueryValues` in `encoded-query.ts` calls it. The `meta-sgtm` decoder, `undecodedPayloadFlags` in `packages/recorder/src/flags.ts` and the inner names of `findForeignData` all use `encodedQueryValues`. The custom loader unwrap and the Data Client decoder call `decodeBase64Text` on their own.
- **The flags table.** `flagViews` in `packages/cli/src/report/model.ts` gives kind, count and hosts. `flags` in `render.ts` prints them. Only `platformHost` has more, in a `<details>` list. The detail of an `undecodedPayload` flag names the host, the masked path and the parameter, and holds no value. `redactFlagDetail` in `summary.ts` is the rule for printing a flag detail.
- **`node-forge`.** `packages/recorder/src/server-container/ca.ts` is the only import. It makes and signs the local certificates of a `--server-container` run, with RSA keys from Node. It uses no TLS, HTTP or Ed25519 part. `package.json` and `packages/recorder/package.json` pin 1.4.2, and `deps.test.ts` checks that the two agree.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #1838 to #1842. No other issue is built. See Triage.
2. **Patch rules.** No new command, option, check, note value, vendor key, flag kind, JSON field or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. No entry changes a verdict or an exit code of a run that 0.13.0 judged right. Four changes can show on a site: I131 can fail `deniedIdentifiers` or warn with `earlyIdentifiers` where personal data goes out. I131 can also clear a failure, where a hashed field was judged by the analytics signal, or where `identifierFields` names one of the six fields, because the ads signal now decides. E131 can pass a run that failed at random. L131 can add `meta-sgtm` hits or an `undecodedPayload` flag for a Latin-1 payload.
3. **I131, which fields.** The names `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` at the top level of a `meta-sgtm` payload are identifiers when the value is a string that is not empty after a trim. `false`, `null`, a number, an object and an empty string are not. The same names in another vendor's hit are read as on `main`. In a nested object, in another query parameter or in a `POST` body of a `meta-sgtm` request, they add no name that `main` does not add. A value of 64 hex characters there is still stored by name, and is then judged by the ads signal, because the record does not say where the name came from.
4. **I131, the class.** The six names are ads identity for the vendor `meta-sgtm`, also when the value is 64 hex characters. `identifierClass` takes the vendor as an optional second argument, and both callers pass it. Without a vendor, or with another vendor, it answers as on `main`. A 0.13.0 record whose `meta-sgtm` hit has `email` in `idFields` is then judged by the ads signal too.
5. **I131, the marking.** The decoder marks the entry, because only it has the type. `withFields` adds a marked entry to `idFields`. No value is stored or printed.
6. **I131, the docs.** The class table of `docs/cli.md` names the six fields for `meta-sgtm`. The README example and `docs/guide/first-run.md` get one sentence: a Meta web tag that sends to your server container has its own vendor, `meta-sgtm`, so add it to the rule. The example rules and the recorded demos stay as they are, because the demo site has no such tag.
7. **E131, what is blanked.** Before the scan, on a request whose host is `connect.facebook.net` and whose path is `/log/error` after one or more slashes, every run of 64 hex characters after `hme=` in the query is blanked, with the `=` plain or percent-encoded once or twice. A trace repeats the script URL in each frame, so one replacement is not enough. The rest of the request is scanned as on `main`, so another hash, an email or a phone in the same report is still found. `stable` keeps the text before the blanking. The whole request is not skipped, because a page URL in the trace can hold personal data.
8. **L131, the fallback.** When `decodeBase64Text` gives nothing for a value that is valid base64, `encodedQueryValues` reads the bytes as Latin-1, and keeps the result only when it is a JSON object. The bytes are read with Node's `latin1` encoding, which undoes `btoa` exactly. `TextDecoder('latin1')` is windows-1252 and differs for some bytes. A UTF-8 text that holds a real replacement character also takes this way: its letters can come out wrong, but its field names are read, and it is no longer missed. A path needs no fallback, because a decoded path is ASCII. `decodeBase64Text` does not change, so the custom loader unwrap and the Data Client decoder behave as on `main`. A Latin-1 payload that has the four `meta-sgtm` fields is then decoded and stubbed, and any other one on the site's own host gets the flag.
9. **P131, the table.** For `undecodedPayload` the report lists each flag detail, through `redactFlagDetail` and escaped, in a `<details>` list like the one of `platformHost`. `summary.ts` already imports from `report/model.ts`, so the call is made in a way that adds no import cycle: `render.ts` calls it, or the helper moves to a file that both import. Other kinds print as on `main`.
10. **#1842 in R131.** `node-forge` goes to 1.4.4 in both `package.json` files and the lockfile. `@types/node-forge` stays. Dependency files and the release prep are both gated, so one PR saves the maintainer a merge. The update is its own commit.
11. **CHANGELOG.** No entry edits `CHANGELOG.md` or `docs/design.md`. Each PR body ends with `CHANGELOG: <one line>`, and R131 writes the section and the design text.
12. **Closing keywords.** I131 closes #1838, E131 closes #1839, L131 closes #1840, P131 closes #1841 and R131 closes #1842, each on its own line. The plan PR has no closing keyword.
13. **Release.** `0.13.1` under `latest`, with no release candidate, like 0.12.1 and 0.12.2. This plan PR points the current-plan line of `AGENTS.md` here.
14. **Who builds.** The maintainer asked for this release in the main session, so the agent-pr-pipeline builds it, as it built 0.13.0. Every other rule of `AGENTS.md` holds.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: I131, E131, L131, P131"] --> R["R131: node-forge and release prep for 0.13.1"]
```

One wave, then the release prep.

Wave 1 holds all four code entries. They share seven files. Each entry keeps to its own place, so the branches merge in any order:

- `packages/expect/src/evaluate.ts`: I131 changes `identifierClasses` and its two calls, E131 changes `findForeignData` and adds one helper above it.
- `packages/cli/src/report/model.ts`: I131 changes one line of `judge`, P131 changes `FlagView` and `flagViews`.
- `docs/cli.md`: I131 changes the `deniedIdentifiers` table, L131 the `undecodedPayload` text, P131 the report list, and E131 the `possibleRealData` text.
- `packages/expect/src/evaluate.test.ts`: I131 adds its cases directly after the last `deniedIdentifiers` case, E131 directly after `possibleRealData ignores hashes in script load URLs`.
- `packages/cli/src/report/model.test.ts`: I131 adds its case beside the cases on the `leak` mark, P131 directly after `platformHost flags carry counts per host`.
- `fixtures/site/src/index.ts`, the `pages` map: I131 puts its line directly after `/meta-sgtm`, L131 directly after `/undecoded-payload`.
- `fixtures/site/README.md`, the page table: I131 puts its row directly after the `/meta-sgtm` row, L131 directly after the `/undecoded-payload` row.

L131 changes no file of I131 in `packages/decoders/src/`, and its `meta-sgtm` case goes in `encoded-query.test.ts`.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.13.1:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool, its server hosting provider or its text. New prose says "the custom loader". Existing identifiers and file names that hold the provider's name are used as they are. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Patch rules.** See Decision 2.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**I131 Read the personal fields of a `meta-sgtm` payload (#1838).** Round cap 3. Touches: `packages/decoders/src/identifiers.ts` (a list of the six names for `meta-sgtm`, and the optional vendor argument of `identifierClass`), with cases in `identifiers.test.ts` (new); `FieldEntry` and `withFields` in `packages/decoders/src/fields.ts`, with cases in `fields.test.ts`; the payload entries in `decode` of `packages/decoders/src/meta-sgtm.ts`, with cases in `meta-sgtm.test.ts`; `identifierClasses` and its two calls in `packages/expect/src/evaluate.ts`, with cases in `evaluate.test.ts`; the `identifierClass` call in `judge` of `packages/cli/src/report/model.ts`, with a case in `model.test.ts`; a new fixture page `fixtures/site/public/meta-sgtm-identifiers.html`, its route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md`; `e2e/meta-sgtm-identifiers.e2e.test.ts` (new) and its scenario under `e2e/scenarios/` (new); in `docs/cli.md` the class table under `deniedIdentifiers`; one sentence each in `README.md` and `docs/guide/first-run.md` after the first example rule.
Closes #1838
- Follows Decisions 3 to 6.
- The new page sends, before any consent answer, one `/s?a=` request with a raw `email`, `phone` and `firstname`, one with 64 hex characters in `email`, and one with all six fields `false`, with fixture IDs. The scenario declares the page's email and phone under `identity`, and the 64 hex characters are the SHA-256 of that email, so `possibleRealData` finds nothing.
Invariants: The classes and `idFields` of every other vendor are as on `main`. No value reaches the record's hit, a message, the report or any output beyond the request URL the record already holds. `identifierFields` works as before for every other name and vendor.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| I131-1 | behaviour | A `meta-sgtm` hit whose payload has a raw `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` has the six names in `idFields`. | `pnpm exec vitest run --project unit packages/decoders/src/meta-sgtm.test.ts`. It fails on `main`. |
| I131-2 | error path | A payload with the six fields as `false`, `null`, `''`, `'  '`, a number or an object, and a payload with `email` only inside a nested object, add none of the six names to `idFields`. A `POST` body field `email` with a raw value adds none either. Each input is first checked to decode as one `meta-sgtm` hit. | The same file. |
| I131-3 | behaviour | `identifierClass('email', 'meta-sgtm')` is `adsIdentity`, `identifierClass('email')` and `identifierClass('email', 'meta')` are `analytics`, and `identifierClass('em', 'meta-sgtm')` is `adsIdentity`. | `pnpm exec vitest run --project unit packages/decoders/src/identifiers.test.ts`. It fails on `main`. |
| I131-4 | behaviour | With ads denied and analytics granted, `deniedIdentifiers` fails on a `meta-sgtm` hit with a raw `email` and names `meta-sgtm email`, for a raw value and for 64 hex characters. With ads granted and analytics denied it passes. Each hit comes from decoding a request with that payload, not from a hit built by hand. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| I131-5 | behaviour | `judge` marks such a hit `leak` with ads denied and analytics granted. | `pnpm exec vitest run --project unit` on the report model's test file. It fails on `main`. |
| I131-6 | behaviour | `run` of the new page gives an `earlyIdentifiers` warning that names `meta-sgtm` with `email`, `firstname` and `phone` and the ads signal, on the two hits with data and not on the third, and exits 0. No email, phone or hash is in stdout or stderr. | `e2e/meta-sgtm-identifiers.e2e.test.ts`. It fails on `main`. |

Acceptance: I131-1, I131-4 and I131-6 pass and fail on `main`.
QA: on the fixture site, run the new scenario in text and `--json`, and make the HTML report. Check the warning, the exit code and the marks against `docs/cli.md`, and check that no value is printed.

**E131 Ignore the build hash in Meta's error report (#1839).** Round cap 2. Touches: in `packages/expect/src/evaluate.ts` one new helper beside `withoutPluginEventId` and its call in `findForeignData`, with cases in `evaluate.test.ts`; one sentence in `docs/cli.md` where `possibleRealData` is described, and one in `docs/guide/reading-results.md` after the sentence on the plugin event ID.
Closes #1839
- Follows Decision 7.
Invariants: The `script` library rule, the plugin event ID rule, the inner names and `findStableHashes` behave as on `main`. A finding in any other request is as on `main`.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| E131-1 | behaviour | `findForeignData` finds nothing in a request to `https://connect.facebook.net//log/error?p=1&s=<trace>`, where the trace has two frames that each hold `https://connect.facebook.net/signals/config/100000000000001?v=2&hme=<64 hex>`, percent-encoded once, for an `image` and for a `fetch` request, and for one slash in the path. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| E131-2 | error path | The same request is still flagged when the trace also holds another 64-hex value under another name, or an email address that is not the run's own. `hme=<64 hex>` is still flagged on `https://connect.facebook.net/other?s=`, on `https://shop.example//log/error?s=` and on `https://connect.facebook.net.shop.example/log/error?s=`. Each input is first checked to hold the 64 hex characters. | The same file. |
| E131-3 | regression | The existing case `possibleRealData ignores hashes in script load URLs` passes unchanged, the `image` part included. | The same file. |

Acceptance: E131-1 passes and fails on `main`, and E131-2 passes.

**L131 Read a Latin-1 payload (#1840).** Round cap 2. Touches: `packages/decoders/src/encoded-query.ts`, and a new exported function in `packages/decoders/src/base64.ts` if the fallback needs one (`decodeBase64Text` keeps its behaviour), with cases in `encoded-query.test.ts`, and in `base64.test.ts` (new) for the new function; a new fixture page `fixtures/site/public/latin1-payload.html`, its route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md`; `e2e/latin1-payload.e2e.test.ts` (new) and its scenario under `e2e/scenarios/` (new); in `docs/cli.md` one sentence where `undecodedPayload` is described.
Closes #1840
- Follows Decision 8.
- The new page sends, on its own origin, one `/s?a=` request with the four `meta-sgtm` fields and one `/pwlatin?d=` request with another JSON object. Both payloads hold `é` and are encoded with plain `btoa`.
Invariants: Every value that decodes on `main` gives the same name, kind and text. The custom loader unwrap and the Data Client decoder are unchanged. The flag holds no part of the payload.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| L131-1 | behaviour | `encodedQueryValues` returns kind `json` with the right text for a JSON object with `é` in Latin-1, in standard and url-safe base64, and the `meta-sgtm` decoder decodes such a payload with the four fields. | `pnpm exec vitest run --project unit packages/decoders/src/encoded-query.test.ts`. It fails on `main`. |
| L131-2 | error path | Base64 of random bytes that are not UTF-8, of a Latin-1 JSON array, of a Latin-1 string and of a path with `é` and a query give nothing. `decodeBase64Text` still returns undefined for each. Each input is first checked to be valid base64 that is not valid UTF-8. | The same file. |
| L131-3 | regression | A UTF-8 JSON object with `é` gives the same text as on `main`, with no second reading. | The same file. |
| L131-4 | behaviour | In `stub` mode, `run` of the new page records the first request as one stubbed `meta-sgtm` hit, and gives one `undecodedPayload` flag for `/pwlatin` and parameter `d`. The test first checks that the record has both requests and that their payloads are not valid UTF-8. | `e2e/latin1-payload.e2e.test.ts`. It fails on `main`. |

Acceptance: L131-1 and L131-4 pass and fail on `main`.
QA: on the fixture site, run the new scenario in text and `--json`. Check the hit, the stubbed outcome and the flag against `docs/cli.md`.

**P131 Show the path of an `undecodedPayload` flag in the HTML report (#1841).** Round cap 2. Touches: `FlagView` and `flagViews` in `packages/cli/src/report/model.ts`, with a case in `model.test.ts`; `flags` and its host helper in `packages/cli/src/report/render.ts`, with a case in `render.test.ts`; `redactFlagDetail` and its helpers in `packages/cli/src/summary.ts`, only to move them to a new file beside it; `e2e/report-undecoded-payload.e2e.test.ts` (new), on the existing `undecoded-payload` scenario; in `docs/cli.md` the **Flags** bullet of the report section.
Closes #1841
- Follows Decision 9.
Invariants: Every other flag kind renders as on `main`. The report holds no query value and no part of a payload. `--json` and the text output do not change.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| P131-1 | behaviour | For two `undecodedPayload` flags, the flags table lists both details, with the path and the parameter name of each. | `pnpm exec vitest run --project unit` on the report's test files. It fails on `main`. |
| P131-2 | error path | A detail with `<script>` in the parameter name is escaped, and a masked path prints as `(other)`. | The same files. |
| P131-3 | behaviour | `report --html` of a run of the `undecoded-payload` scenario names each flagged path and parameter, and holds no payload value. The test first checks that the record has the flags. | `e2e/report-undecoded-payload.e2e.test.ts`. It fails on `main`. |
| P131-4 | regression | The rows of `platformHost` and `unknownDestination` are the same HTML as on `main`. | The report's test files. |

Acceptance: P131-1 and P131-3 pass and fail on `main`.
QA: make the HTML report of a run of the `undecoded-payload` scenario and check the table against `docs/cli.md`, in a narrow window too.

### Release

**R131 Update `node-forge` and prepare 0.13.1 (#1842).** Round cap 2. Gated: the maintainer merges it, and the merge publishes 0.13.1. Touches: `package.json`, `packages/recorder/package.json` and `pnpm-lock.yaml` (`node-forge` 1.4.4, its own commit); the files `scripts/bump-version.sh 0.13.1` writes; the `## 0.13.1` section of `CHANGELOG.md`; the README status line and one "In 0.13.1" entry; `docs/design.md` (the revision line, §15 item 13, §15.13 and the sections the four entries change: §5.3, §6, §11, §13 and the report text); a `describe('0.13.1')` block in `scripts/changelog-markers.test.ts`; `site/demo/` only if `pnpm docs:test` shows a change.
Closes #1842
- The CHANGELOG section has an opening paragraph, Fixes, Upgrading from 0.13.0 and Known in 0.13.1. Upgrading says that `deniedIdentifiers` can now fail, and `earlyIdentifiers` warn, on a `meta-sgtm` hit with personal data, that a failure judged by the analytics signal can clear for the six fields, that a Latin-1 payload can give new hits and a new flag, and that arm64 needs a new server image.
- Known in 0.13.1 repeats the Known in 0.13.0 items without the five that are fixed.
- The PR body lists what the field test must check, from "After the PRs".
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| R131-1 | behaviour | Both `package.json` files pin `node-forge` 1.4.4, the lockfile holds no other version, and the certificate tests pass. | `pnpm install --frozen-lockfile && pnpm exec vitest run --project unit packages/recorder/src/server-container`. |
| R131-2 | behaviour | An install of the packed release in a new folder gives an `npm audit` with no `node-forge` finding. | `npm pack`, then `npm i <tarball>` and `npm audit --json` in a temporary folder. Needs the network, so it is a check by hand and not a test. |
| R131-3 | behaviour | The release and docs checks pass. | `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test`. |

Acceptance: R131-1 to R131-3 pass.

## After the PRs

After CI publishes, run `node scripts/check-npm-dist-tag.ts 0.13.1` and the install check in `AGENTS.md`. The supervised field test then checks, on a real store:

- **I131.** A logged-in customer or a checkout whose Meta web tag payload holds an email: `earlyIdentifiers` or `deniedIdentifiers` names the field when it goes out too early. No run on a real store has seen a filled field yet.
- **E131.** No accept run fails on `s at connect.facebook.net`.
- **L131 and P131.** No new flag on real traffic, and the report shows the path when there is one.
- One plain GTM setup. If none is at hand, the field notes say that the fixture's plain GTM shop was the only plain case. The field test of 0.13.0-rc.1 had none.

## Flagged concerns

- **I131 can turn a passing run into a failing one.** `deniedIdentifiers` has severity `fail` by default. That is the point of the fix, and the upgrade notes say so.
- **The six names come from recorded requests.** The payload has no public doc. Another personal field under another name stays unseen, unless its value is 64 hex characters or `identifierFields` names it.
- **E131 trusts one name on one path.** A hash of personal data put under `hme` in that report would be missed.
- **L131 reads bytes that are not UTF-8 as Latin-1.** Text in another encoding can decode with wrong letters. Only names are stored, and the result must still be a JSON object.
