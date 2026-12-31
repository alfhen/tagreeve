# Releasing

Releases are git tags. Each tag points at a commit that carries a built `dist/`. That commit is reachable only from its tag and is never merged to main. CI builds, tags and publishes it. A person only merges the release-prep PR.

## How a release runs

1. Prepare the release in a PR. Run `scripts/bump-version.sh <version>`. It sets `version` in `package.json` and rewrites the README Status line, the current-release sentence in `docs/cli.md` and the version in line 3 of `docs/design.md`. It refuses a version that is not higher than the current one. It prints each file it changed. It does not write prose: write the `CHANGELOG.md` section, the README "In <version>" line and the design section 15 milestone line by hand. Merge the PR to main. The merge is the release decision. `package.json` is a gated path, so a person merges it.
2. The `ci` workflow runs on the push to main. When that run completes, it starts the `release` workflow (`.github/workflows/release.yml`) on the `workflow_run` event. That is its only trigger: no push trigger, no manual start and no dry-run path. The run for a red or cancelled `ci` run, or for a `ci` run of a pull request, skips `plan` and every job after it, so no tag is made. Runs queue one at a time.
   `plan` also runs only when the `ci` run's commit is still the tip of main. npm provenance names the commit the `release` run started on, which is the tip of main when `ci` finished, so a `ci` run for an older commit is skipped and the provenance always names the commit that npm serves. When main moved during the `ci` run of a bump, that run releases nothing, and the next green `ci` run on main releases the version, built on that newer commit.
3. `plan` checks out the commit that `ci` ran on (its `head_sha`) and compares `package.json` there with the same file at its parent commit. `scripts/release-plan.ts` prints one line: `release <version> <dist-tag>`, or a `skip:` line. It skips when the version did not change and is on npm, when the version is already on npm, and when the tag `v<version>` is already on the remote. When the version is not on npm and has no tag, it plans the release even if this commit did not change it. That is how a bump released after a red `ci` run goes out once `ci` is green on that commit or a later one. It stops the run on a version that is not `X.Y.Z` or `X.Y.Z-rc.N`, on a version lower than before, and on a failed `npm view`.
4. `tag` runs `scripts/release.sh --at <sha> <version>` as the `github-actions[bot]` identity and pushes the annotated tag `v<version>`. `--at` builds the commit that `ci` passed on even when main has moved on, if that commit is on `origin/main`. It also handles a rerun: when the tag is already on the remote and is built on that commit, it exits 0 and changes nothing.
5. `check` calls the `release-tag` workflow at the tag. It checks the tag against `package.json`, checks that the tag points at the tested commit, packs the tarball, installs it, runs `tagreeve --version` and a fixture scenario, and runs `npm publish --dry-run`.
6. `publish` runs only after `check` passed, in the GitHub environment `npm`. It installs npm 11.21.2, checks that npm is 11.21 or newer, and runs `scripts/release-plan.ts --guard`. The guard refuses to move a dist-tag backward, and prints `published` when the version is already on npm, which skips the publish. Otherwise it runs `npm publish --tag next` for a release candidate (`-rc.N`) or `npm publish --tag latest` for a final release. There is no token. npm trusts the workflow through OIDC and adds provenance.
7. `verify` runs `node scripts/check-npm-dist-tag.ts <version>` up to 20 times, 30 seconds apart, so it waits about 10 minutes, because npm's view lags. It turns the run red unless npm serves the version under its dist-tag.

Then check the result yourself:

```bash
npm view tagreeve@<version> version
npm view tagreeve dist-tags --json
```

Install with `npm i -g tagreeve@next` (release candidate) or `npm i -g tagreeve` (final), and check the tag installs:

```bash
npm i -g --install-links github:alfhen/tagreeve#v<version>
tagreeve --version
```

## Settings

These are the maintainer's. No pull request changes them.

- npmjs.com, package `tagreeve`, trusted publisher: GitHub Actions, repository `alfhen/tagreeve`, workflow `release.yml`, environment `npm`. The publisher must allow `npm publish` and dist-tag changes.
- GitHub, environment `npm`: deployment branches limited to `main`. `publish` runs in a `workflow_run` run on the default branch `main`, so `main` alone is enough.
- After the first CI publish works, turn on "disallow tokens" on npmjs.com.

npm 11.21 or newer is needed for trusted publishing with dist-tag changes. The workflow installs one pinned npm because the npm in Node 24 is older.

The first real publish is the first test of this setup, because `--dry-run` exchanges no token. If it fails, the tag is already pushed. Fix the setting and rerun the failed `publish` job.

## When a job fails

The `release` workflow runs the `release.yml` that is on main when `ci` finishes. A bug in `release.yml` is fixed by a PR to main, and it is picked up by the next green `ci` run, with no new bump, as long as no tag exists yet. A rerun of a release run uses the workflow file of its original run, so a rerun does not pick up the fix. Once a tag exists, a new version bump or the release by hand is needed.

- `ci` red on the bump commit: no release run did any work and no tag exists. Fix the cause. If the failure is a flaky test, the maintainer reruns the failed `ci` jobs on main. A rerun of `ci` on main starts the `release` workflow, so no agent does it. When the rerun is green and that commit is still the tip of main, the `release` workflow starts by itself on that commit. If main has moved, the rerun releases nothing, and the next green `ci` run on main does. If the fix is a new commit on main, the green `ci` run of that commit starts the release of the version that is still not on npm, built on that newer commit, so no new bump is needed. That release carries every commit up to the newer one. A `ci` run of a pull request or a fork never releases.
- `ci` rerun after a release: the `release` workflow starts again. `plan` skips because the version is on npm or the tag exists.
- `plan` red: read the message. A bad or lower version needs a new bump. A failed `npm view` is npm or the network, so rerun the run. `plan` now runs on every green `ci` run on main. A red `plan` on a commit whose version is already on npm needs no rerun.
- `tag` red: rerun it. It is safe to rerun. It works after main has moved, because of `--at`, and it passes without changes when the tag is already on the remote.
- `check` red: the tag exists, so a new bump is needed for a real defect. A flaky step is fixed by a rerun.
- `publish` red or cancelled: npm may have accepted the version. Run `npm view tagreeve@<version> version` and `npm view tagreeve dist-tags --json` first. Then rerun `publish`. Its guard skips the publish when the version is there, and lets `verify` run. A wrong dist-tag is set by the maintainer by hand. Nothing else republishes. A guard that exits 2 means the dist-tag holds a higher version, so skip this version.
- `verify` red after a good publish: rerun `verify`, not `publish`.
- A cancelled release run: GitHub keeps one pending run, so a later `ci` completion can cancel a pending release. Rerun the cancelled run. The next green `ci` run on main also does it, because `plan` plans a release for a version that is not on npm yet.

## Release by hand

Only the maintainer does this, when CI is down.

1. Check out main at the merge commit, with a clean tree. If CI already pushed the tag `v<version>`, run `git fetch origin tag v<version>`, check out the tag, check that it is built on the merge commit (`git rev-parse v<version>^{commit}^`), and skip to step 4.
2. Run `scripts/release.sh <version>`. It builds, then commits `dist/` and a `package.json` without the `build` script on a detached HEAD and creates the annotated tag `v<version>`. The commit and tag use the maintainer's identity (`user.name` and `user.email`, or `GIT_AUTHOR_NAME` and `GIT_AUTHOR_EMAIL`).
3. Push the tag with the command the script prints, and wait for the `release-tag` workflow.
4. Publish from the tag commit with your own one-time password: `npm publish --tag next` for a release candidate, or `npm publish --tag latest` for a final release. Then run `node scripts/check-npm-dist-tag.ts <version>`.

A by-hand publish has no provenance.

## The script

`scripts/release.sh` refuses to run if `<version>` is not `X.Y.Z` or `X.Y.Z-rc.N` (ASCII digits only), if the tree is dirty, or if `package.json` does not match `<version>`. Without `--at` it also refuses when HEAD is not origin/main. With `--at <sha>` it requires HEAD to be that SHA and the SHA to be on origin/main. It does not push and it does not create a GitHub release.

The release commit drops the `build` script because npm runs a nested install for git dependencies that have one, and that install races with the outer one.

CI runs `scripts/release.sh --no-tag` in a temporary clone and installs the result, so a broken release commit shows up before a tag exists.

## Public Suffix List

The `serverHosts` check and the first-party check use the Public Suffix List that ships inside `tldts`. Nothing fetches it at run time. Before each release, bump `tldts` in the root package, `packages/recorder` and `packages/expect` to the newest version that is at least two weeks old. A bump needs no code change.
