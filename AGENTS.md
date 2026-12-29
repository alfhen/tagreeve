# Working on Tagreeve

This file is for coding agents and the people who run them. It says how a change gets from an idea to `main`, and the rules every change follows.

The spec is [docs/design.md](docs/design.md). The product goals are [docs/goals.md](docs/goals.md). The current plan is `docs/plan-0.16.0.md`. Each plan PR updates this line. No sort order is used to find the plan. `docs/plan-site.md` is not a release plan. Read all three before you change code.

## Rules for every change

- **No real data.** Never put real personal data, real store data, real container IDs or secrets in the repo, an issue or a PR. Fixtures use fake identities and fake IDs only: GA4 `G-PWTEST0001` and `G-PWTEST0002`, Google Ads `AW-000000001`, Meta pixel `100000000000001`, GTM `GTM-PWTEST1` and `GTM-PWNOVER`.
- **The `gtmAuth` value or the container config**, in any form, never appears in a record, a log line, an error message or test output.
- **Payments and log-ins** are `handoff` steps for a person on any hosted site. Log-ins are never automated on a hosted site. One exception for payments: an opt-in `payment` step may type a payment provider's documented test card on a hosted store. It runs only when all three hold before anything is typed: the CLI flag `--allow-test-payment <host>` names the exact `--site` host, that host is in the user-level allowlist file, and the provider is in test mode. Test mode is either declared by the user for that host in the allowlist file (`{ "host": "<host>", "testMode": "<provider id>" }`), or, without a declaration, shown by the provider's marker inside the element that holds the card frames. Only values from the provider table are typed. Loopback hosts (`localhost`, `127.0.0.1`, `::1`), such as the fixture site, may be automated through payment as before.
- **No hosted service.** Everything runs on the user's machine. The opt-in server container feature runs the user's own container in the user's Docker, and the container downloads its configuration from Google as it always does. Tagreeve never calls the GTM API. The feature is opt-in. Tagreeve never publishes an image that holds Google's files, and the container config is a secret like `gtmAuth`.
- **GTM templates.** Tagreeve ships GTM templates as files. It never installs or publishes them, and they never send event data.
- **CLI only.** Tagreeve is a command-line tool. There is no MCP server and no other agent interface: agents run the CLI and read its `--json` output. Agent-facing improvements go into the CLI. This changes only with the maintainer's say-so (#362).
- **Tests stay local.** E2E tests run only against `fixtures/site` in `stub` mode. The one exception is a `server` mode test whose host is the fixture's own loopback host, with or without the fixture's stand-in server container. No test needs Docker or the network. Never use a real store as an e2e target.
- **Browser.** Use context-level hooks only (`context.route`, `context.on('request')`, `context.addInitScript`, `context.exposeBinding`). Send a normal Chrome user agent, never one containing `HeadlessChrome`. No browser flags in the default launch. `--net-log` (opt-in) adds Chromium's `--log-net-log`, and nothing else uses a CDP session or a flag. `--read-only` (opt-in, stub mode only) launches Chromium with Playwright's own disabled-feature list plus `IsolateSandboxedIframes`; nothing else adds a flag. CDP auto-attach on every target was measured and does not see unload-time requests (design §5.3).
- **Third-party code.** `@duckduckgo/autoconsent` (MPL-2.0) is an unmodified dependency. Never copy or patch its files. Tracker Radar, EasyPrivacy and Disconnect are not sources: never ship them or derive tracker entries from them. Tracker entries link to the vendor's own docs.
- **Releases.** The maintainer's merge of a version bump is the say-so for a release: CI publishes it. No agent runs `npm publish`, pushes a tag, starts the release workflow or reruns a job of it, and none creates a GitHub release. Never force-push `main`.

## Toolchain

- Node 22.18 or newer for the CLI. The docs site and `pnpm typecheck` need Node 22.22 or newer. pnpm 10.34.7 through corepack (`COREPACK_ENABLE_DOWNLOAD_PROMPT=0`).
- Playwright 1.64.1 exactly. `@duckduckgo/autoconsent` 16.51.0 exactly.
- New dependencies get an exact version that is at least two weeks old.
- Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e`. For the docs site (`site/`, built with Astro and Starlight): `pnpm docs:build`, `pnpm docs:test`, and `pnpm docs:preview` to look at it.
- The home page demo and command panels show recorded runs in `site/demo/`. After a change to the CLI output they show, rerun `pnpm build && node --experimental-transform-types scripts/record-site-demo.ts` and commit the result. The replies in `site/demo/*.reply.md` are hand-written. The docs build fails when one cites a number or ID the record lacks.
- Browsers can fail to launch inside an agent's command sandbox. Run browser commands outside it.

## Writing

- Docs, commits and PR text use plain, short sentences.
- Code comments are rare. Write one only for a reason the code can't show: why it is this way, a hidden constraint, or a property a refactor must keep. Design reasoning goes in the PR.
- Diagrams are Mermaid code blocks (` ```mermaid `) in the markdown, with a one-line text summary under each. No images of diagrams.
- Match the style of the code around you.

## Gated paths

`.github/pipeline.json` lists the paths an agent never merges. A PR that touches one is merged by the maintainer. The list holds the goals, the plans, the design doc, this file, the CI and agent settings, the dependency and build config, the release script and the payment allowlists. The file is the list: read it, not this summary.

`docs/goals.md` changes only in its own PR, merged by the maintainer.

## How a change is made

Infinitary runs the change loop for this project. The maintainer approves the work, and agents build, check and review it. The project's Infinitary settings are in `.infinitary/settings.json`, and the gated paths are listed in `.github/pipeline.json`.

Each version has one plan, `docs/plan-<version>.md`, and each plan entry has a **Touches** line and an **Acceptance** line. An agent checks the plan against the goals and non-goals in `docs/goals.md` before anything is built. An agent that finds an entry widening the product or touching a non-goal stops and asks the maintainer. The maintainer approves the plan in its own PR, which is a gated path. Only the maintainer changes product scope.

Each plan entry is one PR on its own branch from `main`. Entries in the same wave can touch the same file when they edit different parts of it, so they can be built in parallel. Entries that edit the same part stay in different waves, and the Touches line names the function or section for a shared file. An agent resolves a conflict with `main` before its PR merges.

An issue with no plan can go through as a quick fix. An agent reads the issue, the code and the goals, and decides build, plan or decline. A fix that is large or high risk needs a plan. A quick fix goes through the same steps as a plan entry.

Every PR goes through the same steps. A second agent, never the builder, runs the review in step 2, so no agent checks its own work.

1. **Build.** One agent builds the plan entry on its branch. It adds the unit tests and the e2e test named in the Acceptance line. For each new test, it breaks the behavior the test covers, sees the test fail, and restores the code. It runs `pnpm lint`, `pnpm typecheck`, `pnpm test` and the e2e tests the entry touches, and keeps fixing until they pass. It updates every doc the change makes wrong or incomplete: `README.md`, `docs/` and the docs site in `site/`. It keeps the branch local until the review passes.
2. **Review.** A second agent, on a model from a different provider than the builder's when one is available, reviews the committed change against the plan entry, `docs/design.md` and `docs/goals.md`. It looks for bugs, spec drift, privacy and security problems, scope creep, broken rules, and tests that pass for the wrong reason. It ranks each finding as blocker, major or minor. Every change gets this review, because `.infinitary/settings.json` sets `rigor` to `reviewed`.
3. **Fix.** If there is a blocker or a major, the builder fixes it on the same branch, adding commits and never force-pushing. If the builder thinks a finding is wrong, it says why, with evidence. Then step 2 runs again on the new head. The loop stops when there are no blockers or majors, or after four rounds, when the maintainer decides. Blockers or majors on the same theme in two rounds also stop the PR for the maintainer.
4. **Open.** Once the review passes, the builder pushes the branch and opens the PR.
5. **Check.** CI's `check`, `e2e` and `package` jobs must pass on the head commit. A fix made for a failing job goes through step 2 again.
6. **Bots.** CodeRabbit gives advice only. It reviews a PR only when asked (`.coderabbit.yaml`). An agent may ask for one review of the final head with `@coderabbitai full review`, and answers each thread: it fixes the point, or says why not. No merge waits for CodeRabbit. A change made to answer a thread goes through step 2 again.
7. **Merge.** Before asking to merge, the builder and the reviewer each run `node scripts/gated-paths.ts origin/main` on the final head. It prints each changed path that matches a gate in `.github/pipeline.json`, and exits 1 when any match. Then:
   - A PR that touches a gated path is merged by the maintainer.
   - Every version bump is merged by the maintainer, because its merge starts the release.
   - Any other PR merges at green, by an agent, when this project lets agents merge. Otherwise the maintainer merges it too.

   Merges are squash merges. The branch is deleted only after GitHub shows the PR as merged.

PR bodies put each `Closes #N` on its own line. GitHub closes only the first issue on a line like `Closes #1, #2`.

## Fixing review-minor issues

Open `review-minor` issues are fixed in batches between plan waves. An agent groups them into batches by the files they touch, so the batches can run in parallel. The maintainer approves each batch in a plan. Each batch is one PR and goes through the same steps as above. A batch that can't fully fix an issue leaves it open with a comment saying what is left. Minor findings never block a PR, and they are not filed as issues.

## Releasing

No agent releases Tagreeve. A release is made on the maintainer's say-so, by merging a version bump.

Releases are git tags with a built `dist/`. CI makes them: after a person merges a version bump to `main`, the `release.yml` workflow builds the release commit with `scripts/release.sh --at <sha> <version>`, pushes the tag, checks it and publishes to npm with trusted publishing. No agent publishes, pushes a tag, starts the release workflow or reruns a job of it. The details and the recovery steps are in `docs/release.md`. A release by hand uses `scripts/release.sh <version>` and is the maintainer's alone. After a release, run the check:

```bash
node scripts/check-npm-dist-tag.ts <version>
```

The check script exits non-zero unless npm serves the version under its dist-tag. Then check the tag installs:

```bash
npm i -g --install-links github:alfhen/tagreeve#v<version>
tagreeve --version
```

Release candidates (`-rc.N`) are field-tested on a real store before the final release. That is a supervised run in `stub` mode, outside the e2e suite, with a person at every payment and log-in handoff. A field test of a test payment is supervised by a person too, on a store the maintainer put in the allowlist.
