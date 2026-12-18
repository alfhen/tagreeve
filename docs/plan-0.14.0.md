# Plan for 0.14.0

0.14.0 is a minor release after 0.13.0. It adds value classes to the `dataLayer` push shapes, #935, so a push whose value changes its form shows in `diff` and in a baseline check without printing a value. It also fixes the e2e test that fails now and then on `main`, so a red `ci` run means a real problem again.

- **Value classes in push shapes (#935).** Each string leaf of a push gets a class from a closed set, such as `numeric`, `currency code`, `empty` or `gid variant`. `diff` and a baseline check report a class change on a key path, for example an item ID that changes from a variant GID to a plain number, or a currency that becomes empty.
- **Fix the card-select refusal e2e test.** The fixture test that rejects a card-field select off loopback and allows it on loopback fails now and then with `Run failed: step "consent-1": banner not shown`. Its cause is found and fixed where it lives, with no retry and no sleep.

The plan was written from `main` at `c00453c88b71d4a2b423db1195eac3ea70c42f48` ("fix: release only after ci passes on the same commit"), after `v0.13.0` and `0.13.1` shipped. The required release change merged after the `v0.13.0` tag, and this plan starts only after that merge. No entry touches a 0.13.0 or 0.13.1 branch, version file, changelog section or release.

Each item is one PR. A PR is done when its acceptance tests pass in CI, a second agent's review reports no blockers or majors, and it is squash-merged. The release is cut as `0.14.0-rc.1` under `next`, field-tested, and then as `0.14.0` under `latest`.

## Goals this release serves

From `docs/goals.md`, the users want trusted signals that tracking and consent still work after each change.

- **Make it easy to change a GTM config reliably.** C140 shows when a push still has the same key paths and types but its values changed form. That is the change a tag reads wrong without any error: an item ID that became a product ID, or an empty currency.
- **Express expected behaviour as data, and report pass or fail with evidence.** The classes are in `--json` next to the types.
- **Be safe by default.** A class is a name from a closed set. It holds no value and no part of one.
- **Keep the core platform-neutral.** Every class but the three GID classes is platform-neutral. The GID classes read a Shopify ID format and the docs mark them as such. The new fixture page is a plain GTM page. The field test covers one plain GTM setup too.
- T140 keeps `ci` trustworthy. A release now waits for a green `ci` run, so a flaky e2e test holds a release back.

Non-goals this release comes close to:

- **Production monitoring.** C140 compares two test runs, or a run and a saved baseline. It adds no monitoring.
- **Output tuned for people first.** A class change is a text line and a `--json` entry. `--json` is the contract.

No entry touches a non-goal.

## Triage

Each claim about the code was checked against `main` at `c00453c88b71d4a2b423db1195eac3ea70c42f48`. The issues use fixture terms only.

| Issue | Call | Entry | Why |
| --- | --- | --- | --- |
| #935 value classes in `dataLayer` shapes | 0.14.0 | C140 | The "next" slice of #922. Its dependencies, the push shapes in baselines and in `diff`, shipped in 0.6.0-rc.2. |
| Card-select consent banner flake (issue to be filed) | 0.14.0 | T140 | The fixture consent step failed before the card-select guard was reached; T140 fixes its cause. |
| #939 compare values of non-identity keys between two local records | not built | none | It needs C140 in use first, and its own decision on what a value change prints: #922 says output shows names and counts only. |
| #938 link a `dataLayer` push to its tag reports and hits | not built | none | A feature of its own size, with a probable-link rule to design. |
| #1760 more Microsoft UET paths | not built | none | Tracker entries link to the vendor's docs, and no Microsoft doc names the paths. The 0.13.0 triage checked this again. |
| #1442 a page can hide the untrapped list | not built | none | A known limit. Revisit only when a real site hides the signal by accident. |
| #362 an MCP server | not built | none | `AGENTS.md`: CLI only. |
| #1499 pipeline ledger | not built | none | Not product work. |
| #1815, #1825, #1826, #1827, #1828 | 0.13.0 | none | In the 0.13.0 plan. This plan does not touch them. |
| #1834 loader field name finding | next plan | none | Filed after this plan; included here so the maintainer can reconsider it. |
| #1835 undecoded payload warning | next plan | none | Filed after this plan; included here so the maintainer can reconsider it. |
| #1836 release prep for 0.13.0-rc.1 | next plan | none | Filed after this plan; release work is complete. |
| #1837 release prep for 0.13.0 | next plan | none | Filed after this plan; release work is complete. |
| #1838 Meta payload identifier fields | next plan | none | Field-test follow-up, already addressed in 0.13.1. |
| #1839 Meta error-report build hash | next plan | none | Field-test follow-up, already addressed in 0.13.1. |
| #1840 Latin-1 encoded payload | next plan | none | Field-test follow-up, already addressed in 0.13.1. |
| #1841 HTML report path for undecoded payload | next plan | none | Field-test follow-up, already addressed in 0.13.1. |
| #1842 dependency audit finding | next plan | none | Filed after this plan; addressed with the 0.13.1 release. |
| #1843 plan for 0.13.1 | next plan | none | Filed after this plan; its work is complete. |
| #1844 HTML report path for undecoded payload | next plan | none | Filed after this plan; addressed in 0.13.1. |
| #1845 Meta error-report build hash | next plan | none | Filed after this plan; addressed in 0.13.1. |
| #1846 Latin-1 encoded payload | next plan | none | Filed after this plan; addressed in 0.13.1. |
| #1847 Meta payload identifier fields | next plan | none | Filed after this plan; addressed in 0.13.1. |
| #1848 release prep for 0.13.1 | next plan | none | Filed after this plan; release work is complete. |
| #1849 next release notes | next plan | none | Open issue filed after this plan. |
| #1850 release only after ci passes | next plan | none | Filed after this plan; merged. |

Issues filed after this plan, the 0.13.0 field test findings among them, are added to this table by the plan PR with the call "next plan". A finding the maintainer wants in 0.14.0 gets an entry at the plan PR review.

### Code facts

Checked against `main` at `c00453c88b71d4a2b423db1195eac3ea70c42f48`.

- **Push shapes.** `walk` in `packages/expect/src/push-shape.ts` records the types of each key path with `typeOf`, under a 200-path and depth-8 cap. `PushPath` is `{ path, types }`. `pushShapes` gives the `--json` push shapes of `run` (called from `packages/cli/src/summary.ts`). `pushGroups` in `packages/expect/src/diff.ts` merges them per consent epoch, event, push kind and frame kind for `diff` and baselines. `pushShapeOf` gives one push's shape. `gtm.*` pushes give no paths, and a consent command keeps only its signal names.
- **Push diff.** `diffPushes` in `packages/expect/src/diff.ts` puts a key path whose types differ in `typeChanges` and sets `changed`. Moves (`pathsMoved`) match on the same types. `describePushDiff` in `packages/cli/src/diff.ts` prints `type change <path>: <a> -> <b> in <event> <where>`, and the marks table there names the `dataLayer type change ` prefix. `diff` returns 0 once both files read, whatever changed.
- **Baselines.** The optional `dataLayer` section holds `PushGroup[]`. `validPushGroup` in `packages/cli/src/baseline.ts` checks each path's `path` and `types`. Push changes are `dataLayer ...` warnings, never drift, and do not change the exit code. A baseline saved by 0.6.0-rc.2 has no push kinds: it compares with the kinds merged and warns once. `baselineSchemaVersion` is 1.
- **Text summary.** A `dataLayer missing path` and a `dataLayer type change` line stay one by one. Only `new path` and `moved path` lines fold into one line.
- **Value detectors.** `valueKinds` in `packages/core/src/identity.ts` finds email, phone and hash forms. `isValueSegment` in `packages/decoders/src/fields.ts` finds value-like segments.
- **Rules.** A `dataLayer` rule reads `has`, `types`, `kind` and `frame`. It has no class.
- **The fixture.** `fixtures/site/public/datalayer-build.html` has builds `a` and `b` that change a type. Its route is `/datalayer-build` in the `pages` map of `fixtures/site/src/index.ts`.
- **The flaky test.** It runs `e2e/scenarios/select-card.yml` (`consent: reject`, then a `select` of a card expiry field) against the fixture's non-loopback host, and expects exit 2 with `HANDOFF_REQUIRED` from `packages/recorder/src/guard.ts`. The guard refuses when the `select` step runs, so the consent step runs first. In the failed run the consent step failed with `banner not shown`, and the run never reached the `select`.

## Decisions

Taken by the plan author. The maintainer may change any of them at the plan review.

1. **Scope.** #935 and the e2e flake. No other issue is built. See Triage.
2. **Version.** 0.14.0, a minor release, because `--json` gains fields. `0.14.0-rc.1` under `next` first, because classes are judged on pushes that only a real store sends. `0.14.0` follows after the field test.
3. **Schema.** The record stays at schema version 5, `suiteSchemaVersion` at 3, `baselineSchemaVersion` and `configSchemaVersion` at 1 (verified on current main). New within them: `classes` on a push shape path and on a baseline path, and `classChanges` in the push diff. No new command, option, check, flag kind, note value or record field.
4. **C140, the class set.** A closed set, in this order. A string gets the first class it fits: `empty` (`""`), `gid variant` (`gid://shopify/ProductVariant/<digits>`), `gid product` (`gid://shopify/Product/<digits>`), `gid other` (any other `gid://<name>/<Name>/<id>`), `uuid`, `hash` (the hash form of `valueKinds`), `email`, `url` (`http://` or `https://`), `date` (ISO 8601 date, with or without a time), `currency code` (exactly three letters `A` to `Z`), `numeric` (digits, with an optional sign and one decimal point), `phone` (the phone form of `valueKinds`), `text` (any other string). `numeric` comes before `phone`, so a digits-only ID reads `numeric`.
5. **C140, which leaves.** Only string leaves get a class. Numbers, booleans, `null`, objects and arrays keep their type and get none: a price of `10` in one run and `12.5` in the next would otherwise read as a change on a healthy site. A path's `classes` is the sorted set over every push in the group, and it is left out when it would be empty. The 200-path and depth-8 caps apply as for types.
6. **C140, the diff.** A path whose types are the same on both sides and whose classes differ is one entry of `classChanges`, `{ ...PushRef, path, a, b }`, and sets `changed`. A path whose types differ is a type change only. `describePushDiff` prints `class change <path>: <a> -> <b> in <event> <where>`, with the classes joined by `|`. A baseline check prints it as `dataLayer class change ...`, one by one in the text summary like a type change, and never as drift. Moves match on types only, as on `main`.
7. **C140, old baselines.** A baseline path without `classes` loads. When no group of the baseline has `classes`, the check compares without them and warns once: `dataLayer value classes not compared: the baseline was saved before 0.14.0. Save it again to compare them.` A class outside the set makes the section invalid, so `run` exits 2 with the existing message.
8. **C140, no rules.** A `dataLayer` rule gets no `classes` key in this release.
9. **C140, privacy.** A class is one of the names in Decision 4. No class holds a value, a length, a prefix or a hash of one. The GID class reads only the resource name, from a closed list.
10. **T140, the owner.** The cause is fixed where it lives: the app, the test, the fixture or the runner. No retry, no sleep and no longer timeout. If the owner is a gated path, the maintainer merges the PR.
11. **CHANGELOG and design.** No entry edits `CHANGELOG.md` or `docs/design.md`. Each PR body ends with `CHANGELOG: <one line>`. R140 writes the section and the design lines.
12. **Closing keywords.** C140 closes #935. T140 closes the fixture-only card-select flake issue filed by this plan; its number is added when filed. The plan PR has no closing keyword.
13. **Release.** This plan PR points the current-plan line of `AGENTS.md` here, after the release change merged following the `v0.13.0` tag.

## Order and waves

```mermaid
flowchart LR
  P["Plan PR"] --> W1["Wave 1: C140, T140"]
  W1 --> R["R140: release prep for 0.14.0-rc.1"]
  R --> FT["Field test"]
  FT --> RF["R140F: release prep for 0.14.0"]
```

One wave, then the release candidate, its field test and the final release.

- **Wave 1 holds C140 and T140.** C140 changes `push-shape.ts`, `diff.ts` in `packages/expect/src`, `diff.ts` and `baseline.ts` in `packages/cli/src`, and adds a fixture page and an e2e file. T140 changes `e2e/locators-select.e2e.test.ts` and the owner of its cause. They share no file part. If T140's cause is in a C140 file, T140 waits for C140.

## Rules for every PR

The rules in `AGENTS.md` and `docs/plan-0.13.1.md` still hold: CLI only; no hosted service and no GTM API; fake IDs and identities only (`G-PWTEST0001`, `AW-000000001`, `100000000000001`, `GTM-PWTEST1`, `GTM-PWNOVER`); no cookie value, identity value, client ID, click ID, `gtmAuth` or container config in any output; e2e only against `fixtures/site` in `stub` mode, or in `server` mode on the fixture's own loopback host with its stand-in container; context-level hooks only, with no CDP session and no new browser flag; third-party code unmodified.

More for 0.14.0:

- **No store data.** No issue, PR, commit, test or doc names a store, its hosts, its container, its consent tool or its text. Tests use fixture terms only, such as `shop.example`.
- **Each PR adds a regression test that fails without the change,** and the PR body says which line was reverted to see it fail.
- **Every negative test checks its input first.**
- **Never edit a file outside the Touches line,** except an existing test or a `site/demo/` record whose expected result the entry alters.
- **An entry that changes what an existing test states says so** in the commit message and the PR body.
- **New e2e tests go in new files.**
- **The PR body ends with `CHANGELOG: <one line>`.**
- **Before asking to merge,** the builder and the reviewer run `node scripts/gated-paths.ts origin/main`.

## PRs

### Wave 1

**C140 Value classes in push shapes (#935).** Round cap 4. Touches: `walk`, `PushPath`, `PushGroup`, `pushShapeOf` and `pushShapes` in `packages/expect/src/push-shape.ts`, with cases in `push-shape.test.ts`; a new `packages/expect/src/value-class.ts` with `value-class.test.ts`; `PushClassChange`, `PushDiff`, `pushGroups`, the event-map merge of paths and `diffPushes` in `packages/expect/src/diff.ts`, with cases in `diff.test.ts`; one export line in `packages/expect/src/index.ts`; `describePushDiff` and the marks table in `packages/cli/src/diff.ts`, with cases in `diff.test.ts`; `validPushGroup` and the baseline check in `packages/cli/src/baseline.ts`, with cases in `baseline.test.ts`; a new fixture page `fixtures/site/public/datalayer-classes.html`, its route at the end of the `pages` map in `fixtures/site/src/index.ts` and its row at the end of the page list in `fixtures/site/README.md`; `e2e/datalayer-classes.e2e.test.ts` (new), `e2e/scenarios/datalayer-classes-a.yml` and `datalayer-classes-b.yml` (new); the push shape, `diff` and `baseline` parts of `docs/cli.md`, and the "What the page pushed to the dataLayer" section of `docs/guide/reading-results.md`.

Invariants: every path, type, count, move, kind and existing line is as on `main`. No exit code changes. A 0.13.0 record and a 0.13.0 baseline read as before. No value of a push is in any output.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| C140-1 | behaviour | `valueClass` gives each class of Decision 4 for a typed case: `""`, `gid://shopify/ProductVariant/40000000001`, `gid://shopify/Product/1234567890`, `gid://shopify/Collection/1`, a UUID, 64 hex characters, `fake.person@example.test`, `https://shop.example/p`, `2026-12-17` and `2026-12-17T10:00:00Z`, `USD`, `40000000001` and `-10.50`, `+45 20 00 00 00`, and `sku-1`. A case that fits two classes gets the first in the order. | `pnpm exec vitest run --project unit packages/expect/src/value-class.test.ts`. |
| C140-2 | behaviour | `pushShapes` gives `classes` on string paths, sorted, as the set over the group's pushes, and none on number, boolean, `null`, object or array paths. A path with no class has no `classes` key. | `push-shape.test.ts`. It fails on `main`. |
| C140-3 | behaviour | `diffPushes` gives one `classChanges` entry when a path's types match and its classes differ, and sets `changed`. A path whose types differ gives a type change and no class change. | `packages/expect/src/diff.test.ts`. |
| C140-4 | error path | A baseline with no `classes` loads, compares without classes, and warns once with the line of Decision 7. A baseline path with the class `secret` is refused as an invalid `dataLayer` section, and `run` exits 2. | `packages/cli/src/baseline.test.ts`. The class case is first checked to load on `main`. |
| C140-5 | e2e | On `datalayer-classes.html`, build `b` changes `ecommerce.items[*].item_id` from a variant GID to a digits-only string and `ecommerce.currency` from `USD` to `""`. `tagreeve diff` of the two runs prints both `class change` lines. A `run --baseline` of build `b` against a baseline of build `a` gives the two `dataLayer class change` warnings and exits 0. No fixture value is in stdout, stderr, the `--json` or the baseline file. | `pnpm exec vitest run --project e2e e2e/datalayer-classes.e2e.test.ts`. |
| C140-6 | privacy | For every case of C140-1, the `--json` shapes, the diff and the warnings hold none of the input text. | `push-shape.test.ts` and `diff.test.ts`. A build that prints the value fails it. |

**T140 Fix the card-select refusal e2e test.** Round cap 3. Touches: `e2e/locators-select.e2e.test.ts` and the owner of the cause, named in the PR body.

Invariants: the test still proves both halves: a card select is refused off loopback and allowed on loopback.

| ID | Kind | Statement | Check |
| --- | --- | --- | --- |
| T140-1 | cause | The PR body names the cause with evidence. The failure is reproduced first in its ordering, such as the shard's file order or a loaded machine, before the fix. | The PR body. |
| T140-2 | behaviour | The test passes 20 runs in a row with no retry. | `pnpm exec vitest run --project e2e e2e/locators-select.e2e.test.ts`, 20 times. |
| T140-3 | error path | With the guard in `packages/recorder/src/guard.ts` removed, the refusal assertion fails. | The same file, with the guard reverted once. |

## Release

**R140 Release prep for 0.14.0-rc.1.** Round cap 2. Written after C140 and T140 have merged. It runs `scripts/bump-version.sh 0.14.0-rc.1`, which sets `package.json` and the version lines of the README, `docs/cli.md` and `docs/design.md`. It writes the `## 0.14.0-rc.1` section of `CHANGELOG.md` from the PR lines:

- An opening paragraph: `npm i -g tagreeve@next` installs this candidate; a minor release after 0.13.0; value classes in push shapes; no new command, option, check or record field; the record stays at schema version 5 and baselines at `baselineSchemaVersion: 1`; a 0.13.0 record and baseline read as before.
- **Known in 0.14.0-rc.1**: the items under "Known in 0.13.0" that still hold.

It updates the README status and adds an "In 0.14.0-rc.1" block. It writes `docs/design.md`: the push shape lines gain classes, and §15.13 "Differences in 0.14" is new. It adds a `describe('0.14.0-rc.1')` block to `scripts/changelog-markers.test.ts`, as the earlier candidate blocks do. It re-records `site/demo/` if `pnpm docs:test` shows a change. `package.json` is gated, so a person merges it, and CI publishes it under `next` once `ci` is green on that commit.

Touches: `package.json`, `README.md`, the version line of `docs/cli.md`, `docs/design.md`, the `## 0.14.0-rc.1` section of `CHANGELOG.md`, `scripts/changelog-markers.test.ts`, `site/demo/`.

**R140F Release prep for 0.14.0.** Round cap 2. Written after the field test. The same steps for `0.14.0`, with a **Field test of 0.14.0-rc.1** block in fixture terms. A problem the field test finds in C140 or T140 is fixed first, in a new candidate when the fix changes code.

## After the PRs

After CI publishes the candidate, run `node scripts/check-npm-dist-tag.ts 0.14.0-rc.1` and the install check in `AGENTS.md`.

The field test of the candidate is read-only: an agent visits the maintainer's stores as a visitor in `stub` mode, with no log-in and no payment. It checks:

- **C140.** Two runs of an unchanged store give no class change in `diff`. A baseline saved from one run and checked against the next gives no `dataLayer class change` warning. Which classes the store's item IDs, currencies and values get.
- **T140.** Nothing on a store.
- **No regression against 0.13.0.** The same rule results and consent matrix counts.

The field test covers one plain GTM setup besides any shop platform. If none is at hand, the field notes say that the fixture's plain GTM page was the only plain case. Findings are filed as issues in fixture terms.

## Flagged concerns

Upgrade notes (the release notes list these):

- **New `--json` fields.** Push shape paths gain `classes`, and the push diff gains `classChanges`. A script that checks for exact objects sees them.
- **New warnings.** A baseline saved by 0.14.0 warns on a class change. A baseline from before 0.14.0 warns once that classes were not compared. Save it again.
- **`diff` reads differently.** `changed` can be true for two runs whose push values changed form only.

Risks and decisions the maintainer should look at:

- **A class can change on a healthy site.** A coupon that is empty in one run and set in the next is a class change. The field test measures how often this happens. It is a warning only.
- **Digits-only IDs look the same.** A variant ID and a product ID that are both plain numbers have the same class. Only the GID form tells them apart.
- **The GID classes read a Shopify format.** They are marked as such in the docs.

## Out of scope

| Item | Why it waits |
| --- | --- |
| Classes for numbers | A price changes between integer and decimal on a healthy site. |
| A `classes` key in `dataLayer` rules | Classes need a field test first. |
| #938, #939, #1760, #1442, #362 | See Triage. |
