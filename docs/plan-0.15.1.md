# Plan for 0.15.1

> **Status, 2026-12-27:** 0.15.0 is released, tag `v0.15.0` at `4e19037`, which holds the release prep of `3e27bf6`. Both fixes of the rc.1 field test shipped in it: the hit wait ends after its grace window (#1890, closed) and an international phone number classes as `phone` (#1891, closed), through `0.15.0-rc.2`, as Decision 1 records. This plan takes the rest of the rc.1 field test. It is the current plan. This plan file and the pointer in `AGENTS.md` ship in the plan PR, which the maintainer merges.

0.15.1 is a patch release after 0.15.0. It takes three entries, each one PR: the wording fixes of the rc.1 field test (D151), the build-hash rule gaps that the 0.14.2 field test found (E151, copied whole below), and the release prep (R151). It adds no command, option, check, output shape or record field. The release is cut as `0.15.1` under `latest`, with no release candidate, like 0.14.2.

## Goals this release serves

From `docs/goals.md`. Each entry was checked against it before this plan was written.

- **Express expected behaviour as data, and report pass or fail with evidence.** E151 narrows which values a `possibleRealData` finding reports. Its decode-once rule (Decision 19 of `docs/plan-0.15.0.md`) reads a config URL encoded once as the URL it is, and nothing else.
- **Make it easy to change a GTM config reliably.** D151 makes the docs and the save warning say how a `[*]` path reads, what `evaluate` is not, and how a hit wait keeps a consent tuple stable. Each is a fact a person changing a config needs.
- **Be safe by default.** E151 narrows the exemption in two ways. In a whole config URL (as written, encoded once in a query or form value, or as a line of a JSON body), only the build hash after `hme=` is skipped; every other parameter and the rest of the scan are unchanged. A prefetch of a hashed-folder script, stylesheet or font is read as that kind of load, so only the file-name and folder rules decide it. Everything else stays flagged, including a value encoded twice, a config URL inside longer text, another hash beside it under another name, and a prefetch of another file type. D151 changes no verdict.
- **Keep the core platform-neutral.** No entry names a platform.
- **Each release tests at least one plain GTM setup besides any platform-specific one.** The plain GTM setup is covered by the plain-GTM journey, `e2e/plain-gtm.e2e.test.ts`, which CI's e2e job runs. The field test's not-tested list (checkout, login, live network mode, Linux and Windows) names what the field test did not cover; it is not coverage.

No entry widens the product or touches a non-goal. Checked against the non-goals of `docs/goals.md`: none of the three entries adds a production monitor, a schema registry, a trigger explanation or a change to GTM containers.

## Triage

Each point of the 0.15.0-rc.1 field test was checked against the tag `v0.15.0` at `4e19037`, the commit this plan names. Issues use fixture terms only.

| Point of the report | Call | Entry | Why |
| --- | --- | --- | --- |
| Hit wait: a consent click after a fast banner loses a hit inside the grace window (#1890) | 0.15.0 via rc.2, shipped | none | H150 is in `v0.15.0`. `waitForHit` ends at the hit's time plus the grace window plus 1 ms. #1890 is closed. |
| 1. An international phone number is never classed `phone` (#1891) | 0.15.0 via rc.2, shipped | none | V150 is in `v0.15.0`. `+` and 8 to 15 digits is `phone`, tested before `numeric`. #1891 is closed. |
| 2. A partly silent server container passes unnoticed | 0.16.0 | plan-first issue | A new warning is a 0.16.0 change. The cause is not proven, so a study comes first. Issue pending, `plan-first`. |
| 3. A `[*]` path in `has`, `types` or `classes` reads only the items that hold the key | 0.15.1 docs, then 0.16.0 | D151, then the 0.16.0 plan | The docs say so in 0.15.1 (D151). Every item must hold the path for `types` and `classes`, from 0.16.0 (Decision 2). Two issues: #1897 (`build-0.15.1`, the docs) and #1898 (`build-0.16.0`, every item must hold). |
| 4. A failed hit wait with `--json` prints nothing on stdout | 0.16.0 | plan-first in the 0.16.0 plan | A new output shape. A patch adds no output shape. Issue #1899, `build-0.16.0`. |
| 5. The save warning for differing tuples gives no hint toward the hit wait | 0.15.1 | D151 | The hint is true now that H150 is in `v0.15.0`. It adds a sentence and no verdict or exit code changes. Issue #1900, `build-0.15.1`. |
| 6. `docs/cli.md` describes an `evaluate` command that does not exist | 0.15.1 | D151 | Wording only. Issue #1901, `build-0.15.1`. |
| Hash-rule gaps: newline-separated JSON, the prefetch of another folder, a config URL encoded once (#1880, #1881, #1882) | 0.15.1 | E151 | Found by the 0.14.2 field test, open before this plan. Copied whole below, as Decisions 18 and 19 of `docs/plan-0.15.0.md` placed it. |

## Decisions

Taken by the captain at the plan review, or by the plan author where the captain left the choice open. The maintainer may change any of them at the plan review.

1. **Field test of 0.15.0-rc.1: placement of the hit wait and the phone class (captain's answer: 0.15.0, through a new 0.15.0-rc.2 with both fixes).** This is the answer that Decision 24 of `docs/plan-0.15.0.md` records. The two fixes shipped in `0.15.0-rc.2` (commit `fb1e3aa` as the candidate prep, with `aff98b1` for the hit wait and `1d429dd` for the phone class) and in `0.15.0` (tag `v0.15.0`). So this plan has no H151 or V151 entry. The other answer was 0.15.1 for both fixes; it was not chosen.
2. **Array paths (captain's answer: yes, from 0.16.0 for `types` and `classes`).** After the D151 docs fix, a `[*]` path in `types` and `classes` must be held by every item of the array, from 0.16.0. `absent` may then be listed to allow gaps, and `has` keeps its meaning. Until that release, only the items holding the key are checked, and D151 says so in the docs. This extends Decision 5 of `docs/plan-0.15.0.md`, where every selected push must hold the path, to every item of an array. It is a 0.16.0 plan item, with its own issue, and no 0.15.1 entry.
3. **Patch rules (0.15.1).** No new command, option, check, output shape, record field or warning. D151 edits the text of one existing save warning and of docs. Its verdicts, exit codes and records do not change. The record stays at schema version 5, and `baselineSchemaVersion` and `configSchemaVersion` stay at 1, as in Decision 2 of `docs/plan-0.14.2.md`.
4. **Findings 2 and 4 are 0.16.0 work, and each gets an issue, not an entry.** Finding 2 needs a study of what the container does on a partly silent run before any warning is written. Finding 4 is an output shape. Both wait for the 0.16.0 plan, which the first mate files after this release.
5. **E151 (copied whole).** E151 keeps Decisions 18 and 19 as they were. Its text is copied below verbatim, so its inner references keep the numbers of `docs/plan-0.15.0.md`: its three gaps are the issues #1880, #1881 and #1882, its test IDs read `E150-1` to `E150-4` as in that plan, and its code line numbers are those of `2cb4f4e`, rechecked at the v0.15.0 tag in the Code facts below.
6. **Build shape.** Separate pieces, one reviewed PR each, as `AGENTS.md` requires for each plan entry. D151 and E151 are independent. R151 follows both. The plan PR and the release PR are the maintainer's merges.
7. **Release.** `0.15.1` under `latest`, with no release candidate, as 0.14.2 was.
8. **Closing keywords.** This plan PR has no closing keyword. Once the issues are filed, D151 closes #1897, #1900 and #1901, and E151 closes #1880 and #1881, plus #1882 only if its decode-once part ships. Each closing keyword sits on its own line. The 0.16.0 issues (#1898, #1899 and the partly silent container's issue) stay open, and R151 closes nothing.
9. **Issues, pending.** Six issues are to be filed in fixture terms, each labelled `field-feedback` plus one build label or `plan-first`: `plan-first` for the partly silent container; `build-0.15.1` for the `[*]` docs, the tuple-warning hint and the `evaluate` docs; `build-0.16.0` for the JSON result of a failed run and for `[*]` paths in `types` and `classes` that every item must hold. Five are filed: #1897 (`[*]` docs), #1898 (every item, 0.16.0), #1899 (JSON result, 0.16.0), #1900 (tuple-warning hint) and #1901 (`evaluate` docs). The partly silent container issue is not yet filed. Its number goes into the Triage table when it is.

## Order

```mermaid
flowchart LR
  P["Plan PR: this file and AGENTS.md"] --> D["D151: wording fixes"]
  P --> E["E151: hash-rule gaps"]
  D --> R["R151: release prep 0.15.1"]
  E --> R
```

D151 and E151 start when the plan PR merges, and each builds from `docs/plan-0.15.1.md` on `main`. R151 starts after both merge. The hit-wait fix that D151's hint needs has merged in 0.15.0, so no D151 start waits on another entry.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.14.2.md` still hold. In addition:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool or its text. Fixture terms only: `shop.example`, `GTM-PWTEST1`, `G-PWTEST0001`, `AW-000000001`, `100000000000001`.
- **Each PR adds a regression test that fails without the change,** and its body says which line was reverted to see it fail. D151's wording test and E151's tests are named below.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test whose expected result the entry alters.
- **The PR body ends with `CHANGELOG: <one line>`,** except R151, whose notes are its own section.
- **Before asking to merge,** the builder and the reviewer run `node scripts/gated-paths.ts origin/main`.

## Code facts

Checked at the tag `v0.15.0`, commit `4e19037`, which holds the release prep `3e27bf6` as its parent. Paths are repository paths.

- **Hit wait.** `waitForHit` in `packages/recorder/src/steps.ts` (line 438) takes the first matching hit, then waits until `match.hit.t + recorder.graceWindowMs + 1`. The fix is in the tag, so D151's hint is true.
- **Phone class.** `packages/expect/src/value-class.ts` (line 18) tests `^\+\d{8,15}$` before the numeric pattern (line 19). The fix is in the tag.
- **Save warning.** `packages/cli/src/baseline.ts` (line 82) builds the warning `Warning: the records differ in the consent tuples of <key>. The baseline holds those of the first record that has the key.` Its test is `packages/cli/src/baseline.test.ts` (line 947), which checks the start of the text. D151 adds the hint sentence to this text and to the docs.
- **The `has` paragraph.** `docs/cli.md` line 331 describes `has`, the `[*]` path and the `types` kind of an object or array. It does not say how a `[*]` path reads an item without the key. D151 adds the one sentence that a `[*]` path in `has`, `types` and `classes` reads only the items that hold the key.
- **The `--with` row.** `docs/cli.md` line 386 is the `--with` row of `baseline save`. It names the warning. D151 adds the hint sentence there.
- **The `evaluate` wording.** `docs/cli.md` line 832 says that the hosts are counted "at the time of `run` or `evaluate`", and that "If the hosts changed since the run, `evaluate` counts against the new list." There is no `evaluate` command, so D151 drops both references. Line 850 says "`evaluate` reads such a record" and gives a 0.14.2 record the warning. D151 drops that sentence too.
- **Release files.** `scripts/bump-version.sh` exists at the tag. `docs/release.md` names the files that a release prep changes, and its Public Suffix List step is at line 74. `CHANGELOG.md` has the `## 0.15.0` section at line 3 and `## 0.15.0-rc.2` at line 51. `scripts/changelog-markers.test.ts` holds a `describe` block per release, the final-release block is `describe('0.15.0')` at line 164 at the tag, the example R151's `describe('0.15.1')` block follows. The `0.15.0-rc.2` block at line 216 is a candidate block, not the final release.
- **E151 functions at the tag.** `scannedUrls` is at `packages/expect/src/evaluate.ts` line 1732, `blankedConfigJson` at line 2120, `blankedConfigPairs` at line 2137, `withoutMetaConfigHash` at line 2153 and `findForeignData` at line 2201. The copied E151 text cites the lines of `2cb4f4e` (1606, 2011 and 2027), which are these functions at the tag. The fixture's `shared-hashes` page and its `e2e/scenarios/shared-hashes*.yml` scenarios exist at the tag.

## D151 Three wording fixes for the rc.1 field test

**D151 Wording fixes (findings 3, 5 and 6).** Round cap 2. Starts when this plan PR merges. Touches: in `docs/cli.md`, the `has` paragraph at line 331, the `--with` row at line 386, and the `serverContainerRejected` and `serverContainerSilent` paragraphs at lines 832, 846 and 850; in `docs/guide/reading-results.md`, the array example of the classes paragraph at line 115; in `packages/cli/src/baseline.ts` the warning at line 82, one sentence added; in `packages/cli/src/baseline.test.ts` one assertion beside the one at line 947. Closes the three issues of its findings (their numbers are in the Triage table, one keyword each on its own line).

- **(1) `[*]` paths.** The `has` paragraph of `docs/cli.md` and the array example of `docs/guide/reading-results.md` say that a `[*]` path in `has`, `types` and `classes` reads only the items that hold the key, so an item without the key is skipped. They also say that a `types` or `classes` rule still fails when an entire selected push lacks the path, since no item then holds it. No rule behaviour changes.
- **(2) `evaluate`.** The `serverContainerRejected` and `serverContainerSilent` paragraphs (lines 832, 846 and 850) say that the hosts are counted against the `serverHosts` of the scenario and config at the time of the `run` or `suite` record. They drop every reference to an `evaluate` command, and the sentence that gives a 0.14.2 record the warning.
- **(3) The hit-wait hint.** When the differing tuples come from a hit that races a consent step, the save warning adds one sentence: a `wait: { hit }` step before the consent step keeps the tuple stable. The `--with` row names the same sentence. The sentence is true only because H150 is in `v0.15.0`.

Acceptance: a unit test in `baseline.test.ts` asserts that the warning names the hit wait, and it fails on the tag `v0.15.0`, where the text has no such sentence. The docs changes are read against the three points above. No verdict, exit code or record field changes.

## E151 Hash-rule gaps (copied whole)

The entry below is copied whole from the section "0.15.1 items" of `docs/plan-0.15.0.md`, with no edit. Its numbering and references are those of that plan.

Planned after 0.15.0 ships, as 0.14.2's plan was. The 0.15.1 plan is written then. Its entry is listed here now, so its issues and spec are settled.

E151 is the card's E150, placed in 0.15.1 (Decision 18). It needs nothing from 0.15.0, and it is numbered E151 there. Its three gaps have one issue each: #1880 (newline-separated JSON), #1881 (the prefetch) and #1882 (the encoded config URL). The encoded-once bullet applies, since the answer is yes (Decision 19). Its spec is copied whole from the field-test triage. The wave-2 wait in its first line does not apply to 0.15.1.

**E150 Close three gaps in the 0.14.2 build-hash rules (new issue, from the 0.14.2 field test).** Round cap 2. In 0.15.0 it waits for X150, which edits the same `possibleRealData` paragraph of `docs/cli.md`. In 0.15.1 it is numbered E151 and needs nothing.

**Touches:** in `packages/expect/src/evaluate.ts` `blankedConfigPairs` (line 2011, one decode only), `withoutMetaConfigHash` (line 2027) and `scannedUrls` (line 1606); tests in `evaluate.test.ts` beside the E141 and E142 blocks; in `fixtures/site/public/shared-hashes.html` a `?prefetch=folder` variant with a `<link rel="prefetch">` of a hashed-folder script on the third-party host; the `/shared-hashes` paragraph of `fixtures/site/README.md`; one focused test in `e2e/stable-ids.e2e.test.ts`; the `possibleRealData` paragraph of `docs/cli.md`.

- **Encoded once**, only if the third question is answered yes. A query value or one-line form value that is not a config URL as written is decoded once. If the decoded text is a whole config URL, the 64 hex characters after `hme%3D` or `hme=` in the raw value become 64 `x`. The hex is never percent-encoded, so the text keeps its length.

- **Newline-separated JSON.** A body of two or more lines, each of which parses as JSON, is blanked line by line with `blankedConfigJson`. Otherwise the body takes today's path.

- **Prefetch.** An `other` GET request with a `sec-purpose` header that starts with `prefetch`, whose file ends in `.js`, `.mjs`, `.css`, `.woff`, `.woff2`, `.ttf` or `.otf`, is read as a script, stylesheet or font load by the file-name and folder rules only. Everything else reads it as `other`.

- **Still reported:** a value encoded once, if the third question is answered no; a value encoded twice; an encoded config URL inside longer text; another hash beside it under another name; an `other` request without `sec-purpose`; a prefetch of another file type; a newline body with one line that does not parse; the same folder on `fetch`.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| E150-1 | behaviour | `possibleRealData` passes for a two-line JSON body holding the config URL, and an `other` prefetch of the E142 folder-hash URL. With one decode chosen, it also passes for the config URL encoded once by `URLSearchParams` in `?u=` and in a form body. Each input is first checked to hold the 64 hex characters. | Unit, `evaluate.test.ts`. It fails on `main`. |
| E150-2 | error path | Each "still reported" shape above gives its finding and names its place. | The same file. |
| E150-3 | behaviour | `/shared-hashes?prefetch=folder` records one `other` request with `sec-purpose: prefetch`, and `shared-hashes` finds none. This pins what Chromium reports. | `e2e/stable-ids.e2e.test.ts`. It fails on `main`. |
| E150-4 | regression | Every E141 and E142 test passes unchanged. | `pnpm test` and `pnpm e2e` on `stable-ids`. |

Acceptance: E150-1 and E150-3 pass and fail on `main`, and E150-2 and E150-4 pass.

**Plan notes on E151, outside the copy above.**

- **Fallback.** Decision 19 of `docs/plan-0.15.0.md` still holds: if the decode-once part fails two reviews, it drops and the value stays reported. Then E151 ships its other two parts only, #1880 and #1881 close, and #1882 stays open. Its release notes say only what shipped.
- **Also in the E151 PR.** The `possibleRealData` summary of `docs/guide/reading-results.md` (line 108 at the tag) is updated to describe the shipped subset: in a whole config URL only the `hme=` build hash is skipped, and the prefetch is read as a script, stylesheet or font load, as the Goals section states them. It makes no claim of detection beyond that. This is a doc change in the same PR, with no rule change. The design text of E151's rule (`docs/design.md` lines 450 to 452) is written by R151, below.

## R151 Prepare 0.15.1

**R151 Release prep for 0.15.1.** Round cap 2. Written with this plan. It starts after D151 and E151 are merged. The version bump releases `main` as it stands. Gated: the maintainer merges it, and the merge publishes 0.15.1. Touches, as `docs/release.md` lists them:

- written by `scripts/bump-version.sh 0.15.1`: `package.json`, the README Status line, the current-release sentence in `docs/cli.md`, and line 3 of `docs/design.md`;
- written by hand: the `## 0.15.1` section of `CHANGELOG.md`, the README "In 0.15.1" line, and the design milestone line for 0.15.1;
- the design text of E151's rule in `docs/design.md`, lines 450 to 452 at the tag, as the 0.15.1 revision of that section (the gated design file, merged by the maintainer);
- the Public Suffix List step of `docs/release.md` (line 74 at the tag): bump the `tldts` pin in the root `package.json`, `packages/recorder/package.json` and `packages/expect/package.json`, and `pnpm-lock.yaml`, only when a newer version is at least two weeks old, with no code change;
- `scripts/changelog-markers.test.ts`: a `describe('0.15.1')` block;
- `site/demo/` only if `pnpm docs:test` shows a change.

The CHANGELOG section has an opening paragraph, Fixes, Field test of 0.15.0-rc.1, Upgrading from 0.15.0 and Known in 0.15.1.

- **Fixes:** D151's wording fixes (the `[*]` docs, the hit-wait hint in the save warning and the `evaluate` docs), and E151's gaps for the parts that merged. If E151's decode-once part drops (Plan notes on E151), #1882 is not named. Only shipped fixes are named.
- **Field test of 0.15.0-rc.1:** the results of the field test, in fixture terms. The hit wait and the phone class are named as fixed in 0.15.0-rc.2 and 0.15.0. Its not-tested list is not coverage: plain GTM coverage is the plain-GTM journey, `e2e/plain-gtm.e2e.test.ts`, run by the e2e job of `.github/workflows/ci.yml`.
- **Upgrading from 0.15.0:** no configuration change. A 0.15.0 record, a 0.15.0 baseline and a 0.15.0 config read as before, as the 0.15.0 section says for baselines and configs.
- **Known in 0.15.1:** the partly silent container (issue, plan-first), the every-item rule for `types` and `classes` (0.16.0), and the JSON result of a failed hit wait (0.16.0).

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| R151-1 | behaviour | The four files `docs/release.md` names carry 0.15.1, checked by reading them, and the release tests pass. | By hand, reading each file; then `pnpm exec vitest run --project unit scripts/bump-version.test.ts scripts/changelog-markers.test.ts`. |
| R151-2 | behaviour | The `## 0.15.1` section has the four parts in order, and Fixes names each issue of D151 and E151 that merged. | The new `describe('0.15.1')` block in `scripts/changelog-markers.test.ts`. |
| R151-3 | behaviour | The docs checks pass. | `pnpm docs:test`. |

Acceptance: R151-1 to R151-3 pass.

## Out of scope

| Item | Why it waits |
| --- | --- |
| H151 and V151 | Shipped in 0.15.0 through rc.2 (Decision 1). |
| The partly silent container (finding 2) | A study first (S160), then a warning in 0.16.0. Issue, plan-first. |
| The JSON result of a failed hit wait (finding 4) | A new output shape, 0.16.0. Issue, build-0.16.0. |
| Every item holds a `[*]` path for `types` and `classes` (Decision 2) | From 0.16.0. Issue, build-0.16.0. |
| #1868 to #1871 | Open issues for the 0.16.0 plan, not for this release. |
