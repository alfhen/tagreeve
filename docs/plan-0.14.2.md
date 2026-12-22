# Plan for 0.14.2

> **Status, 2026-12-21:** 0.14.1 shipped (#1861 merged at `f4c3b58`, tag `v0.14.1`). E141 (#1853) is merged in PR #1862 as `fb3662b`, and that merge closed #1853. This plan takes E141 as built, adds E142, a second false alarm found by the 0.14.1 field test, and adds R142, the release prep. This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

0.14.2 is a patch release after 0.14.1. It takes the fix for one false alarm of `possibleRealData` that #1853 reports, the fix for a second false alarm that the 0.14.1 field test found, and the release text the field test asks for. Each item is one PR. The release is cut as `0.14.2` under `latest`, with no release candidate, like 0.14.1.

- **E141, merged in PR #1862: ignore the build hash of Meta's config URL in a site's own telemetry (#1853).** `possibleRealData` can fail at random when a request copies the URL of Meta's config script into a field. The `hme` value on that URL is a build hash, not a visitor's data. Merged as the 0.14.1 plan wrote it.
- **E142, new: ignore a build hash in the folder name of a script, stylesheet or font load.** The 0.14.1 field test found a shop platform's app extension whose script folder ends in a 64-character build hash. `possibleRealData` fails every run on that store, on 0.14.0 and 0.14.1. The issue is opened for this entry in fixture terms.
- **R142, release prep for 0.14.2.** Version bump, the `## 0.14.2` notes with the field test of 0.14.1, and the advisory IDs of the `node-forge` 1.4.5 update.

## Goals this release serves

From `docs/goals.md`.

- **Express expected behaviour as data, and report pass or fail with evidence.** E141 and E142 each state the expected place of a finding, and each test names the input it checks first.
- **Make it easy to change a GTM config reliably.** A run on an affected site passes for a reason the site does not control: its own build hash.
- **Be safe by default.** E142 keeps flagging a hash in the query of a library load and in every request that sends data. R142 names the advisories fixed in `node-forge` 1.4.5.
- **Keep the core platform-neutral.** E142 names no platform. Its rule reads a folder layout on any host.
- **Each release tests at least one plain GTM setup besides any platform-specific one.** The field test of 0.14.1 covered three stores on one shop platform, so R142 adds the plain GTM setup to the not-tested list and asks for one in the 0.14.2 field test.

No entry widens the product or touches a non-goal.

## Triage

Each claim about the code was checked against `main` at `f4c3b58`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #1853 `possibleRealData` flags Meta's build hash in first-party telemetry | 0.14.2 | E141 | Merged in PR #1862 as `fb3662b`, which closed #1853. |
| New, from the 0.14.1 field test: a build hash in a script's folder name | 0.14.2 | E142 | Fails every run on an affected site. Opened as its own issue in fixture terms (#1872). |
| #1849 `node-forge` 1.4.5 and the field test of 0.13.1 in the notes | shipped in 0.14.1 | none | 0.14.1 shipped it in #1861, which carried no closing line. The issue is still open, so it is closed with a comment that 0.14.1 shipped it (Decision 8). |
| #1854 optional keys in saved baselines | next minor | none | It adds an opt-in marker to the baseline format, which is new interface. The field test saw a second case (a cookieless GA4 `page_view` missing in one of two accept runs). That second case does not change the call. |
| #939 compare values of non-identity keys | not built | none | A new feature. It needs the value classes of 0.14.0 in use first. |
| #938 link a `dataLayer` push to its tag reports and hits | not built | none | A feature of its own size. |
| #1760 more Microsoft UET paths | not built | none | Tracker entries link to the vendor's own docs, and no Microsoft doc names the paths. |
| #1442 a page can hide the untrapped list | not built | none | A known limit. Revisit only when a real site hides the signal by accident. |
| #362 an MCP server | not built | none | `AGENTS.md`: CLI only. |
| #1499 pipeline ledger | not built | none | Not product work. |

### Field test of 0.14.1, points that are not issues

- **Same as 0.14.0, nothing to fix:** the package (`dist/cli.js`, the templates and the rules, byte-identical apart from `node-forge` and `tldts`), the rule results, hit counts and consent matrix marks, the value classes, the server container build on arm64, and the 87 `tldts` hosts from earlier records.
- **Advisory notes:** the field test asks that the release notes link the advisory IDs. The forge repository lists the 16 `node-forge` advisories fixed in 1.4.5, at https://github.com/digitalbazaar/forge/security/advisories, and the 0.14.2 notes name them. Two sources say what 1.4.4 is exposed to, and the notes keep them apart: the field tester's observation that GitHub's global advisory database lists none against 1.4.4 on 2026-12-21, and the plan author's `npm audit` of a scratch 1.4.4 install on the same day, which reported 0 vulnerabilities. See Flagged concerns.
- **Limits kept from the field test:** E142 covers only a script, stylesheet or font load. A body that copies the URL is still reported, and the query of the same request is still scanned. Carried forward unchanged from the field test's not-tested list: a logged-in customer, a checkout or a payment; the `gid product` and `gid other` classes; a host under one of the changed `tldts` rules.
- **Not tested, added to the notes:** a plain GTM setup (all three stores run on one shop platform). The field test's other not-tested items stay.
- **Known in 0.14.2:** the folder-name gap of E142 and the whole-value limits of E141 (see Flagged concerns).

### Code facts

Checked against `main` at `f4c3b58`.

- **The file-name rule.** `NAMED_HASH_IN_SEGMENT` in `packages/expect/src/evaluate.ts` (line 1521) skips a 64-hex digest that follows a name and a `-`, `_` or `.` and comes before a `.ext` file extension. `scannedUrl` (line 1598) applies it to the request types in `NAMED_HASH_TYPES` only. Nothing skips the same shape in a folder name, which is the false alarm of the field test.
- **The reproduction.** On `main`, a `script` request to the E142 URL in the fixture gives one finding, `found 1: the URL at cdn.shop.example x1`, the field test's message in fixture terms. The card that set E142's scope checked a three-line sketch against 16 cases on `main`: only the library-load folder hash changes, and the cost is one gap (a `u-<hex>/` folder in a script load). The full expect suite passed with the sketch (1,609 of 1,609 on Node 26). That is the card's evidence, not re-run for this plan.
- **The fixture.** `fixtures/site/public/shared-hashes.html` and `e2e/scenarios/shared-hashes-leak*.yml` already exist. E142 adds one folder-hash script load and one scenario beside them.
- **The E141 files.** PR #1862 touches four files: `docs/cli.md`, `docs/guide/reading-results.md`, `packages/expect/src/evaluate.ts` and `packages/expect/src/evaluate.test.ts`. That matches the E141 entry's Touches line.
- **`node-forge` and `tldts`.** Both shipped in 0.14.1. `npm audit` on a scratch install of `node-forge` 1.4.4, run on 2026-12-21, reports 0 vulnerabilities.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope of E142.** The captain chose a name-and-hash folder in any script, stylesheet or font load. Not a platform-only rule, and not a skip of every library path. The rule reads a folder layout, so it is platform-neutral.
2. **Patch rules (0.14.2).** No new command, option, check, note value, vendor key, flag kind, JSON field or record field. The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1. E141 and E142 each remove findings in one shape. Neither can make a run fail that passed on 0.14.1.
3. **E141.** E141 is as built in PR #1862. Where Decisions 3 to 6 of `docs/plan-0.14.1.md` describe a percent-encoded config URL as exempt, the PR's behavior holds instead: only a plain whole value is blanked (see E141 as built, below the E141 entry).
4. **E142, the rule.** The rule is the folder twin of the file-name rule, for `script`, `stylesheet` and `font` requests that are not a vendor hit. Its text is in the E142 entry.
5. **E142, what is still reported.** A hash in the query of the same request. The same folder on `fetch`, `xhr`, `image`, `ping`, `media` and every other request type. A bare `/<64 hex>/` folder. `key=<hex>/`. A longer hex run, as on `main`. The file-name rule, the library-load skip, the `/log/error` rule and E141 do not change.
6. **E142 leaves bodies alone.** The field test showed only the script load. A store's own telemetry that copies a loaded script URL into its body is still a finding, as before (Flagged concerns).
7. **Order.** E142 builds on main, where E141 is merged, because both edit the one-line `possibleRealData` paragraph of `docs/cli.md`. R142 waits for both merged, or, on the fallback in R142, for E141 merged and the maintainer's word, because the version bump releases `main` as it stands.
8. **#1849 and sequence.** Before this plan PR merges, two writes on #1849 happen, each with its own yes from the captain: first a comment that 0.14.1 shipped it, then the close. The E142 issue is opened first, so the plan's Closes line names a real number. P3 reads #1849 back. The merge of PR #1862 is not a condition of this sequence.
9. **Closing keywords.** PR #1862's merge closed #1853. E142's PR closes its own issue (#1872). Each keyword goes on its own line. R142 closes nothing. This plan PR has no closing keyword.
10. **Advisory IDs.** The 16 IDs are named in the `## 0.14.2` section, labelled as a follow-up to 0.14.1. The released `## 0.14.1` section is not edited.
11. **CHANGELOG and design.** E142 does not edit `CHANGELOG.md` or `docs/design.md`. Its PR body ends with `CHANGELOG: <one line>`. R142 writes the section and the design text.
12. **Release.** `0.14.2` under `latest`, with no release candidate.

## Order and waves

```mermaid
flowchart LR
  P["Plan PR: this file and AGENTS.md"] --> E1["E141: merged as fb3662b"]
  E1 --> E2["E142: normal path, on main with E141"]
  E1 --> R["R142: release prep, after E141 and E142 merge"]
  E2 --> R
```

The plan PR comes first. E141 is merged, so E142 starts on main, as the normal path. R142 starts after both are merged, or, on the fallback in R142, after E141 is merged and the maintainer's word is given.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.12.0.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.14.2:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool or its text. Tests and the E142 issue use fixture terms only: `cdn.shop.example`, uuid `01a29720-a400-75e9-a032-476b8dacbf5c` and `test-app-426`. Notes name the platform only as a kind of setup, such as "a shop platform".
- **Patch rules.** See Decision 2.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test whose expected result the entry alters.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **The PR body ends with `CHANGELOG: <one line>`,** except R142, whose notes are its own section.
- **Before asking to merge,** the builder and the reviewer run `node scripts/gated-paths.ts origin/main`.

## PRs

### Merged in PR #1862

**E141 Ignore the build hash of Meta's config URL (#1853).** Merged in PR #1862 as fb3662b (the head reviewed was 7c616a3), unchanged from the entry in `docs/plan-0.14.1.md`. Round cap 2. Touches: in `packages/expect/src/evaluate.ts` one new helper beside `withoutMetaBuildHash` and the `blanked` line in `findForeignData`; in `evaluate.test.ts` a new `describe` block after "the build hash in an error report of Meta's library", and the `image` and `script` cases of "possibleRealData ignores hashes in script load URLs", which share one config URL with the same second hash; one sentence in the `possibleRealData` paragraph of `docs/cli.md`, after the `/log/error` sentences; the platform telemetry sentences of the `possibleRealData` item in `docs/guide/reading-results.md`.
Closes #1853 in its 0.14.2 PR
- Follows Decisions 3 to 6 of `docs/plan-0.14.1.md` as built in PR #1862 (see E141 as built, below).

Invariants: every finding in a request without an exact config URL is as on `main`. The `script` library rule, the `/log/error` rule, the plugin event ID rule, the inner names and `findStableHashes` behave as on `main`. No value is printed.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| E141-1 | behaviour | `findForeignData` finds nothing in a `POST` to `http://localhost:3000/api/event/collect` with the body of #1853: `schema_id` is `storefront_observer_events/1.1`, and `payload.listener_registrations[]` holds one JSON string whose `source.script_url` is `https://connect.facebook.net/signals/config/100000000000001?v=2.9.451&r=stable&domain=localhost&hme=<64 hex>`. The same holds for that URL written plainly as a plain JSON field and with `\/` escapes. The same holds for the hme-only form `https://connect.facebook.net/signals/config/100000000000001?hme=<64 hex>` as a plain value of a one-line form body, as a multipart text part without a file name, as a whole query value of an image request and as the URL of a `fetch` request. `possibleRealData` passes for each. | `pnpm exec vitest run --project unit packages/expect/src/evaluate.test.ts`. It failed on `f4c3b58`, before PR #1862, and passes now. |
| E141-2 | error path | With another hash in `payload.email_hash`, the body of #1853 gives one finding of one hash, in `payload.email_hash` only. A hash under another name on the same config URL is found. The hash is still found on `connect.facebook.net.shop.example`, on `/signals/other/<id>`, under `xhme` and `hmx`, and inside longer text such as `at load (<config URL>:1:2)`. A file part with a file name is not exempt: the config URL's hash in it is still found. Each input is first checked to hold the 64 hex characters. A 65-character hex run gives the same findings as on `main`. | The same file. |
| E141-3 | regression | Every case of "the build hash in an error report of Meta's library" passes unchanged, its "in a body" case included. A `script` request to the config URL is skipped as before. | The same file. |
| E141-4 | regression | The `image` case of "possibleRealData ignores hashes in script load URLs" and the `script` case of the same test, both on the config URL with the same second hash under another name, behave as follows: the `image` case still fails `possibleRealData`, and the `script` case passes. | The same file. |

Acceptance: E141-1 fails on `f4c3b58`, before PR #1862, and passes now; E141-2 to E141-4 pass.

**E141 as built (PR #1862, merged as `fb3662b`; the head reviewed was `7c616a3`).** The rule blanks the 64 characters after `hme=` only where the whole value is Meta's config URL, written plainly: the request URL, a whole query value, a plain value of a one-line form-urlencoded body, a multipart text part without a file name, or a JSON string at any depth (keys are never edited). A percent-encoded config URL is still reported, as in 0.14.0, and so is a config URL inside longer text. A `script` load of the config URL is still skipped as a library load. Each blanked character becomes `x`, so the text keeps its length and the binary check of a body reads what it read before. Only the `hme` value is blanked: the other parameters of that config URL are still scanned, and a config URL nested in a JSON string is blanked on its own `hme` only, with the same hash in a sibling field still found (the nested-JSON test of PR #1862). A part of a multipart body with a file name is not exempt either: the test "only the hme hash is blanked…" keeps the config URL's hash in a `filename="a.txt"` part as a finding.

### E142

**E142 Ignore a build hash in the folder name of a library load (#1872).** New, from the field test of 0.14.1. Round cap 2. If the review still finds a blocker after round 2, E142 moves to 0.14.3 by the maintainer's word, and R142 releases without it. The issue is opened for this entry in fixture terms, with no store name or host.

Touches: in `packages/expect/src/evaluate.ts`, one constant beside `NAMED_HASH_IN_SEGMENT`, one line in `scannedUrl`, and one line in `findForeignData` that keeps the `stable` texts on the URL before the folder blank; in `evaluate.test.ts`, one new test after "possibleRealData skips a digest inside a file name but not a bare digest segment" for E142-1 to E142-3, and one `describe` block for E142-5 to E142-7 beside it; in `fixtures/site/public/shared-hashes.html`, one script load and a `?leak=folder` variant; in `fixtures/site/src/index.ts`, one JavaScript response for that script path; in `fixtures/site/README.md`, the `/shared-hashes` paragraph; the new `e2e/scenarios/shared-hashes-leak-folder.yml`; in `e2e/stable-ids.e2e.test.ts`, one new focused test that covers both E142-4 outcomes (the positive script request, and exactly one query finding in the adverse run), with the older cases unchanged; in `docs/cli.md`, one sentence in the `possibleRealData` paragraph, after E141's sentence, naming the rule and its gap. No edit to `CHANGELOG.md` or `docs/design.md`.
Closes #1872

- **Rule.** In `scannedUrl`, for a `script`, `stylesheet` or `font` request that is not a vendor hit, blank a 64-hex run (any letter case) that follows a name and a `-`, `_` or `.` and ends a folder segment. It is the folder twin of `NAMED_HASH_IN_SEGMENT`: `/(?<=\/[^/=;]+[-_.])[0-9a-f]{64}(?=\/)/gi`. The folder blank changes the scan texts only: `findStableHashes` reads the URL as 0.14.1 gives it, so no digest changes its stable classification. Each matched run is replaced in place by 64 `x` characters, not deleted as the file-name rule deletes it, since a deletion can join segments and let URL normalization remove the segment after a `..`.
- **Still reported.** A hash in the query of the same request. The same folder on `fetch`, `xhr`, `image`, `ping`, `media` and every other request type. A bare `/<64 hex>/` folder. `key=<hex>/`. A longer hex run, as on `main`. The file-name rule, the library-load skip, the `/log/error` rule and E141 do not change.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| E142-1 | behaviour | `possibleRealData` passes for a script, a stylesheet and a font request to `https://cdn.shop.example/extensions/01a29720-a400-75e9-a032-476b8dacbf5c/test-app-426-<64 hex>/assets/loader.js`, with the hex in lower and upper case. | Unit, `packages/expect/src/evaluate.test.ts`. It fails on `main`. |
| E142-2 | error path | Each still fails, and the place is named: the same URL with `?uid=<sha256 of other.person@example.com>` (place `uid` only); the same URL as `fetch`, `xhr`, `image`, `ping` and `media`; a bare hex folder; `em=<hex>/`. Each input is first checked to hold the 64 hex characters. A 65-hex run gives the same result as on `main`. | The same file. |
| E142-3 | regression | The two existing file-name tests pass unchanged. The old form `test-app-425/` passes. | The same file. |
| E142-4 | behaviour | The fixture's third-party host answers every path with a 1x1 GIF (`fixtures/site/src/index.ts`), so the E142-1 script path gets a local JavaScript response. `/shared-hashes` loads that script from the third-party host, and `shared-hashes` still finds none; the positive run asserts that the script request occurred. `shared-hashes-leak-folder` adds `?leak=folder`, which sends the `uid` hash in a request's query. The adverse run requires exactly one finding, the query one, at `uid`, and its evidence holds the script request. | `pnpm e2e` on `e2e/stable-ids.e2e.test.ts`. |
| E142-5 | regression | Stable classification control. The 64-hex value that is the script's folder hash, also sent as `uid` in two separate `fetch` requests on the same page, gives both `uid` findings. The folder blank does not change the input that `findStableHashes` reads. | Unit, `packages/expect/src/evaluate.test.ts`. It fails if the folder blank reaches `stable`, since both findings would then be lost. |
| E142-6 | regression | Path replacement control, deletion-sensitive. The fixture is a script request to `/extensions/<uuid>/<64 hex>/..<64 hex>/assets/loader.js`. The first hex folder is a bare digest and must give its finding at the URL place. The second folder's name is `.` plus the `.` separator, so the rule matches its 64 characters. An in-place replacement leaves a segment `..xxx`, which is not a parent segment, so the path keeps the bare digest's segment and `assets/loader.js`, and the bare digest's finding survives. A deletion would leave a literal `..` segment, which the path assignment in `scannedUrl` resolves, popping the bare digest's segment and its finding. The literal `..` cannot be in the input, since the URL parser resolves it before the rewrite runs. | Unit, `packages/expect/src/evaluate.test.ts`, through `findForeignData`. It expects exactly one finding, the bare digest at the URL place. It fails if the replacement deletes the hash, since the bare digest's finding is then lost. |
| E142-7 | regression | Adjacent folder control. A bare `/<64 hex>/` folder right after the matched folder, with no `..`, still gives its finding at the URL place. The rule does not match across a segment boundary. | Unit, `packages/expect/src/evaluate.test.ts`. It fails if the folder rule matches a digest whose name is in the previous segment. |

Acceptance: E142-1 and E142-4 pass and fail on `main`; E142-2, E142-3 and E142-5 to E142-7 pass.

### Release

**R142 Prepare 0.14.2.** Round cap 2. Written with this plan. It starts after E141 and E142 are merged, or, on the fallback below, after E141 is merged and the maintainer's word moves E142 to 0.14.3. The version bump releases `main` as it stands. Gated: the maintainer merges it, and the merge publishes 0.14.2. Touches, as `docs/release.md` lists them:

- written by `scripts/bump-version.sh 0.14.2`: `package.json`, the README Status line, the current-release sentence in `docs/cli.md`, and line 3 of `docs/design.md`;
- written by hand: the `## 0.14.2` section of `CHANGELOG.md`, the README "In 0.14.2" line, the design §15 milestone line (§15.14), and the design revision line (revision 58, with §13 gaining E141, and E142 and its gap when E142 merges);
- `scripts/changelog-markers.test.ts`: a `describe('0.14.2')` block;
- the tldts pins in `package.json`, `packages/recorder/package.json` and `packages/expect/package.json`, and `pnpm-lock.yaml`, only when a newer version is at least two weeks old;
- `pnpm-workspace.yaml`: the `node-forge@1.4.5` entry of `minimumReleaseAgeExclude` and its comment, dropped when prep runs on or after 2026-12-28;
- `site/demo/` only if `pnpm docs:test` shows a change.

Closes nothing.

- The CHANGELOG section has an opening paragraph, Fixes, Field test of 0.14.1, Upgrading from 0.14.1 and Known in 0.14.2.
- **Fixes:** #1853 (E141), and E142's issue (#1872) when E142 merges.
- **Field test of 0.14.1:** the results and the not-tested list of the field test, in fixture terms. The not-tested list adds "A plain GTM setup": all three stores run on one shop platform, and `docs/goals.md` asks for one each release.
- **Advisories, as a follow-up to 0.14.1:** the released 0.14.1 section stays as published. This section names the 16 `node-forge` advisories fixed in 1.4.5, links the forge repository's advisory page (https://github.com/digitalbazaar/forge/security/advisories), and says that `npm audit` listed none against 1.4.4 on 2026-12-21, and that the field test found none in GitHub's global advisory database. The IDs: GHSA-v534-89xw-5wvm, GHSA-g43v-85q5-vxpx, GHSA-hvfg-x766-5wj9, GHSA-6pgf-8pq2-6hv6, GHSA-fmgx-xj44-xhxr, GHSA-c8g7-6j84-27x3, GHSA-ch2x-r546-f75q, GHSA-2j99-9xr9-8qvj, GHSA-c2f4-jhh5-6jxf, GHSA-7748-3pxh-4r6r, GHSA-mvv2-m5qf-cfcc, GHSA-x728-49rf-gm68, GHSA-fx9c-v7fv-x2gr, GHSA-3749-gxg9-4qm7, GHSA-m29p-c7xq-xwj3, GHSA-4f2g-8g52-xpr2.
- **Upgrading from 0.14.1:** no configuration change.
- **Known in 0.14.2:** the folder-name gap of E142 (a `u-<hex>/` folder in a script load passes), and E141's plain-value limit (a percent-encoded config URL and a config URL inside longer text are still counted).
- **Fallback, if E142 moves to 0.14.3:** R142 still releases 0.14.2 with E141 alone. Fixes names only #1853; Known omits the E142 gap; the E142 notes and the E142 line of the design text are not written. R142-1 to R142-5 stand.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R142-1 | behaviour | The four files `docs/release.md` names carry 0.14.2 (`package.json`, the README Status line, the current-release sentence in `docs/cli.md`, and line 3 of `docs/design.md`), checked by reading them, and the release tests pass. | By hand, reading each file; then `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts`. |
| R142-2 | behaviour | The `## 0.14.2` section has the four parts in order. Fixes names #1853 and, when E142 merges, E142's issue. The Field test part has the plain GTM setup line. The 16 advisory IDs appear in that section, labelled as a follow-up to 0.14.1, and nowhere in the released 0.14.1 section. | The new `describe('0.14.2')` block in `scripts/changelog-markers.test.ts`. |
| R142-3 | behaviour | An install of the packed release in an empty folder gives an `npm audit` with no `node-forge` finding, and the `npm ls` output of `node-forge` and `tldts` is kept with it. | By hand, with the network: `pnpm build`, `pnpm pack` as CI does, then `npm i <tarball>` and `npm audit --json` in a temporary folder. |
| R142-4 | behaviour | The docs checks pass. | `pnpm docs:test`. |
| R142-5 | behaviour | `tldts` in the root, `packages/recorder` and `packages/expect` package files pins the newest version that is at least two weeks old during release prep. | By hand: `npm view tldts time --json` compared with the three files. |

Acceptance: R142-1 to R142-5 pass.

## After the PRs

After CI publishes, run `node scripts/check-npm-dist-tag.ts 0.14.2` and the install check in `AGENTS.md`. A later field test checks that no accept run on a store whose telemetry lists loaded scripts fails on `payload.listener_registrations[]`, and covers one plain GTM setup. In a release that contains E142, it also checks that no script load's folder hash is flagged. On the fallback, that last check is not made, because E142 is not in the release.

## Flagged concerns

- **#1853.** PR #1862's merge closed #1853 (state completed) at `fb3662b`, so no follow-up is open for it.
- **(E141) No vendor doc names `hme`.** The value is the same on every load and for every visitor, and it never matches the run identity. That is the evidence that it is a build hash. A hash of personal data put under `hme` on that exact URL would be missed.
- **(E141) A config URL inside longer text is still counted.** A site's own error telemetry with a stack trace that names the URL can still fail at random. Widen the rule only when a real site shows it.
- **(E142) A hashed ID under a short prefix in a folder passes.** A `u-<hex>/` folder in a script load is not flagged after E142, as the card's sketch showed. It is flagged on 0.14.1. The file-name rule has the same shape of gap. This is the cost of the chosen scope, and the notes name it.
- **(E142) Bodies are not covered.** A store's own telemetry that copies a loaded script URL into its body still fails, as in #1853. The field test showed only the script load, so E142 does not widen the rule to bodies.
- **(R142) Advisory sources.** The IDs come from the forge repository's advisory page, as the field test found. The field tester's report says GitHub's global advisory database lists none against 1.4.4. The global advisory route returned 404 from the sign-in used for this plan, so that line is not re-verified here. The plan author's `npm audit` of a scratch 1.4.4 install reported 0 vulnerabilities on 2026-12-21. That is a separate source, and the one the notes cite with it.

## Out of scope

| Item | Why it waits |
| --- | --- |
| A folder hash in a request that sends data | Not a library load; E142 keeps it flagged. |
| A config URL inside longer text | No real site has shown it. |
| A platform-only rule for E142 | The captain chose the scope that works on any host. |
| #1853 | E141, built in PR #1862. |
| #1854 | New interface, for the next minor. |
| #938, #939, #1760, #1442, #362, #1499 | See Triage. |
