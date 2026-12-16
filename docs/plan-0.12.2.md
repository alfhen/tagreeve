# Plan for 0.12.2

0.12.2 is a patch release after 0.12.1. It fixes what the field test of 0.12.1 found: #1813, #1814, #1816, #1817 and #1818. #1813 and #1814 were there before 0.12.1.

- **Decode a custom loader behind a path prefix (#1813).** A server-side tagging host can serve its custom loader on the site's own host under a path prefix, such as `/path/<loader id>`. The loader decoder accepts one path segment only, so these hits are not decoded, pass through in `stub` mode and raise no flag.
- **Let `serverHosts` name a path prefix (#1814).** A `serverHosts` entry can be `host/path`. A request matches when its host matches and its path is under the prefix, and the prefix is stripped before the request goes to the local container. `--server-container` refuses a bare entry that equals the site host, because it would send the cart to the container.
- **Leave out the old note for an idle container (#1816).** Text and HTML output no longer print the fixed `noServerTagReports` note above the 0.12.1 idle message.
- **Mark `meta-gateway` drift lines when Meta's library host is blocked (#1817).** The `vendorHostBlocked` flag for a `facebook.net` host names `meta-gateway` too.
- **Name the release once in `docs/cli.md` (#1818).** For a final release, `scripts/bump-version.sh` writes one release sentence.

The plan was written from `main` at `8f45a9e` ("Release prep for 0.12.1 (#1811)").

Each item is one PR, except #1818, which the release prep fixes. A PR is done when its acceptance test passes in CI, an adversarial review reports no blockers or majors, and it is squash-merged. The release is cut as `0.12.2` under `latest`, with no release candidate.

## Goals this release serves

From `docs/goals.md`:

- **Report which tag manager tags fired or failed, per event, without a signed-in person.** L122 decodes hits that today pass through unseen. H122 lets `--server-container` run a container that sits under a path on the site's own host.
- **Compare two runs, or a run against a saved baseline, per vendor and per event.** L122 brings back the GA4 and `sgtm` keys such a site drops from every run. M122 marks more of the drift lines a blocked host explains.
- **Make it easy to change a GTM config reliably. Every change gets trusted signals that tracking still works as intended.** Moving a server container to a path on the site's own host is a GTM change. Today Tagreeve passes `mustNot` rules on that site for the wrong reason.
- **Expose all of this to agents through the CLI, with stable, structured `--json` results.** No entry adds or removes a JSON field. N122 changes text and HTML only.
- **Keep the core platform-neutral.** All four code entries are platform-neutral. The path prefix is a URL rule, not a platform rule.

Non-goals this release comes close to:

- **Explaining why a tag did not fire.** N122 removes a hint. It adds none.
- **Output tuned for people first.** N122 changes text and HTML. `run --json` keeps the `note` field.

No entry widens the product or touches a non-goal. H122 widens the accepted form of one option, `serverHosts`. It adds no option.

## Triage

Each claim about the code was checked against `main` at `8f45a9e`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1813 a custom loader behind a path prefix is not decoded | 0.12.2 | L122 | Hits pass through in `stub` mode with no flag, so rules pass for the wrong reason. One test in one function. |
| #1814 `serverHosts` cannot name a path prefix | 0.12.2 | H122 | Without it `--server-container` cannot run on such a site, and a bare site host sends the cart to the container. The maintainer chose the path prefix and the refusal for 0.12.2. |
| #1816 an idle container still prints the old note | 0.12.2 | N122 | The note points at the wrong cause, above the right message. Text and HTML only. |
| #1817 `meta-gateway` lines are not marked | 0.12.2 | M122 | One table row. |
| #1818 `docs/cli.md` names the release twice | 0.12.2 | R122 | `scripts/bump-version.sh` writes both sentences. The release prep changes the script and then runs it. |
| #1815 a Meta web tag sending `/s?a=<base64 JSON>` to the server host | not built | none | A new decoder and possibly a new `stub` mode warning. Not patch scope. In the Backlog milestone. |
| #1760 more Microsoft UET paths | not built | none | No Microsoft doc names the paths. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939 | not built | none | A known limit and three new features. Not patch scope. |
| #362 an MCP server | not built | none | Excluded by the CLI-only rule of `AGENTS.md` and the non-goals. |
| #1499 pipeline ledger | not a release item | none | The pipeline's own run log, not product work. |

### Code facts

Checked against `main` at `8f45a9e`. The custom loader code lives in `packages/decoders/src/`, in the file whose name ends `-custom-loader.ts`, and its unwrap function is the one `ga4.ts`, `click-ids.ts` and `packages/recorder/src/server-container/loader-path.ts` import. `registry.ts` imports its decoder factory.

- **The loader test.** The unwrap function returns undefined unless `url.pathname` matches `/^\/[^/]+$/`, one segment. It then needs exactly one query value that decodes from base64 to a path, `/^\/[^/\s\\][\x21-\x7e]*$/`, and returns the request with that path and query on the same origin. The loader decoder matches only when an inner decoder matches the unwrapped request. `ga4.ts`, `click-ids.ts`, `packages/recorder/src/datalayer-names.ts`, `gtm-override.ts`, `server-container/link.ts` and `loader-path.ts` all call the same function, so one change reaches all of them.
- **Why nothing flags the hits.** On the site's own host a request is first party. `buildFlags` in `packages/recorder/src/flags.ts` flags an undecoded data request as `firstPartySubdomain` on a first-party subdomain and as `unknownDestination` on a third-party host. The site host gets neither, and `stub` mode stubs only what a decoder or the tracker list matches (`isStubbedCollection` in `packages/recorder/src/stub.ts`), so the request reaches the network.
- **The loader under `--server-container`.** `containerPathFor` in `loader-path.ts` unwraps a loader URL and, when the decoded path is `/g/collect` or `/data`, sends the decoded path and query to the container. The decoded path is absolute, so a prefix in front of the loader is dropped by the unwrap. Other paths go to the container unchanged.
- **`serverHosts` entries.** `isServerHostPattern` and `isSpecificServerHost` in `packages/expect/src/hosts.ts` validate each entry: a host, `*.domain` or a loopback host, not on a vendor domain and not a wildcard on a public suffix. `parseScenario` in `packages/expect/src/scenario.ts` applies them in the `serverHosts` branch, and the project config reads the same option (`CONFIG_OPTION_KEYS` in `packages/expect/src/project-config.ts`).
- **`serverHosts` matching.** `hostMatches`, `isServerHostUrl` and `isServerContainerRequest` in `packages/core/src/server-hosts.ts` compare the host only. Their callers: `handleRoute` in `packages/recorder/src/recorder.ts` (routing to the container), `isStubbedCollection` in `stub.ts` (`server` mode lets these hosts through), `canary-routes.ts`, `server-container/link.ts`, `serverHostRequestCount` and `serverContainerRejected` in `packages/expect/src/server-container-rejected.ts`, and `evaluate` in `packages/expect/src/evaluate.ts`.
- **Host-only uses.** `resolveNetwork` in `packages/cli/src/run.ts` lists the non-loopback entries in the server mode warning (`isLoopbackPattern`). `resolveStandInCommand` in `packages/recorder/src/server-container/runner.ts` needs every entry to be loopback (`isLoopbackHost`). `idleContainerWarning` in `run.ts` prints the entries. `suite.ts` joins the entries of all scenarios before `prepareServerContainer`.
- **The request to the container.** `routeToContainer` in `recorder.ts` fetches `${origin}${pathAndQuery}` with `pathAndQuery` from `containerPathFor`. Nothing strips a prefix.
- **The site host.** A scenario has no site. `runCommand` in `run.ts` takes it from `--site` or the config `site`. `suiteCommand` in `suite.ts` takes it from `--site`, the config `site`, or each store's `site` in `--stores` or `tagreeve/stores.json` (`loadStores`), and builds its `targets` list after `prepareServerContainer`. Both know every site before `prepareServerContainer` runs.
- **The idle note.** `formatSummary` in `packages/cli/src/summary.ts` prints `note: ${NOTE_TEXT[r.note]}` above the message of every result with a note. `expectationView` in `packages/cli/src/report/model.ts` sets `note` from `NOTE_TEXT` for the HTML report. `evaluateTagRule` in `packages/expect/src/tags.ts` returns the idle message, which starts `cannot evaluate: no request reached the server container`, with `note: 'noServerTagReports'`, the same note as the container-ran message.
- **Vendor hosts.** `vendorDomains` in `packages/decoders/src/vendor-hosts.ts` has `{ domain: 'facebook.net', vendors: ['meta'], refusedAsServerHost: true }`. `vendorsOfHost` reads it, and only `vendorHostBlockedFlags` in `flags.ts` calls it. `meta-gateway` hits are sent by Meta's library, which loads from `connect.facebook.net`, to the site's own gateway host. `markBlockedRemovals` in `packages/cli/src/diff.ts` marks a line whose vendor the flag names.
- **The release sentences.** `scripts/bump-version.sh` (gated) rewrites `The current release is \`<v>\`.` in `docs/cli.md` and keeps `The newest final release is <x>.` after it. For a final release both name the same version. `scripts/bump-version.test.ts` states the line for a candidate and for a final release.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #1813, #1814, #1816, #1817 and #1818. No other issue is built. See Triage.
2. **Patch rules.** No new command, option, check, note value, flag kind, JSON field or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. H122 widens the accepted form of `serverHosts`, which is not a new option. No entry changes a verdict or an exit code of a run that worked on 0.12.1, with two exceptions. L122 decodes loader hits that 0.12.1 missed, so on a site whose loader sits under a path prefix, rules on `ga4` and `sgtm` and a saved baseline see new hits. The H122 refusal stops a run that could not work.
3. **L122, the loader path.** The unwrap function accepts a path of one or more segments, `/^(?:\/[^/]+)+$/`. The base64 rule and the one-value rule stay. A path that ends in `/` still fails. The inner decoders still have to match the decoded path, so a same-host URL with an unrelated base64 value stays unmatched. The loader script itself, `/path/<loader id>.js`, has no base64 value and stays unmatched.
4. **H122, the entry form.** A `serverHosts` entry is a host pattern as today, or a host pattern followed by a path prefix: `host/seg` or `host/seg/seg`. Each segment is one or more of `A-Z a-z 0-9 . _ ~ -`. No `*`, no query, no `#`, no trailing `/`, no `.` or `..` segment, at most 4 segments. The host part keeps every rule of `isSpecificServerHost`. A loopback host may take a prefix too.
5. **H122, matching.** An entry with a prefix matches a URL when the host matches and the path equals the prefix or starts with the prefix followed by `/`. Matching is case-sensitive for the path and case-blind for the host. `packages/core/src/server-hosts.ts` has one parser, which splits an entry into host and prefix, and one matcher, `serverHostEntryFor(url, serverHosts)`, which returns the parsed entry with the longest matching prefix, or undefined. The host compare strips IPv6 brackets as today. `isServerHostUrl` and `isServerContainerRequest` use the matcher, and so does `containerPathFor`, so the router and the stripping never disagree. Every caller in Code facts follows. A bare entry matches as today.
6. **H122, stripping.** A request that matches an entry with a prefix goes to the container with the prefix removed: `/path/g/collect?x` goes as `/g/collect?x`, and `/path` goes as `/`. When two entries match, the longest prefix is stripped. A loader URL is unwrapped first, as today: when its value decodes to `/g/collect` or `/data`, that path and query go to the container. Otherwise, a loader URL included, the request goes with the prefix stripped. So a loader value that decodes to `/path/g/collect` is not a client path, and the loader URL goes with its prefix stripped. The recorded request keeps the browser's URL. The prefix never appears in a message beyond the `serverHosts` entry the user wrote.
7. **H122, the refusal.** With `--server-container`, a bare entry whose host pattern matches the site host is refused before any browser starts, with exit 2: `options.serverHosts lists the site host <host> without a path. --server-container would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as <host>/path.` A wildcard entry that matches the site host is refused the same way. Without `--server-container`, such an entry is kept, as on 0.12.1. The check compares the site URL's `hostname`, with IPv6 brackets removed. The message names that host only, never the site URL's path or query. The suite checks the `serverHosts` of every scenario against every target site (`--site`, the config `site`, or each store's `site`) after `loadStores` and before `prepareServerContainer`. No cell runs when one is refused.
8. **H122, host-only uses.** The server mode warning lists the entries as written. The stand-in check reads the host part of each entry. The idle warning prints the entries as written.
9. **N122, the idle note.** `tags.ts` exports the idle message start as a constant, and the idle branch builds its message from it. When the message of a `noServerTagReports` result starts with that constant, `formatSummary` leaves out the `note:` line, and `expectationView` sets the HTML `note` to the result's message instead of `NOTE_TEXT`, because the HTML report shows no message for a failing rule and would otherwise show no reason. `ExpectationView` is internal. `run --json`, `suite.json` and the record keep `note: noServerTagReports`. The container-ran result keeps its `NOTE_TEXT` note.
10. **M122, the table.** The `facebook.net` row names `['meta', 'meta-gateway']`. `refusedAsServerHost` stays. `facebook.com` keeps `['meta']`, because the gateway hits do not come from a `facebook.com` library.
11. **#1818 in R122.** For a final release, `bump-version.sh` writes `The current release is \`<v>\`.` with no newest-final sentence. For a release candidate it keeps `The current release candidate is \`<v>\`. The newest final release is <x>.` `bump-version.test.ts` changes its final-release line to match. The script is gated, and so is R122.
12. **CHANGELOG.** No entry edits `CHANGELOG.md`. Each PR body ends with `CHANGELOG: <one line>`, and R122 writes the section, with the field test of 0.12.1.
13. **Closing keywords.** L122 closes #1813, H122 closes #1814, N122 closes #1816, M122 closes #1817 and R122 closes #1818, each on its own line. The plan PR has no closing keyword.
14. **Release.** `0.12.2` under `latest`, with no release candidate. This plan PR points the current-plan line of `AGENTS.md` here.

## Order and waves

```mermaid
flowchart LR
  W1["Wave 1: L122, M122"] --> W2["Wave 2: H122, N122"]
  W2 --> R["R122: release prep for 0.12.2"]
```

Two waves, then the release prep.

- **Wave 1 holds L122 and M122.** L122 changes the unwrap function, `loader-path.test.ts`, the fixture site and the loader sentence of `docs/cli.md`. M122 changes `vendor-hosts.ts`, `flags.test.ts`, `diff.test.ts` and the "Blocked vendor hosts:" paragraph of `docs/cli.md`. They share no file part.
- **Wave 2 holds H122 and N122.** H122 needs L122: a loader under a prefix has two or more segments, and only L122 unwraps it. Both also add cases to `loader-path.test.ts` and append to the fixture `pages` map, so they cannot share a wave. N122 changes `tags.ts`, `summary.ts`, `report/model.ts` and the `Rules on tags` bullet of `docs/cli.md`, none of which H122 touches.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.12.2:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool, its server hosting provider or its text. New prose never names the server hosting provider. Existing identifiers and file names that hold it may be used in code as they are, and are not renamed. Tests use fixture terms only, such as `shop.example` and `/path/<loader id>`. The main session checks each PR diff for those terms before it lands, with a list kept outside the repo.
- **Patch rules.** See Decision 2.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters. A flaky test is reported, not patched.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**

## PRs

### Wave 1

**L122 Decode a custom loader behind a path prefix (#1813).** Round cap 3. Touches: the path test of the unwrap function in the `packages/decoders/src/*-custom-loader.ts` file (not the decoder object or the transport constant), with cases in its test file; cases in `packages/recorder/src/server-container/loader-path.test.ts`; a new fixture page `fixtures/site/public/loader-prefix.html`, its route line in the `pages` map of `fixtures/site/src/index.ts` and its row in `fixtures/site/README.md` (each appended at the end), and, only if the fixture's mock server container host does not already answer any path, the one line that makes it answer the new path; `e2e/loader-prefix.e2e.test.ts` (new) and `e2e/scenarios/loader-prefix.yml` (new); in `docs/cli.md` one sentence on the loader path where the docs describe the loader unwrap; in `docs/guide/server-container.md` the same sentence, where it describes the loader.
Closes #1813
- Follows Decision 3.
- The new page sends, on the fixture's mock server container host (`window.__PW_FIXTURE.sgtmUrl`), one GA4 hit and one Data Client hit as loader URLs under a two-segment path, `/pwpath/pwloader?k=<base64 of /g/collect?...>` and `/pwpath/pwloader?k=<base64 of /data?...>`, with fixture IDs, and one request to `/pwpath/pwloader?k=<base64 of /not-a-collection>` that must stay unmatched.
- The docs say the loader may sit under a path prefix.
- The existing case `a multi-segment path` in the loader decoder's test file states that a two-segment path stays unmatched. L122 changes it to match, says so in the commit message and the PR body, and lists any other existing case a test run shows it changes.
Invariants: A one-segment loader URL decodes as on `main`. A URL with no base64 value, two base64 values, or a value that decodes to a path no inner decoder knows stays unmatched. The record, the transport text and the `loaderUnwrapped` count keep their form.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| L122-1 | behaviour | The unwrap function returns the inner `/g/collect?...` request for `https://shop.example/path/pwloader?k=<base64>` and for a three-segment path, and the loader decoder decodes a GA4 hit and a Data Client hit from such URLs with the transport `... via` the loader transport. | `pnpm exec vitest run --project unit` on the decoder's test file. It fails on `main`. |
| L122-2 | error path | A same-host URL `https://shop.example/path/pwloader?k=<base64 of /not-a-collection>` matches no decoder, `https://shop.example/path/pwloader.js` gives undefined, a path that ends in `/` gives undefined, and a two-segment path with two base64 values gives undefined. A one-segment loader URL gives the same result as on `main`. Each input is checked first to have the shape it claims. | The same file. |
| L122-3 | behaviour | `containerPathFor` turns a two-segment loader URL whose value decodes to `/g/collect?x=1` into `{ pathAndQuery: '/g/collect?x=1', unwrapped: true }`. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/loader-path.test.ts`. It fails on `main`. |
| L122-4 | behaviour | In `stub` mode, `run` of `loader-prefix.yml` records a `ga4` hit and an `sgtm` hit from the two loader URLs, with `outcome: stubbed`, and the unmatched URL is not a hit. The test first checks that the record has the three requests at the two-segment path. | `e2e/loader-prefix.e2e.test.ts`. It fails on `main`. |
| L122-5 | behaviour | With the stand-in env of `e2e/server-tag-reports.e2e.test.ts` and `serverHosts: [127.0.0.1]`, `run --network server --server-container` of the same page sends the two loader hits to the container as `/g/collect` and `/data`, and `serverContainer.loaderUnwrapped` is 2. | The same file. It fails on `main`. |

Acceptance: L122-1 and L122-4 pass and fail on `main`.
QA: on the fixture site, run `loader-prefix.yml` in `stub` mode in text and `--json`, then with `--network server --server-container` and the stand-in env. Check the hits, the stubbed outcome and the unwrap count against `docs/cli.md`.

**M122 Mark `meta-gateway` drift lines when Meta's library host is blocked (#1817).** Round cap 2. Touches: the `facebook.net` row of `vendorDomains` in `packages/decoders/src/vendor-hosts.ts`, with cases in `vendor-hosts.test.ts` (new if absent); a case in `packages/recorder/src/flags.test.ts`; a case in `packages/cli/src/diff.test.ts`; in `docs/cli.md` one sentence in the "Blocked vendor hosts:" paragraph.
Closes #1817
- Follows Decision 10.
Invariants: `refusedServerHostDomains` is unchanged. `facebook.com` and every other row are unchanged. No flag kind or field is added.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| M122-1 | behaviour | `vendorsOfHost('connect.facebook.net', [])` gives `['meta', 'meta-gateway']`, and `vendorsOfHost('www.facebook.com', [])` gives `['meta']`. | `pnpm exec vitest run --project unit packages/decoders/src/vendor-hosts.test.ts`. The first case fails on `main`. |
| M122-2 | behaviour | `buildFlags` with one request to `connect.facebook.net` failed with `net::ERR_CONNECTION_REFUSED` gives a `vendorHostBlocked` detail that names `meta, meta-gateway`, and `blockedVendorsOf` of it holds `meta-gateway`, so `markBlockedRemovals` marks a `removed meta-gateway ...` line made by `describeDiff`. | `pnpm exec vitest run --project unit packages/recorder/src/flags.test.ts packages/cli/src/diff.test.ts`. It fails on `main`. |
| M122-3 | regression | `refusedServerHostDomains` equals the list on `main`. | The `vendor-hosts.test.ts` file. |

Acceptance: M122-1 and M122-2 pass and fail on `main`.

### Wave 2

**H122 Let `serverHosts` name a path prefix (#1814).** Round cap 4. Touches: in `packages/core/src/server-hosts.ts` a new exported entry parser, a new exported `serverHostEntryFor`, and `isServerHostUrl` and `isServerContainerRequest` (not `hostMatches`), with cases in a new `packages/core/src/server-hosts.test.ts`; in `packages/expect/src/hosts.ts` `isServerHostPattern` and `isSpecificServerHost` (host part), with cases in `hosts.test.ts`; the `serverHosts` branch of `parseScenario` in `packages/expect/src/scenario.ts` (the message only, if the form needs naming), with cases in `scenario.test.ts`; `containerPathFor` in `packages/recorder/src/server-container/loader-path.ts` (a new optional `serverHosts` parameter), with cases in `loader-path.test.ts`; the `containerPathFor` call in `routeToContainer` in `packages/recorder/src/recorder.ts`; `resolveStandInCommand` in `packages/recorder/src/server-container/runner.ts` (host part), with a case in `runner.test.ts`; in `packages/cli/src/run.ts` a new exported `siteHostServerEntry` and its call in `runCommand` before `prepareServerContainer`, and the host filter of the server mode warning in `resolveNetwork`, with cases in `run.test.ts`; in `packages/cli/src/suite.ts` one check after `loadStores` and before `prepareServerContainer` in `suiteCommand`, with cases in `suite.test.ts`; a case in `packages/recorder/src/stub.test.ts` for `isStubbedCollection`; `e2e/server-host-path.e2e.test.ts` (new) and `e2e/scenarios/server-host-path.yml` (new), and, if no fixture page sends to a path on the mock server container host, a new page `fixtures/site/public/server-host-path.html`, its route line at the end of the `pages` map of `fixtures/site/src/index.ts` and its row at the end of `fixtures/site/README.md` (the mock host already answers any path); in `docs/cli.md` the `serverHosts` row of the scenario options and the `--server-container` row of the `run` options; in `docs/guide/server-container.md` the `serverHosts` step of "Set up".
Closes #1814
- Follows Decisions 4 to 8.
- The entry parser returns `{ host, prefix }` for an entry, with `prefix` undefined for a bare entry, and undefined for an entry that breaks Decision 4. `isServerHostPattern` accepts what it accepts. `isSpecificServerHost` checks the host part.
- `isServerHostUrl(url, serverHosts)` and `isServerContainerRequest` match by host and, for an entry with a prefix, by path.
- `containerPathFor(url, serverHosts)` follows Decision 6, with the entry from `serverHostEntryFor`.
- `siteHostServerEntry(serverHosts, siteUrl)` returns the first bare entry whose host pattern matches the site URL's hostname, or undefined. `runCommand` refuses with the Decision 7 message and exit 2 when `--server-container` is set and it returns an entry. The suite does the same for every pair of scenario and target site, before any cell.
- The docs give the entry form, the stripping, one example with a path prefix and the refusal.
Invariants: A bare entry that is not the site host behaves as on `main` in every caller. The record keeps the browser's URL. `serverHosts` text in any message is the entry as written, with no request path or query. No JSON field is added.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| H122-1 | behaviour | The parser gives `{ host: 'shop.example', prefix: '/path' }` for `shop.example/path`, `{ host: '127.0.0.1', prefix: '/a/b' }` for `127.0.0.1/a/b`, no prefix for `sgtm.shop.example`, and accepts a four-segment prefix and `*.shop.example/path`. `isServerHostUrl` holds for `https://shop.example/path`, `https://shop.example/path/g/collect` and `https://SHOP.example/path`, and not for `https://shop.example/pathx`, `https://shop.example/Path/g`, `https://shop.example/cart/add.js` or `https://other.example/path`. `serverHostEntryFor` returns the longer of `shop.example/a` and `shop.example/a/b` for `/a/b/c`. In `server` mode without a container, `isStubbedCollection` lets a collection request under the prefix pass and stubs one outside it. | `pnpm exec vitest run --project unit packages/core/src/server-hosts.test.ts packages/recorder/src/stub.test.ts`. It fails on `main`. |
| H122-2 | error path | The parser and `isServerHostPattern` refuse `shop.example/`, `shop.example/a/`, `shop.example/*`, `shop.example/a?b`, `shop.example/a#b`, `shop.example/./a`, `shop.example/../a`, `shop.example/a b`, `shop.example//a` and a five-segment prefix. `isSpecificServerHost` refuses `www.google-analytics.com/path` and `*.com/path`. A scenario with such an entry fails to parse with the `serverHosts` message. | `pnpm exec vitest run --project unit packages/core/src/server-hosts.test.ts packages/expect/src/hosts.test.ts packages/expect/src/scenario.test.ts`. |
| H122-3 | behaviour | `containerPathFor('https://shop.example/path/g/collect?v=2', ['shop.example/path'])` gives `/g/collect?v=2`, `https://shop.example/path` gives `/`, the longest of two matching prefixes is stripped, a loader URL under the prefix whose value decodes to `/g/collect?x=1` gives `/g/collect?x=1`, and one whose value decodes to `/not-a-client` or to `/path/g/collect` gives the loader URL with `/path` stripped. Without `serverHosts` the result equals the one on `main`. | `pnpm exec vitest run --project unit packages/recorder/src/server-container/loader-path.test.ts`. It fails on `main`. |
| H122-4 | error path | `siteHostServerEntry(['shop.example'], 'https://shop.example/')` and `(['*.example'], 'https://shop.example/')` give the entry, and `(['shop.example/path'], ...)` and `(['sgtm.shop.example'], ...)` give undefined. `run --server-container` with the first scenario and a missing `--gtm-override` file, as `run.test.ts` does for that gate, writes the Decision 7 message on stderr, exits 2 and does not print the override message. Without `--server-container` the same call prints the override message, so it got past the refusal. A suite with a stores file of two stores, where a bare entry matches only the second store's host, exits 2 and runs no cell. `resolveNetwork` prints no hosted warning for `127.0.0.1/pwsgtm` and names `shop.example/path` as written. `resolveStandInCommand` accepts `127.0.0.1/pwsgtm` and refuses `shop.example/path`. | `pnpm exec vitest run --project unit packages/cli/src/run.test.ts packages/cli/src/suite.test.ts packages/recorder/src/server-container/runner.test.ts`. The refusal cases fail on `main`. |
| H122-5 | behaviour | With the stand-in env of `e2e/server-tag-reports.e2e.test.ts`, `run --network server --server-container` of `server-host-path.yml`, with `serverHosts: [127.0.0.1/pwsgtm]`, sends the page's request to `<sgtmUrl>/pwsgtm/g/collect` to the container as `/g/collect`. A request from the same page to `<sgtmUrl>/other` is not routed to the container: it appears in `site.sgtmRequests`, and `/pwsgtm/g/collect` does not. The run exits 0 or 1 and prints a `Server container:` line, and then no idle warning. The test first checks the record has both requests. | `e2e/server-host-path.e2e.test.ts`. It fails on `main`. |
| H122-6 | regression | Every scenario under `e2e/scenarios/` with `serverHosts` parses as before, and the existing server container e2e files pass unchanged. | CI runs the full e2e suite. Locally, `e2e/server-tag-reports.e2e.test.ts` and `e2e/server-container-idle.e2e.test.ts`. |
| H122-7 | privacy | The refusal message and the server mode warning hold the entry as written and no request path, query, config or `gtmAuth`. With the site `https://shop.example.com/some/path?token=abc`, the refusal holds neither `/some/path` nor `token=abc`. | The H122-4 and H122-5 tests check stderr. |

Acceptance: H122-1, H122-4 and H122-5 pass and fail on `main`.
QA: on the fixture site with the stand-in env, run `server-host-path.yml` with `--server-container`, in text and `--json`, then the same scenario with `serverHosts` set to the site host, then a one-cell suite of it. Try the refused entry forms of H122-2. Check each result against `docs/cli.md`.

**N122 Leave out the old note for an idle container (#1816).** Round cap 2. Touches: in `packages/expect/src/tags.ts` a new exported constant for the idle message start and the idle branch of `evaluateTagRule` that uses it, with a case in `tags.test.ts`; the note line in the `Expectations` loop of `formatSummary` in `packages/cli/src/summary.ts`, with cases in `summary.test.ts`; the `note` line of `expectationView` in `packages/cli/src/report/model.ts`, with cases in `model.test.ts`; in `docs/cli.md` the `side: server` sentences of the `Rules on tags` note bullet.
Closes #1816
- Follows Decision 9.
Invariants: `run --json`, `suite.json` and the record keep `note: noServerTagReports` for the idle result. The HTML report still shows a reason for it. The container-ran result and every other note print as on `main`. `NOTE_TEXT` does not change.
Evals:

| Id | Kind | What must be true | How to check |
| --- | --- | --- | --- |
| N122-1 | behaviour | `formatSummary` for a summary whose result is the idle result of `evaluateTagRule` prints the idle message and no `note:` line for it. For the container-ran result it prints the `note:` line as on `main`. | `pnpm exec vitest run --project unit packages/cli/src/summary.test.ts`. The idle case fails on `main`. |
| N122-2 | behaviour | `expectationView` (through the exported model builder) for the idle result has `note` equal to the idle message, holds no `NOTE_TEXT` text, and keeps `status: 'CANNOT EVALUATE'`. For the container-ran result it has the `NOTE_TEXT` note. | `pnpm exec vitest run --project unit packages/cli/src/report/model.test.ts`. It fails on `main`. |
| N122-3 | regression | The idle message built from the constant equals the message on `main`, with and without the reject sentence. | `pnpm exec vitest run --project unit packages/expect/src/tags.test.ts`. |

Acceptance: N122-1 and N122-2 pass and fail on `main`.

## Release

**R122 Release prep for 0.12.2.** Round cap 2. Written as its own entry after L122, H122, N122 and M122 have merged. First it changes `scripts/bump-version.sh` and `scripts/bump-version.test.ts` as Decision 11 says. Then it runs `scripts/bump-version.sh 0.12.2`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.12.2` section of `CHANGELOG.md` from the PR lines, as the 0.12.1 section does:

- An opening paragraph: `npm i -g tagreeve` installs this release; a patch release after 0.12.1 with the fixes from its field test; no new command, option, check, flag kind or record field; `serverHosts` accepts a path prefix; the record stays at schema version 5 and `suite.json` at `suiteSchemaVersion: 3`; a 0.12.1 record reads as before.
- **Fixes in 0.12.2**, one item per issue, each naming its issue and PR.
- **Field test of 0.12.1**, from the field test summary below.
- **Upgrading from 0.12.1**, with every upgrade note under Flagged concerns, and the server image note: on arm64, run `tagreeve server-container build` after `npm i -g tagreeve`.
- **Known in 0.12.2**: the items under "Known in 0.12.1" that still hold, and #1815.

The field test summary, in fixture terms: it ran 0.12.1 on one development store and two production stores, the production stores as a read-only visitor, with a consent banner and server-side tagging, and reran 0.12.0-rc.3 for comparison. No regression: same rule results and the same consent matrix hit counts. #1805 works: the warning prints in `run` and per suite cell, the reject sentence only on the reject cell, and no warning when requests arrive. #1787 works for a socket that refuses the user and for a `docker` command that cannot run, with exit 2; the other two Docker messages are unchanged. #1800 works: 8 of 8 `removed` lines of three blocked vendors marked in `run` and suite text, none in `--json`, `suite.json` or HTML. `net::ERR_NAME_NOT_RESOLVED` was flagged in a forced failure. Not exercised: the server reporter in a GTM workspace, a service worker taking server requests, checkout with payment, a docker group permission error on Linux, `net::ERR_ADDRESS_INVALID`, `net::ERR_BLOCKED_BY_CLIENT` and one host with two codes. It filed #1813 to #1818.

It updates the README status and adds an "In 0.12.2" block. It writes `docs/design.md`: the revision line, §15 item 12 (the version and the fixes in one sentence), a "0.12.2" bullet in §15.12, the `serverHosts` entry form and the refusal where the design describes `serverHosts`, the loader decoder row of §6 (one or more path segments), the prefix stripping in the server row of §5.3 and in §8.5 (paths sent to the container), and the idle note rule for text and HTML in the §11 tag row or §15.12. It adds a `describe('0.12.2')` block to `scripts/changelog-markers.test.ts`, as the 0.12.1 block does: the section is above `0.12.1` with the final install line and no `@next`, and says `schema version 5`; Fixes names #1813, #1814, #1816, #1817 and #1818; Upgrading has the refusal text and `tagreeve server-container build`; Known names #1815; the marker check passes; the package version is at least 0.12.2. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` and `bump-version.sh` are gated, so the maintainer merges it, and CI publishes it under `latest`. No agent publishes, tags or starts the release workflow.

Touches: `scripts/bump-version.sh`, `scripts/bump-version.test.ts`, `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.12.2` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.
Closes #1818

Acceptance: `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts` and `pnpm docs:test` pass, and `docs/cli.md` names `0.12.2` once.

## After the PRs

After CI publishes 0.12.2, run `node scripts/check-npm-dist-tag.ts 0.12.2` and the install check in `AGENTS.md`: `npm i -g tagreeve`, then `npm i -g --install-links github:alfhen/tagreeve#v0.12.2` and `tagreeve --version`.

There is no release candidate and no field test before the release. The next supervised field test checks, on a real store:

- **L122.** On a site whose loader sits under a path prefix, `stub` mode stubs and decodes the loader hits, and the GA4 and `sgtm` keys are back in the baseline.
- **H122.** `--server-container` with `serverHosts: [<site host>/<prefix>]` sends the loader hits to the container and leaves the cart alone. A bare site host is refused.
- **N122 and M122.** No old note above the idle message, and `meta-gateway` lines marked when Meta's library host is blocked.

## Flagged concerns

Upgrade notes (the release notes list these):

- **More hits in `stub` mode.** On a site whose loader sits under a path prefix, the loader hits are now decoded and stubbed. They no longer reach the server container in `stub` mode. A baseline saved on 0.12.1 lacks those keys, so the first compared run shows them as `added`. Save the baseline again. The other readers of the same unwrap function follow too: the GTM override, the `dataLayerNotHooked` check, and the ID and click ID handover checks now see those loader requests.
- **A new refusal.** `--server-container` with a bare `serverHosts` entry that matches the site host now exits 2 with a message. On 0.12.1 such a run sent the cart to the container and failed later.
- **A new `serverHosts` form.** An entry may end in a path prefix. A tool that reads the scenario file and expects hosts only changes.
- **The idle note changes in text and HTML.** For an idle container, text output drops the `note:` line above the message, and the HTML report shows the idle message as its note in place of the old hint. `--json` keeps `note: noServerTagReports`.
- **A changed flag detail.** A `vendorHostBlocked` flag for a `facebook.net` host names `meta, meta-gateway`. A script that matches the detail changes.

Risks and decisions the maintainer should look at:

- **L122 accepts deeper loader paths on any host.** The inner decoders and the one-base64-value rule still guard it. A false match needs a same-site URL whose one base64 value decodes to a known collection path.
- **H122 changes a shared matcher.** Every `serverHosts` caller follows the new parser. A bare entry keeps its behaviour, and H122-6 runs the existing server e2e files to show it.
- **H122 refuses a wildcard that matches the site host.** `*.example` on site `shop.example` sends every site request to the container, as a bare entry does. A site that serves its container on another subdomain lists that subdomain.
- **N122 matches the message start.** The constant is shared by the message and the check, so a change of the message moves both.
- **M122 marks every `meta-gateway` line when `facebook.net` is blocked.** The mark says the host was blocked, not that the block caused the removal, as for every other vendor.

## Out of scope

| Item | Why it waits |
| --- | --- |
| #1815 decode the Meta web tag that sends `/s?a=<base64 JSON>` to the server host, and a `stub` mode warning for first-party requests with an encoded payload | A new decoder and a new warning. Not patch scope. |
| A JSON field for the path prefix or the idle state | A JSON addition. Not patch scope. |
| A wildcard path, such as `shop.example/*/collect` | Not needed for the case found. A prefix covers it. |
| #1760 more Microsoft UET paths | No Microsoft doc names them. `--tracker-list` covers a site that needs them. |
| #1442, #935, #938, #939 | A known limit and three new features. Not patch scope. |
| #362 an MCP server | `AGENTS.md`: CLI only. A non-goal. |
