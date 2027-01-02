# Changelog

## 0.18.0-rc.1

`npm i -g tagreeve@next` installs this release candidate, and `npm i -g tagreeve` still installs 0.17.1. 0.18.0-rc.1 is the first candidate for 0.18.0, a minor release after 0.17.1. It has two changes from docs/plan-0.18.0.md, and one planned item is not in it. It adds one built-in check, and its `--json` gets one new key, in read-only runs only.

### Changed in 0.18.0-rc.1

- **Read-only runs finish (#1940, #1941).** In a read-only run, a write that a page sends in the background, such as a fetch, XHR, beacon or subresource request from any frame, is aborted, counted and no longer fails its step. A blocked top-frame navigation, such as a form post, still fails its step with the same message as before. A block while the browser closes is counted and no longer fails the run.
- **Shopify telemetry on the store's own origin.** In read-only mode, which is `--read-only` or a store's `readOnly: true` (also in `suite`), a write to `/.well-known/shopify/monorail/unstable/produce_batch` on the `--site` origin gets a local 204 and is recorded as stubbed, so it is not counted as a block. Outside read-only mode it is sent as before. The path is not in the platform host list.
- **`readOnlyBlocked` check.** On a read-only run it warns when a write was blocked and not sent, naming the masked host and path of up to 10 groups, such as `3 writes were blocked and not sent: 127.0.0.1/api/graphql.json POST x2`. It passes with `No write was blocked.` Set `options.builtins.readOnlyBlocked: fail` to fail the run, exit 1, after every step has run.
- **Read-only counts.** The summary of a read-only run that finishes says `Read-only: 3 writes blocked, 2 answered in the page.` Its `--json` has `readOnly: { blocked, answeredInPage }`. A run that ends at a blocked top-frame navigation stops before it prints a summary, so it has neither. The counts are numbers only. `answeredInPage` counts the writes the unload hook answered in the page without sending them.
- **Every item of a `[*]` path (#1898).** A `types` or `classes` rule on a `[*]` path must hold for every item of each array the path walks, in each selected push. An item without the path reads `absent`, and an empty array reads `absent` for the push. The `has` rule and the push shapes are unchanged.

### Upgrading from 0.17.1

- A `types` or `classes` rule with `[*]` can newly fail on upgrade, because each item must hold the path. To allow gaps, list `absent`, as in `classes: { "ecommerce.items[*].item_id": [numeric, absent] }`. A run that finds one item without `item_id` among three reads `found absent in 1 push (1 of 3 items)`.
- A read-only run that stopped on a blocked background write now finishes, and its `readOnlyBlocked` check reports the block. A scenario that needs such a block to fail the run sets `readOnlyBlocked: fail`.
- A 0.17.0 and 0.17.1 record, baseline, suite manifest and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version.

### Not shipped in 0.18.0-rc.1

- **J160, one JSON result for a failed run (#1899).** It did not clear its review within the two-round limit, so it is not in this candidate, and its issue stays open.

## 0.17.1

`npm i -g tagreeve` installs this release. 0.17.1 is a patch release after 0.17.0. It has no release candidate, and it adds no command, option, check or record field.

### Fixed in 0.17.1

- **Blocked tag scripts (#1947).** `tagScriptFailed` now counts a script from a `serverHosts` or built-in vendor host that Chromium ends with `net::ERR_BLOCKED_BY_ORB` and no response. Chromium ends such a load that way when the host answers with an HTML or JSON error page, or with plain text and `X-Content-Type-Options: nosniff`, and 0.17.0 passed it. For example, `gtm.js` with an unknown container ID answers 404 as `text/html`. The check now warns with `blocked by the browser, status unknown`, and fails the run where `tagScriptFailed` is set to fail. Other browser-blocked requests are not counted.
- **Pass result.** In `--json`, a passing `tagScriptFailed` result names the hosts it counted with their load counts, up to five and then `and N more hosts`. Plain output does not print the pass message. 0.17.0 said `All N tag script loads from vendor and server hosts answered.` Now the `--json` message reads, for example, `All 9 tag script loads answered: www.googletagmanager.com x8, sgtm.shop.example x1.`

### Upgrading from 0.17.0

A run with that ORB failure on a covered tag script now warns. Where `tagScriptFailed` is set to fail, that run now fails. A run whose scripts all load reads as before, apart from the `--json` pass message. No key is added to or removed from `--json`. On arm64 (Apple silicon), run `tagreeve server-container build` after upgrading, because the image is versioned: `run` and `suite` look for the image tagged 0.17.1. A tagging server on its own domain belongs in `serverHosts` in stub mode too, so its scripts are checked; see [tagScriptFailed](docs/cli.md#tagscriptfailed).

### Known in 0.17.1

- The read-only limit on Shopify stores from 0.17.0 stays until 0.18.0 (#1940, #1941).

## 0.17.0

`npm i -g tagreeve` installs this release. 0.17.0 is a minor release after 0.16.0. Its code is the same as 0.17.0-rc.1, which the field test below found ready except for read-only mode on a real store. Two planned items are not in it, and the last part names them and the read-only limit.

### New in 0.17.0

- **Suite diff (#1868).** `diff` compares two suite folders cell by cell, including status, result and recorded-hit changes. A folder and a record cannot be mixed.
- **Regional runs (#1870).** `run --region` sets a configured locale and time zone, and regional baselines are kept apart. It does not change the IP address. Suite regions and a proxy remain open.
- **Server container Google loads (#1902).** `serverContainerForward` warns when a Google load fails, and a baseline can warn when fewer destinations reach the proxy. Diagnostic pings no longer count as rejected requests.
- **Read-only mode (#1869).** Opt-in `--read-only` in stub mode blocks page HTTP writes except explicitly allowed same-origin fetches and XHRs. It does not cover WebSocket or WebRTC messages, browser-generated reports or pages that work around the hooks. On a Shopify store it stops in the first step; see Known in 0.17.0.
- **Missed container calls (#1912).** A container run records counts of late and incomplete vendor calls, not their URLs; calls arriving after recording remain outside the record.
- **Tag script failures (#1911).** `tagScriptFailed` warns by default when a vendor or server-host script answers an error status. It can be raised to fail.
- **Identity file (#1925, #1926, #1927, #1928).** The file includes Data Client `event_id`, `phoneDigitsSha256`, `runId` and each hit's `t`. A folder write check runs before recording; a later write failure still prints the text summary and record path.

### Field test of 0.17.0-rc.1

The candidate ran on two Shopify stores, in stub mode as a visitor with the banner accepted, with 10 visits per store. Each visit was the home page, the banner answer and one product page. The server container checks ran on loopback with the fixture's stand-in container and two destinations.

- The npm `next` tag served 0.17.0-rc.1, and the Git-tag install of the same tag printed 0.17.0-rc.1 and built the same files.
- `diff` of the 0.16.0 and 0.17.0-rc.1 suite folders exited 0. Each of the 4 cells changed only by the new `tagScriptFailed` check, absent in 0.16.0 and a pass in 0.17.0-rc.1. Hit counts matched in 3 of 4 cells. In the fourth, Google Ads page views went from 2 to 4, and two 0.17.0-rc.1 runs of that page gave 4 and 2, so the store varies.
- `run --region`: 4 runs recorded their region and set the browser language to `de-DE` or `en-US`. Their results matched the same runs without a region.
- Server container Google loads: with both destinations answering, the run passed. A 500 warned and named the status, and a reset warned. A held load ended the run in 4.1 s, against 31.3 s on 0.16.0. 0 of 10 requests counted as rejected, against 13 of 23 on 0.16.0, because 13 diagnostic pings are left out.
- `tagScriptFailed`: 0 warnings on either store. All 11 to 16 script loads of each run answered.
- Missed container calls: 6 of 6 accept runs had the Meta AddToCart call, and `unrecorded` read 0 late and 0 incomplete in each. A positive control read 1 late.
- Identity file: on the stores, 4 files were owner-only, each with its record's run ID. 92 of 92 hit times and 24 of 24 Data Client event IDs matched their requests, 12 of the IDs behind the custom loader. `phoneDigitsSha256` was Meta's form of the phone. None of the checked identity values or vendor IDs appeared in stdout, stderr or the HTML report. On the fixture, the event IDs, the hit times, a locked folder (exit 2 before recording) and a late write failure worked as documented.
- Read-only mode: 4 runs blocked 115 writes. None was sent, and no blocked write kept a body, a query or a header. But 0 of 4 runs got past the first step: each stopped in `start` with 1 hit, against 30 to 34 hits without `--read-only`. The blocked writes were the store page's own writes as it loads: 32 Shopify telemetry writes to the store's own origin, 18 other writes to that origin, 42 reads sent as POST to the store's API on other hosts, and 23 writes of an error reporter, a session-recording analytics service and a chat widget. Filed as #1940 and #1941.
- No write was seen to a cart, checkout, log-in, contact or password path.
- Found: no regression, so there is no 0.17.0-rc.2. The read-only finding limits where the mode can be used. It is not a leak: the mode is opt-in, a block fails the run with exit 2, and nothing blocked is sent.

### Upgrading from 0.16.0

The identity file gains four keys: `phoneDigitsSha256`, `runId`, `t` on each hit, and Data Client `event_id`. No existing key changes meaning. The change is additive: a reader that accepts unknown keys needs no change, but a reader enforcing an exact key set must add the four keys before reading a 0.17.0 file. The new `tagScriptFailed` check warns on a run that loads a broken script. A 0.16.0 record, baseline, suite manifest and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after upgrading because the image is versioned. From 0.17.0-rc.1 the code is the same, but the version is new, so on arm64 run `tagreeve server-container build` again: `run` and `suite` look for the image tagged 0.17.0.

### Known in 0.17.0

- Read-only mode stops on a Shopify store's first page. The storefront sends writes of its own while the page loads, read-only mode blocks them, and the first block fails the step. In the field test, 0 of 4 read-only runs got past the first step. One cause is Shopify's telemetry sent to the store's own origin (#1940). The rest are reads sent as POST, analytics, error reports and a chat widget, mostly to other hosts, which `readOnlyAllow` cannot allow (#1941). The fix is planned for 0.18.0. Read-only mode stays opt-in, and a run without it is unchanged.
- A160, the `[*]` rule change (#1898), is parked and not in 0.17.0. Its upgrade warning applies when it ships in a later release. J160, the JSON result for a failed hit wait (#1899), is parked and not in 0.17.0 either. Their issues stay open.
- Suite regions and a region proxy are not built, and #1870 stays open for them.
- The `node-forge` 1.5.0 exception to the two-week rule in `pnpm-workspace.yaml` stays until 2027-01-10. Removing the exclude is tracked in #1914.

## 0.17.0-rc.1

When 0.17.0-rc.1 was published, `npm i -g tagreeve@next` installed this release candidate, and `npm i -g tagreeve` still installed 0.16.0. 0.17.0-rc.1 is the first candidate for 0.17.0, a minor release after 0.16.0.

### New in 0.17.0-rc.1

- **Suite diff (#1868).** `diff` compares two suite folders cell by cell, including status, result and recorded-hit changes. A folder and a record cannot be mixed.
- **Regional runs (#1870).** `run --region` sets a configured locale and time zone, and regional baselines are kept apart. It does not change the IP address. Suite regions and a proxy remain open.
- **Server container Google loads (#1902).** `serverContainerForward` warns when a Google load fails, and a baseline can warn when fewer destinations reach the proxy. Diagnostic pings no longer count as rejected requests.
- **Read-only mode (#1869).** Opt-in `--read-only` in stub mode blocks page HTTP writes except explicitly allowed same-origin fetches and XHRs. It does not cover WebSocket or WebRTC messages, browser-generated reports or pages that work around the hooks.
- **Missed container calls (#1912).** A container run records counts of late and incomplete vendor calls, not their URLs; calls arriving after recording remain outside the record.
- **Tag script failures (#1911).** `tagScriptFailed` warns by default when a vendor or server-host script answers an error status. It can be raised to fail.
- **Identity file (#1925, #1926, #1927, #1928).** The file includes Data Client `event_id`, `phoneDigitsSha256`, `runId` and each hit's `t`. A folder write check runs before recording; a later write failure still prints the text summary and record path.

### Upgrading from 0.16.0

The identity file gains four keys: `phoneDigitsSha256`, `runId`, `t` on each hit, and Data Client `event_id`. No existing key changes meaning. The change is additive: a reader that accepts unknown keys needs no change, but a reader enforcing an exact key set must add the four keys before reading a 0.17.0 file. The new `tagScriptFailed` check warns on a run that loads a broken script. A 0.16.0 record, baseline, suite manifest and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after upgrading because the image is versioned.

### Known in 0.17.0-rc.1

A160, the `[*]` rule change (#1898), is parked and not in 0.17.0. Its upgrade warning applies when it ships in a later release. The JSON result for a failed hit wait (#1899) is also parked and not in this candidate. Suite regions and a proxy remain open under #1870. The `node-forge` 1.5.0 minimum-age exception remains until 2027-01-10 (#1914).

## 0.16.0

`npm i -g tagreeve` installs this release. 0.16.0 is a minor release after 0.15.2, with one new option and no new check or record field. Its code is the same as 0.16.0-rc.1, which the field test below found ready. Most of the planned 0.16.0 items are not in it, and the last part names them.

### New in 0.16.0

- **Identity file (#1871).** `run --identity-out <file>` writes, after the run, a JSON file with mode 0600. It holds the host, the run window, the fake identity with its hashes, and for each recorded hit with a listed value, its vendor, event and IDs. The table is fixed: GA4 `client_id`, `user_id`, `gclid` and `event_id`; Data Client `client_id` and `user_id`, direct or behind the Stape loader; Google Ads `gclid`, `gbraid`, `wbraid`, `user_id` and `event_id`; Meta `fbp`, `fbc` and `event_id`; Pinterest `event_id`. The export adds no value to the text output or to `--json`: they gain only the file's path and `identityOut`. A path in a missing folder, a folder, a link or an empty path exits 2 before the run starts.

### Field test of 0.16.0-rc.1

The candidate ran on two stores, in stub mode as a visitor with the banner accepted. Each store had two scenarios: a browse to one product page, and the same browse with planted click IDs.

- The npm `next` tag served 0.16.0-rc.1, and the Git-tag install of the same tag printed 0.16.0-rc.1 and built the same files.
- In all four runs, 0.15.2 and 0.16.0-rc.1 gave the same 15 results and the same hits by vendor and event.
- With `--identity-out`, each store's run wrote an owner-only file with exactly the documented keys, listing 15 to 19 hits. Every ID the record marks was in the file.
- In these runs, no exported identity value or ID appeared in the text summary, in `--json`, in stderr or in the HTML report. Results and hits matched the same run without the option.
- A missing folder, a folder, a link, an empty path and a path with a trailing separator each exited 2 before a run started. `suite` and `report` reject the option with exit 2.
- On the fixture, the installed npm package wrote the fixture's own IDs.
- No request went to a cart, checkout, log-in, contact or password path.
- Found: no regression and no defect, so no issue was filed.
- Not filed: the Data Client hits carry no `client_id` or `user_id`, so the file lists none of them, and their `event_id` is outside the fixed table. Widening the table is a choice for a later plan.

### Upgrading from 0.15.2

No configuration change. The option is off unless it is given. A 0.15.2 record, baseline, suite manifest and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade: the server image is tagged with the version, and `run` and `suite` reject an older image.

### Known in 0.16.0

These planned 0.16.0 items are not in this release, and their issues stay open: #1868 (diff of two suite folders), #1869 (read-only mode), #1870 (region runs), #1898 (every item of a `[*]` path), #1899 (a JSON result for a failed run), #1902 (load answers and a baseline destination count), #1911 (a warning for a tag script that answers an error status) and #1912 (server container calls the recording missed).

## 0.16.0-rc.1

When 0.16.0-rc.1 was published, `npm i -g tagreeve@next` installed this release candidate, and `npm i -g tagreeve` still installed 0.15.2. 0.16.0-rc.1 is a minor release after 0.15.2, with one new option and no new check or record field. It is the first candidate for 0.16.0. Most of the planned 0.16.0 items are not in it, and the last part names them.

### New in 0.16.0-rc.1

- **Identity file (#1871).** `run --identity-out <file>` writes, after the run, a JSON file with mode 0600. It holds the host, the run window, the fake identity with its hashes, and for each recorded hit with a listed value, its vendor, event and IDs. The table is fixed: GA4 `client_id`, `user_id`, `gclid` and `event_id`; Data Client `client_id` and `user_id`, direct or behind the Stape loader; Google Ads `gclid`, `gbraid`, `wbraid`, `user_id` and `event_id`; Meta `fbp`, `fbc` and `event_id`; Pinterest `event_id`. The export adds no value to the text output or to `--json`: they gain only the file's path and `identityOut`. A path in a missing folder, a folder, a link or an empty path exits 2 before the run starts.

### Upgrading from 0.15.2

No configuration change. The option is off unless it is given. A 0.15.2 record, baseline, suite manifest and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade: the server image is tagged with the version, and `run` and `suite` reject an older image.

### Known in 0.16.0-rc.1

These planned 0.16.0 items are not in this candidate, and their issues stay open: #1868 (diff of two suite folders), #1869 (read-only mode), #1870 (region runs), #1898 (every item of a `[*]` path), #1899 (a JSON result for a failed run), #1902 (load answers and a baseline destination count), #1911 (a warning for a tag script that answers an error status) and #1912 (server container calls the recording missed).

## 0.15.2

`npm i -g tagreeve` installs this release. 0.15.2 is a patch release after 0.15.1. It moves `node-forge` from 1.4.5 to 1.5.0, which has no published advisory, and `tldts` from 7.6.8 to 7.6.9. It adds no command, option, check, output shape or record field. The record stays at schema version 5, and `baselineSchemaVersion` and `configSchemaVersion` stay at 1. A 0.15.1 record, baseline and config read as before. To upgrade from 0.15.1, read the next sections.

### Fixes

- **`node-forge` 1.5.0.** The certificate package of `--server-container` moves from 1.4.5 to 1.5.0. A fresh install of 0.15.1 reports 14 advisories for 1.4.5, 6 of them high, and npm reports no fix because the version is pinned. 1.5.0 was published on 2026-12-27 and has no advisory. It passes the two-week rule on 2027-01-10. This release takes it early under a one-package exception to `minimumReleaseAge`, which is named in `pnpm-workspace.yaml` and ends on 2027-01-10. The exception covers only `node-forge` 1.5.0. Tagreeve uses `node-forge` only to make and sign the short-lived local certificate of a server container run.
- **`tldts` 7.6.9.** The domain library that reads the Public Suffix List moves from 7.6.8 to 7.6.9, the newest version at least two weeks old on the release prep. Its Public Suffix List data changes, so the registrable domain of some hosts can change. See Upgrading from 0.15.1.

### Field test of 0.15.1

The field test compared 0.15.1 with 0.15.0 on local pages, a server container and stores. The stores are not named here.

- **No regression on the stores.** The rule results and the consent matrix checks on the stores match 0.15.0, with no baseline drift, and no regression was found. The two items below marked as local probes were run on local pages.
- **Newline-separated JSON (#1880), local probe.** A body of two or more lines that each parse as JSON, sent with `fetch` or `sendBeacon`, gave 4 false `possibleRealData` failures on 0.15.0 and none on 0.15.1. A hash on a line, a line that does not parse and a blank line are still reported.
- **Prefetch of a file (#1881), local probe.** A `<link rel="prefetch">` of a `.js`, `.css` or `.woff2` file gave 5 false failures on 0.15.0 and none on 0.15.1, with and without `as`. A prefetch of an `.html` file and a hash in the query are still reported.
- **Save warning (#1900).** The sentence about the hit wait appears for a record that lost a consent race, and not for a record made with the hit wait. The saved baseline is the same as 0.15.0's.
- **Docs (#1897, #1901).** The docs of `[*]` paths are clearer, and the `evaluate` command is gone from the docs.
- **Not tested:** checkout, purchases, log-in, live network mode, Linux and Windows.

### Upgrading from 0.15.1

No configuration change. A 0.15.1 record, baseline and config read as before. The `tldts` update changes the registrable domain of some hosts, so a run may read a host as first-party or a vendor host differently from 0.15.1. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version.

### Known in 0.15.2

- On the fixture, a page that sends one GA4 page view and loads two scripts that answer 404 gives `Flags: none` and `Result: pass`, with exit 0. A warning for such a script was planned as V160 for 0.16.0. Superseded: 0.16.0 does not ship this, see its Known list.
- In 1 of 6 accept runs of the field test, the record holds no request for the container's Meta AddToCart call, which the other 5 runs had. The cause is not known. L160 for 0.16.0 is planned to count late or incomplete requests, and it will not count every absent call. Superseded: 0.16.0 does not ship this, see its Known list.
- A whole config URL that is percent-encoded in a query or form value is not decoded, so its build hash stays reported (#1882).
- For `types` and `classes`, every item must hold the path from 0.16.0, not only the items that hold the key (#1898). Superseded: 0.16.0 does not ship this, see its Known list.
- `--json` on a failed hit wait still prints nothing on stdout (#1899).
- A partly silent server container can pass `serverContainerSilent` with no warning (#1902).
- The `node-forge` 1.5.0 exception in `pnpm-workspace.yaml` ends on 2027-01-10. Removing the exclude is tracked in #1914.

## 0.15.1

`npm i -g tagreeve` installs this release. 0.15.1 is a patch release after 0.15.0. It adds no command, option, check, output shape or record field. It fixes the wording of three points of the 0.15.0 docs, and two gaps in the build-hash rules that the 0.14.2 field test found. The record stays at schema version 5, and `baselineSchemaVersion` and `configSchemaVersion` stay at 1. A 0.15.0 record, baseline and config read as before. To upgrade from 0.15.0, read the next sections.

### Fixes

- **`[*]` paths read only the items that hold the key (#1897).** The docs of `has`, `types` and `classes` say that a `[*]` path reads only the items that hold the key, so an item without it is skipped. A `types` or `classes` rule fails when any selected push has no item holding the path, as before. No rule changes.
- **The save warning hints at the hit wait (#1900).** When the differing consent tuples come from a hit that races a consent step, the warning of `baseline save` adds one sentence: a `wait: { hit }` step before the consent step keeps the tuple stable. The `--with` row of the docs says the same. No verdict or exit code changes.
- **The docs no longer describe an `evaluate` command (#1901).** The CLI has none. The server container paragraphs of `docs/cli.md` drop the references to it, and the sentence that gave a 0.14.2 record the silent-container warning.
- **A newline-separated JSON body is read line by line (#1880).** A body of two or more lines that each parse as JSON, such as a batch sent to a logging endpoint, has the build hash of a whole Meta config URL blanked on each line, as a single JSON document does. Other hashes in such a body stay reported. A body with a line that does not parse keeps today's path.
- **A prefetch of a script, stylesheet or font file is read as that load (#1881).** A `<link rel="prefetch">` reaches the scan as an `other` request with `sec-purpose: prefetch`. A GET of a `.js`, `.mjs`, `.css`, `.woff`, `.woff2`, `.ttf` or `.otf` file with that header is scanned by the file-name and folder rules of that load. This changes only that scanning: hashes in its query and in every other request are scanned as before, and any other `other` request keeps its type.

### Field test of 0.15.0-rc.1

The field test ran 0.15.0-rc.1 on two real stores, in `stub` mode, against the same scenarios as 0.14.2, with one product page and no cart, form, log-in, checkout or payment. The server container check ran against a local stand-in container, not on the stores. The results below name the fixture's `/plain/product` page where a fixture reproduces one.

- **No regression.** Both stores gave the same rule results on 0.15.0-rc.1 and 0.14.2, and the release was judged ready to ship as 0.15.0.
- **Hit wait (#1863).** On both stores the GA4 page view was recorded before consent in 20 of 20 runs, and the wait ended in 1.85 to 2.06 s.
- **Hit wait and a fast consent click (#1890).** On the fixture, a hit wait followed at once by `consent: accept` failed the rule `page_view` before `consent` in 5 of 5 runs. Fixed in 0.15.0-rc.2 and carried in 0.15.0: 10 of 10 runs passed.
- **Phone numbers (#1891).** A plus-sign phone value read `numeric`, so the rule `classes: { phone: phone }` could not pass. Fixed in 0.15.0-rc.2 and carried in 0.15.0.
- **Value classes (#1866), exceptions (#1865), optional keys (#1854), `mutatePushes` (#1867) and the silent container warning (#1879).** Value classes passed in 20 of 20 unchanged runs. One exception turned 5 `possibleRealData` findings into one WARN result. Baselines from several records passed 13 of 14 later runs; the one drift was a key that none of the records had, which is drift by design. A `mutatePushes` run drifted with 4 keys removed and exited 1. With a local stand-in container, `serverContainerSilent` passed with 15 calls, and a silent stand-in warned with counts only.
- **Not tested:** checkout, purchases, log-in, live network mode, Linux and Windows. A plain GTM setup is covered by the plain-GTM journey, `e2e/plain-gtm.e2e.test.ts`, which the e2e job of CI runs. The field test's own plain GTM case is not coverage of a real store.

### Upgrading from 0.15.0

No configuration change. A 0.15.0 record, baseline and config read as before. The `[*]` and save-warning changes are wording only. The two build-hash fixes can lower the number of `possibleRealData` findings for a run, since a newline-separated JSON body and a prefetch of a script, stylesheet or font file are read as the rules describe. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. Nothing else changes. The Public Suffix List pin stays at `tldts` 7.6.8, the newest version at least two weeks old when this release was prepared, so the list is unchanged.

### Known in 0.15.1

- A server container that loads only one of its destinations can pass `serverContainerSilent` with no warning. The cause is not proven. A study comes first, and a warning would come in 0.16.0 (#1902). Superseded: 0.16.0 does not ship this, see its Known list.
- For `types` and `classes`, every item must hold the path from 0.16.0, not only the items that hold the key (#1898). Superseded: 0.16.0 does not ship this, see its Known list.
- `--json` on a failed hit wait still prints nothing on stdout, and a suite cell reads `ERROR (exit 1)`. The JSON result of a failed hit wait is planned for 0.16.0 (#1899). Superseded: 0.16.0 does not ship this, see its Known list.
- A whole config URL that is percent-encoded in a query or form value is not decoded, so its build hash stays reported (#1882 stays open).

## 0.15.0

`npm i -g tagreeve` installs this release. 0.15.0 is a minor release after 0.14.2. It is 0.15.0-rc.2, which carries the two fixes of the 0.15.0-rc.1 field test, and it adds a wait for a recorded browser hit, rules on value classes, scoped exceptions for `possibleRealData`, baselines saved from several records, a step that changes `dataLayer` pushes and a warning for a server container that answers browser requests and sends no vendor call that Tagreeve decodes. The record stays at schema version 5, and its new fields are optional. `baselineSchemaVersion` and `configSchemaVersion` stay at 1. A 0.14.2 record, baseline and config read as before, with the one warning under Upgrading. To upgrade from 0.14.2, read the next sections.

### New in 0.15.0

- **Wait for a hit (#1863).** A `wait` step can wait for a recorded browser hit: `wait: { hit: { vendor, event?, host? }, timeout? }`. It counts hits whose request started at or after the start of the step before it. On timeout the step fails, naming the hit and the limit, and the run exits 1. Every other `wait` failure still exits 2. A call sent by a server container is decoded at close, so this wait does not see it.
- **Rules on value classes (#1866).** A `dataLayer` `must` rule takes `classes: { <path>: <class or list> }`. Every selected push must hold the path, and each string leaf there must have a listed class. So a value that turns into free text fails the rule unless `text` is listed. Messages name the path, the class and the push count, never a value.
- **Scoped exceptions for `possibleRealData` (#1865).** A scenario or the project config takes `exceptions: [{ check, host, path?, reason, until }]`. An exception waives the `possibleRealData` finding for one host and an optional path glob, with a reason and an `until` date at most 366 days ahead. A matched finding leaves the check and is reported as one WARN result per exception, with its reason and count. After its `until` date the exception stops applying, and the run prints a warning naming it. `--json` lists each exception with its source and match count.
- **Baselines from several records (#1854).** `baseline save --with <run.jsonl>` is repeatable, for records of one scenario, store, variant and consent cell. A key missing from any of them is saved as optional. On compare, a missing optional key is a note, not drift, but a key the run adds is still drift.
- **`mutatePushes` step (#1867).** A scenario step changes matching `dataLayer` pushes inside the test browser, before GTM sees them: `event`, `rename`, `drop` and `set`. It works in `stub` mode only, from that step to the end of the run. A run whose step changed no push warns, which makes the mutation check inconclusive. `baseline save` refuses every record from a run with a `mutatePushes` step, including one that changed no push.
- **Silent server container (#1879).** A server container run now warns with `serverContainerSilent` when the container runs without error, answers at least one browser request with a status below 400, did not reject most of the requests, and sends no vendor call that Tagreeve decodes. A `mustNot` rule that passed then reads cannot evaluate (WARN) when it has no note of its own, is not `sentBy: browser`, and is not a `tag`, `dataLayer` or `cookie` rule. When the run is silent and the container logged lines, the record keeps fixed diagnostic categories with their counts, never log text.

### Changed in 0.15.0

- A `mustNot` rule that passed on a silent server container, under the conditions in the New section, now reads cannot evaluate (WARN), so it no longer passes on no evidence. A `must` rule keeps its verdict. Exit codes are unchanged unless a check is set to fail.

### Fixes

- **Hit wait ends after its grace window (#1890).** A `wait` step for a recorded hit now ends one grace window after the matching hit, not at the hit itself. A consent step right after it keeps the hit before consent, so a fast consent click no longer fails a rule such as `page_view` before `consent`. The limit still applies to finding the hit.
- **International phone numbers class as `phone` (#1891).** A string of a plus sign and 8 to 15 digits, such as `+4512345678`, now has the class `phone`, so `classes: { phone: phone }` can pass for it. It used to read `numeric`. A bare digit run such as `4512345678` stays `numeric`.

### Field test of 0.15.0-rc.1

The field test ran 0.15.0-rc.1 on two real stores in `stub` mode, as a visitor with the consent banner accepted, with one product page and no cart, form, log-in, checkout or payment. It ran the same scenarios on 0.14.2 the same day. The server container check did not run on the stores: it ran against a local stand-in container. The findings below name the fixture's `/plain/product` page where a fixture reproduces one.

- **No regression.** Both stores gave the same rule results on 0.15.0-rc.1 and 0.14.2: 15 results on each store. The package installed through `next` and through the Git tag was the same build.
- **Hit wait (#1863).** On both stores the GA4 page view was recorded before consent in 20 of 20 runs, and the wait ended in 1.85 to 2.06 s. The smallest gap between the page view and the consent click was 87 ms.
- **Hit wait and a fast consent click (#1890).** On the fixture, a hit wait followed at once by `consent: accept` misclassified a recorded hit: the browser had sent the page view before consent, but the consent epoch began 15 to 32 ms after it, so the rule `page_view` before `consent` counted the hit after consent and failed. 5 of 5 runs failed. Fixed in 0.15.0-rc.2: 10 of 10 runs passed, with 53 to 55 ms between the page view and the consent epoch.
- **Value classes (#1866).** A `classes` rule (an item ID `numeric`, a currency code `currency code`) passed in 20 of 20 unchanged runs.
- **Exceptions (#1865).** On the fixture, one exception took 5 `possibleRealData` findings into one WARN result. An expired exception printed its warning once in each of 22 runs.
- **Baselines from several records (#1854).** A baseline saved from three records passed 13 of 14 later runs. The one drift was a key that none of the three records had, which is drift by design.
- **`mutatePushes` (#1867).** A run with a `mutatePushes` step drifted from the saved baseline with 4 keys removed, and exited 1 on both stores.
- **Silent server container (#1879).** With a local stand-in container, `serverContainerSilent` passed with 15 calls. A silent stand-in warned with counts only, and one destination passed with 5 calls.
- **Phone numbers (#1891).** A plus-sign phone value read `numeric`, never `phone`. Fixed in 0.15.0-rc.2: the rule `classes: { phone: phone }` passed, and a baseline saved from 0.15.0-rc.1 warned of the class change without drift.
- **Not tested:** a plain GTM setup on a real store, since the only plain GTM case is the fixture's, and checkout, payment, log-in and live network mode.

### Upgrading from 0.14.2

No configuration change. A run with none of the new options, steps, keys or flags behaves as it did on 0.14.2, with two exceptions for a server-container run. First, a healthy server-container run gains a `serverContainerSilent` result, which passes when the container sends a vendor call that Tagreeve decodes. Second, a silent container's `mustNot` rule that passed now reads WARN, as described above. The record and baseline files keep their format and read as before. A baseline saved before this release may warn of a class change for a plus-sign phone value. That is a warning, never drift. To clear it, save a new baseline from a fresh 0.15.0 run. The Public Suffix List data in `tldts` moves from 7.6.6 to 7.6.8, the newest version at least two weeks old at this release. No code changes. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade: the server image is tagged with the version, so the 0.14.2 image does not serve this release. On amd64 the command builds nothing.

### Known in 0.15.0

- A server container that fails to load one destination can pass `serverContainerSilent` with no warning. The cause is not proven, and it is not fixed in 0.15.0.
- A `[*]` path in `has`, `types` or `classes` reads only the items that hold the key. The docs say so in 0.15.1, and every item must hold the path for `types` and `classes` from 0.16.0. Superseded: 0.16.0 does not ship this, see its Known list.
- `--json` on a failed hit wait prints nothing on stdout. A suite cell reads `ERROR (exit 1)`, and `suite.json` does not name the step. Not fixed in 0.15.0.
- `docs/cli.md` describes an `evaluate` command that does not exist. Corrected in 0.15.1.

## 0.15.0-rc.2

`npm i -g tagreeve@next` installs this release candidate, and `npm i -g tagreeve` still installs 0.14.2. 0.15.0-rc.2 is 0.15.0-rc.1 plus two fixes from its field test. It changes no command, option, check, vendor key, flag kind or record field. The record stays at schema version 5, and `baselineSchemaVersion` and `configSchemaVersion` stay at 1.

### Fixes

- **Hit wait ends after its grace window (#1890).** A `wait` step for a recorded hit now ends one grace window after the matching hit, not at the hit itself. A consent step right after it keeps the hit before consent, so a fast consent click no longer fails a rule such as `page_view` before `consent`. The limit still applies to finding the hit.
- **International phone numbers class as `phone` (#1891).** A string of a plus sign and 8 to 15 digits, such as `+4512345678`, now has the class `phone`, so `classes: { phone: phone }` can pass for it. It used to read `numeric`. A bare digit run such as `4512345678` stays `numeric`.

### Upgrading from 0.15.0-rc.1

- A baseline saved before this release may warn of a class change for a plus-sign phone value. That is a warning, never drift. To clear it, save a new baseline from a fresh 0.15.0-rc.2 run.
- No configuration change. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version.
- The Public Suffix List data in `tldts` moves from 7.6.6 to 7.6.8, the newest version at least two weeks old at this release. No code changes.

## 0.15.0-rc.1

`npm i -g tagreeve@next` installs this release candidate, and `npm i -g tagreeve` still installs 0.14.2. 0.15.0-rc.1 is a minor release after 0.14.2. It adds a wait for a recorded browser hit, rules on value classes, scoped exceptions for `possibleRealData`, baselines saved from several records, a step that changes `dataLayer` pushes and a warning for a server container that answers browser requests and sends no vendor call that Tagreeve decodes, under the conditions in the New section. The record stays at schema version 5, and its new fields are optional. `baselineSchemaVersion` and `configSchemaVersion` stay at 1. A 0.14.2 record, baseline and config read as before. To upgrade from 0.14.2, read the next sections.

### New in 0.15.0-rc.1

- **Wait for a hit (#1863).** A `wait` step can wait for a recorded browser hit: `wait: { hit: { vendor, event?, host? }, timeout? }`. It counts hits whose request started at or after the start of the step before it. On timeout the step fails, naming the hit and the limit, and the run exits 1. Every other `wait` failure still exits 2. A call sent by a server container is decoded at close, so this wait does not see it.
- **Rules on value classes (#1866).** A `dataLayer` `must` rule takes `classes: { <path>: <class or list> }`. Every selected push must hold the path, and each string leaf there must have a listed class. So a value that turns into free text fails the rule unless `text` is listed. Messages name the path, the class and the push count, never a value.
- **Scoped exceptions for `possibleRealData` (#1865).** A scenario or the project config takes `exceptions: [{ check, host, path?, reason, until }]`. An exception waives the `possibleRealData` finding for one host and an optional path glob, with a reason and an `until` date at most 366 days ahead. A matched finding leaves the check and is reported as one WARN result per exception, with its reason and count. After its `until` date the exception stops applying, and the run prints a warning naming it. `--json` lists each exception with its source and match count.
- **Baselines from several records (#1854).** `baseline save --with <run.jsonl>` is repeatable, for records of one scenario, store, variant and consent cell. A key missing from any of them is saved as optional. On compare, a missing optional key is a note, not drift, but a key the run adds is still drift.
- **`mutatePushes` step (#1867).** A scenario step changes matching `dataLayer` pushes inside the test browser, before GTM sees them: `event`, `rename`, `drop` and `set`. It works in `stub` mode only, from that step to the end of the run. A run whose step changed no push warns, which makes the mutation check inconclusive, and `baseline save` refuses its record.
- **Silent server container (#1879).** A server container run now warns with `serverContainerSilent` when the container runs without error, answers at least one browser request with a status below 400, did not reject most of the requests, and sends no vendor call that Tagreeve decodes. A `mustNot` rule that passed then reads cannot evaluate (WARN) when it has no note of its own, is not `sentBy: browser`, and is not a `tag`, `dataLayer` or `cookie` rule. When the run is silent and the container logged lines, the record keeps fixed diagnostic categories with their counts, never log text.

### Changed in 0.15.0-rc.1

- A `mustNot` rule that passed on a silent server container, under the conditions in the New section, now reads cannot evaluate (WARN), so it no longer passes on no evidence. A `must` rule keeps its verdict. Exit codes are unchanged unless a check is set to fail.

### Upgrading from 0.14.2

No configuration change. A run with none of the new options, steps, keys or flags behaves as it did on 0.14.2, except for the silent server container verdict above. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade: the server image is tagged with the version, so the 0.14.2 image does not serve this release. On amd64 the command builds nothing.

## 0.14.2

`npm i -g tagreeve` installs this release. 0.14.2 is a patch release after 0.14.1. It fixes two false alarms of `possibleRealData`: a build hash in the config URL of Meta's library in a site's own telemetry (#1853), and a build hash in the folder name of a script, stylesheet or font load (#1872). It has no new command, option, check, vendor key, flag kind or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, and baselines stay at `baselineSchemaVersion: 1`. To upgrade from 0.14.1, read the next sections.

### Fixes

- **Meta build hash (#1853).** `possibleRealData` no longer reads the `hme` value of Meta's config URL as personal data when the whole value is that URL: the request URL, a whole query value, a plain form value, a multipart text part without a file name, or a JSON string. The other parameters of that URL are still scanned. A percent-encoded config URL and a config URL inside longer text are still reported.
- **Folder build hash (#1872).** On a `script`, `stylesheet` or `font` request that is not a vendor hit, a 64-hex build hash in a folder name that follows a name and a `-`, `_` or `.` is no longer flagged, for example `/extensions/<id>/<name>-<version>-<64 hex>/assets/loader.js`. The rule reads only that folder, so the query of the same request and other request types are scanned as before.
- **Advisories, as a follow-up to 0.14.1.** The forge repository lists 16 advisories fixed in `node-forge` 1.4.5, which 0.14.1 ships. They are on the forge repository's advisory page, https://github.com/digitalbazaar/forge/security/advisories: GHSA-v534-89xw-5wvm, GHSA-g43v-85q5-vxpx, GHSA-hvfg-x766-5wj9, GHSA-6pgf-8pq2-6hv6, GHSA-fmgx-xj44-xhxr, GHSA-c8g7-6j84-27x3, GHSA-ch2x-r546-f75q, GHSA-2j99-9xr9-8qvj, GHSA-c2f4-jhh5-6jxf, GHSA-7748-3pxh-4r6r, GHSA-mvv2-m5qf-cfcc, GHSA-x728-49rf-gm68, GHSA-fx9c-v7fv-x2gr, GHSA-3749-gxg9-4qm7, GHSA-m29p-c7xq-xwj3, GHSA-4f2g-8g52-xpr2. Two checks on 2026-12-21 both reported no listing against 1.4.4: `npm audit` on a scratch 1.4.4 install reported 0 vulnerabilities, and the field test found none in GitHub's global advisory database. Those checks are separate from the 16 IDs above, which come from the forge repository's own page, so the two results do not settle which advisories cover 1.4.4. Read each advisory on that page for its affected versions.

### Field test of 0.14.1

The field test ran 0.14.1 on one development store and two production stores, as a visitor, with every run repeated on 0.14.0 the same day. All three stores run on one shop platform.

- **No regression.** The package, `dist/cli.js`, the templates and the rules, is byte-identical to 0.14.0 apart from `node-forge` and `tldts`. The rule results, hit counts and consent matrix marks match 0.14.0. The one difference was the store's own GA4 timing race.
- **Server container.** `--server-container` with `node-forge` 1.4.5 builds on arm64. All 42 server calls (10, 22 and 10 in the three runs) were linked to a browser hit; none was unlinked.
- **`tldts`.** 87 hosts from earlier records keep their registrable domain.
- **Value classes (0.14.0), on a real store.** The field test found no raw pushed value in a saved baseline. It held event names and consent states, and no other pushed string. The classes are right: `numeric` IDs, `uuid` event IDs, `hash`, `date` and `currency code`. A second run against the baseline gives no class change. After a scenario step changed the store's pushes, `run --baseline`, `run --json`, `diff`, `diff --json` and `suite --baseline` all reported the same 3 class changes, as warnings only, with no value printed. Server mode output carries classes too.
- **Not tested:** a plain GTM setup, which none of the three stores is; a logged-in customer, a checkout or a payment; the `gid product` and `gid other` classes; and a store host under one of the changed `tldts` rules.

### Upgrading from 0.14.1

No configuration change.

### Known in 0.14.2

- The folder-name gap of #1872: a short prefix such as `u-<hex>/` in the folder of a script load still passes.
- The plain-value limit of #1853: a percent-encoded config URL and a config URL inside longer text are still counted.

## 0.14.1

`npm i -g tagreeve` installs this release. 0.14.1 is a patch release after 0.14.0. It updates two dependencies and adds the field test of 0.13.1 to the notes. It has no code change, no new command, option, check, vendor key, flag kind or record field. The record stays at schema version 5, and baselines stay at `baselineSchemaVersion: 1`. The Meta build hash fix (#1853) is not in this release. It moves to 0.14.2. To upgrade from 0.14.0, read the next sections.

### Fixes

- **`node-forge` 1.4.5.** The certificate package of `--server-container` moves from 1.4.4 to 1.4.5, which fixes advisories that cover 1.4.4 (#1849). 1.4.5 was published on 2026-12-14, so the project's two-week rule for a new dependency would allow it from 2026-12-28. This release takes it early under a one-package exception to `minimumReleaseAge`, which is named in `pnpm-workspace.yaml`. The exception covers only `node-forge` 1.4.5, and no other dependency.
- **`tldts` 7.6.6.** The domain library that reads the Public Suffix List moves from 7.6.4 to 7.6.6, the newest version at least two weeks old on the release prep. Its data changes 51 private suffix rules, which changes the registrable domain of some hosts. See Upgrading from 0.14.0.

### Field test of 0.13.1

The field test ran 0.13.1 on one development site and two production sites. It checked the fixes of 0.13.1 against 0.13.0-rc.1 and filed no issue.

- **No regression.** The rule results on both production sites and the marks in the consent matrix match 0.13.0-rc.1.
- **Filled personal fields.** The real Meta web tag sent filled fields for a fake customer: a hashed `email`, and `firstname`, `lastname`, `address` and `postcode`. All five were read as personal fields in `idFields`. 0.13.0-rc.1 read only `email` (#1838).
- **Decoding.** All 40 Meta web tag requests were decoded: 28 were answered by the stub and 12 by the local server container. Real traffic gave no `undecodedPayload` flag.
- **Made-up requests.** #1839, #1840 and #1841 were checked with made-up requests. Meta's library sent no error report of its own during the runs.
- **Server container.** 32 server container calls were seen, and none was left unlinked.

Not tested:

- A real logged-in customer, or a checkout.
- `phone`, and a raw `email`, from the real tag.
- `deniedIdentifiers` on a hit from the real tag after a reject. A hand-made request was used, because the sites send none then.
- A `POST` from the Meta web tag.
- The GTM override loader under a path prefix, the server reporter in a GTM workspace, a wildcard host with a path, overlapping `serverHosts` prefixes, and a Docker group permission error on Linux.
- A plain GTM setup. All three sites run on the same shop platform.

### Upgrading from 0.14.0

- **No new interface.** This release adds no check, option, flag kind or record field. `node-forge` is used only for the local certificates of `--server-container`.
- **The certificate package changed.** `--server-container` makes its local certificates with `node-forge` 1.4.5. Run `tagreeve server-container build` after the upgrade on arm64 (Apple silicon), as with earlier releases. On amd64 the command builds nothing.
- **The registrable domain of some hosts changes.** Tagreeve reads private suffixes, so `tldts` 7.6.6 changes the domain of a host under one of 51 rules: 50 are added and one, `hercules-app.com`, is removed. Under an added rule, a host that used to share the domain of its suffix's parent now has its own domain: `a.b.draftbit.page` was `draftbit.page` and is `b.draftbit.page`. A host that is itself a suffix, such as `site.hercules.cloud`, has no registrable domain now. The rules are: `*.hercules.cloud`, `*.litng.ai`, `*.loop32.app`, `*.strw.app`, `*.xver.run`, `1sol.pk`, `abasthan.app`, `api.myxclade.com`, `applippli.site`, `apps.aos.qa.quanticxusercontent.com`, `apps.aos.quanticxusercontent.com`, `artifen.site`, `bigscoots-staging.com`, `brainerce.app`, `c-om.kr`, `c-om.us`, `cans.page`, `digicompute.dev`, `draftbit.dev`, `draftbit.page`, `dyn.ninja`, `editor-canvas-dev.weweb.app`, `editor-canvas.weweb.app`, `elf.site`, `ferrite.run`, `flypod.page`, `foundable.app`, `framersandbox.com`, `frmr.app`, `hercules.cloud`, `hidns.cc`, `html2site.com`, `kgdrop.com`, `lifedb.host`, `litng.ai`, `loop32.app`, `mysoftr.app`, `myxclade.com`, `nanou.page`, `pdaspace.cz`, `preview.vekrunapp.com`, `production.weweb.app`, `skyscribe.site`, `staging.weweb.app`, `suddn.page`, `threadedstack.dev`, `visordeploy.com`, `xver.run`, `zite.so`, `zzo.kr`.
  None of the 9,154 hostnames in the repository's fixtures and docs is under a changed rule, so the repository's own tests do not exercise this change.

### Known in 0.14.1

The issues still open that you can meet are these. Items from 0.13 and earlier are in their own sections.

- A class names the form of a value, not the value. Two values of one form, such as two different numeric item IDs, read as the same class, so a change shows only when the form changes.
- The GID classes and a class change on a real shop have not been seen in a field test. They have unit and fixture tests at most.
- The card-select refusal test was reproduced on Linux with a DNS failure for a routed script request. Historical CI artifacts were unavailable, so that reproduction does not prove the cause of the specific run that failed (#1855).
- The six names come from recorded requests, not from a vendor doc. Personal data under another name of a `meta-sgtm` payload that is not in the `deniedIdentifiers` table of `docs/cli.md` is missed, and so is a number in one of the six fields, unless the value is 64 hex characters or `identifierFields` names the field.
- The build hash rule trusts the name `hme`. A hash of personal data put under that name in that error report would be missed.
- A payload that is neither valid UTF-8 nor Latin-1, or UTF-8 text that holds a replacement character, can decode with wrong letters. For a `meta-sgtm` hit this can change the event name and the page in the record.
- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The `meta-sgtm` match rests on recorded requests, not on a vendor doc. It needs four fields, so a change by the tag's author makes the requests unmatched again. In `stub` mode the request then gets an `undecodedPayload` flag on the site's own host.
- `undecodedPayload` may fire on a site's own encoded parameters. It is a warning only. It covers `stub` mode, the site's own host and a request URL, not `server` mode, a subdomain or a request body.
- The event ID rule trusts the plugin's prefix. Data put behind that exact prefix in an event ID field would be missed.
- The items listed as not exercised in the field test of 0.13.0-rc.1 have unit and fixture tests at most. No field test has covered overlapping `serverHosts` prefixes, a prefix of more than one segment or a Docker group permission error on Linux either.
- #1760 is not built, because no Microsoft doc names the other UET paths. The tracker list matches Microsoft UET on `bat.bing.com` at `/action/0` only. Add the other paths with `--tracker-list`.
- The Meta build hash in a site's own telemetry (#1853) is not fixed in this release. `possibleRealData` can still fail at random when a request copies the URL of Meta's config script into a field. The fix moves to 0.14.2.
- The items of the field test of 0.13.1 that were not tested have unit and fixture tests only: a phone and a raw email from the real tag, a `POST` from the Meta web tag, and `deniedIdentifiers` on a real hit after a reject.


## 0.14.0

`npm i -g tagreeve` installs this release. 0.14.0 is 0.14.0-rc.1 plus release prep, with no code change, and the field test of 0.14.0-rc.1 found no regression. It adds value classes to the `dataLayer` push shapes (#935), so a change in the form of a value shows in `diff` and in a baseline check without printing the value. It has no new command, option, check or record field. The record stays at schema version 5, and baselines stay at `baselineSchemaVersion: 1`. A 0.13.1 record and a baseline saved by 0.13.1 can still be read. To upgrade from 0.13.1, read the next sections.

### Field test of 0.14.0-rc.1

The field test ran 0.14.0-rc.1 as a visitor in `stub` mode, with no log-in, checkout, payment or handoff. It covered one shop site and the fixture's plain GTM shop, which was the only plain GTM setup. It ran 0.13.1 on the same site the same day for comparison. It filed no issue.

- **No regression.** In a consent matrix of accept, reject, none and withdraw, the rule results, the built-in check results and the consent matrix hits, events and fields match 0.13.1 for all seven vendors.
- **Value classes are stable.** Unchanged runs of the shop site gave no class change in `diff`, including a comparison with a 0.13.1 record. A baseline saved from one run and checked against the next gave no `dataLayer class change` warning. A baseline check of the second run did report drift, from the shop's own hits and cookie paths, not from classes. 319 of 471 push paths got a class. A run against a baseline saved by 0.13.1 warned once that classes were not compared.
- **Which classes.** Product, product group and variant IDs read `numeric`. A SKU reads `text`, and a list of mixed SKUs reads `numeric|text`. Currency codes read `currency code`. Prices are numbers and get no class, and a price sent as a string reads `text`. No ID was a GID. Apart from event names, epoch labels and consent states, no pushed string appeared in the baseline file, the `diff` output or the run output.
- **Plain GTM.** On the fixture's plain GTM shop, two runs and a baseline check gave no class change. `item_id` reads `text`, `currency` reads `currency code` and `value` is a number.
- **Not exercised:** the three GID classes, a class change on a real shop, the class change count of `suite --baseline`, a production store and `server` mode.

### Upgrading from 0.13.1

- **Exact-match JSON readers see new fields.** `run --json` gains `classes` on each string path of a push shape, and `diff --json` gains `classChanges` in its `dataLayer` section. Both are additive, and the record schema is unchanged. A script that checks for exact objects must allow them.
- **A baseline saved by 0.13.1 may have no classes.** A baseline that has a string path without `classes` still loads. The check compares the types as before, skips the classes of those paths and warns once: `dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.` A baseline with no string path gets no such warning. Save the baseline again to compare the classes.
- **Class changes are warnings, not drift.** When both sides carry classes, a path whose types match and whose classes differ makes `diff` report `changed`, so two runs can differ only in the form of a value. A baseline check prints such a change as a `dataLayer class change` warning. It never counts as drift and does not change the exit code. A path's `classes` is left out when it has no class. In `diff --json`, the `dataLayer` section may be absent; when it is present, its `classChanges` array is always there, empty when nothing changed.
- **A class outside the closed set is refused.** A baseline `dataLayer` section that holds one is invalid, and `run` exits 2 with the existing message.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.14.0

The issues still open that you can meet are those under "Known in 0.14.0-rc.1", except the field test, which this release replaces. In addition:

- A class names the form of a value, not the value. Two values of one form, such as two different numeric item IDs, read as the same class, so a change shows only when the form changes.
- The GID classes and a class change on a real shop have not been seen in a field test. They have unit and fixture tests at most.
- The card-select refusal test was reproduced on Linux with a DNS failure for a routed script request. Historical CI artifacts were unavailable, so that reproduction does not prove the cause of the specific run that failed (#1855).
- `npm audit` can report `node-forge` again. Version 1.4.5, published on 2026-12-14, fixes new advisories in 1.4.4, and the project takes a dependency version only after two weeks. Tagreeve uses `node-forge` only to make the local certificates of a `--server-container` run, with RSA keys it makes itself. The high advisories are about checking certificate chains, RSA operations with a public key from outside, and parsing DER, PEM or PKCS#12 data from outside. Tagreeve does none of these: the only data it parses with `node-forge` is the private keys it has just made. A later release updates it.

## 0.14.0-rc.1

`npm i -g tagreeve@next` installs this release candidate, and `npm i -g tagreeve` still installs 0.13.1. 0.14.0-rc.1 is a minor release after 0.13.1. It adds value classes to the `dataLayer` push shapes (#935). Each string leaf of a push gets one class from a closed set of 13, such as `numeric`, `currency code` or `gid variant`, so a change in the form of a value shows in `diff` and in a baseline check without printing the value. It has no new command, option, check or record field. The record stays at schema version 5, and baselines stay at `baselineSchemaVersion: 1`. A 0.13.1 record and a baseline saved by 0.13.1 read as before.

### New in 0.14.0-rc.1

- The `dataLayer` push shapes in `run --json`, in `pushGroups` and in baselines show a `classes` list beside the types of each string path. A class is one name from the closed set. It never holds a value, a length, a prefix or a hash of one. Numbers, booleans, `null`, objects and arrays get no class (#935, #1856).
- `diff` reports a class change on a path whose types match and whose classes differ, as `class change <path>: <a> -> <b>`. A type change on the same path counts as a type change only. A baseline check prints a class change as a `dataLayer class change` warning, never as drift (#935, #1856).

### Fixes in 0.14.0-rc.1

- The e2e test of the card-field select guard now runs on localhost. It forces the hosted guard for the refusal case, so it no longer depends on a DNS lookup of a localhost subdomain or on a non-loopback hostname. It failed now and then on `main` with `banner not shown` (#1851, #1855).

### Upgrading from 0.13.1

- **A baseline saved by 0.13.1 may have no classes.** A baseline that has a string path without `classes` still loads. The check compares the types as before, skips the classes of those paths and warns once: `dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.` A baseline with no string path gets no such warning. Save the baseline again to compare the classes.
- **A class-only difference sets `changed`.** When both sides carry classes, a path whose types match and whose classes differ makes `diff` report `changed`, so a run can differ from its baseline only in classes. A path's `classes` is left out when it has no class. In `diff --json`, the `dataLayer` section may be absent; when it is present, its `classChanges` array is always there, empty when nothing changed. The record schema is unchanged.
- **A class outside the closed set is refused.** A baseline `dataLayer` section that holds one is invalid, and `run` exits 2 with the existing message.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. On amd64 the command builds nothing.

### Known in 0.14.0-rc.1

The issues still open that you can meet are those under "Known in 0.12.2" and "Known in 0.12.1" below, except #1815, which is fixed, and the last item of the 0.12.2 list, which the field test of 0.12.2 replaces. In addition:

- No field test of 0.14.0-rc.1 has run yet.
- A class names the form of a value, not the value. Two values of one form, such as two different numeric item IDs, read as the same class, so a change shows only when the form changes.
- The card-select refusal test was reproduced on Linux with a DNS failure for a routed script request. Historical CI artifacts were unavailable, so that reproduction does not prove the cause of the specific run that failed (#1855).
- `npm audit` can report `node-forge` again. Version 1.4.5, published on 2026-12-14, fixes new advisories in 1.4.4, and the project takes a dependency version only after two weeks. Tagreeve uses `node-forge` only to make the local certificates of a `--server-container` run, with RSA keys it makes itself. The high advisories are about checking certificate chains, RSA operations with a public key from outside, and parsing DER, PEM or PKCS#12 data from outside. Tagreeve does none of these: the only data it parses with `node-forge` is the private keys it has just made. A later release updates it.
- The six names come from recorded requests, not from a vendor doc. Personal data under another name of a `meta-sgtm` payload that is not in the `deniedIdentifiers` table of `docs/cli.md` is missed, and so is a number in one of the six fields, unless the value is 64 hex characters or `identifierFields` names the field.
- The build hash rule trusts the name `hme`. A hash of personal data put under that name in that error report would be missed.
- A payload that is neither valid UTF-8 nor Latin-1, or UTF-8 text that holds a replacement character, can decode with wrong letters. For a `meta-sgtm` hit this can change the event name and the page in the record.
- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The `meta-sgtm` match rests on recorded requests, not on a vendor doc. It needs four fields, so a change by the tag's author makes the requests unmatched again. In `stub` mode the request then gets an `undecodedPayload` flag on the site's own host.
- `undecodedPayload` may fire on a site's own encoded parameters. It is a warning only. It covers `stub` mode, the site's own host and a request URL, not `server` mode, a subdomain or a request body.
- The event ID rule trusts the plugin's prefix. Data put behind that exact prefix in an event ID field would be missed.
- The items listed as not exercised in the field test of 0.13.0-rc.1 have unit and fixture tests at most. No field test has covered overlapping `serverHosts` prefixes, a prefix of more than one segment or a Docker group permission error on Linux either.


## 0.13.1

`npm i -g tagreeve` installs this release. 0.13.1 fixes what the field test of 0.13.0-rc.1 found, and updates one dependency. It has no new command, option, check, vendor key, flag kind or record field. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.13.0 record and a baseline saved by 0.13.0 can still be read. To upgrade from 0.13.0, read the next sections.

### Fixes in 0.13.1

- `earlyIdentifiers` and `deniedIdentifiers` see the fields `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` at the top level of a `meta-sgtm` payload when the value is a non-empty string. They are judged as ads identity, by the ads signal: `adUserData`, or `ads` when `adUserData` is unknown. 0.13.0 missed a raw value and judged a value of 64 hex characters by the analytics signal (#1838, #1847).
- `possibleRealData` no longer counts the build hash that Meta's library puts in its own error report, 64 hex characters after `hme=` in a request to `connect.facebook.net/log/error`. It made runs fail at random. The rest of the report is still scanned (#1839, #1845).
- A base64 payload in Latin-1, which plain `btoa` makes from text with a letter such as `é`, is read when it is a JSON object. A Meta web tag request of that kind is a `meta-sgtm` hit, and in `stub` mode another one on the site's own host gets an `undecodedPayload` flag (#1840, #1846).
- The flags table of `report --html` lists each `undecodedPayload` flag with its path and parameter name (#1841, #1844).
- `node-forge` is 1.4.4, which fixes the advisories that `npm audit` reported for 1.4.2 (#1842). See "Known in 0.13.1" for the newer ones.

### Upgrading from 0.13.0

- **`deniedIdentifiers` can now fail a run that passed.** This happens when a `meta-sgtm` hit carries one of the six personal fields after a reject or a withdrawal. The check fails by default. `earlyIdentifiers` can now warn when such a hit goes out before the visitor answers. Both name the field and never print its value. The `leak` mark of the HTML report follows the same rule. The fix is in the tag setup, not in the scenario.
- **A failure can also clear.** The ads signal now decides for the six fields when they hold a non-empty string. Where 0.13.0 judged such a field by the analytics signal, because it was hashed or because `identifierFields` names it, a hit with the ads signal granted and analytics denied now passes. A hit with `ads` granted and `adUserData` denied still fails. An empty field, which the tag sends as `false`, still fails there when `identifierFields` names it. This release finds the six fields without that option when they hold a non-empty string at the top level of the payload. Remove them from it if no other vendor needs them and the tag does not send them as a number, in a `POST` body or in another query parameter.
- **New hits and a new flag for Latin-1 payloads.** In `stub` mode a Meta web tag request with such a payload is now stubbed and counted, so a baseline can show `meta-sgtm` keys as `added`. Save the baseline again. Another such request on the site's own host gets an `undecodedPayload` flag, a warning only. In every network mode, a rule that names `meta-sgtm` can now fail on such a hit, and a `possibleRealData` finding inside such a payload names the inner field in place of the outer parameter.
- **Old records keep their flags, fields and check results.** A 0.13.0 record still holds a flag for the build hash, and lacks the new identifier names. Run again to update it. `tagreeve report` judges the six fields by the ads signal in an old record too, so the mark of a hashed field can change and differ from the stored check result.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.13.1

The issues still open that you can meet are those under "Known in 0.12.2" and "Known in 0.12.1" below, except #1815, which is fixed, and the last item of the 0.12.2 list, which the field test of 0.12.2 replaces. In addition:

- No field test of 0.13.1 has run yet. In the field test of 0.13.0-rc.1 the six personal fields were `false`, so a filled field has unit and fixture tests only.
- `npm audit` can report `node-forge` again. Version 1.4.5, published on 2026-12-14, fixes new advisories in 1.4.4, and the project takes a dependency version only after two weeks. Tagreeve uses `node-forge` only to make the local certificates of a `--server-container` run, with RSA keys it makes itself. The high advisories are about checking certificate chains, RSA operations with a public key from outside, and parsing DER, PEM or PKCS#12 data from outside. Tagreeve does none of these: the only data it parses with `node-forge` is the private keys it has just made. A later release updates it.
- The six names come from recorded requests, not from a vendor doc. Personal data under another name of a `meta-sgtm` payload that is not in the `deniedIdentifiers` table of `docs/cli.md` is missed, and so is a number in one of the six fields, unless the value is 64 hex characters or `identifierFields` names the field.
- The build hash rule trusts the name `hme`. A hash of personal data put under that name in that error report would be missed.
- A payload that is neither valid UTF-8 nor Latin-1, or UTF-8 text that holds a replacement character, can decode with wrong letters. For a `meta-sgtm` hit this can change the event name and the page in the record.
- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The `meta-sgtm` match rests on recorded requests, not on a vendor doc. It needs four fields, so a change by the tag's author makes the requests unmatched again. In `stub` mode the request then gets an `undecodedPayload` flag on the site's own host.
- `undecodedPayload` may fire on a site's own encoded parameters. It is a warning only. It covers `stub` mode, the site's own host and a request URL, not `server` mode, a subdomain or a request body.
- The event ID rule trusts the plugin's prefix. Data put behind that exact prefix in an event ID field would be missed.
- The items listed as not exercised in the field test of 0.13.0-rc.1 have unit and fixture tests at most. No field test has covered overlapping `serverHosts` prefixes, a prefix of more than one segment or a Docker group permission error on Linux either.

## 0.13.0

`npm i -g tagreeve` installs this release. 0.13.0 adds everything in 0.13.0-rc.1 (below). It is 0.13.0-rc.1 plus release prep, with no code change. It adds one vendor key, `meta-sgtm`, and one flag kind, `undecodedPayload`. It has no new command, option, check or record field. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.2 record and a baseline saved by 0.12.2 read as before. To upgrade from 0.12.2 or from 0.13.0-rc.1, read the next sections.

### What 0.13.0 adds

- A Meta web tag that sends its events to the server container, as `<path>/s?a=<base64 JSON>`, is decoded as a `meta-sgtm` hit. In `stub` mode it is stubbed, so it no longer reaches the server container. With `--server-container` it still reaches the container. `clickIdHandover` reads its `fbp` and `fbc`, and a scenario may name `meta-sgtm` as a vendor (#1815, #1832).
- In `stub` mode, a data request to the site's own host with an encoded payload that no decoder or tracker list entry matches gets an `undecodedPayload` flag. It holds no part of the payload, and it is a warning only (#1828, #1835).
- `possibleRealData` no longer flags the event ID that Meta's gateway plugin makes (#1825, #1831).
- A `possibleRealData` finding inside an encoded query value names the inner field, such as `uid`, in place of the outer key (#1826, #1834).
- A run or suite that is refused at startup prints only the refusal. The network warnings print after the startup checks (#1827, #1830).

The section 0.13.0-rc.1 below has the exact rules of each item.

### Field test of 0.13.0-rc.1

The field test ran 0.13.0-rc.1 on one development store and two production stores, the production stores as a visitor, with web GTM, a server container and a consent banner. It reran 0.12.2 on the production stores the same day. Two of the stores serve the server container under a path on the store's own host, and one uses a subdomain.

- **No regression.** On the production stores the rule results and hit counts match 0.12.2, except the new `meta-sgtm` hits, the count of Google Ads hits, and one random failure on 0.12.2, described under "Known in 0.13.0". The consent matrix has the same marks. Runs with the server container made the same number of calls, with 0 rejected requests. The accept run on the subdomain store has no same-day comparison, because the 0.12.2 run stopped on a failed click. The number of exact links varies from run to run on both versions.
- **`meta-sgtm` works on real stores.** All 78 requests of the Meta web tag were decoded, under a path and on a subdomain: 46 were stubbed in `stub` mode, and 32 reached the local container. None was sent before consent, after a reject or after a withdrawal (#1815).
- **The other changes work.** `undecodedPayload` gave no flag on real traffic, and made-up payloads were flagged with their values masked (#1828). An event without an ID, sent with Meta's own library, passes where 0.12.2 fails `possibleRealData` (#1825). Findings name the inner field (#1826). A refused start prints only the refusal and exits 2 (#1827).
- **Not exercised in the field test:** a logged-in customer, a checkout, a `POST` from the Meta web tag, `deniedIdentifiers` on a `meta-sgtm` hit after a real reject, the GTM override loader way under a path prefix, the server reporter in a GTM workspace, and a wildcard host with a path. All three stores run on the same shop platform, so the plain GTM shop of the test fixture was the only plain GTM setup.

### Upgrading from 0.12.2

- **The record stays at schema version 5.** No record field, command or option is added. `suite.json` does not change, and `baselineSchemaVersion` and `configSchemaVersion` stay 1.
- **Add `meta-sgtm` to your Meta rules.** A rule that names vendors, such as `{ vendor: [meta, google-ads], before: consent }`, does not cover the new key, so it still passes when the Meta web tag sends to the server container too early. Write `{ vendor: [meta, meta-sgtm, google-ads], before: consent }`. Do the same for a rule that forbids Meta hits after a reject or a withdrawal.
- **New hits in `stub` mode.** On a site with this Meta web tag, its requests are now decoded and stubbed as `meta-sgtm` hits. They no longer reach the server container in `stub` mode. A baseline from 0.12.2 lacks the `meta-sgtm` keys, so the first compared run shows them as `added`. Save the baseline again. A rule with no `vendor` may count them.
- **A tracker list entry for that path stops matching.** A decoder wins over the tracker list, so a rule or a baseline on the custom vendor key finds no hits. Use `meta-sgtm`. An entry that uses `meta-sgtm` as its own key exits 2.
- **`clickIdHandover` reads one more vendor.** A run whose new `meta-sgtm` hits hold another `fbp` or `fbc` than the pixel can now fail or warn.
- **A changed place name.** `possibleRealData` details and `realData.places` name the inner field of an encoded value in place of the outer key. A script that matches the old key changes.
- **Old records keep their flags.** A 0.12.2 record still holds the flag for the plugin's event ID, because the flag is stored. Run again to clear it.
- **A new flag kind.** A script that fails on any flag sees `undecodedPayload`. `diff` counts flags by host and kind, so a 0.12.2 record compared with a new one can show it as a change.
- **The stderr order changes.** The network warnings come after the startup checks.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Upgrading from 0.13.0-rc.1

- **No code change.** Records, `suite.json`, baselines and output are as in rc.1.
- **Add `meta-sgtm` to your Meta rules,** as described under "Upgrading from 0.12.2". The notes of rc.1 did not say so.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.13.0

The issues still open that you can meet are those under "Known in 0.12.2" and "Known in 0.12.1" below, except #1815, which is fixed, and the last item of the 0.12.2 list, which the field test of 0.12.2 replaces. In addition:

- `earlyIdentifiers` and `deniedIdentifiers` miss personal data in the fields `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` of a `meta-sgtm` payload. A value of 64 hex characters is found, but judged by the analytics signal and not the ads signal. In the field test the tag sent `false` in these fields.
- `possibleRealData` can fail at random on an error report of Meta's library, `https://connect.facebook.net//log/error`. Its parameter `s` can hold the URL of Meta's config script, with a build hash of 64 hex characters. The message then names `s at connect.facebook.net`. Run again.
- A payload whose base64 holds Latin-1 text, which plain `btoa` makes from text with a letter such as `é`, is not decoded. In `stub` mode it goes out, and it gets no `undecodedPayload` flag. The Meta web tag sends UTF-8.
- The flags table of `report --html` shows only the host for `undecodedPayload`. The path and the parameter name for a tracker list entry are in the text output and in the record.
- `npm audit` reports `node-forge`. Tagreeve uses it only to make the local certificates of a `--server-container` run, with RSA keys it makes itself. It does not use its TLS, HTTP or Ed25519 parts. A later release updates it.
- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The `meta-sgtm` match rests on recorded requests, not on a vendor doc. It needs four fields, so a change by the tag's author makes the requests unmatched again. In `stub` mode the request then gets an `undecodedPayload` flag on the site's own host.
- `undecodedPayload` may fire on a site's own encoded parameters. It is a warning only. It covers `stub` mode, the site's own host and a request URL, not `server` mode, a subdomain or a request body.
- The event ID rule trusts the plugin's prefix. Data put behind that exact prefix in an event ID field would be missed.
- The items listed as not exercised in the field test have unit and fixture tests at most, and `deniedIdentifiers` on a `meta-sgtm` hit has no test of its own. No field test has covered overlapping `serverHosts` prefixes, a prefix of more than one segment or a Docker group permission error on Linux either.

## 0.13.0-rc.1

`npm i -g tagreeve@next` installs this release candidate, and `npm i -g tagreeve` still installs 0.12.2. 0.13.0-rc.1 is a minor release after 0.12.2. It adds one vendor key, `meta-sgtm`, and one flag kind, `undecodedPayload`. It has no new command, option, check or record field. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.2 record reads as before. It fixes what the field test of 0.12.2 found, and closes the largest gap that was left in `stub` mode.

### New in 0.13.0-rc.1

- A Meta web tag that sends its events to the server container is decoded. A request whose last path segment is `s`, under any path, with a base64 JSON object in the query parameter `a` that holds an event name, an event ID and a pixel ID in `meta_data`, gives one `meta-sgtm` hit, named `Meta event to the server container`. In `stub` mode it is now stubbed, so it no longer reaches the server container. With `--server-container` it still reaches the container, with the `serverHosts` path prefix removed. The pixel hit keeps the exact event ID link, and a `meta-sgtm` request counts as another request to the container for the `concurrentRequest` reason. `clickIdHandover` reads its `fbp` and `fbc`. `body.only` ignores `user_agent`, `meta_data.ad_storage` and `meta_data.ad_user_data`. For a `POST`, the field names of the body are read too. A body that does not parse, or a payload nested too deep to read, makes the hit's fields incomplete, so a `body.only` rule that finds no field outside its list says `cannot evaluate`. A scenario may name `meta-sgtm` as a vendor. A `--tracker-list` entry with that key exits 2. The format comes from recorded requests, and no public doc was found (#1815, #1832).
- In `stub` mode, a data request (`fetch`, `xhr`, a beacon, an image or an `other` request) to the site's own host that carries a base64 JSON object, or a base64 path with a query, in a query value, and that no decoder or tracker list entry matches, gets an `undecodedPayload` flag. There is one flag per masked path, parameter name and kind. It holds no part of the payload, and it is a warning only: it never fails a run. `suite` prints it as a warning of the cell. A tracker list entry for the path stubs the request and removes the flag. The detail says so for a JSON payload, unless the path is masked or ends in a slash. For a path payload it says that the request looks like a custom loader request (#1828, #1835).

### Fixes in 0.13.0-rc.1

- `possibleRealData` no longer flags the event ID that Meta's gateway plugin makes, `ob3_plugin-set_` and 64 hex characters, in any letter case. The rule applies only in the event ID field of a `meta` request (`eid`) and of a `meta-gateway` request (the top-level `event_id`). Another value, another field, another vendor, a nested `event_id` and a `dataLayer` push are scanned as before (#1825, #1831).
- A `possibleRealData` finding inside an encoded query value names the inner field, such as `uid` or `items[].item_id`, in place of the outer key, in the flag detail, in `realData.places` and in the check's message. The outer key stays when no inner field holds the value. It finds no new value (#1826, #1834).
- The network warnings print after the startup checks. A run or suite that is refused at startup exits 2 with its refusal text and prints no warning. Each warning keeps its text and still prints before the recording starts. A suite prints it once for each scenario. `docs/cli.md` says that GTM's sampled usage pings hold no events, get a 400 from the local container, count as rejected and are harmless (#1827, #1830).

### Field test of 0.12.2

The field test ran 0.12.2 on one development store and two production stores, the production stores as a read-only visitor. It reran 0.12.1 for comparison. Two of the stores serve the server container under a path on the store's own host.

- **No regression.** The rule results, the consent matrix counts and the container call counts match on the store that uses a subdomain, except Google Ads `page_view`, 5 hits against 3.
- **The 0.12.2 fixes work on a real store.** #1813 works: 218 loader requests in 15 runs under a path prefix were all decoded, and none passed through. #1814 works in `run` and `suite`: the cart still gets its answer from the store, a bare site host exits with code 2, and 12 malformed entries were refused. #1816, #1817 and #1818 work as documented.
- **Not exercised in the field test:** the GTM override loader way under a path prefix, the server reporter in a GTM workspace, overlapping `serverHosts` prefixes, a wildcard host with a path, a prefix of more than one segment on a real store, checkout with payment, and a docker group permission error on Linux.

It filed #1825 to #1827, and it led to #1828. 0.13.0-rc.1 fixes all of them, and #1815.

### Upgrading from 0.12.2

- **The record stays at schema version 5.** No record field, command or option is added. `suite.json` does not change, and `baselineSchemaVersion` and `configSchemaVersion` stay 1.
- **New hits in `stub` mode.** On a site with this Meta web tag, its requests are now decoded and stubbed as `meta-sgtm` hits. They no longer reach the server container in `stub` mode. A baseline from 0.12.2 lacks the `meta-sgtm` keys, so the first compared run shows them as `added`. Save the baseline again. A rule with no `vendor` may count them.
- **A tracker list entry for that path stops matching.** A decoder wins over the tracker list, so a rule or a baseline on the custom vendor key finds no hits. Use `meta-sgtm`. An entry that uses `meta-sgtm` as its own key exits 2.
- **`clickIdHandover` reads one more vendor.** A run whose new `meta-sgtm` hits hold another `fbp` or `fbc` than the pixel can now fail or warn.
- **A changed place name.** `possibleRealData` details and `realData.places` name the inner field of an encoded value in place of the outer key. A script that matches the old key changes.
- **Old records keep their flags.** A 0.12.2 record still holds the flag for the plugin's event ID, because the flag is stored. Run again to clear it.
- **A new flag kind.** A script that fails on any flag sees `undecodedPayload`. `diff` counts flags by host and kind, so a 0.12.2 record compared with a new one can show it as a change.
- **The stderr order changes.** The network warnings come after the startup checks.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. On amd64 the command builds nothing.

### Known in 0.13.0-rc.1

The issues still open that you can meet are those under "Known in 0.12.2" and "Known in 0.12.1" below, except #1815, which is fixed, and the last item of the 0.12.2 list, which the field test above replaces. In addition:

- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The `meta-sgtm` match rests on recorded requests, not on a vendor doc. It needs four fields, so a change by the tag's author makes the requests unmatched again. In `stub` mode the request then gets an `undecodedPayload` flag on the site's own host.
- `undecodedPayload` may fire on a site's own encoded parameters. It is a warning only. It covers `stub` mode, the site's own host and a request URL, not `server` mode, a subdomain or a request body.
- The event ID rule trusts the plugin's prefix. Data put behind that exact prefix in an event ID field would be missed.
- The items listed as not exercised in the field test of 0.12.2 have unit and fixture tests only. The changes of 0.13.0-rc.1 have no field test yet.

## 0.12.2

`npm i -g tagreeve` installs this release. 0.12.2 is a patch release after 0.12.1, with the fixes from its field test. It has no new command, option, check, flag kind or record field. A `serverHosts` entry may now end in a path prefix. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.1 record reads as before.

### Fixes in 0.12.2

- The custom loader may sit under a path prefix. A loader URL whose path has one or more segments, such as `/<prefix>/<loader id>?<key>=<base64>`, is decoded when its one base64 value decodes to a path that a decoder knows. Before, only a one-segment path was read, so these hits passed through in `stub` mode, with no flag on the site's own host. With `--server-container`, such a loader request for `/g/collect` or `/data` goes to the container at its decoded path and counts in `loaderUnwrapped`. A request that a direct decoder already matches, such as `/g/collect` or a `/data` POST whose JSON body has `event_name` and `page_location`, is not read as a loader. The GTM override `loader` way now answers only a script request, for a loader path of any length (#1813, #1821).
- A `serverHosts` entry may end in a path prefix of one to four segments, such as `shop.example/path`, for a container that sits under a path on the site's own host. A segment holds letters, digits and `. _ ~ -`. An entry matches a URL when the host matches, case-blind, and the path equals the prefix or continues it after a `/`, case-sensitive. With `--server-container`, the longest matching prefix is removed before the request goes to the container, so `/path/g/collect` goes as `/g/collect` and `/path` goes as `/`. A loader under the prefix is unwrapped first. A request on the same host outside the prefix does not go to the container. The record keeps the browser's URL. With `--server-container`, an entry without a path that matches the site host, a wildcard included, exits 2 before the container or the browser starts: `options.serverHosts lists the site host <entry> without a path. --server-container would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as <entry>/path.` `suite` checks the `serverHosts` of every scenario against every target site and runs no cell when one is refused (#1814, #1823).
- For a server container that got no request, text output no longer prints the `note:` line above the `no request reached the server container` message, and the HTML report shows that message as the rule's note in place of the old hint. `run --json`, `suite.json` and the record keep `note: noServerTagReports` (#1816, #1822).
- A `vendorHostBlocked` flag for a `facebook.net` host, such as `connect.facebook.net`, names `meta, meta-gateway`, because Meta's library sends the gateway hits. So a whole-key `removed meta-gateway ...` drift line gets the ` (vendor host blocked)` mark too. A `facebook.com` host keeps `meta` only (#1817, #1820).
- `docs/cli.md` names the release once. For a final release, `scripts/bump-version.sh` no longer writes `The newest final release is <x>.` after `The current release is` (#1818, #1824).

### Field test of 0.12.1

The field test ran 0.12.1 on one development store and two production stores, as a read-only visitor on the production stores, with a consent banner and server-side tagging. It reran 0.12.0-rc.3 for comparison.

- **No regression.** The rule results and the consent matrix hit counts match 0.12.0-rc.3.
- **The 0.12.1 fixes work on a real store.** The `No request reached the server container` warning prints in `run` and for each suite cell, with the reject sentence only on the reject cell, and does not print when requests reach the container (#1805). The Docker access message comes for a socket that refuses the user and for a `docker` command that cannot run, with exit 2, and the other two Docker messages do not change (#1787). The ` (vendor host blocked)` mark came on 8 of 8 whole-key `removed` lines of three blocked vendors, in `run` and suite text, and on none in `--json`, `suite.json` or the HTML report (#1800). A forced failure was flagged with `net::ERR_NAME_NOT_RESOLVED`.
- **Not exercised in the field test:** the server reporter in a GTM workspace, a service worker that takes server requests, checkout with payment, a docker group permission error on Linux, `net::ERR_ADDRESS_INVALID`, `net::ERR_BLOCKED_BY_CLIENT` and one host with two codes.

It filed #1813 to #1818. 0.12.2 fixes all of them except #1815.

### Upgrading from 0.12.1

- **The record stays at schema version 5.** No record field, command or option is added. `suite.json` does not change, and `baselineSchemaVersion` and `configSchemaVersion` stay 1.
- **More hits in `stub` mode.** On a site whose custom loader sits under a path prefix, the loader hits are now decoded and stubbed. They no longer reach the server container in `stub` mode. A baseline saved on 0.12.1 lacks those keys, so the first compared run shows them as `added`. Save the baseline again. The other readers of the same unwrap function follow: the GTM override, the server container link, the `dataLayerNotHooked` flag, and the GA4 ID and click ID reads of `idHandover`, `clickIdHandover` and `doubleSend` now see those loader requests.
- **The GTM override `loader` way needs a script request.** A loader request that decodes to `/gtm.js?id=<container>` is answered with the preview build only when it is a script request, for a one-segment loader path too. A `fetch` or other data request is no longer answered or counted as applied.
- **A new refusal.** `--server-container` with a `serverHosts` entry without a path that matches the site host, a wildcard included, now exits 2 with `options.serverHosts lists the site host <entry> without a path. ...`. On 0.12.1 such a run sent the cart to the container and failed later. Without `--server-container` the entry works as before.
- **A new `serverHosts` form.** An entry may end in a path prefix, such as `shop.example/path`. A tool that reads the scenario file or `tagreeve/config.yml` and expects hosts only changes. A bare entry matches as before.
- **The idle note changes in text and HTML.** For a server container that got no request, text output drops the `note:` line above the message, and the HTML report shows the message as its note in place of the old hint. `--json` keeps `note: noServerTagReports`.
- **A changed flag detail.** A `vendorHostBlocked` flag for a `facebook.net` host names `meta, meta-gateway`. A script that matches the detail changes.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.12.2

The issues still open that you can meet are those under "Known in 0.12.1" below. In addition:

- #1815: a Meta web tag that sends `/s?a=<base64 JSON>` to the server host is not decoded. `stub` mode lets it through. On a first-party subdomain it gets a `firstPartySubdomain` flag, and on the site's own host it gets no flag.
- A `serverHosts` path prefix has no wildcard, such as `shop.example/*/collect`. List each prefix.
- The custom loader under a path prefix and the `serverHosts` path prefix have unit and fixture tests only. There is no field test of 0.12.2 yet.

## 0.12.1

`npm i -g tagreeve` installs this release. 0.12.1 is a patch release after 0.12.0, with three fixes for items the 0.12.0 release candidates left open. It has no new command, option, check, flag kind or record field. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.0 record reads as before.

### Fixes in 0.12.1

- A `--server-container` run warns on stderr when the container ran with no error and no browser request to a `serverHosts` host was routed to it: `Warning: No request reached the server container. No request to serverHosts (<hosts>) was routed to it. Check that the site still sends to that host.` `suite` prints it for each cell, and a reject cell adds `A reject cell may send nothing by design.` A request that a service worker took and a send while the page unloads do not count. A `side: server` tag rule with no server report then says `no request reached the server container` and points to `options.serverHosts`, instead of naming a config that serves the published version (#1805, #1808).
- When Docker refuses access, `run --server-container` and `server-container build` say `Docker is installed, but it refused access. Check that this user may run the docker command and use the Docker socket, then try again.` This covers a Docker socket that refuses the user and a `docker` command that cannot run. Before, the message asked you to start Docker. Docker's own error text is never printed (#1787, #1809).
- In text output, a whole-key `removed` drift line ends with ` (vendor host blocked)` when a `vendorHostBlocked` flag of the same run names that vendor. This is in `run --baseline` and in the suite "Baseline drift" block. A `removed tuple`, `added` or `count` line gets no mark. The mark says the host was blocked, not that the block caused the removal (#1800, #1810).

### Upgrading from 0.12.0

- **The record stays at schema version 5.** No record field, command or option is added. `suite.json` does not change.
- **A new stderr warning.** A `--server-container` run in which no browser request to `serverHosts` was routed to the container prints `Warning: No request reached the server container. ...`, and a suite prints it for each cell. A script that treats any stderr output as a failure sees a new line. The exit code and stdout do not change.
- **A changed rule message.** On such a run, a `side: server` tag rule with no server report says `no request reached the server container`. The note stays `noServerTagReports`. A script that matches the message text changes.
- **A mark on drift lines in text.** A whole-key `removed` line whose vendor host was blocked ends with ` (vendor host blocked)` in `run --baseline` text and in the suite "Baseline drift" block. `--json`, `suite.json` and the HTML report keep the line as it was, so a text line and its `baseline.changes` entry can differ by the mark. A blocked `www.googletagmanager.com` marks both `ga4` and `google-ads` lines.
- **A new Docker message.** When Docker refuses access, the message is the access message above, not the "start Docker" message. The error class stays `dockerMissing`, and the exit code stays 2.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.12.1

The issues still open that you can meet are those under "Known in 0.12.0" below, except #1787, #1800 and #1805, which are fixed. #1760 is not built, because no Microsoft doc names the other UET paths; add them with `--tracker-list`. #1785 is closed: Tagreeve keeps its rule that the browser starts with no extra flags apart from `--net-log`, and the `vendorHostBlocked` flag and the drift-line mark cover the case it came from.

## 0.12.0

`npm i -g tagreeve` installs this release. 0.12.0 adds everything in the 0.12.0 release candidates (below). It is 0.12.0-rc.3 plus release prep, with no code change. It adds one suite flag, `--pause`, one scenario option, `withdrawWait`, one flag kind, `vendorHostBlocked`, and two optional fields: `baseline.changes` on a `suite.json` cell and `realData` on a `possibleRealData` flag. It has no new command or check. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.11 record, a 0.11 `suite.json` and a baseline saved by 0.11 read as before. To upgrade from 0.11 or from 0.12.0-rc.3, read the next sections.

### What 0.12.0 adds

- `suite --baseline` lists the drifted keys of each cell. A compared cell in `suite.json` has `baseline.changes`, the change lines `run --baseline` prints, with names and never a value. The text output prints up to 20 of them under each drifted cell, and the HTML report lists them all (#1735, #1776).
- `possibleRealData` groups its findings by place and host, as `<place> at <host> x<count>`, and shows five groups, then `and 1 more group` or `and <n> more groups`. A group whose findings are all first party ends with `(first party)`, in any place, and the message then ends `A value sent to a first-party host may come from the landing URL.` A request finding has the new optional field `Flag.realData` (#1758, #1777, #1782, #1789).
- `suite --pause <duration>` waits before each cell after the first, for a store that rate-limits its cart requests. It takes `<n>ms`, `<n>s` or `<n>m`, from `0s` to `10m` (#1737, #1778, #1790).
- The scenario option `withdrawWait` sets the gap of the `withdraw` cell of `suite --consent` between the accept and the `withdrawWith` click. It takes `<n>ms`, `<n>s` or `<n>m`, from `0s` to `60s`, and the default is `1s` (#1738, #1775, #1783, #1791).
- A run flags a vendor host that the test machine blocks. A browser request to a known vendor host that fails with `net::ERR_CONNECTION_REFUSED`, `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_ADDRESS_INVALID` or `net::ERR_BLOCKED_BY_CLIENT` adds to one `vendorHostBlocked` flag per host. `run` lists it under Flags, `suite` prints it as a warning and `baseline save` prints it and still writes the file. It never fails a run (#1780, #1793).
- Baseline text is shorter. A `dataLayer` event that moved frame is one line in `run --baseline` text, and `run --baseline` text folds the new and moved key path lines into one `dataLayer new or moved paths` line. Missing paths and type changes still print one by one. `suite --baseline` prints one count line per cell for frame moves and path changes, in text and on `--json` stderr. `--json` stdout and `suite.json` keep their fields (#1781, #1792, #1796, #1797, #1803).
- The `Baseline:` line keeps count changes out of the drift total, as `Baseline: drift (1 added, 2 removed; 2 count changes, not drift)`, and leaves the count-change part out at 0. The suite "Baseline drift" line and the HTML drift box use the same words (#1784, #1794, #1798, #1803).
- Clearer messages: `--pause` out of range names the range and the value, and a Docker engine that does not answer gets `Docker is installed, but its engine does not answer. Start Docker and try again.` (#1784, #1788, #1790).
- The docs say that a blocked vendor library host also stops the collection requests its library sends, and that platform telemetry can carry a vendor library URL with a hashed value (#1799, #1802).
- 0.12.0 was field-tested on real stores through rc.1, rc.2 and rc.3. No field test found a regression.

### Field test of 0.12.0-rc.3

The field test ran 0.12.0-rc.3 on one development store and two production stores, as a read-only visitor on the production stores, with a consent banner and server-side tagging. It reran 0.12.0-rc.2 the same day.

- **No regression.** On the production stores the rule results and hit counts match rc.2. The consent matrix matches in every cell. On the development store the drift keys and rule failures match. Server runs made the same number of container calls on both versions. rc.3 reads 0.11.0, rc.1 and rc.2 records with `report`, `diff` and `baseline save`.
- **The rc.3 fixes work on a real store.** `run --baseline` text prints one `dataLayer new or moved paths` line and still prints each missing path, and `run --json` keeps every line. A development run printed 13 to 29 warning lines, where rc.2 printed 53 to 153. A one-cell `suite --baseline --json` printed 8 lines on stderr, where rc.2 printed 132, and its stdout and `suite.json` did not change (#1796, #1797). The `Baseline:` line, the suite text and the HTML drift box leave out a zero count-change part (#1798). The docs notes are present (#1799).
- **`vendorHostBlocked` in a real case.** A DNS filter on the test machine blocked a vendor host. Every accept run flagged it, in `run`, in `suite` and on `suite --json` stderr. Runs where the vendor's library never loads had no flag. A run with the host reachable had the vendor's hits and no flag (#1780).
- **Not seen in the field tests,** and covered by unit tests only: `1 count change`, `and 1 more group`, `net::ERR_ADDRESS_INVALID`, `net::ERR_BLOCKED_BY_CLIENT` and one host with two codes. The server reporter in a GTM workspace did not run in the 0.12 field tests.

It filed one new issue: a server run in which no request reaches the container gets a note that blames the container config (#1805). It added a case to #1800.

### Upgrading from 0.11

- **The record stays at schema version 5, and `suite.json` at `suiteSchemaVersion: 3`.** `baselineSchemaVersion` and `configSchemaVersion` stay 1. A 0.11 record, a 0.11 `suite.json` and a baseline saved by 0.11 read as before.
- **A new flag kind, `vendorHostBlocked`.** A reader that rejects unknown flag kinds changes. It never fails a run.
- **New optional fields.** A compared `suite.json` cell has `baseline.changes`, a list of strings. A `possibleRealData` flag has `realData`. A reader that rejects unknown keys changes. With a baseline saved by `baseline save --by-page`, the lines in `baseline.changes` name the masked page path, so `suite.json` can hold a path. It still holds no host, query value or ID value.
- **Text output changes.** The `possibleRealData` message lists groups, `<place> at <host> x<count>`, with a `(first party)` mark and a closing sentence, where it listed the detail of each finding. It shows five groups, then `and 1 more group` or `and <n> more groups`. The `Baseline:` line reads `(<a> added, <r> removed; <c> count changes, not drift)` and leaves out the part after the semicolon at 0. A frame move is one line, and new and moved key paths are one count line, in `run --baseline` text. `suite --baseline` text prints one count line per cell for them, lists up to 20 drift lines under each drifted cell, and `suite --baseline --json` prints the folded lines on stderr. A script that matches these texts changes, and so does one that matches the `possibleRealData` message in `--json`. Run `run --baseline --json` for every line. The other JSON fields keep their names and values.
- **Durations need a unit.** `suite --pause` and `withdrawWait` refuse a bare number: write `--pause 30s` and `withdrawWait: 3s`. Without them a suite runs as before, and the `withdraw` cell waits `1s`.
- **The Docker message changes** when Docker is installed but its engine does not answer.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Upgrading from 0.12.0-rc.3

- **No code change.** Records, `suite.json`, baselines and output are as in rc.3.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. On amd64 the command builds nothing.

### Known in 0.12.0

The issues still open that you can meet are those under "Known in 0.11.0" below, except #1735, #1736, #1737, #1738, #1758 and #1765, which are fixed. In addition:

- #1760: the tracker list matches Microsoft UET on `bat.bing.com` at `/action/0` only, because no Microsoft doc names the other UET paths. Add them with `--tracker-list`.
- #1785: there is no documented way to pass a Chromium flag, such as one that maps a blocked host. The browser rule allows only `--net-log`.
- #1787: a permission error on the Docker socket gets the "start Docker" message.
- #1800: a drift line does not point at a `vendorHostBlocked` flag that may explain it. Read the flags of the same run.
- #1805: when no request matches `serverHosts`, the server container gets no call, and the only hint is the `noServerTagReports` note, which names a config that serves the published version as the likely cause. Check that the site still sends to the hosts in `serverHosts`.
- A vendor host outside the built-in table and the tracker list gets no `vendorHostBlocked` flag. Add a host of another vendor with `--tracker-list`. A vendor outage gives the same codes as a filter.
- A finding with many places adds one group for each place. The message still shows five groups. A first-party group that is not among the five shown adds no closing sentence.
- `--pause` waits up to 10 minutes before each cell, so a long pause makes a suite slow. It does not retry a cell that failed on a 429.
- `withdrawWait` changes when the cell withdraws, not what counts as a failure to honour the withdraw. A hit in the withdrawn epoch whose tag the accept triggered has no mark.
- The server reporter has field results from the 0.11 field tests only, on one store.

## 0.12.0-rc.3

`npm i -g tagreeve@next` installs this release candidate. 0.12.0-rc.3 fixes what the field test of 0.12.0-rc.2 found: #1796, #1797, #1798 and #1799. It changes some text output and the docs. It has no new command, option, check or flag kind. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.0-rc.2 record and `suite.json` read as before.

### Fixes in 0.12.0-rc.3

- `run --baseline` text folds the `dataLayer new path` and `dataLayer moved path` lines into one line after the other warnings: `dataLayer new or moved paths: <n> new, <m> moved. Run with --json for the paths.` It names only the parts above 0. Each `missing path` and `type change` line still prints, since a tag may read the key. A run with no new or moved path prints no fold line. `run --baseline --json` keeps every line in `baseline.warnings`. This matters most when an event's full push moves into a frame that already had a shorter push of the event, since every key of the full push then reads as new (#1796, #1803).
- `suite --baseline --json` prints the same folded `Warning:` lines on stderr as its text mode. Stdout and `suite.json` do not change. Run `run --baseline --json` for a cell to see each line (#1797, #1803).
- The `Baseline:` line, the suite "Baseline drift" line and the suite HTML drift box leave out the count-change part at 0 and say `1 count change, not drift` for one: `Baseline: drift (1 added, 2 removed)` (#1798, #1803).
- The docs say that a blocked vendor library host also stops the collection requests its library sends, so the collection host gets no `vendorHostBlocked` flag for them. They also say that a platform's own telemetry can carry a vendor library URL with a hashed value, so `possibleRealData` can start failing with no change on your side (#1799, #1802).

### Field test of 0.12.0-rc.2

The field test ran 0.12.0-rc.2 on one development store and two production stores, as a read-only visitor on the production stores, with a consent banner and server-side tagging. It reran 0.12.0-rc.1 the same day. It found no regressions: rule results matched, and the hit count differences were the same timing noise as before. Each rc.2 fix worked on a real store: the `vendorHostBlocked` flag, the frame-move fold, the wider `(first party)` mark, the `withdrawWait` unit and the clearer messages. The suite warning output of the development store fell from 130 lines to 26. The blocked-host flag was tested by mapping hosts in a locally patched copy, since there is still no supported way to pass a Chromium flag (#1785). It did not see `and 1 more group`, `net::ERR_ADDRESS_INVALID`, `net::ERR_BLOCKED_BY_CLIENT` or one host with two codes, and it did not run the server reporter in a GTM workspace or meet #1787. It filed five issues: `new path` lines still filled `run --baseline` text after a frame move (#1796), `suite --baseline --json` printed every line on stderr (#1797), the `Baseline:` line printed `0 count changes` (#1798), two docs notes were missing (#1799), and drift lines could point at a `vendorHostBlocked` flag (#1800).

### Upgrading from 0.12.0-rc.2

- **`run --baseline` text folds new and moved key path lines** into one count line. Missing paths and type changes still print one by one. `run --json` keeps every line.
- **`suite --baseline --json` prints the folded lines on stderr**, as text mode does. Run `run --baseline --json` for each line.
- **The `Baseline:` line** leaves out `; 0 count changes, not drift` and says `1 count change` for one. The suite count line and HTML drift box do the same. A script that matches these texts changes. `--json` does not.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. On amd64 the command builds nothing.

### Known in 0.12.0-rc.3

The issues still open that you can meet are those under "Known in 0.12.0-rc.2" below, except the note that the rc.2 fixes are tested against the fixture site only, since the rc.2 field test ran them. In addition:

- The rc.3 fixes are tested against the fixture site only. A short supervised field check runs them on a real store.
- There is no documented way to pass a Chromium flag, such as one that maps a blocked host. The browser rule allows only `--net-log` (#1785).
- #1760 is not built, because no Microsoft doc names the other UET paths. Add them with `--tracker-list`.
- A drift line does not point at a `vendorHostBlocked` flag that may explain it. Read the flags of the same run (#1800).

## 0.12.0-rc.2

`npm i -g tagreeve@next` installs this release candidate. 0.12.0-rc.2 fixes what the field test of 0.12.0-rc.1 found: #1780, #1781, #1782, #1783 and #1784. It adds one flag kind, `vendorHostBlocked`, and changes some text output and messages. It has no new command, option or check. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.12.0-rc.1 record and `suite.json` read as before.

### Fixes in 0.12.0-rc.2

- A run flags a vendor host that the test machine blocks. A browser request to a known vendor host that fails with `net::ERR_CONNECTION_REFUSED`, `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_ADDRESS_INVALID` or `net::ERR_BLOCKED_BY_CLIENT` adds to one `vendorHostBlocked` flag per host. The detail names the host, the vendors, the count and the codes, and says a DNS or ad-block filter on this machine may block it. It holds no path, query or URL. `run` lists it under Flags, `suite` prints it as a `Warning:` line of the cell, and `baseline save` prints it and still writes the file. The flag never fails a run. Known hosts are those of the built-in vendors, including their library hosts, and the hosts of `--tracker-list` (#1780, #1793).
- A `dataLayer` event that moved frame is one line in the text of `run --baseline`: `dataLayer moved event <name> from frame <a> to <b> [epoch <e>]`, where it was a removed and an added event. This holds only when the event has one removed and one added line with the same epoch and push kind. Otherwise both lines stay. In `suite --baseline` text a cell prints one count line for its folded frame moves. `run --baseline --json` keeps both lines in `baseline.warnings`. `suite --baseline --json` prints both as `Warning:` lines on stderr, and `suite.json` holds no warnings (#1781, #1792).
- `possibleRealData` marks a group `(first party)` in any place, such as a JSON body field sent to the site's own host, when every finding in it is first party. The closing sentence reads `A value sent to a first-party host may come from the landing URL.` A list past five groups ends `and 1 more group` or `and <n> more groups` (#1782, #1784, #1789).
- `withdrawWait` needs a unit: `3s`, `500ms` or `1m`, from `0s` to `60s`. A bare number, which rc.1 read as milliseconds, is refused with `options.withdrawWait: must be <n>ms, <n>s or <n>m, from 0s to 60s` (#1783, #1791).
- The `Baseline:` line keeps count changes out of the drift total: `Baseline: drift (1 added, 2 removed; 2 count changes, not drift)`. The suite "Baseline drift" block and the suite HTML drift box use the same words. The JSON fields do not change (#1784, #1794).
- `suite --pause -1s` gets the range message, not the parser's text, and the range message reads `from 0s to 10m` and names the value (#1784, #1790).
- When Docker is installed but its engine does not answer, `server-container build` and `--server-container` say `Docker is installed, but its engine does not answer. Start Docker and try again.` A missing Docker command keeps the install message (#1784, #1788).

### Field test of 0.12.0-rc.1

The field test ran 0.12.0-rc.1 on one development store and two production stores, as a read-only visitor on the production stores, with a consent banner and server-side tagging. It reran 0.11.0 the same day where results differed. It found no regressions, and the four rc.1 changes worked as documented. Every other difference came from a DNS filter on the test machine or from a timing race that both versions show. It filed six issues: a vendor host blocked on the test machine went unreported (#1780), a frame move gave one line per event (#1781), the `(first party)` mark missed groups outside the URL (#1782), `withdrawWait: 3` meant 3 ms (#1783), some messages were worded wrong (#1784), and there is no way to pass a Chromium flag (#1785).

### Upgrading from 0.12.0-rc.1

- **A new flag kind, `vendorHostBlocked`.** A reader that rejects unknown flag kinds changes. It never fails a run.
- **`withdrawWait` refuses a bare number.** Give a unit: `withdrawWait: 3s`, not `withdrawWait: 3`.
- **Text output changes.** The `possibleRealData` message marks more groups and has a new closing sentence. The `Baseline:` line puts count changes after a semicolon. A frame move is one line in `run --baseline` text and a count line in `suite --baseline` text. A script that matches these texts changes, and so does one that matches the `possibleRealData` message in `--json`. The other JSON fields, such as the `baseline` counts, keep their names and values.
- **The Docker message changes** when Docker is installed but not running.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. On amd64 the command builds nothing.

### Known in 0.12.0-rc.2

The issues still open that you can meet are those under "Known in 0.12.0-rc.1" below, except the note that the four changes are not field-tested, since the rc.1 field test ran them, and the note that the `(first party)` mark and the landing URL sentence come only for a group in `the URL`, which is fixed. A first-party group that is not among the five shown still adds no sentence. In addition:

- The rc.2 fixes are tested against the fixture site only. A short supervised field check runs them on a real store.
- A vendor host outside the built-in table and the tracker list gets no `vendorHostBlocked` flag. Add a host of another vendor with `--tracker-list`. A vendor outage gives the same codes as a filter.
- There is no documented way to pass a Chromium flag, such as one that maps a blocked host. The browser rule allows only `--net-log` (#1785).
- #1760 is not built, because no Microsoft doc names the other UET paths. Add them with `--tracker-list`.
- A permission error on the Docker socket gets the "start Docker" message (#1787).

## 0.12.0-rc.1

`npm i -g tagreeve@next` installs this release candidate. 0.12.0-rc.1 builds four items that the 0.11 field tests left open: #1735, #1737, #1738 and #1758. It adds one suite flag, `--pause`, one scenario option, `withdrawWait`, and two optional fields: `baseline.changes` on a `suite.json` cell and `realData` on a `possibleRealData` flag. It has no new command or check. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.11 record and a 0.11 `suite.json` read as before. The four changes are tested against the fixture site only. The rc.1 field test will run each of them.

### What 0.12.0-rc.1 adds

- `suite --baseline` lists the drifted keys of each cell. A compared cell in `suite.json` has `baseline.changes`, the change lines `run --baseline` prints for the same record and baseline: one line for each added or removed key or tuple and for each count change. A line holds names, never a value. Every compared cell has them, also a cell without drift, which can hold `count ... (not drift)` lines. The text output prints the lines of each drifted cell under its count line in "Baseline drift", at most 20, then `and <n> more`. `--json` and `suite.json` hold every line, and the HTML report lists every line under the drift box of a drifted cell. With a baseline saved by `baseline save --by-page`, a line names the masked page path, as the baseline file does (#1735, #1776).
- `possibleRealData` groups its findings by place and host. The message gives the number of findings, then groups that read `<place> at <host> x<count>`, such as `hx at px.tracker.example x3`, with no ` at` when there is no host. A finding with several places counts once in each of its groups. Groups are sorted by count, then by text, and the message shows five groups, then `and <n> more groups`. So one value copied to many requests gives one group per field and host, not one line per request. A group in `the URL` whose findings are all on a first-party host, by the rule of design §5.3 (the registrable domain of the site, plus `options.firstPartyHosts`), ends with `(first party)`. When a shown group has the mark, the message ends with one sentence: a value in a first-party URL may come from the landing URL. No value, full URL or path is printed. The flag `detail`, the finding count, the evidence and the exit code do not change (#1758, #1777).
- A `possibleRealData` flag in the record has a new optional field, `realData: { host?, places, firstParty }`: the masked request host, every place the finding names, and whether the request host is first party. The `detail` still lists five places and a count of the rest. The check reads `realData`, so it does not parse the text. A `possibleRealDataPush` flag has no `realData`. A flag from a 0.11 record has none, and the check shows it as its own group, with its detail (#1758, #1777).
- `suite --pause <duration>` waits between suite cells, for a store that rate-limits its cart requests. It takes `<n>ms`, `<n>s` or `<n>m`, from `0s` to `10m`. A bare number is refused, so `--pause 30` is not read as 30 ms. The suite waits before each cell that runs, except the first, also between the variant and consent cells of one scenario, and prints `Pausing <duration> before <cell>.` to stderr for each wait. Skipped cells do not wait. `suite.json` does not record the pause. There is no retry on a 429, because a retry would hide the store's answer (#1737, #1778).
- The scenario option `withdrawWait` sets the gap in the `withdraw` cell of `suite --consent` between `consent: accept` and the click on `withdrawWith`. It takes a duration from `0` to `60s`, and the default is `1s`, the fixed gap of 0.11. A tag that the accept triggered can send just after the withdraw, and the matrix then counts its hit in the withdrawn epoch. A longer gap keeps such a hit out. The option has no effect in the other cells. A value that is not a duration fails the scenario with the duration message, and one out of range with `must be from 0 to 60s`. It is a scenario option only, not a key of `tagreeve/config.yml` (#1738, #1775).

### Upgrading from 0.11

- **The record stays at schema version 5, and `suite.json` at `suiteSchemaVersion: 3`.** `baselineSchemaVersion` and `configSchemaVersion` stay 1. A 0.11 record, a 0.11 `suite.json` and a baseline saved by 0.11 read as before.
- **The `possibleRealData` message changes.** It counts findings, then lists groups, `<place> at <host> x<count>`, where it listed the detail of each finding. `; and <n> more` is now `; and <n> more groups`, and a first-party group adds `(first party)` and a closing sentence. A script that matches the message text changes. The finding count, the evidence, the flag `detail` and the exit code do not.
- **`suite.json` cells and `possibleRealData` flags get a new optional field.** A compared cell has `baseline.changes`, a list of strings. A `possibleRealData` flag has `realData`. A reader that rejects unknown keys changes.
- **The suite text output is longer on drift.** Under each drifted cell's count line in "Baseline drift" it prints up to 20 key lines, then `and <n> more`. A script that reads that block from the text output should run with `--json`.
- **`suite.json` can hold a masked page path.** With a baseline saved by `baseline save --by-page`, the lines in `baseline.changes` name the masked page path, as the baseline file does. Before 0.12.0 `suite.json` held no path. It still holds no host, query value or ID value.
- **`suite --pause` refuses a bare number.** Give a unit: `--pause 30s`, not `--pause 30`. Without `--pause` the suite runs as before.
- **`withdrawWait` is a new scenario option.** A scenario that does not set it waits `1s` in the `withdraw` cell, as before.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.12.0-rc.1

The issues still open that you can meet are those under "Known in 0.11.0" below, except #1735, #1736, #1737, #1738, #1758 and #1765, which are fixed. #1760 is not built, because no Microsoft doc names the other UET paths; add them with `--tracker-list`. In addition:

- The four changes are not field-tested yet. The rc.1 field test runs each one on a real store, and on one plain GTM setup where one is at hand.
- A finding with many places adds one group for each place. The message still shows five groups.
- The `(first party)` mark and the landing URL sentence come only for a group in `the URL`. A first-party group that is not among the five shown adds no sentence.
- `--pause` waits up to 10 minutes before each cell, so a long pause makes a suite slow. It does not retry a cell that failed on a 429.
- `withdrawWait` changes when the cell withdraws, not what counts as a failure to honour the withdraw. A hit in the withdrawn epoch whose tag the accept triggered has no mark.

## 0.11.3

`npm i -g tagreeve` installs this release. 0.11.3 is a patch release after 0.11.2, with two changes from the 0.11.0 release candidate field tests. It has no new command, option, check or record field. The record stays at schema version 5, and `suite.json` stays at `suiteSchemaVersion: 3`. A 0.11.2 record reads as before.

### Fixes in 0.11.3

- In text mode, `suite --baseline` prints one line per cell for its `dataLayer` path changes, with a count of each kind, such as `Warning: <cell>: dataLayer paths changed: 2 missing, 1 new, 1 type change. Run with --json for the paths.` It used to print one line per path, which on a busy store hid the result table. `--json` still prints every per-path line. Other baseline warnings, such as a new or removed `dataLayer` event, still print one line each. `run --baseline` does not change (#1736, #1772).
- The server tag reporter template has a third `___TESTS___` scenario. It checks that the entry marked `tagreeveReporter` is left out of the report. Someone who edits the template in GTM's template editor now has a test for the self filter. The template's code and permissions do not change (#1759, #1771).

### Upgrading from 0.11.2

- **The record stays at schema version 5.** No record field, command or option is added. `suite.json` does not change.
- **Changed text.** In text mode, `suite --baseline` prints the `dataLayer paths changed` line in place of the `dataLayer missing path`, `new path`, `moved path` and `type change` lines. A script that reads those lines from the text output should run with `--json`, which keeps them.
- **The template text changes.** `tagreeve template server` prints the new test scenario. A reporter you already imported works as before. Import the new text only if you want the test.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.3

The issues still open that you can meet are those under "Known in 0.11.0" below, except #1736. #1765 and #1767 are fixed in 0.11.1 and 0.11.2. #1758 needs a design change and is left for a later release. #1760 is not built, because no Microsoft doc names the other UET paths; add them with `--tracker-list`.

## 0.11.2

`npm i -g tagreeve` installs this release. 0.11.2 is a patch release after 0.11.1. It fixes #1767, the last known gap in the `possibleRealData` host masking, adds a note on GTM API timeouts to the server container guide, and records the field test of 0.11.0. It has no new command, option, check or record field. The record stays at schema version 5. A 0.11.1 record reads as before.

### Fixes in 0.11.2

- A `possibleRealData` finding no longer prints the rest of a phone when a host label that reads as a value holds the phone's first group, as in `123456-555.123.4567.example`. When the phone runs into the host's last two labels, the host now prints whole as `(other)`, where 0.11.1 printed `(other).123.4567.example`. A host with no email or phone prints as before (#1767, #1769).
- `docs/guide/server-container.md` says that a GTM API call can answer "request deadline exceeded" and still have worked. Before you retry a create, list the workspaces, templates or tags. After a delete, list again to confirm it.

### Field test of 0.11.0

0.11.0 was field-tested on 9 Dec 2026, on the same real stores and real server container as rc.1 and rc.2.

- **No regression.** Every rc.2 scenario ran again. The verdicts, rule results, baseline drift keys and consent matrix counts match rc.2. The few differences are changes on the site itself. Where a difference was in doubt, rc.2 run again on the same day showed the same drift keys. A Google Ads `page_view` count that varied between runs was not tied to a version, on two samples each.
- **#1756 works in a real server container.** With server tags that send no names, `tag: { name: "*", side: server }` matched 25 entries in 19 reports on accept and 15 entries in 10 reports on reject, with no `tagNameUnknown` note. The reject run now exits 0, where rc.2 exited 1. A `mustNot` rule with `name: "*"` and the failure statuses still passes, with no note.
- **#1757 works.** An `addToCart` timeout listed the button controls first, and the store's real add-to-cart button was in the list. rc.2 listed ten header links.
- **#1755 was not exercised.** No real host held an email or a phone in its labels, or a value-shaped label among its last two. The hosts printed are the same as in rc.2.
- **The server reporter** gave the same reports and tags as in rc.2, and the reporter was not listed.
- **Not exercised:** the two gateway exceptions (a body over 64 KiB and an early `srcdoc` send), the three server reporter checks that have no field result, and checkout with payment.
- **A process note.** The GTM API often answered "request deadline exceeded" during setup and cleanup. A timed-out workspace create had worked, while a timed-out template create and two workspace removes had not. The guide note above comes from this.

### Upgrading from 0.11.1

- **The record stays at schema version 5.** No record field, command or option is added.
- **Changed text.** A `possibleRealData` finding for a request to such a host can now end with ` at (other)`, where 0.11.1 printed part of the host, such as `(other).123.4567.example` or `(other).example2.com`. A script that matches the host in that text changes.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.2

The issues still open that you can meet are those under "Known in 0.11.0" below. #1765 and #1767 are fixed.

## 0.11.1

`npm i -g tagreeve` installs this release. 0.11.1 is a patch release after 0.11.0. It fixes #1765, a gap in the `possibleRealData` host masking that 0.11.0 named. It has no new command, option, check or record field. The record stays at schema version 5. A 0.11.0 record reads as before.

### Fixes in 0.11.1

- A `possibleRealData` finding masks a phone split on dots behind a letter and a hyphen in a request host. The whole-host checks also read hyphens as dots, so `a-555.123.4567.example` and `px.a-555.123.4567.example` print as `(other)`, and `a-555.123.4567.example.com` as `(other).example.com`. In 0.11.0 these hosts printed as they were. A host with no email or phone, such as `region-1.cdn.example`, prints as before (#1765, #1766).

### Upgrading from 0.11.0

- **The record stays at schema version 5.** No record field, command or option is added.
- **Changed text.** A `possibleRealData` finding for a request to such a host ends with ` at (other)` or ` at (other).<last two labels>`, where 0.11.0 printed the host. A script that matches the host in that text changes.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.1

The issues still open that you can meet are those under "Known in 0.11.0" below. #1765 is fixed. In addition:

- #1767: when a host label that reads as a value, such as `123456-555`, holds the first group of a phone split on dots, the label prints as `(other)` and the rest of the phone prints, as in `(other).123.4567.example`. 0.11.0 prints these hosts the same way.

## 0.11.0

`npm i -g tagreeve` installs this release. 0.11.0 adds everything in the 0.11.0 release candidates (below). It is 0.11.0-rc.2 plus three fixes, two of them from the rc.2 field test. It adds the server tag reporter, one command form, `tagreeve template server`, and one vendor key, `meta-gateway`. The record stays at schema version 5, and a 0.10 record reads as before. To upgrade from 0.10 or from 0.11.0-rc.2, read the next sections.

### What 0.11.0 adds

- `tagreeve template server` prints the server tag reporter template, a GTM template file you import into your own server container. It never installs or publishes anything. The template sends a report only when the request carries the `x-tagreeve` marker header, which the recorder adds to every request it sends to the local container. A template published to a real server container by mistake sends nothing for real visitors. The marker is not authentication: anyone can send the header, and it holds no secret (#1722, #1727, #1730).
- The report goes to a reserved host, `collector.tagreeve.invalid`, that does not resolve. The recording proxy of `--server-container` answers it with 204 and records it as a `TagReport` with side `server` and the name of the client. A bad body becomes an `invalidReport` with no payload. The report holds the status of each server tag, and no event data and no consent state (#1722, #1729).
- The reporter leaves out its own entry when its tag carries the Additional Tag Metadata `tagreeveReporter` with value `1`. The template parameter `selfKey` names the key, and `tagreeve template server --json` has `setup.tagMetadata` and a step that says where to add it. A reporter tag without the metadata counts itself (#1743, #1748).
- The `tags` summary has one entry per container and side. A server entry has the key `<container>/server` and `notFired: null`, because the server reporter has no list of expected tags. Each entry has a `side` field. A `tag` rule with `side: server` that finds no server report says so with the note `noServerTagReports`. When the server container ran, its message names a config that serves the published version, not the workspace preview, as the likely cause (#1722, #1728, #1730, #1740, #1746).
- Requests to Meta's Conversions API Gateway are decoded as their own vendor, `meta-gateway`, named "Meta Conversions API Gateway". A gateway request is a POST to `/events` on any host, with a JSON object body that has a top-level `fb.pixel_id` that is a string of 6 to 20 digits and a string `event_name`. In `stub` mode a matched request is answered locally. A body cut at the 64 KiB body cap does not match unless only white space follows the object, so the decoder does not stub it, though a tracker entry for its host can. An early send from a sandboxed `srcdoc` iframe while it loads is not seen, so it is not stubbed. `clickIdHandover` reads the gateway's click IDs, and the server link rules never use its event ID. A scenario accepts `vendor: meta-gateway` (#1739, #1751).
- The guides `docs/guide/tag-reports.md` and `docs/guide/server-container.md` and design §8.3 describe the server reporter, how to install it, its field results and what it cannot tell you. `docs/cli.md` says how to space suite runs on a store that rate-limits cart requests, and what the 1 s gap of the `withdraw` cell means (#1722, #1732, #1744, #1752).
- 0.11.0 was field-tested on a real store with a real server container, through rc.1 and rc.2. rc.1 found no regression against 0.10.3, and rc.2 none against rc.1.

### Fixes in 0.11.0

- A `tag` rule whose name pattern is made only of `*`, such as `*` or `**`, matches a tag entry with no name. So `tag: { name: "*" }` no longer fails with `tagNameUnknown` on a container whose tags send no names. Any other name pattern still needs a name, from Include tag name or `expectedTags`. A rule by `id` needs none (#1756, #1761).
- An `addToCart` timeout lists the button controls first, then the other controls in page order, still at most ten. In rc.2 it listed the first ten controls in page order, which on a store page are often header links. `click` and `wait` timeouts keep page order (#1757, #1762).
- A `possibleRealData` finding masks each of the host's last two labels that reads as a value. In rc.2, when the labels before the last two held an email or a phone, the last two printed as they were, so a value there could print. A host that still reads as an email or a phone after masking prints whole as `(other)` (#1755, #1763). A phone split on dots behind a letter and a hyphen in a host label is still not seen, so that host prints as it is (#1765).
- A `possibleRealData` finding for a request names the request host, and the query parameter or body field that holds the value, as in `in hx at px.tracker.example.com`. In 0.10 a value in the query was only `in the URL`. A value in the URL path, or one that no parameter or field holds, is still reported as `in the URL` or `in the body`. A finding never prints a full URL or a path. A parameter name or a host label that reads as a value prints as `(other)` (#1742, #1749).
- An `addToCart` step that times out lists the controls on the page, as `click` and `wait` do. During a handoff the plain Playwright text stays (#1741, #1749).
- `suite --baseline` no longer compares a cell whose run did not finish (exit 2) with its baseline. Such a cell has no `baseline` field, prints no compare warning and is not listed under `Baseline drift`. Its `Errors` line ends with `, baseline not compared`. The bug is in 0.10.3 too (#1734, #1747).
- With `--server-container`, the warning for a hosted `serverHosts` entry says that library loads and script, stylesheet, font and document loads from that host reach the network, and that the other requests go to the local container. Without the flag the warning is unchanged (#1740, #1746).
- A gcd letter split with a second new tuple is no longer drift. A split like `p x1` becoming `q x1` plus `r x1` is a gcd-letter change plus a count change. `diff` and `run --baseline` no longer report it as drift, and the gcd note stays (#1599, #1726).
- Vendor names come from one table in `@tagreeve/core`. The hash messages name each vendor in full, so "the Conversions API" now reads "Meta Conversions API" (#1485, #1724).
- A push that an embedded frame makes and then navigates at once is kept with the document it was made in. It now counts as one unload gap, with the push as the evidence. A run on a busy machine that lost the `unloadGap` warning has it now (#1608, #1725).

### Field test of rc.2

0.11.0-rc.2 was field-tested on 8 Dec 2026, on the same real stores and real server container as rc.1.

- **No regression.** Every rc.1 scenario ran again. Where an rc.1 record exists for the same command, the verdicts, rule results, baseline drift keys and consent matrix counts match. The only differences are the new `meta-gateway` vendor and two changes on the site itself.
- **The rc.2 fixes work in the field.** A suite cell that did not finish has no `baseline` field, and its `Errors` line ends `, baseline not compared` (#1734). The server mode texts are the new ones (#1740). An `addToCart` timeout lists the page controls (#1741). `possibleRealData` findings name the host and the field, never a full URL or a path (#1742). The reporter leaves itself out (#1743).
- **The gateway decoder.** `meta-gateway` matched the gateway requests, and its hit counts match the `meta` counts. The gateway host is no longer flagged `unknownDestination` (#1739).
- **The docs.** The docs of #1737, #1738 and #1744 are present and accurate. Suite runs spaced as the docs say stayed under the store's rate limit on cart requests.
- **The server reporter in a real server container,** run with a workspace preview config and the `tagreeveReporter` metadata on the reporter tag. An accept run gave 19 reports and a reject run 10, and the reporter was not listed. `Run.containerVersions` held `QUICK_PREVIEW`, as the docs say. Every report had at least one other tag, so an event where only the reporter ran was not seen.
- **Not exercised:** the two gateway exceptions (a body over 64 KiB and an early `srcdoc` send) and checkout with payment.

It found five rough edges. 0.11.0 fixes #1756 and #1757. #1758, #1759 and #1760 are for a later release. #1735 to #1738 stay open, and the doc workarounds for #1737 and #1738 were enough. These are the results of one field test on the same site as rc.1.

### Upgrading from 0.10

- **The record stays at schema version 5.** No field is added. A 0.10 record reads as before. `suite.json` stays at `suiteSchemaVersion: 3`.
- **One new command form, `tagreeve template server [--json]`.** `tagreeve template web` is unchanged. `tagreeve template` with no name still exits 2.
- **A `side` field on each `tags` entry.** In `--json` and in the summary, a web entry keeps its key and gets `side: "web"`. A server entry has the key `<container>/server`. A script that reads every key of `tags` as a container ID sees the new key on a run with server reports.
- **A new result note, `noServerTagReports`.** A `tag` rule with `side: server` that finds no server report in the run cannot be evaluated and has this note.
- **A new vendor key, `meta-gateway`.** On a site with the gateway, the summary, `--json` and the consent matrix get a `meta-gateway` entry. `meta` counts do not change. A baseline saved with 0.10 on such a site shows the gateway hits as added. In `stub` mode a matched gateway POST is now answered locally, where 0.10 let it reach the gateway. A gateway host that 0.10 flagged `unknownDestination` or `firstPartySubdomain` is no longer flagged, so a run that failed on it can pass. `clickIdHandover` can now warn on a gateway hit. A `--tracker-list` entry with the vendor `meta-gateway` is refused, because it is now a built-in decoder key.
- **Hash messages use the full vendor names.** A message that read "the Conversions API" now reads "Meta Conversions API".
- **A gcd split with a count change is not drift.** A `run --baseline` that reported drift and exited 1 for `p x1` becoming `q x1` plus `r x1` now has no drift and exits 0. It still prints the gcd note.
- **The `unloadGap` flag can appear where it was lost.** A run that lost the warning on a busy machine now has it.
- **A suite cell whose run did not finish is not compared with its baseline.** It has no `baseline` field in `suite.json` and is not under `Baseline drift`. Its exit code stays 2, and so does the suite's.
- **A `tag` rule with a name pattern made only of `*` counts tags with no name.** In 0.10 it failed with `tagNameUnknown` on tags that send no names. It now gets a plain verdict. A `must` rule then passes when a tag entry matches its other keys, so a run whose only failure was that note can now exit 0. A `mustNot` rule still fails when an entry matches, now without the note.
- **Changed texts.** With `--server-container`, the server mode warning reads `Warning: server mode. Of the requests to <hosts>, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.` A `possibleRealData` finding for a request ends with ` at <host>`, and a value in the query names its parameter where it said `the URL`. An `addToCart` timeout adds the list of page controls, buttons first. A script that matches these texts changes.
- **The recorder adds the `x-tagreeve` header to every request it sends to the local container.** A server container run with `--server-container` sees it. A container with a template that reads request headers can read it.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Upgrading from 0.11.0-rc.2

- **The record stays at schema version 5.** No record field, command or option is added. An rc.2 record reads as before.
- **A `tag` rule with a name pattern made only of `*` counts tags with no name.** Where it failed with `tagNameUnknown` on tags that send no names, it now gets a plain verdict. A `must` rule then passes when a tag entry matches its other keys, so a run whose only failure was that note can now exit 0. A `mustNot` rule still fails when an entry matches, now without the note.
- **Changed texts.** An `addToCart` timeout lists the button controls before the other controls. A `possibleRealData` finding prints `(other)` for a value-shaped label among the host's last two, and `(other)` for the whole host when it still reads as an email or a phone. A script that matches these texts changes.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.0

The issues still open that you can meet are those in 0.9.2 and the limits in 0.10.0-rc.1 below. In addition:

- #1735: `suite --baseline` prints drift counts, not the keys. `run --baseline` gives the keys.
- #1736: `dataLayer` path warnings can flood the suite output.
- #1737: a store can rate-limit cart requests, and later suite cells then fail. `docs/cli.md` says how to space the runs.
- #1738: the `withdraw` cell waits a fixed 1 s after the accept, so a hit that the accept triggered can count in the withdrawn epoch. `docs/guide/consent-audit.md` says how to check it.
- #1758: one value copied to many requests gives one `possibleRealData` finding per request, and the message lists only the first five.
- #1760: the tracker list matches Microsoft UET on `bat.bing.com` at `/action/0` only, so other UET paths there, such as `/actionp/0`, are flagged `unknownDestination`. `--tracker-list` can add them.
- #1765: a host label with a letter and a hyphen before a phone split on dots, such as `a-555.123.4567.example`, prints as it is in a `possibleRealData` finding.
- A reporter tag without the `tagreeveReporter` metadata still counts itself. Tagreeve cannot check the container. The web reporter keeps its own entry on purpose.
- The gateway match is by path and body. A POST to `/events` from another sender with a digit `fb.pixel_id` and a string `event_name` reads as the gateway and is stubbed.
- The server reporter results are from the rc.1 and rc.2 field tests, on one store. The e2e tests still use the stand-in container.
- Three server reporter checks have no field result: that a template published by mistake sends nothing for a request without the marker header, that the `tags` counts match GTM Preview, and whether a report is lost at the end of a run.
- A server report can arrive after the close wait, and a tag that finishes later is not reported. A server tag that sends no report looks the same as a template that is not installed. There is no server `expectedTags` input and no server `notFired` list. The report holds no consent state and no event data.

## 0.11.0-rc.2

`npm i -g tagreeve@next` installs this release candidate. 0.11.0-rc.2 fixes several findings of the rc.1 field test and decodes requests to Meta's Conversions API Gateway. It adds one vendor key, `meta-gateway`, and one parameter of the server reporter template, `selfKey`. It has no new command or option. The record stays at schema version 5. An rc.1 record reads as before. The rc.1 field test ran the server reporter in a real server container, and the four open checks listed under Known in 0.11.0-rc.1 passed.

### What 0.11.0-rc.2 adds

- Requests to Meta's Conversions API Gateway are decoded as their own vendor, `meta-gateway`, named "Meta Conversions API Gateway". A gateway request is a POST to `/events` on any host, with a JSON object body that has a top-level `fb.pixel_id` that is a string of 6 to 20 digits and a string `event_name`. A number is not matched. The hit has the event, the body's field names, the page from `website_context.location` and whether `fb.fbp`, `fb.clickID` and `event_id` are present. In `stub` mode a matched request is answered locally. Two kinds of gateway request are not stubbed: a body cut at the 64 KiB body cap, which does not parse and so does not match, and an early send from a sandboxed `srcdoc` iframe while it loads, which no browser hook sees (design §5.2). A scenario accepts `vendor: meta-gateway` (#1739, #1751).
- `clickIdHandover` reads `fb.fbp` and `fb.clickID` of a gateway hit as Meta click IDs and compares them with the other Meta hits. A `body.only` rule ignores `website_context`, `smart_setup` and `event_meta_info` on `meta-gateway` hits only. The server link rules never use the event ID of a gateway hit, so a server Conversions API call keeps its exact link to the pixel hit (#1739, #1751).
- The docs state the rc.1 field test results and fill the gaps it found. A `tagReport` record has no version: the container versions are in `Run.containerVersions`. A server report has `gtmUniqueEventId: null`. A request to the server container that no client turns into an event gives no report. `Run.pingwrightVersion` keeps its old name. `docs/cli.md` says how to space suite runs on a store that rate-limits cart requests, and what the 1 s gap of the `withdraw` cell means (#1744, #1752, and the docs parts of #1737 and #1738).

### Fixes in 0.11.0-rc.2

- The server tag reporter leaves out its own entry. In rc.1 it counted itself, so a `tag` rule on any server tag passed when no other server tag ran, and the reporter was listed under `fired`. The template has a second parameter, `selfKey`, default `tagreeveReporter`. It drops every tag entry whose metadata under that key is `1`, as a string or a number. `tagreeve template server --json` has `setup.tagMetadata: { key: "tagreeveReporter", value: "1" }` and a step that says to add it to the reporter tag's Additional Tag Metadata, and to no other tag. A reporter tag without the metadata still counts itself. The web reporter is unchanged (#1743, #1748).
- `suite --baseline` no longer compares a cell whose run did not finish (exit 2) with its baseline. Such a cell has no `baseline` field, prints no compare warning and is not listed under `Baseline drift`. Its `Errors` line ends with `, baseline not compared`. This is what `run --baseline` does. The bug is in 0.10.3 too (#1734, #1747).
- The server mode texts know about `--server-container`. With the flag, the warning for a hosted `serverHosts` entry says that library loads and script, stylesheet, font and document loads from that host reach the network, and that the other requests go to the local container. Without the flag the warning is unchanged. When a `tag` rule with `side: server` finds no server report and the server container ran, its message says so and names the likely cause: a config that serves the published version, not the workspace preview. The `noServerTagReports` note names the workspace preview config too (#1740, #1746).
- An `addToCart` step that times out lists the controls on the page, as `click` and `wait` do. During a handoff the plain Playwright text stays (#1741, #1749).
- A `possibleRealData` finding for a request names the request host, and the query parameter or body field that holds the value, as in `in hx at px.tracker.example.com`. In rc.1 a value in the query was only `in the URL`. A value in the URL path, or one that no parameter or field holds, is still reported as `in the URL` or `in the body`. A finding never prints a full URL or a path. A parameter name or a host label that reads as a value prints as `(other)`, with one exception. When the labels before the host's last two hold an email or a phone, they print as one `(other)` and the last two print as they are, so a value there can print (#1742, #1749, #1755).

### Field test of rc.1

0.11.0-rc.1 was field-tested on a real store with a real server container, run with a config built from the workspace preview environment. It found no regression against 0.10.3. The four open checks of the server reporter, listed under Known in 0.11.0-rc.1, passed:

- The report reached the recording proxy through the reserved host.
- The server `addEventCallback` listed the tags that ran in `tags[]`, the reporter tag included. rc.2 leaves the reporter out (#1743).
- `getClientName` returned the client names as written, with spaces and a hyphen.
- The marker header was readable in the template, also after a hosting provider's loader unwrapped the request.

Reports arrived 20 to 150 ms after each event. A workspace preview config served the template, and the live config did not. These are the results of one run on one store.

The rough edges it found are #1734 to #1744. rc.2 fixes #1734 and #1740 to #1743, decodes the gateway requests of #1739 and documents #1744. #1735 to #1738 stay open. The docs give a workaround for #1737 and #1738.

### Upgrading from 0.11.0-rc.1

- **The record stays at schema version 5.** No record field is added or changed. `suite.json` stays at `suiteSchemaVersion: 3`. An rc.1 record reads as before.
- **A new vendor key, `meta-gateway`.** On a site with the gateway, the summary, `--json` and the consent matrix get a `meta-gateway` entry. `meta` counts do not change. A baseline saved with rc.1 on such a site shows the gateway hits as added. In `stub` mode a matched gateway POST is now answered locally, where rc.1 let it reach the gateway. The two exceptions are in the gateway entry under What 0.11.0-rc.2 adds. A gateway host that rc.1 flagged `unknownDestination` or `firstPartySubdomain` is no longer flagged, so a run that failed on it can pass. `clickIdHandover` can now warn on a gateway hit. A `--tracker-list` entry with the vendor `meta-gateway` is refused, because it is now a built-in decoder key.
- **The server reporter template has a new parameter.** Import the template from `tagreeve template server` again and add the metadata `tagreeveReporter` with value `1` to the reporter tag. A tag from the rc.1 template keeps working and still counts itself. With the metadata, the reporter is no longer under `fired` in a `<container>/server` entry, and a `tag` rule on any server tag fails on an event where only the reporter ran. `tagreeve template server --json` has a new key, `setup.tagMetadata`, and one more step. `templateVersion` stays 1.
- **Changed texts.** With `--server-container`, the server mode warning reads `Warning: server mode. Of the requests to <hosts>, library loads and script, stylesheet, font and document loads reach the network. The other requests go to the local container.` The `noServerTagReports` note text is new. When the server container ran, a `tag` rule with `side: server` and no report has a new message. A `possibleRealData` finding for a request ends with ` at <host>`, and a value in the query names its parameter where it said `the URL`. An `addToCart` timeout adds the list of page controls. A script that matches these texts changes.
- **A suite cell whose run did not finish is not compared with its baseline.** It has no `baseline` field in `suite.json` and is not under `Baseline drift`. Its exit code stays 2, and so does the suite's. A script that read drift on such a cell sees none.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.0-rc.2

The issues still open that you can meet are those in 0.9.2 and the limits in 0.10.0-rc.1 below. In addition:

- #1735: `suite --baseline` prints drift counts, not the keys. `run --baseline` gives the keys.
- #1736: `dataLayer` path warnings can flood the suite output.
- #1737: a store can rate-limit cart requests, and later suite cells then fail. `docs/cli.md` says how to space the runs.
- #1738: the `withdraw` cell waits a fixed 1 s after the accept, so a hit that the accept triggered can count in the withdrawn epoch. `docs/guide/consent-audit.md` says how to check it.
- A reporter tag without the `tagreeveReporter` metadata still counts itself. Tagreeve cannot check the container. The web reporter keeps its own entry on purpose.
- The gateway match is by path and body. A POST to `/events` from another sender with a digit `fb.pixel_id` and a string `event_name` reads as the gateway and is stubbed.
- The server reporter results are from one run on one store. The e2e tests still use the stand-in container.
- A server report can arrive after the close wait, and a tag that finishes later is not reported. A server tag that sends no report looks the same as a template that is not installed. There is no server `expectedTags` input and no server `notFired` list. The report holds no consent state and no event data.

## 0.11.0-rc.1

`npm i -g tagreeve@next` installs this release candidate. 0.11.0-rc.1 adds the server tag reporter and fixes three open bugs. It adds one command form, `tagreeve template server`, and a `side` field on each entry of the `tags` summary. The record stays at schema version 5. A 0.10 record reads as before. **The server reporter is not field-tested against a real server container yet.** The code is tested against the documented sGTM API and the stand-in container only. The rc field test answers the open checks in design §8.3.

### What 0.11.0-rc.1 adds

- `tagreeve template server` prints the server tag reporter template, a GTM template file you import into your own server container. It never installs or publishes anything. The template sends a report only when the request carries the `x-tagreeve` marker header, which the recorder adds to every request it sends to the local container. A template published to a real server container by mistake sends nothing for real visitors. The marker is not authentication: anyone can send the header, and it holds no secret (#1722, #1727, #1730).
- The report goes to a reserved host, `collector.tagreeve.invalid`, that does not resolve. The recording proxy of `--server-container` answers it with 204, reads it as a server tag report and records it as a `TagReport` with side `server` and the name of the client. It is not recorded as a request and never flagged `unknownDestination`. A bad body becomes an `invalidReport` with no payload. The report holds the status of each server tag, and no event data and no consent state (#1722, #1729).
- The `tags` summary has one entry per container and side. A server entry has the key `<container>/server`. Its `notFired` is `null`, because the server reporter has no list of expected tags (#1722, #1728).
- A `tag` rule with `side: server` that finds no server report in the run now says so with the note `noServerTagReports`, and the text names `tagreeve template server`. The note covers a template that is not installed and a server tag that sent no report (#1722, #1730).
- The guides `docs/guide/tag-reports.md` and `docs/guide/server-container.md` and design §8.3 describe the server reporter, how to install its template and what it cannot tell you (#1722, #1732).

### Fixes in 0.11.0-rc.1

- A gcd letter split with a second new tuple is no longer drift. A split like `p x1` becoming `q x1` plus `r x1` is a gcd-letter change plus a count change. `diff` and `run --baseline` no longer report it as drift, and the gcd note stays (#1599, #1726).
- Vendor names come from one table in `@tagreeve/core`. The hash messages name each vendor in full, so "the Conversions API" now reads "Meta Conversions API" (#1485, #1724).
- A push that an embedded frame makes and then navigates at once is kept with the document it was made in. It now counts as one unload gap, with the push as the evidence. A run on a busy machine that lost the `unloadGap` warning has it now (#1608, #1725).

### Upgrading from 0.10

- **The record stays at schema version 5.** No field is added. A 0.10 record reads as before.
- **One new command form, `tagreeve template server [--json]`.** `tagreeve template web` is unchanged. `tagreeve template` with no name still exits 2.
- **A `side` field on each `tags` entry.** In `--json` and in the summary, a web entry keeps its key and gets `side: "web"`. A server entry has the key `<container>/server`. A script that reads every key of `tags` as a container ID sees the new key on a run with server reports.
- **A new result note, `noServerTagReports`.** A `tag` rule with `side: server` that finds no server report in the run cannot be evaluated and has this note.
- **Hash messages use the full vendor names.** A message that read "the Conversions API" now reads "Meta Conversions API". A script that matches that text changes.
- **A gcd split with a count change is not drift.** A `run --baseline` that reported drift and exited 1 for `p x1` becoming `q x1` plus `r x1` now has no drift and exits 0. It still prints the gcd note.
- **The `unloadGap` flag can appear where it was lost.** A run that lost the warning on a busy machine now has it.
- **The recorder adds the `x-tagreeve` header to every request it sends to the local container.** A server container run with `--server-container` sees it. A container with a template that reads request headers can read it.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.11.0-rc.1

The issues still open that you can meet are those in 0.9.2 and the limits in 0.10.0-rc.1 below. In addition:

- The server reporter is not field-tested against a real server container. Whether the reserved host reaches the recording proxy, what the server `addEventCallback` reports in `tags[]`, what `getClientName` returns, and whether the marker header is readable in the template are the open checks of design §8.3. A wrong answer changes the template, not the record.
- A report can arrive after the close wait. The recorder stops waiting after 1 s with no container call, and after 5 s in all at most. A tag that finishes later is not reported, and a `tag` rule with `side: server` then says `cannot evaluate` or fails on a missing tag.
- A server tag that sends no report looks the same as a template that is not installed.
- `tag` rules with `side: server` are the only "did not fire" check for server tags. There is no server `expectedTags` input and no server `notFired` list.
- The report holds no consent state and no event data.

## 0.10.3

`npm i -g tagreeve` installs this release. 0.10.3 is a patch release after 0.10.2. It fixes #1717 from the 0.10.1 field test. It has no new command, option, check or record field. The record stays at schema version 5. A 0.10.2 record reads as before.

### Fixes in 0.10.3

- A banner action that autoconsent did not report as done now says which of three things happened, where it always said "autoconsent reported no successful result". Autoconsent ran the accept or reject rule and the rule reported failure, with the rule name when it is known. Or the page or frame navigated before a result came, and the click may have run. Or no result came within the consent timeout, with the timeout in seconds and a hint to raise `options.consentTimeout`. The action still fails as before. The reason is in the run output and in the step record's `error`, as `consent <answer> failed: <reason>`. It holds fixed text, the action, the rule name and the timeout, never a value from the page (#1717, #1719).

### Upgrading from 0.10.2

- **New banner failure text.** The reason in `consent <answer> failed: <reason>`, in the run output and the step record's `error`, no longer says "autoconsent reported no successful result". A script that matches that text needs the new notes. Exit codes, severities and the result (`failed`) do not change.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.10.3

The issues still open that you can meet are those in 0.9.2 and the limits in 0.10.0-rc.1 below. #1717 from the 0.10.1 field test is fixed.

## 0.10.2

`npm i -g tagreeve` installs this release. 0.10.2 is a patch release after 0.10.1. It fixes the issue listed under Known in 0.10.1 and #1714 from the 0.10.1 field test. It has no new command, option, check or record field. The record stays at schema version 5. A 0.10.1 record reads as before.

### Fixes in 0.10.2

- `consentModeOrder`, with `options.consentMode`: when the main-frame global defaults pushed before the first decision set some of the stated default signals but not all, and no Google hit shows a default, the result adds a note that names the stated signals no pushed default set and says they were not judged. Before, they were not judged and a pass with no other note said the setup was found. The note is in the result message, in the record and `--json`. It names signals only, never values (#1711, #1713).
- A passing builtin check that says something was not judged now shows that note on its own line under the `PASS` line in `tagreeve run`, and under the passing row in the HTML report. This covers the `consentModeOrder` notes of 0.10.1 and 0.10.2 and the not-judged notes of `idHandover`, `clickIdHandover`, `earlyIdentityPush` and `consentModeSetup`. A plain pass still shows no message, and a rule's pass message is never shown (#1714, #1716).

### Upgrading from 0.10.1

- **A new note in `consentModeOrder` results.** A run whose pushed global defaults leave out some stated signals, with no Google hit that shows a default, gets the note, and its pass no longer says the setup was found. The pass or fail and the severity do not change.
- **Some check messages are reworded.** In `consentModeOrder`, `idHandover`, `clickIdHandover`, `earlyIdentityPush` and `consentModeSetup`, a note that says something was not checked now says "not judged", in pass and fail messages. `consentModeSetup` now says a hit "carried no readable gcd" where it said "carried no gcd", and "carried a readable gcd" where it said "carried gcd". A script that matches the old text in the record, `--json` or the run output needs the new text. `tagreeve run` prints a passing builtin check's not-judged note under its `PASS` line.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.10.2

The issues still open that you can meet are those in 0.9.2 and the limits in 0.10.0-rc.1 below. #1711 from Known in 0.10.1 and #1714 from the 0.10.1 field test are fixed.

## 0.10.1

`npm i -g tagreeve` installs this release. 0.10.1 is a patch release after 0.10.0. It fixes four issues listed under Known in 0.10.0 and one found in the 0.10.0 field test. It has no new command, option, check or record field. The record stays at schema version 5. A 0.10.0 record reads as before.

### Fixes in 0.10.1

- `consentModeOrder` says when it did not judge something, where it passed as if it had (#1683, #1684, #1710):
  - An update push more than 2 s after the banner action that changes the state starts its own epoch. A Google hit sent before it that denies a signal the decision grants adds a note that the update gap was not judged.
  - With `options.consentMode`, such a late update that leaves a state other than the decision adds a note that the update gap and the state after the decision were not judged.
  - With `options.consentMode`, a stated default or region is not judged when no main-frame default before the first decision sets a stated signal (for a region: no main-frame default before it at all) and no Google hit shows a default. The result then adds a note that it was not judged, where it said the setup was found.
- `clickIdHandover` compares `fbc` by its fbclid part, the text after the third `.`, when the value has the form `fb.<digits>.<digits>.<fbclid>`. One click with two creation times no longer warns `fbc differs`. Another value is compared whole, as before (#1688, #1708).
- The undeclared-variable and variable-cycle errors name a visit step as `steps[<index>]`, 0-based, the same form the scenario parser uses. Before, they said `step 2` for `steps[1]` (#1704, #1707).
- A failed banner action now names its reason in the step error, as `consent <answer> failed: <reason>`. A timed-out action on a page that stayed busy says the page stayed busy for the consent timeout, the click may still have run, and `options.consentTimeout` can be raised (#1706, #1709).

### Upgrading from 0.10.0

- **New notes in `consentModeOrder` results.** A run where a late update or a stated default was not judged gets a note in the result, and a pass that judged no stated setup no longer says it was found. With `options.consentMode`, a late update no longer gives the "update was not in the dataLayer" note. The pass or fail and the severity do not change.
- **Fewer `fbc differs` warnings.** A `clickIdHandover` warning that came only from two creation times of one fbclid is gone. A script that counts warnings sees fewer.
- **New error text.** The variable errors say `steps[1]` where they said `step 2`. Every failed banner action (`consent <answer> failed`) now ends with `: <reason>`, in the run output and in the step record's `error`. A script that matches the old text needs the new one. Exit codes do not change.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.10.1

Issues still open that you can meet, in addition to those in 0.9.2 and the limits in 0.10.0-rc.1 below. #1683, #1684, #1688 and #1704 from Known in 0.10.0 are fixed.

- #1711: when `options.consentMode` states a default and the pushed main-frame default sets only some of the stated signals, the others are not judged and no note says so.

## 0.10.0

`npm i -g tagreeve` installs this release. 0.10.0 adds everything in the 0.10.0 release candidates (below). It is 0.10.0-rc.3 plus one fix: a banner action on a page that stays busy now ends. It has no new command. The record stays at schema version 5, and a 0.9 record reads as before. To upgrade from 0.9, read the next sections.

### What 0.10.0 adds

- `consentModeOrder` warns when the first `consent default` comes after the first `config` of a frame and layer in the `dataLayer`, and when a Google hit that says a signal denied where the banner decision grants it goes out between the decision and its `consent update` push. A hit sent inside the banner click handler counts (#931, #1685, #1692).
- `consentMode` is a new scenario option. It names the Consent Mode setup the scenario expects, and `consentModeOrder` warns when the pushed setup differs (#931, #1685).
- `consentStateMismatch` warns when a Google hit says granted after the frame's `dataLayer` denied it with a `consent update` push. A hit within 2000 ms of a consent command of its frame is not judged (#932, #1686).
- `doubleSend` warns when one `ga4` or `meta` event is sent twice within 1000 ms with no page load between, from one frame or from several frames of the same page. A `ga4` pair is left out when one hit has `gcu=1` and the other not, or the two hits differ in `gcs` or `gcd`, which is gtag's consent-update resend (#933, #1687, #1694).
- `clickIdHandover` warns when a click ID (`gclid`, `fbc`, `fbp`) differs between contexts (frame kind and page host), for example the main frame and an embedded frame (#1529, #1689). Google does not document gclid as a request field, so the code comments say the check reads it as the decoders see it.
- 0.10.0 was field-tested on a real Shopify store with a first-party server container and advanced Consent Mode, through rc.1 to rc.3. rc.3 changed no verdict against rc.2.

The four checks print no value. Each check has default severity `warn` and can be set to `fail` in `options.builtins`.

### Fixes in 0.10.0

- A banner action on a page that stays busy now ends after about 2 x the banner timeout + 500 ms (the scenario option `consentTimeout`, 10 s by default), where it could wait without a bound. The start read and the banner re-check have a time limit, and a start read that runs out of time ends the action as failed (#1703).
- An undeclared `{name}` inside a variable value that a `start` or a `visit` reaches now exits 2 before the recorder starts. In 0.9.2 it only warned (#1693, #1698).
- A record whose body holds U+2028 or U+2029 reads back, and the CLI writes both characters as escapes. Before, such a record could not be read. This bug is in 0.9.x too (#1691, #1696).
- `doubleSend`: two equal GA4 hits that both carry `gcu=1` are a double send. Reads in a batched request stay aligned per line (#1694, #1695, #1699).
- `consentModeOrder` counts a denied Google hit sent inside the banner click handler in the update gap. A consent epoch has a new optional field `decisionT`, the time the click handler started. The action start is read before autoconsent clicks, so a hit sent in a click that autoconsent makes at once is counted too. The `says` and `An accept` wording of the check messages is fixed (#1692, #1700, #1702).

### Upgrading from 0.9

- **Four new built-in names.** `consentModeOrder`, `consentStateMismatch`, `doubleSend` and `clickIdHandover` are accepted in `options.builtins`. Their default is `warn`, so no run starts to fail.
- **New entries in results.** A run that has input for one of them gets a new entry in `results`, in `--json` and in the report. A script that counts `results` sees more entries on those runs.
- **`doubleSend` can give no result.** A run with no two hits that qualify (the same vendor, tag ID, event name and, for `ga4`, client ID, with no page load between) has no `doubleSend` result. So the result count can differ between two runs of one scenario. A pair that is left out, such as gtag's consent-update resend, still counts as two hits that qualify, and the check passes.
- **One new scenario option.** `consentMode` is a scenario option and is not accepted in `config.yml`. A scenario that does not set it is not changed.
- **An undeclared `{name}` in a variable value now exits 2 where 0.9.2 only warned.** This turns a warning into an error for a run whose `start` or `visit` reaches such a value. Declare the name in `vars`, or remove the braces. A run that did not reach the value is not changed.
- **The record stays at schema version 5.** A banner epoch may carry the new optional field `decisionT`. A script that reads epochs and rejects unknown fields sees it. A baseline made by 0.9 reads as before.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.10.0

Issues still open that you can meet, in addition to those in 0.9.2 and the limits in 0.10.0-rc.1 below:

- #1683: an update push more than 2 s after the banner action ends that changes the state starts its own epoch. A denied hit sent between the banner action and that update is then not judged for the update gap, and no note says so. An update that leaves the state unchanged is found whatever its delay.
- #1684: `consentModeOrder` passes saying the setup was found when nothing was compared.
- #1688: `fbc` is compared as a whole string, so one click with two creation times warns.
- #1704: the error for an undeclared `{name}` in a variable value names a step 1-based (`step 2`), while the parser error names the same step 0-based (`steps[1]`).

## 0.10.0-rc.3

`npm i -g tagreeve@next` installs this release candidate. 0.10.0-rc.3 fixes three bugs found in the rc.2 field test. It has no new command or option. The record stays at schema version 5. An rc.2 record reads as before.

### Fixes in 0.10.0-rc.3

- An undeclared `{name}` inside a variable value that a `start` or a `visit` reaches now exits 2 before the recorder starts. In 0.9.2 it only warned (#1693, #1698).
- `doubleSend` warns when two equal GA4 hits both carry `gcu=1`. They are a double send as before. Only a pair that differs in `gcu`, `gcs` or `gcd` is left out. No value is printed (#1694, #1699).
- `consentModeOrder` counts a denied Google hit sent inside the banner click handler in the update gap. A consent epoch has a new optional field `decisionT`, the time the click handler started. The record stays at schema version 5, and a record without the field reads as before. This also holds when autoconsent clicks the banner at once, because the action start is now read before the click. The `says` and `An accept` wording of the check messages is also fixed (#1692, #1700, #1702).

### Upgrading from 0.10.0-rc.2

- **An undeclared `{name}` in a variable value now exits 2 where 0.9.2 only warned.** This turns a warning into an error for a run whose `start` or `visit` reaches such a value. Declare the name in `vars`, or remove the braces. A run that did not reach the value is not changed.
- **A new optional epoch field.** `decisionT` can be present on a consent epoch. A script that reads epochs and rejects unknown fields sees it.

### Known in 0.10.0-rc.3

Issues still open that you can meet, in addition to those in 0.10.0-rc.1 below:

- #1683: an update push more than 2 s after the banner action ends that changes the state starts its own epoch. A denied hit sent between the banner action and that update is then not judged for the update gap, and no note says so. An update that leaves the state unchanged is found whatever its delay.
- #1684: `consentModeOrder` passes saying the setup was found when nothing was compared.
- #1688: `fbc` is compared as a whole string, so one click with two creation times warns.

## 0.10.0-rc.2

`npm i -g tagreeve@next` installs this release candidate. 0.10.0-rc.2 fixes two bugs found in the rc.1 field test. It has no new command or option. The record stays at schema version 5. An rc.1 record reads as before.

### Fixes in 0.10.0-rc.2

- `doubleSend` no longer warns on gtag's consent-update resend after an accept. A `ga4` pair is left out when either hit has `gcu=1` or the two hits differ in `gcs` or `gcd`. Reads in a batched request stay aligned per line. No value is printed (#1694, #1695).
- A record whose body holds U+2028 or U+2029 reads back, and the CLI writes both characters as escapes. Before, such a record could not be read. This bug is in 0.9.x too (#1691, #1696).

### Known in 0.10.0-rc.2

Issues still open that you can meet, in addition to those in 0.10.0-rc.1 below:

- #1692: `consentModeOrder` misses a hit sent inside the banner click handler in the update gap.
- #1693: Variables: an undeclared `{name}` inside a value only warns, while in `start` or `visit` it exits 2.
- #1683: an update push more than 2 s after the banner action ends that changes the state starts its own epoch. A denied hit sent between the banner action and that update is then not judged for the update gap, and no note says so. An update that leaves the state unchanged is found whatever its delay.
- #1684: `consentModeOrder` passes saying the setup was found when nothing was compared.
- #1688: `fbc` is compared as a whole string, so one click with two creation times warns.

## 0.10.0-rc.1

`npm i -g tagreeve@next` installs this release candidate. 0.10.0-rc.1 adds four built-in checks and one scenario option. It has no new command. The record stays at schema version 5. A 0.9 record reads as before.

### What 0.10.0-rc.1 adds

- `consentModeOrder` warns when the first `consent default` comes after the first `config` of a frame and layer in the `dataLayer`, and when a Google hit that says a signal denied where the banner decision grants it goes out between the decision and its `consent update` push (#931, #1685).
- `consentMode` is a new scenario option. It names the Consent Mode setup the scenario expects, and `consentModeOrder` warns when the pushed setup differs (#931, #1685).
- `consentStateMismatch` warns when a Google hit says granted after the frame's `dataLayer` denied it with a `consent update` push. A hit within 2000 ms of a consent command of its frame is not judged (#932, #1686).
- `doubleSend` warns when one `ga4` or `meta` event is sent twice within 1000 ms with no page load between, from one frame or from several frames of the same page (#933, #1687).
- `clickIdHandover` warns when a click ID (`gclid`, `fbc`, `fbp`) differs between contexts (frame kind and page host), for example the main frame and an embedded frame (#1529, #1689). Google does not document gclid as a request field, so the code comments say the check reads it as the decoders see it.

The four checks print no value. Each check has default severity `warn` and can be set to `fail` in `options.builtins`.

### Upgrading from 0.9

- **Four new built-in names.** `consentModeOrder`, `consentStateMismatch`, `doubleSend` and `clickIdHandover` are accepted in `options.builtins`. Their default is `warn`, so no run starts to fail.
- **New entries in results.** A run that has input for one of them gets a new entry in `results`, in `--json` and in the report. A script that counts `results` sees more entries on those runs.
- **One new scenario option.** `consentMode` is a scenario option and is not accepted in `config.yml`. A scenario that does not set it is not changed.
- **The record stays at schema version 5.** No field is added. A baseline made by 0.9 reads as before.

### Known in 0.10.0-rc.1

Issues still open that you can meet, in addition to those in 0.9.2:

- #931: a default pushed after `gtm.js`, and a hit sent on a later page before the CMP restores the stored update, are not judged.
- #932: a granted hit after a reject whose denial is a default push only is not judged. Whether a CMP template API or TCF raises consent outside the `dataLayer` is not yet known.
- #933: `google-ads` pairs, and `ga4` pairs from two frames with different client IDs, are not judged.
- #935, #938 and #939 (value classes in `dataLayer` shapes, linking a push to its hits, and comparing values of non-identity keys) are not built.
- There is no user event map for `doubleSend`, no click IDs read from cookies, no emulated visitor region, no `wait_for_update` value check and no check per GTM container.
- The `doubleSend` and update windows are fixed at 1000 ms and 2000 ms.
- #1683: an update push more than 2 s after the banner action ends that changes the state starts its own epoch. A denied hit sent between the banner action and that update is then not judged for the update gap, and no note says so. An update that leaves the state unchanged is found whatever its delay.
- #1684: `consentModeOrder` passes saying the setup was found when nothing was compared.
- #1688: `fbc` is compared as a whole string, so one click with two creation times warns.

## 0.9.2

`npm i -g tagreeve` installs this release. 0.9.2 is a patch release after 0.9.1. It has no new command, option or record field. The record stays at schema version 5. A 0.9.1 record reads as before.

### Fixes in 0.9.2

- `pinterest-capi`: a `body.only` rule no longer fails on the five transport fields of the call (#1662, #1677).
- Baseline: a gcd letter split with a count change is now a count change in the baseline, not drift (#1599, #1678).
- Variables: an undeclared `{name}` inside a variable value prints a warning on stderr. The run still exits as before (#1673, #1676).
- Cleanups to tests and comments for the hash label guard. No behaviour change (#1600, #1675).

### Upgrading from 0.9.1

- **A `body.only` rule on `pinterest-capi` that failed now passes.** The rule failed on the five transport fields of the call. A suite that was red for that reason turns green.
- **A gcd letter split with a count change is no longer drift.** A `run --baseline` that exited 1 for it now passes. The related split case still reports drift (#1599).
- **A new warning line on stderr.** A run with an undeclared `{name}` in a variable value that the start URL or a visit path uses prints it. The exit code and stdout do not change. A script that treats any stderr output as a failure sees it.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.9.2

Issues still open that you can meet, in addition to those in 0.7.0:

- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.
- A gcd letter split of a gone tuple into two new variants still reports drift (#1599).
- The two vendor name tables, `VENDOR_NAMES` and `HASH_REQUIRED_VENDORS`, are still separate (#1485). A guard test fails when a vendor in the second has no label.

## 0.9.1

`npm i -g tagreeve` installs this release. 0.9.1 is a patch release after 0.9.0. It has no new command, option or record field. The record stays at schema version 5. A 0.9.0 record reads as before.

### Fixes in 0.9.1

- Variables: a `{name}` inside a variable value is now filled, three levels deep too, in the start URL and in every visit path. A variable cycle exits 2 before the recorder starts and names the place and the variables, never a value. A canary run plants the canaries on the fully filled start (#1666, #1671).
- `identifierRoute`: a padded Base64 SHA-256 digest of a canary or of the identity email now reads transform `sha256`, as the unpadded digest does. A canary followed by `=` reads `plain` (#1667, #1670).

### Upgrading from 0.9.0

- **A nested variable now opens the filled page, so checks can fail where they passed.** A start URL or visit path that used a variable holding a `{name}` opened the literal `%7Bname%7D` path in 0.9.0, and the run could exit 0 on the wrong page. It now opens the filled page, and the rules run against that page.
- **A variable cycle exits 2.** A cycle made by `{a}` and `{b}` pointing at each other, in the config or in a `--var` value, stops the run before the recorder starts.
- **A `#` in a used variable now runs.** 0.9.0 refused a canary run when a used variable held a `#` and another variable held a `{name}`. It now runs, with the canaries planted before the `#`.
- **A padded digest reads `sha256` and a canary followed by `=` reads `plain`.** Report rows and route lines that were split between `other` and the plain form now merge. No verdict changes.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.9.1

Issues still open that you can meet, in addition to those in 0.7.0:

- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.

## 0.9.0

`npm i -g tagreeve` installs this release. 0.9.0 is the final release after 0.9.0-rc.1, with no changes since the candidate. It has no new command or option. The record stays at schema version 5, and a 0.8 record reads as before. It was field-tested on a real store with no regressions.

### What 0.9.0 adds

- Decode Pinterest Conversions API calls from server containers as `pinterest-capi`, and link them to browser hits by event ID (#1648, #1663).

### Fixes in 0.9.0

- Server container: a call that arrives up to 2000 ms after its one same-key hit was answered, with no other same-client request or consent change between, is now an exact client-ID link, so a rule that only warned on it can now fail the run (#1640, #1659).
- Canaries: a control character inside a reserved name is refused, a `#` in an unused variable no longer refuses the run, and padded Base64 SHA-256 digests of canary and identity values now match (#1612, #1660).
- Consent matrix keeps event names with spaces or colons when they read as names (#1611, #1661).
- `dataLayer`: an iframe loader is bounded by a main-frame navigation of its page. A popup's first document request now has a frame, so a main-frame loader followed only by a popup navigation can warn (#1591, #1664).

### Upgrading from 0.8

- **Some warnings are now failures.** A server call behind a container that answers first, with one same-key hit and no concurrent request or consent change, is `exact`. A `mustNot`, `deniedIdentifiers`, `earlyIdentifiers` or `identifierRoute` result that was a `serverSendProbableLink` warning is now a judged link that can fail the run and exit 1.
- **`answeredBefore` and `concurrentRequest` cover different calls.** `answeredBefore` keeps its meaning and covers fewer calls: only a call more than 2000 ms after the answer, after a consent change, or with no answer time. An answered call with a concurrent request is now `concurrentRequest` where it was `answeredBefore`. Scripts that count either reason in `serverContainer.notExact` see different numbers.
- **A new vendor, `pinterest-capi`.** A baseline made before 0.9.0 shows added hits for a run that records the call. A rule for `vendor: pinterest` is not changed. A custom tracker-list entry with the vendor key `pinterest-capi` is now refused, as for any decoder key. A browser request to `api.pinterest.com/v5/.../events` is now stubbed in `stub` mode, and its hit replaces the unknown destination flag.
- **`Request.frame` has an optional `page`.** The schema version stays 5. A script that compares frames with strict equality sees one more key. A record made before 0.9.0 reads as before.
- **Stored event names change.** A spaced or coloned event name that read `(other)` in a stored suite now reads as itself, so a `suite.json` made by 0.8 differs in `events` and `notInAccept`.
- **A canary can newly fail a run.** A padded Base64 SHA-256 digest of a canary value, or of the identity email or phone, that was in a request before and went unseen is now found. A route flag for it reads transform `other`.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.9.0

Issues still open that you can meet, in addition to those in 0.7.0:

- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.

## 0.8.1

`npm i -g tagreeve` installs this release. 0.8.1 is a patch release after 0.8.0. It has no new command, option or record field. The record stays at schema version 5. A 0.8.0 record reads as before.

### Fixes in 0.8.1

- `diff --by-page` prints only the path of a recorded page after `recorded as`, never the query or the fragment, and `diff --json` holds the same path in `page`. A canary run's fake `TEST-` click IDs no longer reach the diff output. A recorded page that is not a URL is cut at the first `?` or `#`, and shown as `(other)` when what is left does not start with `/`. Baseline keys do not change (#1606).
- The `identifierRoute` pass message no longer says "No planted value found" when every route went to a host in `options.identifierRouteAllow`. It now starts "No planted value reached a judged sink;", then names the allowed hosts. `pass`, severity and evidence do not change (#1634).
- The Stape loader e2e test stand-in exits 300 ms after its first health answer, so the exit no longer races the container start (#1625). This changes a test only.

### Upgrading from 0.8.0

- **A script that reads the `recorded as` text of `diff --by-page`, or `page` in `diff --json`, sees a path where it saw a URL.**
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.8.1

Issues still open that you can meet, in addition to those in 0.7.0:

- A server GA4 hit behind a container that answers before its call stays `probable` (#1640), so its identifier routes warn with `serverSendProbableLink`.
- A Pinterest Conversions API call to api.pinterest.com gets no link to a browser hit, so its identifier routes warn under accept (#1648).
- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.

## 0.8.0

`npm i -g tagreeve` installs this release. 0.8.0 adds everything in the 0.8.0 release candidates (below), with no code change after rc.4. It has no new command. The record stays at schema version 5. To upgrade from 0.7.0, read the next section.

### What 0.8.0 adds

- A consent audit. `suite --consent accept,reject,none,withdraw` runs each scenario once per consent state and prints what each vendor got in each state. `options.canaries: true` plants six fake click IDs on the start URL, and the run follows each canary, and the run's own identity, to the vendor requests it reaches: through the page URL, a first-party cookie or the local server container. The `identifierRoute` built-in check fails when a canary reaches a vendor that the consent in force did not allow. `options.identifierRouteAllow` lists hosts it does not judge, such as a consent tool's own hosts. The HTML report of a consent suite has a Consent audit section, and the run report an Identifier routes section with one row per group of routes.
- Server container: a Stape loader request for `/g/collect` or `/data` goes to the local container at its real path, and a server GA4 hit behind a Stape loader links to its browser hit by client ID. A request with a replaced secret lists the secret names, never a value.
- Server container links: a server call links to a browser hit by event ID only when the hit was sent at or before the call. A Meta Conversions API call also links by event ID to a pixel hit sent up to 5 s after it, when no consent epoch starts in between.
- Server container: for `deniedIdentifiers` and `earlyIdentifiers`, an unlinked server call is judged by its own send time when its epoch is granted. A call sent in a denied, undecided, mixed or withdrawn epoch, or in none, stays `cannot evaluate` with `serverSendUnlinked`.
- Install docs give `npm i -g tagreeve` for the final release and name the tag for release candidates.
- 0.8.0 was field-tested on a real Shopify store with a first-party server container, through rc.1 to rc.4.

### Fixes in 0.8.0

- Server-side rules read `cannot evaluate`, with the `serverContainerRejected` note, when the container rejects most browser requests. They failed or passed on missing data before.
- The identity matcher counts an email or phone as the run's own only when the whole value matches.
- `idHandover` compares session IDs per client ID.
- `dataLayer` rules: a `dataLayerNotHooked` loader survives an aborted navigation and a popup or other frame, and a `__proto__` type path is checked.
- Consent commands read a nested array and ignore `gtm.` keys in an indexed consent default.
- `diff` shows a `dataLayer` path that moved to a neighbouring consent epoch as one moved path.
- A baseline compare gives one warning, not drift, when a gcd letter changes between `p` and `q`, or between `t` and `v`.
- `addToCart` failures name the store's status and the cart path, and a 429 is named as rate limited.
- A late browser hit no longer takes a false event ID link after a consent withdrawal.
- The fixture site sends the relay page view after the consent step.

### Upgrading from 0.7.0

- **A new built-in check can fail.** `identifierRoute` fails by default, but only for a run with `options.canaries: true`. A run without canaries is not affected.
- **Server-side rules can read cannot evaluate.** When the local container rejects most browser requests, a `sentBy: server` rule or a rule with no `sentBy` now warns where 0.7.0 failed or passed.
- **The identity matcher is stricter.** It counts only a whole email or phone value, so a run can show a foreign value that 0.7.0 hid.
- **A moved `dataLayer` path is one line in `diff`.** `diff --json` gets `dataLayer.pathsMoved`.
- **Server hits are recorded for `*.google-analytics.com`.** The local container's own GA4 calls to `*.google-analytics.com` are recorded, so a rule such as `mustNot: { vendor: ga4, host: region1.google-analytics.com }` now matches server hits too. Add `sentBy: browser` to keep it to browser hits.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.
- **The record stays at version 5.** A 0.7.0 record reads as before.

### Known in 0.8.0

Issues still open that you can meet, in addition to those in 0.7.0:

- A server GA4 hit behind a container that answers before its call stays `probable` (#1640), so its identifier routes warn with `serverSendProbableLink`.
- A Pinterest Conversions API call to api.pinterest.com gets no link to a browser hit, so its identifier routes warn under accept (#1648).
- `diff --by-page` can print the fake `TEST-` canary values from a canary run's page URL (#1606).
- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.

## 0.8.0-rc.4

The fourth release candidate, after the rc.3 field test. Install it with `npm i -g tagreeve@next`. It has no new command. The record stays at schema version 5. To go back to the final release, run `npm i -g tagreeve`.

- Server container: for `deniedIdentifiers` and `earlyIdentifiers`, an unlinked server call is judged by its own send time when its epoch is granted in both the label and the consent state. A Google hit that states its own consent must state every field granted. The pass message counts it as judged by its send time (granted). A call sent in a denied, undecided, mixed or withdrawn epoch, or in none, stays `cannot evaluate` with `serverSendUnlinked` (#1645, #1644).
- On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.8.0-rc.4

- A server GA4 hit behind a container that answers before its call stays `probable` (#1640), so its identifier routes warn with `serverSendProbableLink`.
- A Pinterest Conversions API call to api.pinterest.com gets no link to a browser hit, so its identifier routes warn under accept.

## 0.8.0-rc.3

The third release candidate, after the rc.2 field test. Install it with `npm i -g tagreeve@next`. It has no new command. The record stays at schema version 5. To go back to the final release, run `npm i -g tagreeve`.

- Server container: a Meta Conversions API call links by event ID (of at least 8 characters) to a pixel hit sent up to 5 s after the call, when no consent epoch starts between the call and the hit. A hit across a consent change still does not link (#1641, #1639).
- On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.

### Known in 0.8.0-rc.3

- A server GA4 hit behind a container that answers before its call stays `probable` (#1640), so its identifier routes warn with `serverSendProbableLink`.

## 0.8.0-rc.2

The second release candidate, after the rc.1 field test. Install it with `npm i -g tagreeve@next`. It has no new command. The record stays at schema version 5. To go back to the final release, run `npm i -g tagreeve`.

- Server container: a server call links to a browser hit by event ID only when the browser hit was sent at or before the call, so a late hit no longer takes a false link after a consent withdrawal (#1632, #1628, #1629).
- Server container: a server GA4 hit behind a Stape loader links to its browser hit by client ID, read from the loader request's real query (#1633, #1627).
- A new scenario option, `options.identifierRouteAllow`, lists hosts the `identifierRoute` check does not judge, such as a consent tool's own hosts. It takes the same `*.domain` form as `firstPartyHosts`. The result message counts the allowed routes per host (#1635, #1631).
- The run report and the consent audit column show one row per group of identifier routes, not one row per flag. A group shares the host, field, transform, route kind, epoch and verdict (#1636, #1630).

## 0.8.0-rc.1

The first release candidate of 0.8.0. Install it with `npm i -g tagreeve@next`. 0.8.0-rc.1 adds a consent audit and fixes after 0.7.0. It has no new command. The record stays at schema version 5. To go back to the final release, run `npm i -g tagreeve`.

### What 0.8.0-rc.1 adds

- A consent matrix. `suite --consent accept,reject,none,withdraw` runs each scenario once per consent state as a cell, with its own record and table column, and prints what each vendor got in each state. `withdrawWith` is a scenario option, and `suite.json` gets an optional `consentMatrix` (#1391).
- Canaries. `options.canaries: true` plants six fake click IDs on the start URL (gclid, gbraid, wbraid, fbclid, msclkid, ttclid). A start URL that already holds one of them exits 2. The summaries name the canaries and never print a value (#1391).
- Identifier routes. A run follows a canary or the run's own identity to the vendor requests it reaches: direct, through the page URL, through a first-party cookie or through the local server container. The `identifierRoute` and `canarySearch` flags say what was found and what was searched or skipped (#1391).
- The `identifierRoute` built-in check. It fails when a canary reaches a vendor that the consent in force did not allow, and warns on a page URL route alone. Runs without canaries keep their results and exit codes. Set it with `builtins: { identifierRoute: warn }` (#1391).
- The consent audit report. The HTML report of a consent suite has a Consent audit section, and the run report an Identifier routes section (#1391).
- Server container: a Stape loader request for `/g/collect` or `/data` goes to the local container at its real path, where it got a 404 before. The Server container line adds the count (#1622).
- Server container: a request with a replaced secret lists the secret names in `secretsRedacted`, never a value (#1585).
- Install docs give `npm i -g tagreeve`, and `@next` for the newest release candidate (#1587).
- Docs name the earlier fixes, the `platformHost` flag, the Server container counts and the consent command forms (#1583, #1533, #1532).

### Fixes in 0.8.0-rc.1

- Server-side rules read cannot evaluate, with the `serverContainerRejected` note, when the container rejects most browser requests. They failed or passed on missing data before (#1579).
- The identity matcher counts an email or phone as the run's own only when the whole value matches, so foreign values that merely contain it are reported (#1519).
- `idHandover` compares session IDs per client ID, so another client's session cannot hide a difference (#1531).
- `dataLayer` rules: a `dataLayerNotHooked` loader survives an aborted navigation and a popup or other frame, an unknown key that looks like a value is masked in the error, and a `__proto__` type path is checked (#1530).
- Consent commands read a nested array and ignore `gtm.` keys, such as the `gtm.uniqueEventId` stamp, in an indexed consent default (#1532, #1513).
- `diff` shows a `dataLayer` path that moved to a neighbouring consent epoch as one moved path, not a missing path plus a new path (#1584).
- A baseline compare gives one warning, not drift, when a gcd letter changes between `p` and `q`, or between `t` and `v` (#1569).
- `addToCart` failures name the store's status and the cart path, and a 429 is named as rate limited (#1576).
- The fixture site sends the relay page view after the consent step (#1618).

### Upgrading from 0.7.0

- **A new built-in check can fail.** `identifierRoute` fails by default, but only for a run with `options.canaries: true`. A run without canaries is not affected.
- **Server-side rules can read cannot evaluate.** When the local container rejects most browser requests, a `sentBy: server` rule or a rule with no `sentBy` now warns where 0.7.0 failed or passed.
- **The identity matcher is stricter.** It counts only a whole email or phone value, so a run can show a foreign value that 0.7.0 hid.
- **A moved `dataLayer` path is one line in `diff`.** `diff --json` gets `dataLayer.pathsMoved`.
- **Server hits are recorded for `*.google-analytics.com`.** Since #1622 the local container's own GA4 calls to `*.google-analytics.com` are recorded, so a rule such as `mustNot: { vendor: ga4, host: region1.google-analytics.com }` now matches server hits too. Add `sentBy: browser` to keep it to browser hits.
- **A new release needs a new server image.** On arm64 (Apple silicon), run `tagreeve server-container build` after `npm i -g tagreeve@next`. A run with `--server-container` exits 2 with "The image tagreeve-sgtm:<version> is not available" until the image for that version exists. On amd64 the command builds nothing.
- **The record stays at version 5.** A 0.7.0 record reads as before.

### Known in 0.8.0-rc.1

Issues still open that you can meet, in addition to those in 0.7.0:

- The canary search reads only the forms it lists. It skips gzip and binary bodies, bodies cut at 64 KiB and net-log requests with no body, and it does not search headers. A pass means no planted value was found in the searched forms.
- Observed runtime IDs are not searched. Only the planted click IDs and the run's identity are (#1391, slice 3).
- The Stape loader unwrap covers `/g/collect` and `/data`. Stape's hosting layer may act on a loader request in other ways, and the record says so in fixed text.

## 0.7.0

`npm i -g tagreeve` installs this release. 0.7.0 adds everything in the 0.7.0 release candidates (below), with no code change after rc.4. It has no new command. The record stays at schema version 5. To upgrade from 0.6.2, read the next section.

### What 0.7.0 adds

- Three new built-in checks, each `warn` by default and settable to `fail`. `earlyIdentityPush` warns when a `dataLayer` push carries the run's own test email or phone, or a hash of either, before consent, and never prints the value. `idHandover` warns when the GA4 client ID, or the session ID where the client ID matches, differs between two contexts of one measurement ID, and never prints an ID. `serverContainerRejected` warns when the local server container rejects more than half of the browser requests it gets, and at least 2, and the `Server container` line then says how many.
- Rules on dataLayer pushes: `dataLayer: { event, has, types, kind, frame }` in `must` and `mustNot` checks which pushes a page makes, by event name, key paths and types, and reads each push in full. It never reads or prints a pushed value.
- Consent Mode setup check: a `consent default` pushed as a plain object, for example relayed from a sandboxed frame, counts as pushed.
- `diff` keeps a cross-epoch join of a renamed event.
- The fixture site has a plain GTM demo shop under `/plain/`, and the docs mark the Shopify-specific options.
- The npm package includes `CHANGELOG.md`, and releases are published from CI with npm provenance.
- Fixes in the release candidates: the `earlyIdentityPush` masking of keys that hold the email local part, the `idHandover` message for one context, and the CA certificates of the server container runner.

### Upgrading from 0.6.2

- **Three new built-in checks can warn.** `earlyIdentityPush` and `idHandover` warn by default, so a run that passed cleanly in 0.6.2 can now show a warning. `serverContainerRejected` runs only with `--server-container`. Set any of them to `fail` in `builtins` to make it fail the run. A warning does not change the exit code.
- **A `consent default` pushed as a plain object now counts for `consentModeSetup`.** A run that warned on it in 0.6.2 can pass.
- **`dataLayer:` is a new rule kind.** An existing scenario is not affected.
- **`diff` keeps a cross-epoch join.** A renamed event that 0.6.2 showed as moved or as removed and added can now show as one joined pair.
- **The record stays at version 5.** A 0.6.2 record reads as before.

### Known in 0.7.0

Issues still open that you can meet:

- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- On a multi-page run a server container call rarely links `exact` by client ID, because later calls see several hits with the same client ID. `serverContainer.notExact` counts these calls.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. It checks the card host before each short fill try, which narrows the window in which typing could go to another host but cannot close it.
- The payment hang fix (#1339) and the server-mode link fixes (#1029, #1223) are covered by tests. They were not tried on a real store.
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- Page code that sabotages itself on purpose can still hide the untrapped list of the `dataLayer` count check (#1442).
- `diff` moves events of the same name with no join in a greedy order, so with several of them the pairing can differ from the one you expect.
- A consent update pushed as a plain object does not move the consent epoch. Only the Consent Mode setup check reads it, so a later hit can still be labelled with the earlier epoch.
- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message.
- A baseline can drift on one GA4 hit whose `gcd` differs only between a consent default and a default plus update for the same consent state, so two runs of one scenario can give drift and no drift (#1569).
- When the store rate-limits the session, an `addToCart` step fails with "click did not add to cart" and does not name the 429 answer (#1576).
- Other `review-minor` issues are open. They are test gaps, wording, build edge cases and a vendor name table.

## 0.7.0-rc.4

The fourth release candidate, after the rc.3 field test. Install it with `npm i -g tagreeve@next`.

- New built-in check `serverContainerRejected`: with `--server-container`, it warns when more than half of the browser requests to the local server container, and at least 2, get status 400 or higher or no response. The message gives counts and status codes only, for example `22 of 27 requests to the server container were rejected (400: 22).` The `Server container` line then ends with `; <n> of <m> requests rejected`. It is `warn` by default and can be set to `fail`. Runs without a server container keep their results (#1570).
- The package is published from CI with npm provenance. A merged version bump on main tags, checks and publishes the release, and `scripts/bump-version.sh` sets the version in `package.json` and the docs (#1573).
- The Public Suffix List in `tldts` is updated to 7.4.19.

## 0.7.0-rc.3

The third release candidate, after the rc.2 field test. Install it with `npm i -g tagreeve@next`.

- `earlyIdentityPush` reads a `dataLayer` key as `(other)` when it holds the local part of the test email, with any run of separators, next to an at-marker, or next to the domain label when the key ends there, a separator follows or the next domain label follows. A key that only starts like the domain label, such as `user_examples`, is shown (#1555).
- `idHandover` with one qualifying context still passes, and its message now says nothing was compared, for example `Only one context qualified for comparison (checkout), so nothing was compared.` (#1563).
- The npm package includes `CHANGELOG.md` (#1564).
- The CA certificates that Tagreeve makes for the server container runner always load, because the serial is now always a minimal positive DER integer (#1560).
- Release checks: `scripts/release.sh` and the npm dist-tag checker accept the same versions, `X.Y.Z` or `X.Y.Z-rc.N` with ASCII digits, and `check-docs-dist.ts` runs its checks on Node 23.x and 24.0 and 24.1 (#1556, #1559).

Tests: a fixture for `idHandover` with GA4 hits from the top frame and a sandbox frame, and a steadier e2e test. No change in output (#1557, #1558).

## 0.7.0-rc.2

The second release candidate, after the rc.1 field test. Install it with `npm i -g tagreeve@next`.

- `earlyIdentityPush` no longer masks an ordinary key because it merely contains a short local part of the test email, so `user.email` shows as it is with `user@example.test`. A key that holds the email next to an at-marker or the domain, or a local part of 6 characters or more, still reads `(other)` (#1517).
- Rules on dataLayer pushes: messages read `found 2 pushes` and `b should be string, found number in 1 push`, and a passing rule names the types it checked (#1536).
- A `must` or `mustNot` dataLayer rule reads each push in full, so a path past the first 200 paths or past depth 8 no longer gives a wrong result: a `mustNot` no longer passes while the push holds the path, and a `must` with `types` or a count no longer misreads it. The push shapes in `--json`, `diff` and baselines keep their caps (#1521).
- Docs: `docs/cli.md` no longer says `evaluate` runs `earlyIdentityPush` on an older run (#1537).
- Release steps: publish by hand after the `release-tag` workflow passes, then run `scripts/check-npm-dist-tag.ts` to check the npm tag (#1535, #1546).

Tests and cleanup: the diff test for many joins no longer depends on the clock, one e2e test is steadier, and the agent rules name the plan order. No change in output. Issues: #1526, #1504, #1507.

## 0.7.0-rc.1

Release candidate. Install it with `npm i -g tagreeve@next`.

0.7.0-rc.1 adds two built-in checks and a rule kind for `dataLayer` pushes, fixes `diff` and the Consent Mode setup check, and adds a plain GTM demo shop to the fixture site. It has no new command. The record stays at schema version 5.

### What 0.7.0-rc.1 fixes and adds

- The fixture site has a plain GTM demo shop under `/plain/`, with no Shopify page. The docs mark `sandboxPageUrl`, `platformHost` and `options.platformHosts` as Shopify-specific.
- `diff` keeps a cross-epoch join of a renamed event. Before, a second search could move it to another epoch or report it as removed and added. The greedy order of same-name moves with no join is a known limit (#1457, #1465).
- Consent Mode setup check: a `consent default` pushed as a plain object with index keys, for example relayed from a sandboxed frame, now counts as pushed (#1401).
- Rules on dataLayer pushes: `dataLayer: { event, has, types, kind, frame }` in `must` and `mustNot` checks which pushes a page makes, by event name, key paths and types. It never reads or prints a pushed value, takes `before`, `in`, `after`, `from` and `count`, and warns when the dataLayer hook is incomplete in scope (#936).
- New built-in check `earlyIdentityPush`: it warns when a `dataLayer` push carries the run's own test email or phone, or a hash of either, before consent. It names the push, key path and kind and never prints the value. It is `warn` by default and can be set to `fail` (#1392, #937).
- New built-in check `idHandover`: it warns when the GA4 client ID, or the session ID where the client ID matches, differs between two contexts of one measurement ID, such as a checkout in a frame or on another host. It names the measurement ID and both contexts and never prints an ID. It is `warn` by default and can be set to `fail` (#934).
- Docs: the 0.6.2 notes are corrected, and the card fill ends "at the step deadline" in `docs/cli.md` (#1483, #1490, #1491, #1492, #1493, #1494, #1495, #1496).

Tests and cleanup: the request ID in the identity tests holds no digits, the docs test strip takes quoted and spaced placeholders, and the node-forge release-age exception is gone. No change in output. Issues: #1498, #1453, #1275.

### Upgrading from 0.6.2

- **Two new built-in checks can warn.** `earlyIdentityPush` and `idHandover` warn by default, so a run that passed cleanly in 0.6.2 can now show a warning. Set either to `fail` in `builtins` to make it fail the run. A warning does not change the exit code.
- **A `consent default` pushed as a plain object now counts for `consentModeSetup`.** A run that warned on it in 0.6.2 can pass.
- **`dataLayer:` is a new rule kind.** An existing scenario is not affected.
- **`diff` keeps a cross-epoch join.** A renamed event that 0.6.2 showed as moved or as removed and added can now show as one joined pair.
- **The record stays at version 5.** A 0.6.2 record reads as before.

### Known in 0.7.0-rc.1

Issues still open that you can meet:

- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- On a multi-page run a server container call rarely links `exact` by client ID, because later calls see several hits with the same client ID. `serverContainer.notExact` counts these calls.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. It checks the card host before each short fill try, which narrows the window in which typing could go to another host but cannot close it.
- The payment hang fix (#1339) and the server-mode link fixes (#1029, #1223) are covered by tests. They were not tried on a real store.
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- Page code that sabotages itself on purpose can still hide the untrapped list of the `dataLayer` count check (#1442).
- `diff` moves events of the same name with no join in a greedy order, so with several of them the pairing can differ from the one you expect.
- A consent update pushed as a plain object does not move the consent epoch. Only the Consent Mode setup check reads it, so a later hit can still be labelled with the earlier epoch.
- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message.
- Other `review-minor` issues are open. They are test gaps, wording, build edge cases and a vendor name table.

## 0.6.2

`npm i -g tagreeve` installs this release. 0.6.2 fixes many of the issues found in the review of 0.6.1. The rest are listed under Known in 0.6.2. It has no new command and no new option. The record stays at schema version 5. 0.6.1 was field-tested after its release, on a Shopify store with a real GTM web container.

### What 0.6.2 fixes

- A test payment ends by its deadline when a card frame stops answering before the fill. The reason reads `the card frame could not be read`. The grace after the deadline no longer restarts at each await, and the card fields share the step deadline (#1404, #1418, #1462).
- A click inside a submit button remembers the button's form for the next `wait` timeout. When that form is gone, the timeout lists every blocking control (#1419, #1415).
- The handoff label uses the room up to the pill's width limit, and the pill has a 14 px radius, so four lines are not cut at the corners (#1428, #1411).
- A scoped `must` rule tries every placement of the unlinked and probable server hits in scope. A probable hit is placed by its link, by its own time or left out. The rule warns when a placement could change the verdict. A rule with `body` or `identity.hashesMatch` tries every subset up to 10 such hits and always warns above 10. A plain exact count is searched by number with no cap. At-least and at-most counts try the same placements.
- An unload send no longer breaks a client ID link between a server hit and its browser hit.
- `diff`: a move or a kind change of a joined pair names the recorded event with `renamedFrom`, and a move has an optional `pushKind` in `--json`. A cross-epoch join forms only when it can become a move. The `push kind changed` warning says `(renamed from <name>)` for a joined pair. A kind change does not report the `event` key path (#1456).
- A `possibleRealDataPush` finding with no field path reads `in the push`, not `in the body`.
- `tagreeve init` creates nothing when one of its targets is refused (#1455).
- The plain-hash message names the vendors that sent the plain field. A plain city, postal code or country is judged by one rule for vendors that require hashes. A value that only a binary-edged or glued base64 token holds is counted next to a longer value it ends, not merged into it (#1349, #1350, #1352, #1007, #1162, #1470).
- Every duration key in a scenario fails with the same message: "must be a duration such as 4s, 500ms or 2m" (#1327).
- `template web` reads the template only from the recorder package. When the bundled file is missing, it exits 2 with an error and prints nothing else (#1180).
- `pnpm build --outdir` refuses a non-empty folder outside the repo that holds no build, and `pnpm test` no longer deletes `dist/` (#1468, #1181).
- The docs match the code on frame deadlines, `inputs not readable`, unload sends and the `event` key path of a kind change. Three lines of 0.6.1 are corrected (#1395, #1397, #1413, #1435, #1436, #1437, #1445, #1446, #1447, #1438, #1439, #1477, #1478, #1479, #1480, #1481).
- Site: the agent callout on a guide follows the first paragraph (#750). The finished demo hit list scrolls and keeps every hit (#837). The run panel shows its Result line (#838). The commands panel keeps its indent when copied and does not split `--site` (#835). The docs theme fade covers the header and the sidebar (#857). The demo reply check allows only the numbers a reply can state (#759).

Tests and cleanup: one rule or one owner for the folder names and the `Defaults:` line, Google loader URLs, layer names, GTM tag statuses, durations, push shapes, the event map, `GOOGLE_VENDORS`, `expectedTagsOf`, the "and N more" list helper and `gcdLetterAt`. `suite` lets a usage error go up to `main`, as `run` does, with the same text and exit code. The `dataLayer` hook, the unload gap, push shape, diff and payment tests check their inputs first and cover more cases. No change in output. Issues: #972, #1041, #1049, #1061, #1330, #1137, #1132, #1236, #1357, #1238, #1318, #1105, #1106, #1107, #1108, #1325, #1124, #1169, #1365, #954, #1380, #1425, #1312, #1317, #1251, #1252, #1291, #1209, #1379, #1243, #1355, #1359, #1358, #1300, #1218, #1217, #1171, #1172, #1212, #1213, #1116, #1117, #1118, #1178, #1332, #1186, #1150, #1224, #1222, #1305, #1307, #1167, #1378, #1144, #1341, #1146, #1192, #1244, #1340, #1195, #1155, #1156, #908, #1338, #1412, #1202, #1417, #1467, #1474, #760, #729, #866.

### Upgrading from 0.6.1

- **A `must` rule can warn where 0.6.1 failed.** With `--server-container`, a scoped rule now warns with `serverSendUnlinked` or `serverSendProbableLink` when some placement of the unlinked or probable-linked server hits in scope gives another verdict. This is true even when browser hits are in the evidence. A run that exited 1 in 0.6.1 can exit 0, and a rule that gave PASS can warn.
- **A call with an unload send keeps its client ID link.** A send from `pagehide` or `visibilitychange` no longer gives `concurrentRequest`.
- **The card fields share one step deadline.** A user cannot change it.
- **The handoff label is wider on a wide window** and still fits a narrow one.
- **A `wait` timeout lists every control** when the clicked form is gone from the page.
- **`diff --json` has new fields.** A `moved` or `kindChanged` entry can have `renamedFrom`, and a `moved` entry can have `pushKind`. A cross-epoch event join needs a neighbouring epoch.
- **A `possibleRealDataPush` finding with no path** reads `in the push`, not `in the body`.
- **`tagreeve init` refuses before it writes.** When a target is refused, it creates nothing.
- **A scenario with a bad duration key** fails with one message for every key.
- **The record stays at version 5.** A 0.6.1 record reads as before.

### Known in 0.6.2

Issues still open that you can meet:

- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- On a multi-page run a server container call rarely links `exact` by client ID, because later calls see several hits with the same client ID. `serverContainer.notExact` counts these calls.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. It checks the card host before each short fill try, which narrows the window in which typing could go to another host but cannot close it.
- The payment hang fix (#1339) and the server-mode link fixes (#1029, #1223) are covered by tests. They were not tried on a real store.
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- A test identity pushed to the `dataLayer` before consent is not reported yet. A check is planned for 0.7.0 (#1392).
- Page code that sabotages itself on purpose can still hide the untrapped list of the `dataLayer` count check (#1442).
- `diff` can undo a cross-epoch join when it matches moved events by epoch (#1457).
- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only, so consent commands in them do not count as a `consent default` push for `consentModeSetup`.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message.
- Other `review-minor` issues are open. They are test gaps, wording, build edge cases and a vendor name table.

## 0.6.1

`npm i -g tagreeve` installs this release. 0.6.1 fixes three leaks and a set of smaller bugs found after 0.6.0. It has no new command and no new option. The record stays at schema version 5.

### What 0.6.1 fixes

- A `dataLayer` push that holds an email, phone or hash that is not from the run identity now gets a `possibleRealDataPush` flag. It is a warning: the `possibleRealData` check does not count it and the exit code does not change. The flag detail names the push and the key paths, never the value. The text summary shows one `possibleRealDataPush: x<n>` line. The second half of #937, a failing check for a test identity pushed before consent, is #1392 and is planned for 0.7.0 (#937, #1322).
- A tag name with a hex token after a character such as `!`, `$`, `^` or `~` reads `(other)` (#1322).
- `diff` names an event as the run pushed it. A pair joined by the event table or an event map shows `renamedFrom` in `--json` and `(renamed from <name>)` in the text (#1246). `changed` is true when a push kind changed (#1370).
- An event map error gives a key position and no key text, and positions follow the order written in the file. A swap or chain map applies each `paths` entry to one event (#1316, #1314, #1315).
- An arguments-like `consent` push other than `default` or `update` reads `gtag consent`, and an arguments-like `gtm.*` event has no paths (#1373).
- `consentModeSetup` names a hit with no tag ID by its vendor, lists letter sets with an `l` first and counts the tag IDs it leaves out. A page parameter can no longer set the Google Ads conversion ID (#1306, #1308, #1309, #1385).
- A baseline whose `dataLayer` push groups are partly kinded is refused as an invalid `dataLayer` section (#1374). The warning for a baseline with no `dataLayer` section says `saved before 0.6.0-rc.2`.
- `tagreeve init` exits 2 with `tagreeve/config.yml is not a file` when a folder is at that path, instead of skipping it (#1329).
- A `wait` timeout after a click on a form's submit control lists only the blocking controls of that form (#990).
- A test payment fill cannot hang past its deadline when a card frame stops responding (#1339).
- The handoff label is at most 300 px wide and wraps to at most four lines. The full text is in its `title`. The Done button is as tall as the bar (#1384).
- A `dataLayer` name the hook could not trap, such as `status`, gives the `dataLayerNotHooked` flag when a loader names it (#1235).
- One array under two names, or an array a child frame adopts from its parent, no longer gives a false `dataLayerIncomplete` flag or makes close wait for the posted-count deadline (#1299, #1360).
- A `must` rule with an exact count and unlinked server hits reads `serverSendUnlinked` when a subset of them could change the verdict (#1223).
- A server container call no longer links `exact` by client ID when another container request that shares the client ID, or has no decoded hit, was sent in between. The miss reason is `concurrentRequest`, also a key of `serverContainer.notExact.clientId` (#1029).
- `scripts/wordmark.ts` takes the font path as an argument and no longer reads `node_modules` (#727). In the site intro, focus moves to the new Skip button when the menubar one is hidden (#867).
- The docs say what the code does for the path defaults, the tag `status` values, the `dataLayerNotHooked` and `unloadGap` text, the `diff` and baseline text, the exit 2 row and the tag reports advice. They also cover the changes above (#1288, #1289, #1319, #1323, #1334, #1342, #1344, #1353, #1366, #1377, #1389). Two lines of 0.6.0-rc.3 are corrected (#1294, #1337). The `/datalayer-kinds` row of `fixtures/site/README.md` has all its columns (#1368).

### Upgrading from 0.6.0

- **Pushes are scanned for data not from the run identity.** A finding is a `possibleRealDataPush` warning. It never changes the exit code. A record from 0.6.0 or earlier has no push flags. Nothing adds them to a stored record.
- **`diff` names events as recorded.** A pair joined by the event table or an event map has `renamedFrom`. `changed` counts a change of push kind.
- **A baseline with mixed push kinds exits 2.** Only a hand edit makes one. Save the baseline again.
- **A folder at `tagreeve/config.yml` exits 2** in `tagreeve init`.
- **A `wait` timeout lists only the clicked form's controls,** not every blocking control on the page.
- **The handoff label wraps.** It shows at most four lines, and the full text is in its `title`.
- **A `must` rule with an exact `count` can warn with `serverSendUnlinked`** when some subset of the unlinked server hits in scope could change its verdict, where 0.6.0 gave PASS or FAIL.
- **A new rule 2 miss reason, `concurrentRequest`,** in the hit's link miss and in `serverContainer.notExact.clientId`. A call with a concurrent request no longer links `exact`.
- **The record stays at version 5.** A 0.6.0 record reads as before.

### Known in 0.6.1

Issues still open that you can meet:

- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- On a multi-page run a server container call rarely links `exact` by client ID, because later calls see several hits with the same client ID. The stricter tie in 0.6.1 makes `exact` rarer still. `serverContainer.notExact` counts these calls.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. It checks the card host before each short fill try, which narrows the window in which typing could go to another host but cannot close it.
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- A test identity pushed to the `dataLayer` before consent is not reported yet. A check is planned for 0.7.0 (#1392).
- The handoff label is capped at 300 px, so on a very narrow viewport it can be wider than the page (#1428).
- Page code that sabotages itself on purpose can still hide the untrapped list of the `dataLayer` count check (#1442).
- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only, so consent commands in them do not count as a `consent default` push for `consentModeSetup`.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message.
- The other open `review-minor` issues are in the Backlog milestone. They are test gaps, wording and edge cases.

Field-tested on a real store with a real GTM web container in a workspace preview (0.6.0-rc.2 and rc.3). 0.6.1 has no field test of its own.

## 0.6.0

`npm i -g tagreeve` installs this release. 0.6.0 adds everything in the 0.6.0 release candidates (below). To upgrade from 0.5.0, read the next section.

### What 0.6.0 adds

- Project folder and config: `tagreeve init` makes `tagreeve/scenarios/` and `tagreeve/baselines/`, writes a starter `tagreeve/config.yml` and keeps `tagreeve/runs/` out of git. `run` and `suite` write to `tagreeve/runs/<date>/` by default, read their other defaults from the `tagreeve/` folder, and take `--label <name>`. `baseline save` and `run --baseline` have default paths, and `suite --baseline` checks every cell against its own baseline.
- Server container: a container call links to a browser hit by client ID and event name, so a leak through the container's forwarding can fail a run. A call that is not an exact link records why, and `--json` counts them in `serverContainer.notExact`.
- Web tag reports: `tagreeve template web` prints a GTM template that reports the status of each tag. The run record holds the reports. `tag` rules in `must` and `mustNot` read them, and `expectedTags` in the GTM override file names the tags that should fire. The reporter template works in real GTM.
- `dataLayer`: each push records its frame and its layer, and `options.dataLayerNames` hooks a custom layer name. The summary, `diff` and baselines compare masked push shapes, each with a kind (`gtag` or `object`). The hook leaves `push` as the page assigned it, so a theme that wraps `push` no longer hides pushes. A `dataLayerReassigned` flag and a `dataLayerIncomplete` flag name the cases the hook cannot follow. `diff` and `baseline` treat a Shopify standard event and its GA4 name as one event, for example `checkout_completed` and `purchase`. `diff --event-map <file>` renames the events and key paths of the first run to those of the second.
- Consent Mode: the `consentModeSetup` check warns when a Google hit shows a signal that was never set, and names the `gcd` letters per Google tag ID.
- Shop Pay hosts: `pay.shopify.com`, `shop.app`, `cdn.shopifycloud.com` and `*.shopifysvc.com` are platform hosts. A request to them is flagged `platformHost` and does not fail the run.
- Handoff text goes to stderr, so `--json` stdout is only JSON. `wait` with a `url` takes a `timeout`, and a timeout message lists the form controls that block submission.

### Upgrading from 0.5.0

- **Record schema version 5.** A 0.5 reader warns on a version 5 record. Records from 0.5.0 still read. `suite.json` is version 3, and `report` reads versions 1 to 3.
- **The default `--out` changes.** `run` and `suite` write to `tagreeve/runs/<date>/`, not `runs/`. Pass `--out runs` to keep the old folder.
- **A scenario with `options.network: live` no longer loads** (exit 2). Pass `--network live` on the command line.
- **A new `consentModeSetup` line in every summary.** It is a warning by default. `options.builtins.consentModeSetup: fail` makes it fail the run. The text summary also has a `dataLayer:` line.
- **A leak through a server container call can now fail a run.** A call that links exactly by client ID and event name is checked like a browser hit, so a rule that only warned before can fail.
- **`tagreeve init` writes `tagreeve/config.yml`.** The config refuses unknown keys, and a plain key with a control byte exits 2.
- **The handoff text is on stderr.** Under `run --json` and `suite --json`, stdout holds only the JSON.
- **A warning when the record folder is not ignored by git.** `run` and `suite` print it on stderr when the folder is in a git work tree and no rule ignores it. With the new default `--out`, a 0.5.0 user in a repo without `tagreeve init` sees it. `tagreeve init`, or a `/tagreeve/runs/` line in `.gitignore`, silences it.
- **Shop Pay hosts are platform hosts.** `pay.shopify.com`, `shop.app`, `cdn.shopifycloud.com` and `*.shopifysvc.com` get the flag `platformHost`, not `unknownDestination`. A run that failed on them in 0.5.0 can pass. `options.platformHosts: false` flags them as `unknownDestination` again, together with `cdn.shopify.com` and `monorail-edge.shopifysvc.com`, so a Shopify run then fails.
- **A blocking form control is named only by its `aria-label`, `name` or `id` attribute,** never by page text, in a `wait` timeout message.
- **Baselines.** A baseline saved by 0.5.0 still loads and warns "pushes not compared". A baseline that holds push shapes from 0.6.0-rc.2 compares with kinds merged and warns once. Save it again to compare kinds. `baseline save` refuses a name that could write outside `tagreeve/baselines/`. The Result line counts baseline warnings, and the exit code does not change.
- **Small changes you can see:** an option with no command exits 2; `init --json` prints `{ "items": [...] }`; the `consentModeSetup` message names the `gcd` letters; a pushed string that is not a known `gtag` command reads `gtag (other)`.

### Known in 0.6.0

Issues still open that you can meet:

- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. It checks the card host before each short fill try, which narrows the window in which typing could go to another host but cannot close it.
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- `possibleRealData` gives 38 to 72 warnings per run on a Shopify storefront. They do not change the exit code, but they bury other findings (#1017).
- Closing the recorder never returns when a same-process iframe is in a busy loop (#1301).
- A child frame that adopts the parent's `dataLayer` array, or one array hooked under two names, can get a false `dataLayerIncomplete` flag (#1360, #1299).
- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only, so consent commands in them do not count as a `consent default` push for `consentModeSetup`.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community. It labels some Google hits "(no tag ID)" (#1385).
- Hits and pushes are not joined per frame (#931, #932).
- An exact client ID link can go to the wrong browser hit (#1029), and rule 2 rarely fires on a multi-page run (#1084).
- A `wait` timeout can list a blocking control outside the submitted form (#990).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message (#1004).
- The handoff bar truncates long instruction text. The full text is on stderr (#1384).
- The other open `review-minor` issues are in the Backlog milestone. They are test gaps, wording and edge cases.

Field-tested on a real store with a real GTM web container in a workspace preview (0.6.0-rc.2 and rc.3).

## 0.6.0-rc.3

Release candidate. Install it with `npm i -g tagreeve@next`.

### Upgrading from 0.6.0-rc.2

- **The record stays at schema version 5.** The flag kinds `dataLayerIncomplete` (a frame whose `dataLayer` holds pushes the run did not record, from C08) and `dataLayerReassigned` (a page replaced `window.dataLayer` after a Google loader request, now written by J08) and the optional field `InvalidReport.got` are new within version 5. A 0.6.0-rc.2 reader reads these records as before.
- **The handoff text is on stderr.** Under `run --json` and `suite --json`, stdout holds only the JSON.
- **The reporter template sends tag IDs as strings.** A 0.6.0-rc.2 template still works, because the parser also accepts numbers.
- **The Result line counts baseline warnings.** The exit code does not change.
- **Push shapes have a `kind`.** A baseline saved by 0.6.0-rc.2 compares with kinds merged and warns once. Save it again to compare kinds.
- **The `consentModeSetup` message names the `gcd` letters.**
- **Small changes you can see:** a `tag` rule with an unknown `status` exits 2; an option with no command exits 2; a config key with a control byte exits 2; a pushed string that is not a known `gtag` command reads `gtag (other)`, so an rc.2 baseline can warn once; the HTML report shows `noTagReports` and `tagNameUnknown` as CANNOT EVALUATE; `init --json` prints the items done before a failure.

### What 0.6.0-rc.3 adds

- Fixed: the web tag reporter works in real GTM, which gives tag IDs as numbers. In 0.6.0-rc.2 every report seen in a GTM preview was recorded as an invalid report (`tagReport:tagId`). The template now sends IDs as strings, and the parser also accepts numbers, so a 0.6.0-rc.2 template keeps working.
- An invalid tag report now has `got`, the type of the rejected value. It never holds the value. The record stays at version 5.
- The template's `read_data_layer` permission now lists `allowedKeys: specific`, so an import cannot widen it to every key.

- A run now gets a `dataLayerIncomplete` flag for a frame whose `dataLayer` holds more items than the run recorded, for example when a theme replaces `push` (#1281). The flag names the frame number, the layer and both counts. It checks only the document each frame holds when the run closes.
- `close` now ends the late tag report wait before the unload flush and the session stop (#1187).

- The handoff instructions, the Enter prompt, the reminder and the end message go to stderr. Under `run --json` and `suite --json`, stdout holds only the JSON.

- `consentModeSetup` names the `gcd` letters per Google tag ID, such as `gcd letters: rrll`. It names a Google Ads hit by its `AW-` ID, does not take a page parameter `tid` for a tag ID, and says when no Google hit carried `gcd`. The decoders export `gcdLetters`.

- **The Result line counts baseline warnings.** `Result: pass with 3 warnings` now adds the `Warning:` lines of the `Baseline` block to the warnings of the expectations. `ok`, `pass` and the exit code do not change.

- Fix: the HTML report shows a `tag` rule with no tag report, or with no tag name, as CANNOT EVALUATE, not FAIL or WARN. The no-report note says to install the reporter and run with `--gtm-override`. A tag name with a hex token joined to a word by `.`, `_`, `+`, a bracket or a quote now reads `(other)`.

- A push that starts with a string reads `gtag <command>` only for a known `gtag` command (`config`, `consent`, `event`, `get`, `js`, `set`). Any other string reads `gtag (other)`, so a pushed string is never printed (#1174). The docs name the push labels and the path caps (#1175, #1170).

- `baseline save` errors name the file and the key. A name that cannot make a baseline file names the scenario, store or variant and the record path. A bad `dataLayer` section reads `<file> has an invalid dataLayer section`. A folder or file that cannot be written gives the path and the errno code, never a raw Node error (#1145, #1207, #1194, #1143).

- A `tag` rule with a `status` outside `success`, `failure`, `exception` and `timeout` exits 2 (#1226).
- `diff --event-map`: `paths` also match the recorded and the renamed event name, a user entry for a Shopify name wins over the built-in pairing, and a bad event name error gives the key position (#1249, #1253, #1254).
- The docs say a number `id` in a tag rule, such as `id: 13`, is read as its decimal string and matches tag `13` (#1227).

- **The `dataLayer` hook survives a replaced `push`.** `push` on a hooked array stays exactly the function the page assigned, so a theme or loader that wraps it, or assigns `Array.prototype.push`, no longer hides pushes. A push that reaches the array is recorded once, and `gtmUniqueEventId` is read after the push returns. A push that a page wrapper drops without calling through is not recorded, because it never reached the array. Only items added at the end are recorded: an `unshift`, a `splice`, a sort or a length write records nothing. A page that replaces `window.dataLayer` after a Google loader request gets a `dataLayerReassigned` flag, and pushes to the new array are still recorded (#926, #1281).

- `wait` with a `url` takes an optional `timeout`, such as `wait: { url: "/thank-you*", timeout: 90s }`. Any other key next to `url` is refused with "url only takes timeout" (#1283).
- The `wait` URL docs say how a blocking control is printed (#1205).

- Push shapes have a `kind`, `gtag` or `object`, so `gtag('event', 'purchase', …)` and `{ event: 'purchase', … }` are two groups. A `gtag()` call pushed as an object with the keys `0`, `1` and `2` reads as the command it holds. A baseline saved by 0.6.0-rc.2 compares with kinds merged and warns once (#1247).

- `init` exits 2 and says the path is not a folder when a file is at `tagreeve/scenarios` or `tagreeve/baselines` (#1052).
- `init --json` prints the items done so far when a step fails, then exits 2 (#1133).
- The git-ignore probe file is `run_probe.jsonl`, so a `run_*.jsonl` rule counts as ignoring run records (#1139).
- `init` asks git about the `tagreeve/runs/` folder itself, so a `.gitignore` with only `*.jsonl` still gets the `/tagreeve/runs/` line (#1140).

- Fixed: a card frame that moves, or reloads after its input was found, while a test payment fill runs out of time now fails with the gone-frame reason, not a Playwright timeout message (#1164, #1161, #1163).

- An option with no command, such as `tagreeve --event-map x.json`, exits 2 (#1255).
- `template` with an unknown name says so without echoing it, and extra arguments get their own message (#1182).
- The `template web --json` steps say the override file holds the secret `gtmAuth` (#1104).
- A plain key with a control byte in the project config exits 2 and is not printed (#1269).

- `possibleRealData` counts a shorter email or phone value that has its own place in a body, such as `ann%40shop.example` next to `joann%40shop.example`, in every form it reads (#848). The `dataLayerNotHooked` flag names every missed layer, up to five, and says how many more there are (#1239).

- The `unloadGap` detail prints a value-like event name as `(other)` (#1267). A flag kind that is not listed as prose has any URL at the end of its detail masked, so a new kind is masked by default (#1268).
- The summary `dataLayer:` line lists page events before `consent …`, `gtag …` and `gtm.*` labels (#1173). The demo diff uses the paths the run panel shows (#1199).

### Known in 0.6.0-rc.3

Issues still open that you can meet:

- The reporter's own entry is in `tags[]` once for each event. The timeout status and the version string of a published container are field checks.
- A report sent while the page navigates can be lost, so `notFired` can list a tag that fired.
- Any page script can call the binding or change what the tally reads, so a tag report and the count check are what the page said, not proof.
- The server tag reporter is not built.
- The `dataLayer` hook after real `gtm.js` re-wraps, and `gtm.uniqueEventId` on real pushes, are field checks (#922). Arguments-like pushes from the pixel sandbox are read as `gtag` commands in shapes only, so consent commands in them do not count as a `consent default` push for `consentModeSetup`.
- The count check compares only the document each frame holds when the run closes. A page that replaced `push` on an earlier page of the run only is not flagged, and a page that edits its `dataLayer` in place can be flagged.
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- An exact client ID link can go to the wrong browser hit (#1029), and rule 2 rarely fires on a multi-page run (#1084).
- A `wait` timeout can list a blocking control outside the submitted form (#990).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message (#1004).

## 0.6.0-rc.2

Release candidate. Install it with `npm i -g tagreeve@next`.

### Upgrading from 0.6.0-rc.1

- **Record schema version 5.** A 0.6.0-rc.1 reader warns on a version 5 record. A version 4 record reads as before.
- **A new `consentModeSetup` line in every summary.** It is a warning by default. `options.builtins.consentModeSetup: fail` makes it fail the run.
- **`tagreeve init` writes `tagreeve/config.yml`** and refuses unknown options.
- **The text summary has a `dataLayer:` line** with the push and event counts.
- **A blocking form control is named only by its `aria-label`, `name` or `id` attribute, never by page text** (#1004 stays open).

### What 0.6.0-rc.2 adds

- Record schema version 5. It adds `TagReport.t`, `TagReport.frame` and `TagReport.client`, `Request.frame`, `DataLayerEvent.layer` and `Hit.linkMiss`, the notes `noTagReports` and `tagNameUnknown`, and the flag kinds `dataLayerReassigned` and `dataLayerNotHooked`. `dataLayerReassigned` was not written until 0.6.0-rc.3 (#1266). A version 4 record reads as before.

- Added the built-in check `consentModeSetup`. It warns when a Google hit shows a Consent Mode signal that was never set (`gcd` letter `l`), for example a default without `ad_user_data` and `ad_personalization`. It is `warn` by default and `options.builtins.consentModeSetup: fail` makes it fail the run.

- `baseline save` refuses a scenario, store or variant name that could write outside `tagreeve/baselines/`. It exits 2 and asks for an explicit path (#1069).

- `tagreeve init` writes a starter `tagreeve/config.yml` when none exists (#1086). `init --json` prints `{ "items": [...] }`, and any other option is a usage error (#1051). A failed `init` names the relative path, keeps the lines already printed and exits 2 (#1048).

- A project config without `configSchemaVersion` now says which line to add (#1085). `configSchemaVersion: 1` is in the README and the 0.6.0-rc.1 notes below.

- The old-runs notice, for `run` and `suite`, names the real folder. The `suite` notice prints after the payment gates, and the suite site, folder and test-payment errors now add the help hint.

- Fix: a default rule, tracker, stores or scenario path that cannot be read now exits 2 with its fixed relative path. Only a missing path counts as absent. A folder or a dangling link named `*.json` in `tagreeve/autoconsent` is not listed.
- Fix: the git-ignore warning no longer shows when a rule such as `records/**` or `*.jsonl` ignores the record files.

- Fix: a `wait` timeout message never holds error text in a blocking control's name. Every blocking control is named by its `aria-label`, `name` or `id`, never by page text.

- A test payment fill that loses its card frame to a navigation reports "the card frame is gone or not served from the card host", not a Playwright message. The input count reason keeps the path of the document that was checked.

- The run record now holds web tag reports. A page binding, `tagreeveTagReport`, receives what the Tagreeve tag reporter template sends: for each event, the status of each tag. A bad report becomes an invalid report with an error class and no body. `Run.containerVersions` is set from the reports, and `Request.frame` says which frame sent a request. The run waits up to 2.5 s at the end for late reports. The fixture container has an opt-in reporter on `/container/tags`.

- Added `tagreeve template web`. It prints the web tag reporter's GTM template. `--json` prints the template with the setup fields and steps, so an agent can install it with its own GTM access. Tagreeve never calls the GTM API.

- The `--json` summary has `dataLayer`: the shape of each push per step, event and frame, with key paths and types, array indexes as `[*]` and no values. A key or event name that looks like a value reads `(other)`. The text summary has one `dataLayer:` line with the push and event counts (#928).

- `baseline save <record> x/y.json` makes the folder `x/` (#1076). `suite --baseline` hints at the ordering when the scenario folder is missing (#1075), gives a hint that fits an invalid file (#1074), no longer finds a missing file by matching `ENOENT` in the message (#1073), and exits 2 when two cells map to one baseline file name (#1068). The `suite --baseline` docs describe the drift text as it is (#1077).

- Added `tag` rules, in `must` and `mustNot`: `tag: { id: "77" }` or `tag: { name: "GA4 - *" }`, with optional `container`, `event`, `status` and `side`, and `count`, `after` and `from`. They read the web tag reports. A rule with no report cannot be evaluated (`noTagReports`), and a name pattern on a tag with no name does the same (`tagNameUnknown`). The summary has a `Tags` line and a `tags` field with the fired tags and, from `expectedTags` in the GTM override file, the expected tags that did not fire. That never fails a run (#922).

- `diff` and `baseline` compare the masked `dataLayer` push shapes (#940). `diff` lists a gone or new event, a missing or new key path and a type change, and `diff --across-frames` treats an event that moved between frames as the same event. A baseline gets an optional `dataLayer` section. Push changes are warnings and never change the exit code. A baseline saved by 0.6.0-rc.1 still loads and warns "pushes not compared". `baselineSchemaVersion` stays 1.

- Updated `node-forge` to 1.4.2 (#719). It builds and signs the server container certificates only.

- The dataLayer frame number comes from one helper, with no side-effect call (#1033). The main and embedded filters read the recorded `frame.main` (#1036). The frame e2e navigates the embedded frame between two pushes and checks `args` and the written file (#1034, #1035).

- A server container call that is not `exact` records why (#1084). Each such hit has `linkMiss`, with a class name for rule 1 (`eventId`: `none`, `noMatch`, `several`) and rule 2 (`clientId`: `noClientId`, `noSameKeyHit`, `severalSameKeyHits`, `answeredBefore`). `--json` `serverContainer.notExact` holds the counts, with no IDs and no values. The linking rule is unchanged. The server container guide says to send a unique event ID with each event for an exact link, and that the client ID rule rarely fires on a multi-page run.

- Add `options.dataLayerNames` to hook a `dataLayer` under a custom name (an `l=` name). Pushes to it are recorded with `layer`. A Google loader that names a layer that is not hooked gives a `dataLayerNotHooked` flag (#927).

- `diff` and `baseline` treat a Shopify standard event and its GA4 name as the same `dataLayer` event, for example `checkout_completed` and `purchase` (#930). The table is `SHOPIFY_TO_GA4` in `@tagreeve/decoders`, shared with the `unloadGap` check. `diff --event-map <file>` renames events and key paths of the first run to those of the second. A map file error names the file and the key, never a value.

- Fix config and summary text. A quoted or block-scalar key in the project config exits 2, and so does a second YAML document (#1063, #1062). A relative sandbox page with a space is masked like an absolute one (#920). A flag detail that is not a URL keeps its advice text when an event name holds `: /` (#918).

### Known in 0.6.0-rc.2

Issues still open that you can meet:

- The web tag reporter was not run in real GTM before the field test. The `callInWindow` name, the reporter's own entry in `tags[]`, the version string in preview and the timeout status are field checks.
- A report sent while the page navigates is lost, so `notFired` can list a tag that fired.
- Any page script can call the binding, so a tag report is what the page said, not proof.
- The server tag reporter is not built (OPEN 1).
- The `dataLayer` hook after real `gtm.js`, `gtm.uniqueEventId` on real pushes, and pushes from Shopify app pixels are field checks (#922).
- A loader that re-wraps `dataLayer.push` can hide later pushes from the hook (#926).
- `consentModeSetup` reads the `gcd` letters, whose format is documented only by the community.
- Hits and pushes are not joined per frame (#931, #932).
- An exact client ID link can go to the wrong browser hit (#1029), and rule 2 rarely fires on a multi-page run (#1084).
- A blocking control with no `aria-label`, `name` or `id` has no name in a `wait` timeout message (#1004).

Deferred out of this release: the `dataLayer` hook that survives a re-wrap (#926).

## 0.6.0-rc.1

Release candidate. Install it with `npm i -g tagreeve@next`.

### Upgrading from 0.5.0

- **The default `--out` changes.** `run` and `suite` write to `tagreeve/runs/<date>/`, not `runs/`. Pass `--out runs` to keep the old folder.
- **A scenario with `options.network: live` no longer loads** (exit 2). Pass `--network live` on the command line.
- **Record schema version 4.** `Run.label`, `Run.store`, `DataLayerEvent.frame` and exact client ID links are new. A 0.5 reader warns on a version 4 record.
- **`suite.json` is version 3.** `report` reads versions 1 to 3.
- **A leak through a server container call can now fail a run.** A call that links exactly by client ID and event name is checked like a browser hit, so a rule that only warned before can fail.

### What 0.6.0-rc.1 adds

- `run` and `suite` write to `tagreeve/runs/<date>/` when you give no `--out`. The old default was `runs/`. If `./runs/` holds records, a note on stderr says so. Pass `--out runs` to keep the old folder.

- Breaking: a scenario with `options.network: live` now fails to load (exit 2). Move `live` to the command line with `--network live`.

- When a `wait: { url }` step times out, the message lists the controls that block submission on every open page: an unticked required checkbox, a control that fails validation, or one marked `aria-invalid`. Each entry shows the role or type, the name and the reason. The name comes from a label heuristic, so a control's error text can still repeat a typed value (#810, #827, #1005).

- A suite verdict names a built-in check that failed in a run unless that run's own report already named it. A stores file now refuses a rules file that exists but cannot be read.

A test card fill is now bound to the card frame document that was checked. If the frame navigates during a fill, nothing is typed into the new document. A frame that has gone, or is no longer served from the card host or at the path of the field, when the input is checked gives the gone-frame reason, and input attributes in that reason are scrubbed of typed values.

- A plain address field on a Conversions API event is reported as plain, not as a wrong hash.

- Fixed: `unloadGap` no longer counts a redirected GA4 hit from the top frame as a hit from an embedded frame that has the same URL, so a missing hit is flagged (#879, #880, #881, #882).

- `run` and `suite` take `--label <name>` (1 to 40 lowercase letters, digits or hyphens). The default folder becomes `tagreeve/runs/<date>-<label>/`, `Run.label` holds the label, and the summary, `--json` and the HTML report show it. A `suite --stores` cell record has `Run.store`. Record schema version is 4 and `suite.json` is version 3 (#811).

- A server container call now links exactly by client ID and event name when exactly one browser hit with them had its request to the container in flight. A leak through the container's GA4 forwarding then fails the run instead of warning. Ties and different event names stay `probable` (#901).

- Shop Pay hosts (`pay.shopify.com`, `shop.app`, `cdn.shopifycloud.com` and `*.shopifysvc.com`) are platform hosts, so their requests get the flag `platformHost` and not `unknownDestination` (#585, #886).

- `suite` runs with no folder and no site: it uses `tagreeve/scenarios/`, and `tagreeve/stores.json` for the sites. `run` and `suite` also read `tagreeve/trackers.json` as the tracker list and `tagreeve/autoconsent/*.json` as autoconsent rules when the file or folder exists and the flag is not given. A flag replaces its default. The text summary has a `Defaults:` line, and `--json` and `suite.json` have `defaults: [{ setting, path }]`. `--allow-test-payment` still needs `--site` or `--stores` on the command line, so a default file never supplies the host (#811).

- Each `dataLayer` event records which frame pushed it: `frame` is `{ main, n }`, with no URL (#922).

- New command `tagreeve init`: it makes `tagreeve/scenarios/` and `tagreeve/baselines/` and adds `/tagreeve/runs/` to `.gitignore`. `run` and `suite` now print a warning when the record folder is in a git work tree and not ignored (#811).

- New file `tagreeve/config.yml`, and `--config <file>` to read another one. The file holds `configSchemaVersion: 1`. It holds `site`, `out` and the scenario options `allowUnknownDestination`, `builtins`, `firstPartyHosts`, `platformHosts`, `serverHosts`, `unloadGapIgnore` and `identifierFields`. `run` no longer needs `--site` when the config has one. A scenario's own option wins. The config refuses `network`, `serverContainer`, `serverContainerConfig`, `allowTestPayment`, `gtmOverride` and unknown keys. The file is plain YAML: anchors, aliases, tags and merge keys are refused. No error shows a value. `--allow-test-payment` still needs `--site` on the command line (#811).

- `baseline save <record>` with one path writes `tagreeve/baselines/<scenario>[.<store>][.<variant>].json` and makes the folder. `run --baseline` with no file reads `tagreeve/baselines/<scenario>.json`; put the bare flag last. New `suite --baseline [<folder>]` checks every cell against its own baseline file. It reads all the files before a browser starts and exits 2 when one is missing. A drifting cell is `FAIL (baseline drift)`, the suite exits 1, and `suite.json` cells get `baseline: { file, drift, added, removed, countChanges }` (#811).

### Known in 0.6.0-rc.1

Issues still open that you can meet:

- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing, and with the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment.
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- The exact link by client ID and event name is proven only when the container answers the browser after its tags send. If the built-in GA4 client answers first, these calls stay `probable` and only warn. The field test of this release shows which it is.
- An exact client ID link can go to the wrong browser hit when another request to the container, with another event name or no decoded hit, is in flight. A leak through that call can then pass instead of warn (#1029).
- The names in a `wait` timeout message come from a label heuristic. Error text without a listed marker can still get into a name, for example one that repeats a typed fake-identity value (#1005, #986). Building the name clones the label in the page, which can run custom-element constructors or start image fetches that the record then shows (#988).
- The Shopify terms checkbox signal in a `wait` timeout message is not confirmed on a real checkout. The list of controls also includes any invalid control on the page, also outside the submitted form, and a disabled required checkbox (#990, #994).
- The Shopify platform-host list holds only hosts that a Shopify docs page names. Other Shopify hosts stay `unknownDestination`.
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes.
- The payment step checks the card host before each short fill try. That narrows the window in which typing could go to another host but cannot close it, because Playwright cannot check the host and type in one step.
- The body scan can still merge two values when the shorter one occurs only in encoded form, so a count and place list can be wrong. The request is still flagged (#848).
- `possibleRealData` gives 38 to 72 warnings per run on a Shopify storefront. They do not change the exit code, but they bury other findings (#1017).
- `suite --baseline` compares two cells with one file when their baseline names are equal, for example scenario `a.workspace.yml` on the published variant and `a.yml` on variant `workspace` (#1068).
- The warning that records are not git-ignored fires when an ignore rule like `records/**` matches the files but not the folder (#1047). It also fires when the repo ignores records by file pattern, like `*.jsonl`, and not the folder (#1054).
- A second YAML document in `tagreeve/config.yml` is ignored without a message (#1062). Quoted and block-scalar keys pass the plain-YAML check, and a key with an escaped newline can forge a second config-error line on stderr (#1063).
- A default lookup, such as `tagreeve/autoconsent`, ignores a filesystem error and skips a symlinked file without a message. The run goes on without your rules (#1040).
- `unloadGap` can miss a real gap. A push that a frame sends after its own navigation started is grouped with the next document, so a hit from that document covers it (#958).
- A `wait` step calls the page for its list of blocking controls with no time limit. On a busy page the step can run past its timeout or hang before it reports (#989).
- `init` prints Node's error with the absolute path and does not say what it did (#1048). `init --json` exits 0 with text, not JSON (#1051). The old-runs notice prints a literal `<date>` instead of the folder (#971).
- `network: stub` and `server` mode can still let a hit reach a real vendor account, for an unknown destination in `stub` and for a hosted `serverHosts` host in `server`.
- `baseline save` does not check the scenario or variant in a record. A shared or hand-edited record with a name like `../../x` makes it write outside `tagreeve/baselines/`. Read a record from someone else before you save a baseline from it (#1069).
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- The `sandboxPageUrl` message does not mask a path segment of a relative page that holds a space (#920). A flag text for `unloadGap` can be cut short when a dataLayer event name holds `: /` (#918).
- The server container guide's encode steps can leave an editor backup or swap file with the plain auth string. Delete such files with `plain.txt` (#913).
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `unloadGap` compares dataLayer event names to hit names literally, apart from the GA4 aliases.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- The tag-firing reporter templates and `expectedTags` are not built. They come in 0.6.0-rc.2 with the dataLayer and Consent Mode checks.
- The node-forge bump (#719) waits until node-forge 1.4.2, published 2026-10-27, is two weeks old, so it lands on or after 2026-11-10.

The other open `review-minor` issues are open in the 0.6.0 milestone.

## 0.5.0

`npm i -g tagreeve` installs this release. 0.5.0 adds everything in the 0.4.0 and 0.5.0 release candidates (below) and the changes under "Since rc.2". To upgrade from 0.3.0, read the next section.

### What 0.5.0 adds

- Server container: `--server-container` runs your own server container in Docker and records every call it makes to a vendor. Those calls are decoded and checked like browser hits. A hit rule can select by sender with `sentBy`. The guide shows how to test an unpublished server workspace through its preview environment.
- Checks and rules: the `meta-capi` decoder, the `earlyIdentifiers` check, `from:` on hit and cookie rules, `identity.hashesMatch` over every value of a Conversions API field, and a stricter `unloadGap`.
- Steps and runs: handoff steps that end by themselves, the opt-in `payment` step for a provider's test card, `--viewport`, and fake identities by country.
- Several runs: `tagreeve suite --stores` runs each scenario against several stores, and `tagreeve baseline save` with `run --baseline` catches drift in the shape of a run.
- Output: summaries show query names only and mask value-like path segments, and every command has its own `--help`.

### Upgrading from 0.3.0

- **The package and the command have a new name.** Uninstall the old package, then run `npm i -g tagreeve`, in this order. The steps are in the 0.4.0-rc.1 section below. The command is `tagreeve`. The old command alias is gone.
- **Environment variables and the config folder.** Variables start with `TAGREEVE_`. The config folder is `$XDG_CONFIG_HOME/tagreeve/`, else `~/.config/tagreeve/`.
- **Record schema version 3.** Records from 0.3.0 still read. A 0.3 reader warns on a version 3 record. Records keep the key `pingwrightVersion`.
- **`suite.json` is version 2.** `report` reads versions 1 and 2.
- **Requests to Shopify infrastructure hosts** (`cdn.shopify.com`, `monorail-edge.shopifysvc.com`) are flagged `platformHost` and no longer fail the `unknownDestination` check. Set `options.platformHosts: false` to get the old behaviour.
- **A run can show a new warning.** `earlyIdentifiers` is `warn` by default. It does not change the exit code unless you set it to `fail`.
- **`identity.hashesMatch` is stricter.** It checks every value of a Conversions API `em` or `ph`, and a plain `ct`, `zp` or `country` on such an event fails the check, so a rule that passed can now fail.
- **`--by-page` keys change.** Path segments that look like a value read `*`. A `--by-page` baseline saved on a page with such a segment drifts once. Save it again.
- **Summaries show less.** The text and `--json` summaries show a flag's request with query names only. Records keep the full detail.

### Since rc.2

- `sentBy: browser` or `sentBy: server` in a hit rule selects hits by sender. A browser-only `mustNot` on a Google host no longer fails on the server container's own forwarding with `--server-container` (#900, #902).

- Fix: when the `tagreeve-sgtm` server container image is missing, the message lists the local `tagreeve-sgtm` tags, or says `none`. `suite --server-container` stops with exit 2 before any scenario starts (#898).

- The text and `--json` summaries no longer print a value from a flag's URL. A relative or protocol-relative URL is redacted like an absolute one, a path segment that looks like a value reads `(other)`, and a bare query item reads `(other)`. Records are unchanged (#870, #871, #869, #874, #853).

### Known in 0.5.0

Issues still open that you can meet:

- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The local container is Google's image. Stape-only features are missing: the custom loader and its domain features, Cookie Keeper, the geo and bot headers Stape adds, store ID headers, request logs and the CDN. With the live config it serves the published version. To test an unpublished server workspace, use a config from its preview environment (see the server container guide).
- Sends from `pagehide` or `visibilitychange` are answered in the page, also to your `serverHosts`, so the container never gets them. A purchase sent at unload shows no server rows (#816).
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy.
- Link rule 2 (a link by client ID and event name) is not built. Links between container calls and browser hits are exact by event ID only. A leak through a container call with no event ID, such as the built-in GA4 tag, links at best as probable, so it is only a warning (#901).
- The Shopify platform-host list holds only `cdn.shopify.com` and `monorail-edge.shopifysvc.com`. Other Shopify telemetry, checkout and payments hosts stay `unknownDestination` (#585). Turning `options.platformHosts` off flags those two hosts as `unknownDestination` again, which fails the run (#886).
- The `payment` step is not confirmed on a real Shopify checkout. The test-mode marker on the page, the expiry format and the card frame paths are inferred. If one does not match, the step fails closed and the error names the frame path and the inputs' attributes. A required terms checkbox at checkout is not covered by the step (#810).
- The payment step checks the card host before each short fill try. That narrows the window in which typing could go to another host but cannot close it, because Playwright cannot check the host and type in one step (#845).
- The body scan can still merge two values when the shorter one occurs only in encoded form, so the count and place list are wrong. The request is still flagged (#848).
- A plain `ct`, `zp` or `country` that does not match on a Conversions API event is reported as hashed (#850).
- A hit from a redirect hop has no frame id and still matches by frame URL (#879).
- The suite verdict can hide a check's failure in a run with no leak when another run named a leak (#822).
- Records keep the full flag detail, including query values. Do not share a record from a page that sends an identifier in a query.
- The `sandboxPageUrl` message does not mask a path segment of a relative page that holds a space (#920). A flag text for `unloadGap` can be cut short when a dataLayer event name holds `: /` (#918).
- The server container guide's encode steps can leave an editor backup or swap file with the plain auth string. Delete such files with `plain.txt` (#913).
- `earlyIdentifiers` is `warn` by default.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `unloadGap` compares dataLayer event names to hit names literally, apart from the GA4 aliases.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- The tag-firing reporter templates, `expectedTags` and `tagreeve init` are planned for 0.6.0.
- The node-forge bump (#719) waits until node-forge 1.4.2, published 2026-10-27, is two weeks old, so it lands on or after 2026-11-10.

The other open `review-minor` issues are open in the 0.6.0 milestone. They are test gaps, wording and edge cases.

## 0.5.0-rc.2

Release candidate. Install it with `npm i -g tagreeve@next`.

- The `payment` step finds each Shopify card field by its `name` or `autocomplete` and its frame by document path. A frame with the right title but another path is skipped. When the input count is not 1, the error lists the frame path and the `name`, `autocomplete` and `type` of each visible input (#788, #684, #691).

- Fix: a server container call made up to one second after a handoff closes is stored without its body and query values. A container call is no longer sent an empty `Cookie` header when the browser sends none (#772, #768).

- Fixes in the body scan: two different values no longer merge into one finding when one contains the other, a JSON path of digits is no longer read as a phone number, a part typed as binary in a text body is named by its field, and a body of over 100,000 values no longer overflows the stack. (#667, #668, #669, #670, #673)

- `identity.hashesMatch` checks every value of a Conversions API `em` or `ph`. Further values are hit params `hashedEmail.1`, `hashedEmail.2` and so on. A filter on `ids.hashes.<field>.matchesIdentity` is computed from the run identity on a `meta-capi` hit; the record keeps null. Every further value of `fn`, `ln`, `ct`, `zp` and `country` is checked too, and a plain `ct`, `zp` or `country` on a Conversions API event fails the check. (#712, #714, #715, #808)

- An unknown option now prints one line, `Unknown option --bogus.`. `tagreeve <command> --help` prints the options of that command for every command. A mistyped option before the command keeps the command name in the usage hint.

- `suite --stores` now exits 2 when `--allow-test-payment` matches no store and a payment scenario would run. A stores file whose `autoconsentRules` file is missing is rejected when the file is read.

- `diff --by-page` and `baseline save --by-page` now mask a path segment that holds `@`, a percent-encoded byte, an email, a phone number or a hash. `diff` treats `platformHost` flag changes as allowed and hides them unless `--all-flags` is given. The docs list the masking rules in full. (#705, #706, #743)

- The verdict names a failed `deniedIdentifiers` check when only early identifiers are named, and an `earlyIdentifiers` warning when only denied identifiers are named. Each check is hidden only when its own findings are already in the sentence (#663, #805).

- Fix: the text and `--json` summaries show a flag's request with query names only, never values (`?a&b`). A query name that looks like a value reads `(other)`. The `sandboxPageUrl` message names the page by host and path. Records keep the full flag detail otherwise. Path segments are not masked yet. (#679, #801)

- `unloadGap` now matches a GA4 hit to a push by frame document, not by frame URL. Two `about:srcdoc` frames, or two frames with one URL, no longer cover each other (#723, #722, #724, #725).

- The recording proxy refuses every spelling of the unspecified address (`::0`, `0`, `0:0:0:0:0:0:0:0`), and checks the address it bound. `tagreeve server-container build` on arm64 now says Docker is needed when the Docker daemon does not answer (#718, #791).

- Adds `from: <step label>` to hit and cookie rules. The window starts at the labelled step's start, so a visit step's own page-load hits count. `after:` still starts at the step's end. A rule with both is a scenario error. (#789, #806)

### Known in 0.5.0-rc.2

Issues still open that you can meet:

- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy. Check C0, items 1 to 3, runs in the rc.2 field test.
- Link rule 2 (a link by client ID and event name) is not built. Links between container calls and browser hits are exact by event ID only. A leak through a container call with no event ID, such as the built-in GA4 tag, links at best as probable, so it is only a warning (#783).
- The Shopify platform-host list holds only `cdn.shopify.com` and `monorail-edge.shopifysvc.com`. Other Shopify telemetry, checkout and payments hosts stay `unknownDestination` (#585).
- The fix for the Shopify card fields (#788) is not yet confirmed on a real checkout. The rc.2 field test confirms it. If it fails, the error names the frame path and the inputs' attributes.
- The payment step checks the card host before each short fill try. That narrows the window in #691 but cannot close it, because Playwright cannot check the host and type in one step (#845).
- A flag's detail keeps query values in records. The text and `--json` summaries show query names only, except a `sandboxPageUrl` page that is not an absolute URL, which keeps its query (#679, #782, #870). Path segments are not masked in flag detail (#871).
- A bare query item with no `=` is shown as a name unless it looks like a value (#869).
- A hit from a redirect hop has no frame id and still matches by frame URL (#879).
- The suite verdict can hide a check's failure in a run with no leak when another run named a leak (#822).
- Stape-only features do not exist in the local container, which is Google's image: the custom loader and its domain features, Cookie Keeper, the geo and bot headers Stape adds, store ID headers, request logs and the CDN. Unpublished server workspaces are not available either.
- `earlyIdentifiers` is `warn` by default.
- Playwright's request interception sometimes misses a redirect hop. The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload`.
- `unloadGap` compares dataLayer event names to hit names literally, apart from the GA4 aliases.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built.
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- The tag-firing reporter templates, `expectedTags` and `tagreeve init` are planned for 0.6.0.
- The node-forge bump waits until the release is two weeks old, on 2026-11-10 (#719).

The other open `review-minor` issues are in the 0.5.0 milestone.

## 0.5.0-rc.1

Release candidate. Install it with `npm i -g tagreeve@next`.

### Added

- Adds a `meta-capi` decoder for Meta Conversions API calls (`graph.facebook.com/v<n>/<id>/events`). One hit for each event in `data`. In `stub` mode the endpoint is answered with a success body. Part of #358.

- `tagreeve suite <dir> --stores <stores.json>` runs each scenario against several stores. Cells carry `labels.store`, records are named `<scenario>.<store>.<variant>.jsonl`, and diffs compare variants within a store. `suite.json` is now version 2 and adds `stores` and `SuiteDiff.store`. `report` reads version 1 and 2. A payment scenario runs only for the store that `--allow-test-payment` names. (#360)

- Requests to `cdn.shopify.com` and `monorail-edge.shopifysvc.com` are flagged `platformHost` instead of `unknownDestination`, so they no longer fail the `unknownDestination` check. They are still listed in the summary and the report. Set `options.platformHosts: false` to restore the old behaviour. (#585)

- Adds `tagreeve server-container build`, which builds the Docker image for the coming server container feature (arm64 builds locally from Google's image, pinned by digest; amd64 needs no build). Adds the runner, the per-run `--internal` network, the relay and egress probe, the owner-labelled sweep and a stand-in container for tests. Tagreeve never pushes an image. Part of #358.

- Adds `--server-container` and `--server-container-config` to `run` and `suite`. Tagreeve runs your own server container in Docker, sends the non-load requests to your `serverHosts` to it, and records every call it makes to a vendor. The calls are decoded and checked like browser hits and answered locally. Nothing is sent on, except three Google requests the container needs to load its configuration. A hit from the container links to a browser hit with `Hit.via`. Record schema version 3. Part of #358.

- A hit that the server container sent on is judged by the browser hit it links to, for `before`, `in: epoch(...)`, `after`, `deniedIdentifiers` and `earlyIdentifiers`, and in `diff` and `baseline`. Only an exact link can fail a run: a failure that rests on a probable link is a warning with the note `serverSendProbableLink`, and a hit with no link is `cannot evaluate` with the note `serverSendUnlinked`. The summary has a `Server container` line and `--json` has `serverContainer`. The report shows server vendors as their own rows. Part of #358.

### Changed

- The release workflow test is stricter: it checks job permissions, publish lines, `github.token` and docker pushes. (#546)

- `--by-page` keys now replace path segments that look like a value, such as a checkout token, with `*`. A `--by-page` baseline saved on a page with a token drifts once. Save it again.

### Fixed

- `unloadGap` now also warns when an embedded frame pushed a tracking event shortly before the run ended (browser close), not only before a navigation (#261, #550).
- A GA4 hit sent from the same frame as the push now covers the event, whatever its custom name, so custom event names no longer give a false `unloadGap` (#261, #550).
- The `/unload-gap?mode=` fixture page writes the mode into the iframe `src` on the server (#552).

### Removed

- The old command alias. Use `tagreeve`. (#546)

### Known in 0.5.0-rc.1

Issues still open that you can meet:

- `--server-container` needs Docker. The container downloads its configuration from Google at every start, so a run needs the network for three Google paths, and Google sees the container's request with your `gtm_auth`. That is what your container does in production too.
- The Meta Conversions API, Pinterest and Criteo template tags are not yet proven to reach the recording proxy, and links between container calls and browser hits are exact by event ID only. The rc.1 field test runs these checks (Check C0, items 1 to 3).
- The Shopify platform-host list holds only the hosts that a Shopify docs page names, so far `cdn.shopify.com` and `monorail-edge.shopifysvc.com`. Other Shopify telemetry, checkout and payments hosts stay `unknownDestination` (#585).
- Stape-only features do not exist in the local container, which is Google's image: the custom loader and its domain features, Cookie Keeper, the geo and bot headers Stape adds, store ID headers, request logs and the CDN. Unpublished server workspaces are not available either. The container loads a published version or a named environment.
- A container call forwarded just after a handoff closes is not redacted (#772). The container gets all request headers, not only `Cookie` (#769), and an empty `Cookie` header when the browser has none (#768).
- `platformHost` flags are not allowed in `diff`, so `diff` and `suite` show more noise than `run` (#743).
- `--allow-test-payment` with a host that matches no store skips every payment cell without a message (#735).
- A missing `autoconsentRules` file is found only when each run starts (#737).
- Only the first value of a multi-value `em` or `ph` on a Conversions API event is kept and checked (#712). Plaintext `ct`, `zp` and `country` on such an event pass `identity.hashesMatch` (#715), and `ids.hashes.<f>.matchesIdentity` is always null on `meta-capi` hits (#714).
- `--by-page` keys keep email-shaped and percent-encoded value segments (#705).
- A frame URL is not a frame identity, so a hit from another frame with the same URL can cover a push (#723).
- The Shopify payment runtime is not yet checked on a real checkout. The test-mode marker, the card input selector and the expiry format are unconfirmed (#695, #648). A supervised field test runs it with a declared host. If a value does not match, the step fails closed and says why.
- `earlyIdentifiers` is `warn` by default.
- The `--json` summary flags (`unknownDestination`, `firstPartySubdomain`, `stubBypass`, `possibleRedirectHop`) carry the full request URL, including query values. Do not share the summary from a page that sends an identifier in a query (#679).
- The verdict can hide a failed `deniedIdentifiers` when only early identifiers are named (#663).
- A text part of a multipart body that is typed as binary is reported `in the body`, not by its field name (#669).
- A mistyped option before the command loses the command name in the usage hint (#657), and the hint can name the wrong command (#644). Most per-command `--help` prints the general usage (#641). The unknown-option line is very long (#640).
- The possible-real-data check merges two different emails or two different phones when one contains the other, so the count and the place are wrong (#667). A number prefix in a JSON path can be flagged as a phone (#668). The binary-share check counts UTF-16 units, not code points (#673). A body with about 100k or more leaf texts overflows the stack (#670).
- Playwright's request interception sometimes misses a redirect hop (#180). The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload` (#256).
- `unloadGap` compares dataLayer event names to hit names literally.
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is not built (#514).
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- The tag-firing reporter templates, `expectedTags` and `tagreeve init` are planned for 0.6.0.

Other open `review-minor` issues are test gaps, wording, or edge cases with no effect on a normal run. They carry the `review-minor` label.

## 0.4.0-rc.3

Release candidate. Install it with `npm i -g tagreeve@next`.

### Changes
- The `payment` step now types into the exact card iframe that it checked. It skips hidden duplicate frames and frames served from another host, and uses the one visible input in the frame. If several visible inputs match, it fails with the count instead of guessing. A fill error now keeps its reason: `card field number could not be filled: <reason>`, with typed values removed. `card frame not found` also says why. This targets the Shopify Payments failure in the rc.2 field test; it is not confirmed on a real store. (#682, #648)

- The declaration hint after `test mode not detected` names the provider of the `payment` step that failed. It appears only when the allowlist file would accept the entry, so it no longer suggests the `fixture` provider on a hosted host or a loopback host without the test seam. The declared-payment e2e now checks that a run prints no email, email hash or cookie value. (#646, #647, #649)

### Known in 0.4.0-rc.3

Issues still open that you can meet:

- The Shopify payment runtime is not yet checked on a real checkout. The card input selector (`input`, narrowed to the visible inputs in the verified frame), the expiry format (`12/40` against a masked "MM / YY" field) and the root cause of the rc.2 failure (#682) are still not confirmed. A supervised field test runs it with a declared host. If a value does not match, the step fails closed and the error now says why.
- `earlyIdentifiers` is `warn` by default. The field test decides whether it becomes `fail` for 0.4.0.
- The `--json` summary flags (`unknownDestination`, `firstPartySubdomain`, `stubBypass`, `possibleRedirectHop`) carry the full request URL, including query values. Do not share the summary from a page that sends an identifier in a query (#679).
- The verdict can hide a failed `deniedIdentifiers` when only early identifiers are named (#663).
- A text part of a multipart body that is typed as binary is reported `in the body`, not by its field name (#669).
- A mistyped option before the command loses the command name in the usage hint (#657), and the hint can name the wrong command (#644). Most per-command `--help` prints the general usage (#641). The unknown-option line is very long (#640).
- The possible-real-data check merges two different emails or two different phones when one contains the other, so the count and the place are wrong (#667). A number prefix in a JSON path can be flagged as a phone (#668). The binary-share check counts UTF-16 units, not code points (#673).
- Playwright's request interception sometimes misses a redirect hop (#180). The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload` (#256).
- `unloadGap` compares dataLayer event names to hit names literally (#261).
- `--viewport` takes `<W>x<H>` only. A `mobile` preset is planned for 0.5.0 (#514).
- The leak check misses a URL-encoded email (#565).
- Platform infrastructure hosts fill the `unknownDestination` list (#585).
- A gap frame is requested twice when `mode` is given (#552).
- `identity.country` has local formats for US, SE, GB and DE. Other countries keep US-shaped data and the run warns.
- No test covers a suite child without `suite.json` beside a valid one (#593). The cookie already-set e2e leak check skips the report (#543).
- Server-to-vendor traffic is not visible to Tagreeve (#358), and several stores in one suite (#360) is planned. Both are deferred to 0.5.0.

Other open `review-minor` issues are test gaps, wording, or edge cases with no effect on a normal run. They carry the `review-minor` label.

## 0.4.0-rc.2

Release candidate. Install it with `npm i -g tagreeve@next`.

### Changes
- The built-in check `earlyIdentifiers` warns when a hit sent before the first consent answer carries an identifier, such as a hashed email, and its consent signal is unknown. It is `warn` by default, so no exit code changes. Set `options.builtins: { earlyIdentifiers: fail }` to fail a run. The report marks such a hit `leak` with the label `identifiers sent before an answer`, and the verdict names the vendors. A hit with only `fbp` or `cid` is not flagged. (#626, #627)

- A host in the test payment allowlist can declare its test mode: `{ "host": "shop.example.com", "testMode": "shopify-test" }`. A declared host needs no marker on the page. Without a declaration, the marker must now sit inside the card form. The record, the `TEST PAYMENT` line and `--json` say whether the test mode was declared or seen on the page. A failed `payment` step now leaves `Step.payment` unset until the first key is typed, and `test mode not detected` shows the declaration to write. (#611, #603, #604, #633)

- `possibleRealData` now names the path of a value in a JSON or form body, for example `in customerHashed.country`, and no longer says `in the body` for it. A multipart body is split into parts, and its text fields are scanned and named. When the body is binary as a whole, its binary parts are skipped and its text parts are still scanned. A multi-line body is checked line by line, so one compressed line no longer hides a text line. (#610, #620, #622, #623)

- A usage error now prints the message and one line, `Run tagreeve <command> --help for the options.`, not the full help text. `--help` still prints it. (#613)

### Fixed
- `run --baseline` compares scenario names without `.yml` or `.yaml`, so a baseline saved from `checkout` matches a run of `checkout.yml`. (#612)

- The baseline counts of added, removed and changed tuples come from the diff, so two tuples with the same change count as two. (#589)

- A baseline saved with sorted keys, for example by `jq -S`, compares the same. (#591)

- Hits that move across one consent answer, with the same total, are a warning and no longer drift. A move across two answers or a changed total is still drift. (#618)

- Baseline drift sets `pass` to false in the `--json` summary, as well as `ok`. (#590)

- `possibleRealData` no longer scans compressed or binary request bodies, such as a session-replay beacon. Bytes in them can look like an email by chance. The URL is still scanned, and a text body is scanned as before. (#614)

- `possibleRealData` now counts C1 control characters (0x80-0x9f) the same way for bodies as for base64 text: they are not binary. A body with 10% of them is now scanned. (#624)

- A form field with an empty name, such as `=value`, is placed in `the body` in a `possibleRealData` finding, not in a blank place. (#672)

- `identity.hashesMatch` no longer says a hit carried no identity fields when it carried only plain city, postal code or country. It now says the hit carried no hashed identity field, only plain fields that are not checked. (#595)

### Known in 0.4.0-rc.2

Issues still open that you can meet:

- The Shopify payment runtime is not yet checked on a real checkout: the test-mode marker, the card input selectors and the expiry format (`12/40` against a masked field). A supervised field test runs it with a declared host. If a value does not match, the step fails closed and a later release fixes it. Tests do not yet check the selectors or the order of the checks (#648).
- `earlyIdentifiers` is `warn` by default. The rc.2 field test decides whether it becomes `fail` for 0.4.0.
- The `--json` summary flags (`unknownDestination`, `firstPartySubdomain`, `stubBypass`, `possibleRedirectHop`) carry the full request URL, including query values. Do not share the summary from a page that sends an identifier in a query (#679).
- The verdict can hide a failed `deniedIdentifiers` when only early identifiers are named (#663).
- A text part of a multipart body that is typed as binary is reported `in the body`, not by its field name (#669).
- A mistyped option before the command loses the command name in the usage hint (#657), and the hint can name the wrong command (#644). Most per-command `--help` prints the general usage (#641). The unknown-option line is very long (#640).
- With two payment steps for different providers, the declaration hint names the first step's provider, not the one that failed (#647). The hint can also suggest an allowlist entry that the file refuses, which breaks later runs (#646). Check the hint before you copy it.
- The possible-real-data check merges two different emails or two different phones when one contains the other, so the count and the place are wrong (#667). A number prefix in a JSON path can be flagged as a phone (#668). The binary-share check counts UTF-16 units, not code points (#673).
- Playwright's request interception sometimes misses a redirect hop (#180). The `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload` (#256).
- The leak check misses a URL-encoded email (#565).
- Platform infrastructure hosts fill the `unknownDestination` list (#585).
- A gap frame is requested twice when `mode` is given (#552).
- Server-to-vendor traffic is not visible to Tagreeve (#358), and several stores in one suite (#360) is planned. Both are deferred to 0.5.0.

Other open `review-minor` issues are test gaps, wording, or edge cases with no effect on a normal run. They carry the `review-minor` label.

## 0.4.0-rc.1

Release candidate. Install it with `npm i -g tagreeve@next`.

### Pingwright is now Tagreeve

The tool, the npm package, the command, the repository and the docs site have a new name. To move over:

1. `npm uninstall -g pingwright`
2. `npm i -g tagreeve@next`

Do the steps in this order. The old package owns the `pingwright` command link, so installing first fails with EEXIST.

- The command is `tagreeve`. The old name `pingwright` still runs the same CLI. It prints `pingwright is now tagreeve; this alias goes in 0.5.0` on stderr, and stdout and the exit code are the same.
- The docs are at https://tagreeve.dev and the code at https://github.com/alfhen/tagreeve. GitHub redirects the old repository links.
- Environment variables start with `TAGREEVE_`. The user config folder is `$XDG_CONFIG_HOME/tagreeve/`, else `~/.config/tagreeve/`.
- Records and scenarios need no change. Records keep the key `pingwrightVersion`, so older records still read, and the report labels it `Tagreeve`.

### Changes
- A `handoff` step can end by itself: `until` (a URL or an element), `settle` and `timeout`. The step record says what ended it in `handoffEnd`. `wait` takes `{ url }` too. (#515)
- New `payment` step: types a payment provider's documented test card (`shopify-bogus`, `shopify-test`) on a hosted store. It is opt-in with three checks: `--allow-test-payment <host>` equal to the `--site` host, the host in `~/.config/tagreeve/test-payment-hosts.json`, and the provider's test mode on the page. Log-ins stay handoff steps, and `fill`, `select` and `evaluate` still refuse card fields. From the first key until the run ends, non-tracking requests are redacted. The summary prints `TEST PAYMENT`. `suite` runs these scenarios only with `--with-test-payment` and `--allow-test-payment`. (#463, #529)
- New option `--viewport <W>x<H>` on `run` and `suite`, and `options.viewport` in the scenario. The record has `Run.viewport` and the report shows it. It sets the window size only: the user agent and client hints stay desktop. `mobile` and other values exit 2. (#514)
- `identity.country` now picks the format of the fake identity. GB and DE are added beside US and SE. A country with no format keeps US-shaped data and the run warns. (#32)
- A `fill` entry can be `{ value: phone, optional: true }`. A field that is not on the page is skipped, and the summary and `--json` list it. New option `optionalTimeout`. (#586)
- The real-phone warning says why the number looks real and names the fictional range for the country. German drama numbers get no warning. (#583)
- `tagreeve baseline save` keeps the shape of a run as names and counts, and `run --baseline` fails with exit 1 when a key or tuple appears or disappears. A missing or invalid baseline exits 2. (#359)
- Docs: design §8.5 says what is visible of a server container and what is not. `expectedTags` is stored and not evaluated. (#358)
- Docs: design §5.3 now has the measured rate of the missed redirect hop and its cause. Playwright's request interception drops the hop. New flag `possibleRedirectHop` marks a request handed to Chromium that either failed with `net::ERR_FAILED` and no response, or got a non-redirect status together with a `Location` header. It covers both shapes of a missed hop that were measured: a hop that fails CORS and a hop that allows it. The hop itself is still not recorded or stubbed. (#180)
- **Report: a segment with an early hit, a granted hit and a denied hit shows `mixed`.** It showed `early` and hid the denied hit.
- **Fixed.** `tagreeve report` on a suite with a malformed cell `failed` field now says it is not a suite manifest, instead of failing with a TypeError. (#506)
- **Fixed.** `tagreeve report` accepts the `--out` folder of `suite`. It uses the one `suite_*` folder inside and says which on stderr. With several, the error lists them. (#581)
- `possibleRealData` now names where the foreign value was found: the hit parameter path, `the URL` or `the body`. It never prints the value. (#582)
- `identity.hashesMatch` says when the hit carried no identity fields at all, and that server side matching is not visible to Tagreeve. A hit with fields that do not match keeps `Not matching: <field>`. (#584)

### Known in 0.4.0-rc.1

Issues still open that you can meet:

- Playwright's request interception sometimes misses a redirect hop (about 9 in 100 runs on a bare context with `route.continue`). That is the cause of #180. The new `possibleRedirectHop` flag marks a likely miss in `stub` and `server` mode. `live` mode has no such flag.
- With `--net-log`, requests seen only in the net log are labelled by timing, and an early `srcdoc` iframe request can still read `unload` (#256).
- Server-to-vendor traffic is not visible to Tagreeve. Design section 8.5 says what is and is not. The rest of #358, such as evaluating `expectedTags`, is planned for 0.5.0.
- `--viewport` takes `<W>x<H>` only. There is no `mobile` preset (#514).
- `identity.country` has local formats for US, SE, GB and DE. NL, DK, NO and other countries keep US-shaped data and the run warns.
- The `payment` step has not been checked on a real store. The Shopify values it relies on (the test-mode marker text, the card iframe selectors and the card host) may not match. If they do not, the step fails closed and types nothing.
- Platform infrastructure hosts fill the `unknownDestination` list (#585). Planned for 0.5.0.
- Several stores in one suite (#360) and `unloadGap` at the end of a run (#261) are deferred to 0.5.0.
- After a baseline drift, `pass` stays true while `ok` is false (#590). Read `ok`.
- Baseline matching depends on JSON property order (#591), and the summary counts come from deduplicated text lines (#589).
- `wait: { url }` matches any page, not only the active page (#569).
- The leak check misses a URL-encoded email (#565).
- `Step.payment` is set before any key is typed (#603). No test covers the Shopify payment runtime and the typed name (#604).
- The no-identity-fields message also fires for fields that were not checked (#595).
- A suite child without `suite.json` beside a valid one has no test (#593). No test checks that `suite` passes `--viewport` to its runs (#601). No leak test covers the new `skippedFields` output (#599).
- A gap frame is requested twice when `mode` is given (#552).
- Some e2e leak checks cannot fail: the SE `possibleRealData` check (#598), the baseline hash and cookie checks (#588), the handoff `until` check (#570) and the cookie already-set check (#543).
- Rename gaps: CI does not check that the old-name alias prints the version (#606), and the docs tell users to install `tagreeve` before it is on npm (#607). Use `npm i -g tagreeve@next` for this release.

Other open `review-minor` issues are wording or test gaps in the plan and design docs: #526, #531, #533, #535, #536, #538, #546, #555, #560, #561, #562 and #563.

## 0.3.0

`npm i -g pingwright` installs this release. 0.3.0 adds everything in 0.3.0-rc.1 and 0.3.0-rc.2 (below) and the changes under "Since rc.2". To upgrade from 0.2.0, read the first section.

### Upgrading from 0.2.0

- **A run that passed can now exit 1.** The `deniedIdentifiers` check is on by default with severity `fail`. It fails when an identifier goes out on a denied hit, or when a denied hit has a body that was not fully recorded. To keep exit code 0 while you fix the cause, set `options.builtins: { deniedIdentifiers: warn }`. See rc.1 below for the list of identifiers.
- **Record schema version 2.** 0.2 readers warn on a version 2 record. Version 1 records still read. All new fields hold names and numbers, never values.
- **New in the scenario format.** `body.has`, `body.only` and `body.ignore` rules on payload field names, `cookie` rules, `{ role, name }` and `{ any: [...] }` locators, and a `select` step. `body.has` and `body.only` take a leaf name such as `**.email`.
- **New commands.** `pingwright suite` runs a folder of scenarios once per variant and writes `suite.json`. `pingwright report` writes one HTML file for a run or a suite, with names and counts only, no script and no request.
- **New network mode.** `--network server` is `stub` plus pass-through for the hosts in `options.serverHosts`, so cookies set by a server container can be seen.
- **Handoff.** A headed handoff shows a Done button in the page. Enter in the terminal still works.
- **Output.** Every result in `--json` has `severity`. A result can have `note`, and the terminal summary prints it under the result.

### Since rc.2

#### Report

- The verdict names built-in checks apart from scenario rules: `no leaks; 1 rule failed; built-in check sandboxPageUrl failed in 4 runs`. It no longer says "failed expectations" (#511).
- The verdict and the timeline headers use plain vendor names, such as Google Analytics 4 and server container. Row headers read `Name (key)` (#512).
- The report title says what was tested, for example `Pingwright suite: published vs workspace on shop.example.com, 2026-10-31`. The suite ID is in the details list (#513).
- The verdict uses `sends` for one vendor (#505). The `unchecked` legend names the unknown-signal case (#497).

#### Terminal notes

- The text summary prints the note under a result, passing or failing, for example that a plain name matches a top-level field only. `--json` has the note code in `note` (#510, #520).

#### Cookie rule

- A `cookie` rule no longer says a cookie was stored by the browser when it was already set before the response. The message reads `the cookie was already set before this response`, with no `cookieNotStored` note. A checkpoint taken within 50 ms after the request no longer counts as evidence (#470, #485, #518).

### Known in 0.3.0

Issues still open that you can meet:

- Under the recorder, Playwright sometimes does not report a redirect response or the cross-origin request after it (4 of 30 runs in a live-mode probe; not seen in about 220 CI runs of the stub-mode redirect tests). A hit or cookie reached only through such a hop can be missing from the record, so a `mustNot` rule or a before-consent check can pass without seeing it. In `stub` mode the hop can reach the network with no `stubBypass` flag, but the request before it gets a `possibleRedirectHop` flag. Live mode has no such flag. In live mode, `--net-log` can record a collection request the recorder missed, without its body. It does not recover cookies (#180).
- The `country` option does not localise zip, phone or address (#32).
- With `--net-log`, only requests inside a navigation window are labelled `unload`. Requests seen only in the net log outside such a window get the initiator `netlog`. The label is a guess from timing, so an early `srcdoc` iframe request on a later page can still read `unload`. This corrects the rc.2 wording (#256, #323).
- `unloadGap` maps only a small table of Shopify standard event names to GA4 names, and a custom event name that no vendor answered is skipped. Other custom names are compared literally. This corrects the rc.2 wording (#261).
- In the report, a segment with `early`, granted and denied hits shows `early` and not `mixed` (#496).
- A hand-edited `suite.json` with a malformed failed cell makes `report` throw instead of saying it is not a suite manifest (#506).
- `docs/cli.md` says a locator timeout lists only controls of the requested role, but roles outside button, radio, checkbox, link, tab and option get the general list (#490).

Not in 0.3.0: opt-in test payment steps for unattended checkout runs (#463), server-container visibility, baselines for CI drift checks, one scenario across several stores, WebKit support and an MCP server (#358 to #362), and a better release setup (#144).

## 0.3.0-rc.2

Release candidate. Install it with `npm i -g pingwright@next`.

### Report marks and severity

- A hit with unknown consent before the first answer now has its own mark, `early`, ranked above `full`. A hit on a page with a denied Consent Mode default is still `ping` (#378).
- The marks table says that `unchecked` covers identifier names whose consent signal is unknown, and that a hit with both granted and denied signals shows `mixed` (#448).
- The report shows `on failure: fail` or `on failure: warn` on a failed or warned result only. A passing result shows no severity (#458).
- Every result in `--json` has `severity`. A rule with none recorded reads `fail` (#349).

### Suite and report layout

- A suite cell says what failed: `FAIL: 5 rules, deniedIdentifiers` or `WARN: 1 rule`. It counts the failed rules and names the failed built-in checks, and never prints a rule or a message. A run that did not finish stays `ERROR (exit 2)`. The terminal table and the report use the same text (#457).
- The report starts with a plain-language verdict, then the results table, the per-run vendor timelines and the diff tables last. The verdict names vendors, consent states and counts per variant. A single-run report has the same verdict line at the top (#459).
- `diff` and the suite diff tables print `unloadGap: 0 -> 1` for a flag with no host. "(no host)" is gone (#348).

### Cookie and body rules

- A `cookie` rule that finds a `Set-Cookie` header now says whether the browser kept the cookie: `found _dcid from Set-Cookie (7 requests); stored by the browser`, or `no later checkpoint has it` with `note: cookieNotStored`. The rule still fails on the attempt. The message shows names and counts only (#461).
- `body.has` and `body.only` take a leaf name, `**.email`, which matches `email` at any depth. A plain name still matches a top-level field only. When it matches nothing but a nested field has that name, the result says so and has `note: nestedNameOnly` (#462).

### Fixed

- `serverHosts` uses the Public Suffix List (`tldts`) to reject wildcards on public suffixes. `*.police.uk`, `*.uk.com`, `*.fly.dev` and `*.onrender.com` are now rejected, and `*.abc.de` is no longer rejected. `*.wordpress.com` stays rejected through a short local list (#427).
- A `click` or `wait` on a `{ role, name }` locator that times out now lists the closest controls of that role, ranked by name, for example `Closest radio controls: "White (01)", "Black (02)".` If the page has none of that role, the error says so first (#460).
- The Done pill calls the DOM accessors it needs at show and hide time from copies taken at document start, so a page that patches `textContent`, `style`, `getRootNode`, `String`, `Function.prototype.call` or `Event.prototype.stopPropagation` never sees the label or the host. The Done click reads `isTrusted` from a captured getter and treats a throw as untrusted (#446, #494, #398, #492).
- The Done pill is at most the viewport width minus 32 px, and a long handoff text shrinks before the Done button does (#464).

### Handoff

- A late "not waiting" answer no longer stops the Done pill polling after a wake, so the pill hides when the second handoff ends (#444).
- A stale "not waiting" answer no longer hides the Done pill while a handoff is waiting (#502, #500).
- A page that cannot answer the wake no longer blocks Enter or Done from ending a handoff (#445).
- Tests now show the pill stops asking for the handoff state when none is waiting, and asks again on the next handoff (#443).

### Docs

- The README says the 0.3 sections need `npm i -g pingwright@next`, and that the plain install gives 0.2.0 (#450, #481).
- The Shopify guide says a handoff ends when the person clicks Done or presses Enter (#449).
- The handoff docs say a `body` rule does not hide the Done pill, because the host is a sibling of `<body>`. A rule such as `html { display: none }` can still hide it (#454, #480).
- The docs no longer say Enter always works (#451).
- Design section 11 lists `deniedIdentifiers` as a built-in check (#455).
- `docs/cli.md` says only a `--net-log` POST hit has no body (#479).

### Known in 0.3.0-rc.2

Not in rc.2:

- Opt-in test payment steps for unattended checkout runs (#463).
- Server-container visibility, baselines for CI drift checks, one scenario across several stores, WebKit support and an MCP server (#358 to #362).
- A better release setup (#144).

Known issues in rc.2:

- The recorder sometimes misses a redirect response and the cross-origin hop after it. In `stub` mode such a hop can reach the network with no record and no `stubBypass` flag (#180).
- The `country` option does not localise zip, phone or address (#32).
- With `--net-log`, requests seen only in the net log are all labelled with initiator `unload`, and early `srcdoc` requests can be labelled `unload` (#256, #323).
- `unloadGap` compares dataLayer event names to hit names literally (#261).
- A cookie set by a response still in flight at the last checkpoint can read as `cookieNotStored` (#485).
- In the report, a segment with `early`, granted and denied hits shows `early` and not `mixed` (#496).
- The report legend for `unchecked` does not mention identifier names whose consent signal is unknown (#497).
- The verdict says "send" for a single vendor (#505).
- A hand-edited `suite.json` with a malformed failed cell makes `report` throw instead of saying it is not a suite manifest (#506).
- `docs/cli.md` says a locator timeout lists only controls of the requested role, but roles outside button, radio, checkbox, link, tab and option get the general list (#490).

## 0.3.0-rc.1

Release candidate. Install it with `npm i -g pingwright@next`.

### Exit codes can change

The new `deniedIdentifiers` check is on by default and its severity is `fail`. A run that sent an identifier on a denied hit passed in 0.2 and now exits 1. Identifiers are `user_id`, `uid`, hashed `user_data` fields, client-ID hashes, and any field with a 64-character hex value. To keep exit code 0 while you fix the cause, set the check to `warn`:

```yaml
options:
  builtins: { deniedIdentifiers: warn }
```

The check also fails when a denied hit has a body that was not fully recorded: cut at 64 KiB, JSON that did not parse, or a `--net-log` hit with no body. `cid`, `client_id`, `fbp` and click IDs are not flagged. See "deniedIdentifiers" in [docs/cli.md](docs/cli.md).

### Record schema version 2

- `Run.recordSchemaVersion` is 2. 0.2 readers warn on it. Version 1 records still read.
- New optional fields: `Hit.fields` (names of non-empty payload fields), `Hit.fieldsComplete`, `Hit.idFields`, `Checkpoint.t`, `Run.graceWindowMs`, `Run.variant`, `Result.note` and `Step.locator`. They hold names and numbers, never values.
- A rule that needs field names and finds a version 1 record, or a body cut at 64 KiB, reports `cannot evaluate` and does not pass, unless the recorded fields already decide the rule.

### New rules and checks

- `body.has`, `body.only` and `body.ignore` check the field names of a hit, with `*` globs. `body.only` applies to every selected hit.
- `cookie` checks cookie names with `before`, `in` and `after`. In `stub` mode a pass carries the note `stubNoCookies`.
- `deniedIdentifiers` is a built-in check. `options.identifierFields` adds names to it.

### New commands

- `pingwright suite <dir> --site <url>` runs every scenario once per variant (`--variant published`, `--variant name=override.json`), prints a table with the diff between variants, and writes `suite.json`. Scenarios with a `handoff` step are skipped unless `--with-handoff` is given.
- `pingwright report <run.jsonl | suite dir> --html <out.html>` writes one HTML file with names and counts only. It has no script and makes no request.

### New steps and handoff

- `click` and `wait` accept `{ role, name }` and `{ any: [selectors] }`. A timeout lists the closest controls on the page.
- `select` chooses an option by value, then by label, and reads it back.
- A headed handoff shows a Done button in the page. Enter in the terminal still works.

### Server network mode

`--network server` is `stub` plus pass-through for the hosts in `options.serverHosts`. Every other collection request is still stubbed. It exists so that cookies set by a server container can be seen. Sends a page makes while it unloads are still answered in the page, also to server hosts.

Known in 0.3.0-rc.1, fixed in 0.3.0-rc.2:

- `diff` prints `unloadGap (no host)` for flags without a host (#348).
- In `--json` output, `expect` results have no `severity` (#349).
- Enter in the terminal can fail to end a handoff when a page does not answer the wake call (#445).

## 0.2.0

Added a GTM workspace override (`--gtm-override`, also through a Stape-style custom loader), `pingwright diff`, a Pinterest decoder, a curated tracker list that is stubbed and decoded, `--net-log`, the `builtins` severity option, and a Shopify checkout pattern.

Notes:

- In `stub` mode, a hit that a sandboxed frame without `allow-same-origin` (such as a Shopify custom pixel) sends while it unloads is not recorded. Pingwright raises an `unloadGap` warning. To record it, run with `--network live --net-log`. Unload sends from other frames are answered in the page and recorded, unless the tab goes to another origin.
- For Shopify custom pixels, set `builtins: { sandboxPageUrl: warn }`. The pixel runs in a sandboxed iframe, and a vendor that receives the sandbox URL as the page URL is a defect to report, not to fail on.
- A failed `identity.hashesMatch` names the params that do not match and the fields that do (#347).

Known in 0.2.0:

- `diff` prints `unloadGap (no host)` for flags without a host (#348).
- In `--json` output, `expect` results have no `severity`, so a script reads `null` (#349).
