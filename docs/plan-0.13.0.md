# Plan for 0.13.0

0.13.0 is a minor release after 0.12.2. It fixes what the field test of 0.12.2 found, #1825, #1826 and #1827, and closes the largest gap left in `stub` mode, #1815 and #1828. All five were there before 0.12.2.

- **Decode a Meta web tag that sends to the server container (#1815).** A web tag sends Meta events to the server container as `GET /s?a=<base64 JSON>`. No decoder matches them, so `stub` mode sends them to the live server. They get a decoder and the vendor key `meta-sgtm`.
- **Do not flag the event ID that Meta's gateway plugin makes (#1825).** `possibleRealData` reads the hex part of `ob3_plugin-set_<64 hex>` as a hash of personal data, and a healthy run fails.
- **Name the field inside an encoded value (#1826).** A `possibleRealData` finding in a custom loader request names the loader's generated key. It names the inner field instead.
- **Print the network warnings after the startup checks (#1827).** A refused run no longer says first that requests go to the local container. One docs line explains GTM's usage pings.
- **Warn about undecoded encoded payloads on the site host (#1828).** In `stub` mode, a request to the site's own host that no decoder matches and that carries an encoded payload gets a warning-only flag.

The plan was written from `main` at `18a95be` ("Release prep for 0.12.2 (#1824)").

Each item is one PR. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.13.0-rc.1` under `next`, field-tested, and then as `0.13.0` under `latest`.

## Goals this release serves

From `docs/goals.md`, the users want trusted signals that tracking and consent still work after each change.

- V130 and U130 stop hits from reaching a live server unseen, and say so when one still does.
- E130 removes a failure that a healthy site cannot fix.
- F130 and W130 make a finding and a refusal say what to look at.
- Every result stays in `--json` for agents.

Non-goals this release comes close to:

- **Production monitoring.** U130 reads one test run. It adds no monitoring.
- **Legal advice.** U130 says that a request was not decoded and not stubbed. It does not judge it.
- **Output tuned for people first.** W130 changes the order of stderr lines. No JSON changes with it.

No entry touches a non-goal. V130 adds one vendor key and U130 adds one flag kind. The maintainer asked for both.

## Triage

Each claim about the code was checked against `main` at `18a95be`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1815 a Meta web tag sending `/s?a=<base64 JSON>` is not decoded | 0.13.0 | V130 | Each accept run sends 4 or 5 of these to the live server, with no flag on the site's own host. |
| #1825 the gateway plugin's event ID is flagged | 0.13.0 | E130 | The only failure of a healthy accept run. |
| #1826 a finding names the loader's key | 0.13.0 | F130 | The reader cannot tell which field is meant. |
| #1827 warnings before a refusal, and the usage pings | 0.13.0 | W130 | A wrong message, and one docs line. |
| #1828 no flag for an encoded payload on the site host | 0.13.0 | U130 | #1813 and #1815 were both silent for this reason. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939 | not built | none | A known limit and three features that the field test does not need. |
| #362 an MCP server | not built | none | `AGENTS.md`: CLI only. |

### Code facts

Checked against `main` at `18a95be`.

- **The request.** The field test records hold 602 readable requests of this shape. All are `GET` image requests whose last path segment is `s`, with the one parameter `a`, which decodes from base64 to a JSON object. Each has the strings `event_name`, `event_id`, `page_location`, `page_referrer`, `currency` (most) and `user_agent`, and an object `meta_data` with the string `pixel_id` (6 to 20 digits) and the booleans `ad_storage` and `ad_user_data`. `meta_data._fbp` and `meta_data._fbc` are there in some. `email`, `phone`, `address`, `firstname`, `lastname` and `postcode` are booleans, never values. Event names are `page_view`, `view_content`, `add_to_cart` and `InitiateCheckout`. The event ID equals the one of the Meta pixel hit, and of the gateway hit. No public doc of the request was found.
- **Decoders.** `directDecoders()` in `packages/decoders/src/direct-decoders.ts` is the list that `registry.ts` and the loader decoder use. `vendorKeys` in `decoder.ts` is the list of vendor keys a scenario may use, and a `--tracker-list` entry may not. `VENDOR_NAMES` in `packages/core/src/vendor-names.ts`, `PAGE_FIELDS` in `page-fields.ts`, `clickIdsOf` in `click-ids.ts`, `VENDORS` in `packages/expect/src/click-id-handover.ts` and `VENDOR_IGNORE` in `packages/expect/src/evaluate.ts` hold one entry per vendor. #1751 added `meta-gateway` to all of them.
- **Stubbing.** `isStubbedCollection` in `packages/recorder/src/stub.ts` stubs a request when `isCollectionEndpoint` holds. A decoder that matches is enough. `server` mode lets a `serverHosts` request through.
- **The path to the container.** `containerPathFor` in `packages/recorder/src/server-container/loader-path.ts` removes the `serverHosts` prefix, so `/path/s?a=...` goes as `/s?a=...` today.
- **Links.** `linkServerHits` in `packages/recorder/src/server-container/link.ts` links a server call to a browser hit with the same event ID and event name when exactly one fits. `eventIdOf` leaves out `meta-gateway`, because it repeats the pixel's event ID. An `InitiateCheckout` hit of the new vendor would be a second match. An undecoded request to the container also counts in `hasConcurrentRequest`, and a decoded one counts only when it shares a client ID with the call.
- **`doubleSend`** reads only the vendors in its `TAG_KEYS`, `ga4` and `meta`.
- **The real data scan.** `findForeignData` in `packages/expect/src/evaluate.ts` scans the URL, each query parameter (`leafTexts(queryOf(url))`), the body and `Hit.params`. Each text has a place name, and the best tier of each value gives the places of the finding. `scan` in `packages/core/src/identity.ts` decodes base64 on its own, so an encoded value is found, under the outer name. `HASH` matches 64 hex characters after any non-hex character, so `ob3_plugin-set_<hex>` matches. `meta` hits hold the ID in `params.eid`, gateway hits in `params.event_id`.
- **Stored flags.** The `possibleRealData` check reads the flags of the record first. `evaluate` scans again only the requests that have no such flag.
- **Startup order.** `resolveNetwork` in `packages/cli/src/run.ts` prints the server mode and live mode warnings while it resolves the mode. `runCommand` then runs `refuseSiteHostEntry`, `prepareServerContainer`, the test payment gates, `readBaseline` and `readGtmOverride`, and each can exit 2. `suiteCommand` in `suite.ts` does the same for each scenario.
- **Flags.** `buildFlags` in `packages/recorder/src/flags.ts` gives an undecoded data request `unknownDestination`, `platformHost` or `firstPartySubdomain`. A request to the exact site host gets none. `PROSE_KINDS` in `packages/cli/src/summary.ts` names the kinds whose detail ends in no URL. `maskValuePath` in `packages/decoders/src/sandbox.ts` masks value-like path segments, and `guardFieldName` in `fields.ts` masks a value-like name.
- **How often U130 would fire.** In the local records of `stub` runs, the undecoded requests to the site host with such a payload are 14 of #1815 and 52 of #1813, and no other.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #1815, #1825, #1826, #1827 and #1828. No other issue is built. See Triage.
2. **Schema.** The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. New within them: the vendor key `meta-sgtm` and the flag kind `undecodedPayload`. No new command, option, check, note value, JSON field or record field.
3. **V130, its own vendor key.** The key is `meta-sgtm` and its name is `Meta event to the server container`. Under `sgtm`, an exact count in an existing rule would break, and the hits are Meta events. `meta-gateway` is the precedent.
4. **V130, the match.** A request matches when its last path segment is exactly `s`, with any path in front, and `a` decodes with `decodeBase64Text` to a JSON object that has a non-empty string `event_name`, a non-empty string `event_id` and an object `meta_data` whose `pixel_id` is a string of 6 to 20 digits. The host and the method are not checked. Anything less stays unmatched, because `/s` is a common path, such as a search page.
5. **V130, the hit.** `event` is `event_name` as sent. `params` holds `pixel_id` and `event_id`. `ids` has `event_id`, and `fbp` and `fbc` when `meta_data._fbp` and `meta_data._fbc` are non-empty strings. `page` is `page_location`, and the referrer field is `page_referrer`. `fields` are the JSON paths of the payload. Consent is `unknown`, as for the other Meta vendors. `meta_data.ad_storage` and `ad_user_data` are not read as consent: every record has them as `true`, so nothing shows what a denied state looks like. The `body.only` ignore list is `user_agent`, `meta_data.ad_storage` and `meta_data.ad_user_data`.
6. **V130, links.** `eventIdOf` leaves out `meta-sgtm`, as it does `meta-gateway`, so the pixel hit keeps its exact link. `hasConcurrentRequest` treats the decoded request like every other decoded one.
7. **V130, click IDs.** `clickIdHandover` reads `fbp` and `fbc` of the new vendor, as it does for `meta-gateway`.
8. **One reader for encoded query values.** `packages/decoders/src/encoded-query.ts` exports `encodedQueryValues(url)`. It returns, for each query parameter whose value decodes with `decodeBase64Text` to a JSON object or to a path with a query (`/^\/[^/\s\\][\x21-\x7e]*$/` and a `?`), its name, its kind (`json` or `path`) and the decoded text. V130 adds it and uses it for `a`. F130 and U130 use it. The loader unwrap keeps its own rule and does not change.
9. **E130, the exact form.** Before the scan, `findForeignData` blanks a value that is exactly `ob3_plugin-set_` and 64 hex characters, case-blind, in these places only: `eid` in the query or form body of a request with a `meta` hit, the top-level `event_id` of the JSON body of a request with a `meta-gateway` hit, and the `eid` or `event_id` param of those hits. It is blanked in the whole-text readings of that request too. A bare 64-hex value in those fields, a longer or shorter hex part, and the same hex under another name are scanned as before.
10. **F130, the place name.** For a query parameter that `encodedQueryValues` returns, the scan also reads the inner fields: the query parameters of a decoded path, or the JSON paths of a decoded object. A value found in an inner field takes that field's name, through `guardFieldName`, and not the outer key. A value found only under the outer key keeps the outer key, so no finding is lost. The number of values a finding counts does not change. The raw `realData.places` follows, because it holds the same names.
11. **W130, the order.** `resolveNetwork` resolves and refuses, and prints no warning. A new exported `warnNetwork` prints the server mode and live mode lines with the same text. `runCommand` calls it after the last startup check that can exit 2 and before the browser starts. `suiteCommand` does the same, once per scenario as today, before the first cell.
12. **U130, the flag.** Kind `undecodedPayload`, in `stub` mode only. It covers a browser request that `undecodedDataHost` returns, whose host is the exact site host, that is not to a platform host, and that has a query parameter `encodedQueryValues` returns. There is one flag per path and parameter name, with all its request IDs. The detail is `<host><path>: <n> request(s) with an encoded payload in "<name>" matched no decoder, so stub mode did not stub them. Add the path to a tracker list (--tracker-list) to stub them.` The path goes through `maskValuePath` and the name through `guardFieldName`. The detail holds no value and no decoded text. The flag never fails a run.
13. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and R130 writes the section, with the field test of 0.12.2. The 0.12.2 section is not rewritten, because it is published.
14. **Closing keywords.** V130 closes #1815, E130 closes #1825, F130 closes #1826, W130 closes #1827 and U130 closes #1828. The plan PR has no closing keyword.
15. **Release.** `0.13.0-rc.1` under `next` first, because V130 and U130 judge requests that only a real store sends. `0.13.0` follows after the field test. This plan PR points the current-plan line of `AGENTS.md` here.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: V130, E130, W130"] --> W2["Wave 2: F130, U130"]
  W2 --> R["R130: release prep for 0.13.0-rc.1"]
  R --> FT["Field test"]
  FT --> RF["Release prep for 0.13.0"]
```

Two waves, then the release candidate, its field test and the final release.

- **Wave 1 holds V130, E130 and W130.** V130 adds a decoder and, in `evaluate.ts`, one entry of `VENDOR_IGNORE`. E130 changes `findForeignData` in the same file. W130 changes `run.ts`, `suite.ts` and the `serverContainerRejected` section of `docs/cli.md`. They share no file part.
- **Wave 2 holds F130 and U130.** Both need `encodedQueryValues` from V130. F130 edits the part of `findForeignData` that E130 edits, so it comes after E130. U130 changes `flags.ts`, `records.ts` and `summary.ts`, none of which F130 touches.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.13.0:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool, its server hosting provider or its text. New prose never names the server hosting provider. Existing identifiers and file names that hold it may be used in code as they are, and are not renamed. Tests use fixture terms only, such as `shop.example` and `/path/s`. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**V130 Decode a Meta web tag that sends to the server container (#1815).** Round cap 4. Touches: `packages/decoders/src/encoded-query.ts` (new) with `encoded-query.test.ts` (new); `packages/decoders/src/meta-sgtm.ts` (new) with `meta-sgtm.test.ts` (new); one entry each in `direct-decoders.ts`, `decoder.ts` (`vendorKeys`), `page-fields.ts`, `click-ids.ts` and `index.ts` of `packages/decoders/src`, with cases in `registry.test.ts`, `page-fields.test.ts` and `click-ids.test.ts`; `packages/core/src/vendor-names.ts` and its test; `VENDORS` in `packages/expect/src/click-id-handover.ts` with a case in its test; the `VENDOR_IGNORE` entry and its import in `packages/expect/src/evaluate.ts`, with a case in `evaluate.test.ts`; `eventIdOf` in `packages/recorder/src/server-container/link.ts` with cases in `link.test.ts`; a case in `packages/recorder/src/server-container/loader-path.test.ts`; a new fixture page `fixtures/site/public/meta-sgtm.html`, its route line at the end of the `pages` map in `fixtures/site/src/index.ts` and its row at the end of the page list in `fixtures/site/README.md`; `e2e/meta-sgtm.e2e.test.ts` (new) and `e2e/scenarios/meta-sgtm.yml` (new); the vendor key lists in `README.md` and `docs/cli.md` and the `body.only` ignore table of `docs/cli.md`; `site/src/lib/vendors.test.ts`.
Closes #1815
- Follows Decisions 3 to 8.
- The fixture page sends, as image requests with fixture IDs: one event to `/s?a=` on its own origin, one to `/pwpath/s?a=` on the mock server container host, one to `/s?a=` with base64 JSON that has no `meta_data`, and one to `/s?q=shoes`.
Invariants: Every other request decodes as on `main`. A matched request gives one hit and no tracker hit. The record keeps the URL as sent. No payload value is in `fields`, a message or a log.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| V130-1 | behaviour | A `GET` of `https://shop.example/s?a=<payload>` and of `https://shop.example/a/b/s?a=<payload>` each decode to one `meta-sgtm` hit with the event, `pixel_id`, `event_id`, page, `ids` and `fields` of Decision 5. Standard, url-safe and unpadded base64 give the same hit. | `pnpm exec vitest run --project unit packages/decoders/src/meta-sgtm.test.ts`. It fails on `main`. |
| V130-2 | error path | These stay unmatched by every decoder: `/s?q=shoes`, `/s` with no query, `a` that is not base64, base64 of text, of a JSON array and of cut JSON, and a payload without `event_name`, without `event_id`, without `meta_data`, or with a `pixel_id` that is a number or holds a letter. So do `/ss?a=<payload>` and `/s/x?a=<payload>`. Nothing throws. Each input is first checked to differ from a matching one in that point only. | The same file. |
| V130-3 | behaviour | `encodedQueryValues` returns the JSON value of `a` and the path of a loader key with their names and kinds, and returns nothing for a plain value, a base64 path with no `?`, base64 of binary data, and an invalid URL. | `pnpm exec vitest run --project unit packages/decoders/src/encoded-query.test.ts`. It fails on `main`. |
| V130-4 | behaviour | In `stub` mode, `run` of `meta-sgtm.yml` records two `meta-sgtm` hits whose requests have `outcome: stubbed`, and neither path reaches the fixture site or the mock host. The two other requests give no hit and are not stubbed. The test first checks that the record has all four requests. | `e2e/meta-sgtm.e2e.test.ts`. It fails on `main`. |
| V130-5 | behaviour | With the stand-in env of `e2e/server-host-path.e2e.test.ts` and `serverHosts: [127.0.0.1/pwpath]`, the container gets the second request as `/s?a=...`, and the hit is in the record. | The same file. The hit part fails on `main`. |
| V130-6 | behaviour | With a `meta` hit and a `meta-sgtm` hit that share the event ID and the event name `InitiateCheckout`, a `meta-capi` call with both links to the `meta` hit, `exact`, by `eventId`. With the `meta-sgtm` hit between a GA4 hit and the GA4 call that shares its client ID, the GA4 link stays `exact`. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/link.test.ts`. The first part fails without the `eventIdOf` change, and the test says so. |
| V130-7 | behaviour | `clickIdsOf` gives `fbp` and `fbc` of the payload, and `clickIdHandover` compares them with the `meta` hit. A `body.only` rule on `vendor: meta-sgtm` ignores the three names of Decision 5 and no other. | The unit tests of `click-ids`, `click-id-handover` and `evaluate`. They fail on `main`. |
| V130-8 | regression | A scenario may use `vendor: meta-sgtm`, and a `--tracker-list` entry with that vendor exits 2 with the message for a built-in key. | `registry.test.ts` and the tracker list tests. |

Acceptance: V130-1 and V130-4 pass and fail on `main`.
QA: on the fixture site, run `meta-sgtm.yml` in `stub` mode in text, `--json` and HTML, then with `--network server --server-container` and the stand-in env. Check the vendor name, the hits and the outcomes against `docs/cli.md`.

**E130 Do not flag the event ID that Meta's gateway plugin makes (#1825).** Round cap 3. Touches: in `packages/expect/src/evaluate.ts` one new function and its call in `findForeignData`, with cases in `evaluate.test.ts`; cases in `packages/recorder/src/flags-real-data.test.ts`; the `possibleRealData` bullet of `docs/guide/reading-results.md`.
Closes #1825
- Follows Decision 9.
Invariants: No other value, vendor or field is skipped. `dataLayer` pushes are scanned as on `main`. A finding for another value in the same request keeps its count, places and text.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| E130-1 | behaviour | A `meta` request with `eid=ob3_plugin-set_<64 hex>` in the query, one with it in a form body, and a `meta-gateway` request with it as `event_id` give no finding, and the `possibleRealData` check passes. | `pnpm exec vitest run --project unit packages/recorder/src/flags-real-data.test.ts packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| E130-2 | error path | Each of these still gives a finding: the same request with a foreign hashed email in another field, where the finding names that field only and counts one; a bare 64-hex `eid`; the prefix with 63 and with 65 hex characters followed by a foreign hashed email in another field; the same hex, without the prefix, in another field; and the full form in a field other than `eid` and `event_id`. | The same files. Each input is first checked to hold the value. |
| E130-3 | error path | The full form in `event_id` of a request of another vendor, and in a nested `x.event_id` of a gateway body, still gives a finding. | The same files. |

Acceptance: E130-1 passes and fails on `main`.

**W130 Print the network warnings after the startup checks (#1827).** Round cap 2. Touches: `resolveNetwork`, a new exported `warnNetwork` and its call in `runCommand` in `packages/cli/src/run.ts`; the call in `suiteCommand` in `packages/cli/src/suite.ts`; cases in `run.test.ts`, `suite.test.ts` and `project-config.test.ts`; in `docs/cli.md` the `serverContainerRejected` section.
Closes #1827
- Follows Decision 11.
- The existing tests that read a warning from `resolveNetwork` read it from `warnNetwork`. The warning text does not change. The PR body lists them.
- The docs line says that GTM's sampled usage pings, such as `/fps/<base64>/a?v=3`, hold no events, get a 400 from the local container and count as rejected, and that this is harmless.
Invariants: The text of each warning, the exit codes and the refusal messages do not change. A run that starts prints each warning once. A suite prints them once per scenario, as on `main`.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| W130-1 | error path | `run --server-container` with a bare site host exits 2 and stderr holds the refusal and no `Warning: server mode`. The same holds for a missing container config, a missing `--gtm-override` file and a missing baseline file. With `--network live` and a missing baseline file, stderr has no `Warning: live mode`. | `pnpm exec vitest run --project unit packages/cli/src/run.test.ts`. It fails on `main`. |
| W130-2 | error path | A suite with a store whose host a bare entry matches, and one with a missing baseline file, exit 2 with no `Warning: server mode`. | `pnpm exec vitest run --project unit packages/cli/src/suite.test.ts`. It fails on `main`. |
| W130-3 | regression | `warnNetwork` prints the texts of `main` for a hosted host with and without `--server-container`, a host with a path, a loopback host (nothing) and live mode. A `run` and a suite that start print them before the first browser start. | The same files, and `e2e/server-container.e2e.test.ts` unchanged. |

Acceptance: W130-1 and W130-2 pass and fail on `main`.

### Wave 2

**F130 Name the field inside an encoded value (#1826).** Round cap 3. Touches: in `packages/expect/src/evaluate.ts` the URL texts of `findForeignData` and `leafTexts` (an optional input for the decoded text), with cases in `evaluate.test.ts`; cases in `packages/recorder/src/flags-real-data.test.ts`; the `possibleRealData` bullet of `docs/guide/reading-results.md`.
Closes #1826
- Follows Decision 10.
Invariants: A request without an encoded query value gives the finding of `main`. No finding is lost or added, and no count of values changes. No message holds a value or a decoded text.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| F130-1 | behaviour | A loader request `https://shop.example/path/pwloader?k1=<base64 of /g/collect?...&uid=<foreign hash>>` gives a finding whose place is `uid` and not `k1`, in `detail`, in `realData.places` and in the check's message. Four such requests and four direct ones on the same host group as `uid at shop.example x8`. | `pnpm exec vitest run --project unit packages/recorder/src/flags-real-data.test.ts packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| F130-2 | behaviour | A foreign hash in `items[].item_id` of a `meta-sgtm` payload gives the place `items[].item_id` and not `a`. | The same files. It fails on `main`. |
| F130-3 | error path | A foreign value in the path part of the decoded text, with no inner field, keeps the outer key as its place. An inner name that looks like a value prints as `(other)`. A value that is both in an encoded parameter and in a plain one names both fields and counts once. | The same files. |
| F130-4 | regression | For each request in the existing tests of the two files, the number of values and the flagged request IDs equal those on `main`. | The existing cases pass. A changed place name is listed in the PR body. |

Acceptance: F130-1 passes and fails on `main`.

**U130 Warn about undecoded encoded payloads on the site host (#1828).** Round cap 3. Touches: `buildFlags` and one new function in `packages/recorder/src/flags.ts`, with cases in a new `packages/recorder/src/flags-undecoded-payload.test.ts`; the `FlagKind` list and the version comment in `packages/core/src/records.ts`; `PROSE_KINDS` in `packages/cli/src/summary.ts` with a case in `summary.test.ts`; a new fixture page `fixtures/site/public/undecoded-payload.html`, its route line at the end of the `pages` map and its row at the end of the page list in `fixtures/site/README.md`; `e2e/undecoded-payload.e2e.test.ts` (new) and `e2e/scenarios/undecoded-payload.yml` (new); the "First-party hosts:" paragraph and the "Tracker list:" paragraph of `docs/cli.md`; a short section in `docs/guide/reading-results.md`.
Closes #1828
- Follows Decision 12.
- The docs show a tracker list entry with `paths` for the site's own host, and say that an entry without `paths` would stub every data request to the site.
Invariants: No other flag changes. The flag never changes a verdict or an exit code. It holds no query value and no decoded text. `server` and `live` runs have no such flag.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| U130-1 | behaviour | Three `stub` mode image requests to `https://shop.example/path/t?d=<base64 JSON>` and one to `/path/l?k=<base64 of /x/y?z=1>` give two `undecodedPayload` flags with the detail of Decision 12, the right counts and all request IDs. | `pnpm exec vitest run --project unit packages/recorder/src/flags-undecoded-payload.test.ts`. It fails on `main`. |
| U130-2 | error path | No such flag for: a request that a decoder or the tracker list matches, a `meta-sgtm` request included; a script, document or style load; a subdomain, which keeps `firstPartySubdomain`; a third-party host; a platform host; a call from the server container; a plain query value, a base64 path with no `?` and a JSON body; and `server` and `live` mode. | The same file. Each input is first checked to give a flag once its one difference is removed. |
| U130-3 | privacy | With a value-like path segment and a value-like parameter name, the detail shows `(other)` for both. It holds no part of the encoded or the decoded text, in the record, the text summary, `--json` and HTML. | The same file, `summary.test.ts` and the e2e test. |
| U130-4 | behaviour | `run` of `undecoded-payload.yml` prints the flag once under `Flags`, and exits 0 when every rule passes. With a tracker list that names the path, the request is stubbed and the flag is gone. | `e2e/undecoded-payload.e2e.test.ts`. It fails on `main`. |

Acceptance: U130-1 and U130-4 pass and fail on `main`.
QA: on the fixture site, run `undecoded-payload.yml` in text, `--json` and HTML, then follow the docs to write the tracker list and run it again.

## Release

**R130 Release prep for 0.13.0-rc.1.** Round cap 2. Written as its own entry after the five entries have merged. It runs `scripts/bump-version.sh 0.13.0-rc.1`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.13.0-rc.1` section of `CHANGELOG.md` from the PR lines:

- An opening paragraph: `npm i -g tagreeve@next` installs this candidate; a minor release after 0.12.2; one new vendor key and one new flag kind; no new command, option, check or record field; the record stays at schema version 5 and `suite.json` at `suiteSchemaVersion: 3`; a 0.12.2 record reads as before.
- **New** (#1815, #1828) and **Fixes** (#1825, #1826, #1827), one item per issue, each naming its issue and PR.
- **Field test of 0.12.2**, from the summary below.
- **Upgrading from 0.12.2**, with every upgrade note under Flagged concerns, and the server image note: on arm64, run `tagreeve server-container build` after the install.
- **Known in 0.13.0-rc.1**: the items under "Known in 0.12.2" that still hold, without #1815 and without the line that there is no field test of 0.12.2.

The field test summary, in fixture terms: it ran 0.12.2 on one development store and two production stores, the production stores as a read-only visitor, and reran 0.12.1 for comparison. Two of the stores serve the server container under a path on the store's own host. No regression: the same rule results, consent matrix counts and container call counts on the store that uses a subdomain, except Google Ads `page_view`, 5 hits against 3. #1813 works: 218 loader requests in 15 runs under a path prefix, all decoded, none passed through. #1814 works in `run` and `suite`: the cart still gets its answer from the store, a bare site host exits 2, and 12 malformed entries were refused. #1816, #1817 and #1818 work as documented. Not exercised: the GTM override loader way under a path prefix, the server reporter in a GTM workspace, overlapping `serverHosts` prefixes, a wildcard host with a path, a prefix of more than one segment on a real store, checkout with payment, and a docker group permission error on Linux. It filed #1825 to #1827, and led to #1828.

It updates the README status and adds an "In 0.13.0-rc.1" block. It writes `docs/design.md`: the revision line, a §15 item for 0.13 and a new §15.13, the `meta-sgtm` row of §6, the new flag where §5.3 and §7 describe undecoded requests, the event ID rule and the inner field names in §13, the link rule in §4, and the field test of 0.12.2 in §15.12. It adds a `describe('0.13.0-rc.1')` block to `scripts/changelog-markers.test.ts`, as the earlier candidate blocks do. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so a person merges it, and CI publishes it under `next`. No agent publishes, tags or starts the release workflow.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.13.0-rc.1` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass.

## After the PRs

After CI publishes the candidate, run `node scripts/check-npm-dist-tag.ts 0.13.0-rc.1` and the install check in `AGENTS.md`.

The supervised field test of the candidate checks, on a real store:

- **V130.** `stub` mode stubs and decodes every `/s?a=` request, with and without a path in front, without a tracker list. With `--server-container` they reach the container, and the share of exact links does not drop against 0.12.2.
- **E130.** The accept run that failed on the plugin's event ID passes.
- **F130.** A finding in a loader request names the inner field.
- **U130.** How many `undecodedPayload` flags a run shows, and whether each one is a real gap.
- **W130.** A refused run prints no network warning.

`0.13.0` is then its own release prep PR. A problem found in the candidate is fixed first, in a new candidate when the fix changes code.

## Flagged concerns

Upgrade notes (the release notes list these):

- **New hits in `stub` mode.** On a site with this Meta web tag, its requests are now decoded and stubbed. They no longer reach the server container in `stub` mode. A baseline from 0.12.2 lacks the `meta-sgtm` keys, so the first compared run shows them as `added`. Save the baseline again. A rule with no `vendor` may count them.
- **A tracker list entry for that path stops matching.** A decoder wins over the tracker list, so a rule or a baseline on the custom vendor key finds no hits. Use `meta-sgtm`. An entry that uses `meta-sgtm` as its own key exits 2.
- **`clickIdHandover` reads one more vendor.** A run whose new hits hold another `fbp` or `fbc` than the pixel can now fail or warn.
- **Server links can change.** A decoded request no longer counts as an unknown concurrent one, so some probable links become exact.
- **A changed place name.** `possibleRealData` details and `realData.places` name the inner field in place of the outer key. A script that matches the old key changes.
- **Old records keep their flags.** `evaluate` on a 0.12.2 record still reports the plugin's event ID, because the flag is stored. Run again to clear it.
- **A new flag kind.** A script that fails on any flag sees `undecodedPayload`.
- **The stderr order changes.** The network warnings come after the startup checks.

Risks and decisions the maintainer should look at:

- **V130 rests on recorded requests, not on a vendor doc.** The match needs four fields, so a change by the tag's author makes the requests unmatched again. U130 then flags them on the site host.
- **E130 trusts a prefix.** Data put behind that exact prefix in an event ID field would be missed. The rule is limited to one form, two fields and two vendors.
- **U130 may fire on a site's own encoded parameters.** It did not in the field records. It is a warning only.

## Out of scope

| Item | Why it waits |
| --- | --- |
| Reading `meta_data.ad_storage` and `ad_user_data` as consent | Only `true` was seen. It needs a record of a denied state. |
| Linking a server call to the `meta-sgtm` hit | The event names differ between the two (`page_view` and `PageView`). The pixel hit already gives the link. |
| Decoding GTM's usage pings | They hold no events and no identifiers. |
| `undecodedPayload` in `server` mode, on a subdomain or for a request body | Not seen. A subdomain has `firstPartySubdomain`. |
| #1760, #1442, #935, #938, #939, #362 | See Triage. |
