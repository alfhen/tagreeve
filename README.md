<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg">
    <img alt="Tagreeve" src="brand/lockup.svg" width="284" height="64">
  </picture>
</h1>

> **Pingwright is now Tagreeve.** Versions up to 0.3.0 are on npm as `pingwright`, and `tagreeve` starts at 0.4.0-rc.1. The steps to move over are in [CHANGELOG.md](CHANGELOG.md).

Agent-first testing for tags and consent. Tagreeve plays a visitor in a real browser, records every tracking hit the site sends, and checks the result against what you expect. Web tag reports (which GTM web tags fired) come from a GTM template you install. Server tag reports come from a server template, `tagreeve template server`, and need `--server-container`.

> **Status: 0.15 (`0.16.0-rc.1`).** Tagreeve plays a visitor in Chromium, records and decodes hits, answers the consent banner, checks YAML expectations and writes a JSONL record. 0.3 adds rules on payload fields and cookies, a `deniedIdentifiers` check, `tagreeve suite`, an HTML report, a Done control for handoff steps, role-based locators and a `select` step. 0.4 adds handoffs that end by themselves, an opt-in test payment step, baselines, a viewport option and fake identities by country. 0.5 adds `--server-container`, which runs your own server container in Docker and records what it sends to each vendor, a Conversions API decoder, several stores in one suite and platform hosts for Shopify. 0.6.0-rc.1 adds path defaults, `tagreeve init`, `tagreeve/config.yml`, `--label`, default baseline paths and `suite --baseline`, exact links between server container calls and browser hits by client ID, and the frame of each `dataLayer` push. 0.6.0-rc.2 adds web tag reports, `tagreeve template web`, `tag` rules, `expectedTags`, masked `dataLayer` push shapes in `diff` and baselines, and the `consentModeSetup` check. 0.6.0-rc.3 fixes the reporter in real GTM, keeps the `dataLayer` hook working when a page replaces `push`, adds push kinds and a `dataLayerIncomplete` flag, and sends handoff text to stderr. 0.6.0 is rc.3 with the release prep and no code change; it was field-tested on a real store with a real GTM web container in a workspace preview (rc.2 and rc.3). 0.7.0 adds the `earlyIdentityPush`, `idHandover` and `serverContainerRejected` checks and `dataLayer:` rules. 0.8.0-rc.1 adds a consent audit: `suite --consent`, identifier canaries and the `identifierRoute` check. 0.8.0 is rc.4 with the release prep and no code change; it was field-tested on a real Shopify store with a first-party server container (rc.1 to rc.4). 0.9.0-rc.1 fixes server container links, canaries, consent matrix names and `dataLayer` loaders, and decodes Pinterest Conversions API calls. 0.9.0 is rc.1 with the release prep and no code change; it was field-tested on a real store with no regressions. 0.9.1 fixes nested variables and the transform of a padded digest. 0.9.2 fixes a `pinterest-capi` `body.only` rule and a baseline gcd split, and warns on an undeclared `{name}` in a variable value. 0.10.0-rc.1 adds the `consentModeOrder`, `consentStateMismatch`, `doubleSend` and `clickIdHandover` checks. 0.10.0-rc.2 fixes a `doubleSend` false warning and a record with U+2028 or U+2029. 0.10.0-rc.3 makes an undeclared `{name}` in a variable value exit 2, keeps two equal `gcu=1` hits a double send and makes `consentModeOrder` count a denied hit in the update gap. 0.10.0 is rc.3 plus one fix, a time limit for a banner action on a busy page; it was field-tested on a real Shopify store with a first-party server container and advanced Consent Mode (rc.1 to rc.3). 0.10.1 fixes four `consentModeOrder`, `clickIdHandover` and error-text issues listed under Known in 0.10.0, and a failed banner action names its reason. 0.10.2 names the stated default signals that `consentModeOrder` did not judge, and shows a passing check's not-judged note in `tagreeve run` and the HTML report. 0.10.3 says why autoconsent gave no result for a failed banner action. 0.11.0-rc.1 adds the server tag reporter and fixes a baseline gcd split, the vendor names in hash messages and a lost `unloadGap` warning. 0.11.0-rc.2 decodes Meta Conversions API Gateway requests, keeps the server reporter out of its own report and fixes several findings of the rc.1 field test. 0.11.0 is rc.2 plus three fixes: a `tag` name pattern made only of `*` matches a tag with no name, an `addToCart` timeout lists buttons first and a `possibleRealData` finding masks every host label that reads as a value; it was field-tested on a real store with a real server container (rc.1 and rc.2). 0.11.1 masks a phone split on dots behind a hyphen in a `possibleRealData` host, and 0.11.2 a phone behind a value label. 0.11.3 shortens the `suite --baseline` path warnings to one line per cell. 0.12.0 lists the drifted keys of each suite cell, groups `possibleRealData` findings by field and host with a first-party mark, adds `suite --pause`, the `withdrawWait` scenario option and a `vendorHostBlocked` flag, and shortens the baseline text; it was field-tested on real stores (rc.1 to rc.3). 0.12.1 warns when no request reaches the server container, gives a Docker access error its own message and marks a drift line whose vendor host was blocked. 0.12.2 decodes a custom loader under a path prefix, lets a `serverHosts` entry name a path prefix, drops the old note above the message for an idle server container and marks `meta-gateway` drift lines when Meta's library host is blocked. 0.13.0 decodes a Meta web tag that sends to the server container as `meta-sgtm`, adds the `undecodedPayload` flag for an encoded payload on the site's own host that no decoder reads, no longer flags the event ID of Meta's gateway plugin, names the field inside an encoded value in a `possibleRealData` finding and prints the network warnings after the startup checks; it was field-tested on real stores (rc.1). 0.13.1 reads the personal fields of a `meta-sgtm` payload in the identifier checks, ignores the build hash in an error report of Meta's library, reads Latin-1 payloads and shows the path of an `undecodedPayload` flag in the HTML report. 0.14.0-rc.1 adds value classes to the `dataLayer` push shapes, so `diff` and a baseline check report a change in the form of a value without printing it. 0.14.0 is rc.1 with the release prep and no code change; 0.14.0-rc.1 was field-tested on a real store with no regressions. 0.15.0-rc.1 adds a `wait` step that waits for a recorded browser hit, `classes` rules on `dataLayer` pushes, scoped `exceptions` that waive a `possibleRealData` finding for one host and path, baselines saved from several records with optional keys, a `mutatePushes` step that changes pushes in the test browser, and a warning when a server container that runs without error answers browser requests with a status below 400, does not reject most of them, and sends no vendor call that Tagreeve decodes. 0.15.0 is rc.2 with the release prep and no code change; 0.15.0-rc.1 was field-tested on real stores, and its two fixes are in rc.2. The rest of this README describes where Tagreeve is going, and marks what is not built yet. The design is in [docs/design.md](docs/design.md). Feedback is welcome in issues.
>
> **In 0.1:** `tagreeve run` with `stub` and `live` network modes; consent epochs, with withdrawals labelled apart from first rejects; seeded fake identities, hash checks and leak detection; decoders for GA4, Google Ads, Meta, Stape custom loader and a minimal server-container data client; banner handling through autoconsent; expectations; JSONL output.
>
> **In 0.2:** `--gtm-override` runs the page against an unpublished GTM web workspace, also through a Stape-style custom loader; `tagreeve diff` compares two runs; a Pinterest decoder; a curated tracker list (LinkedIn, Microsoft UET, Reddit) that is stubbed and recorded as minimal hits, extendable with `--tracker-list` (X, for example); a record schema version; a Shopify checkout pattern ([docs/shopify-checkout.md](docs/shopify-checkout.md)).
>
> **In 0.3:** `body.has` and `body.only` rules on the field names of a hit; `cookie` rules; a `deniedIdentifiers` check that fails when an identifier goes out on a denied hit; `tagreeve suite` runs a folder of scenarios against several GTM builds; `tagreeve report` writes an HTML report of one run or a suite; a Done button in the handoff window; `click` and `wait` by role and name or from a list of selectors; a `select` step; the `server` network mode; record schema version 2. `deniedIdentifiers` fails by default, so a run that passed in 0.2 can exit 1. See [CHANGELOG.md](CHANGELOG.md).
>
> **In 0.14.1:** a patch release after 0.14.0 with no code change. It pins `node-forge` 1.4.5, which fixes advisories that cover 1.4.4, under a one-package exception to the two-week rule, and takes `tldts` 7.6.6. It adds the field test of 0.13.1 to the notes. The record stays at schema version 5. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.14.1. The Meta build hash fix (#1853) is not in it; it moves to 0.14.2.
>
> **In 0.16.0-rc.1:** a minor release after 0.15.2 with one new option, `run --identity-out <file>`, which writes a file of the run's identity and a fixed table of IDs per hit. It adds no check or record field. A 0.15.2 record, baseline, suite manifest and config read as before. The option is off unless it is given. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.16.0-rc.1.
>
> **In 0.15.2:** a patch release after 0.15.1 with no new command, option, check or record field. It takes `node-forge` 1.5.0, which has no advisory, under a one-package exception to the two-week rule, and `tldts` 7.6.9. A 0.15.1 record, baseline and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. `npm i -g tagreeve` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.15.2.

> **In 0.15.1:** a patch release after 0.15.0 with no new command, option, check or record field. It fixes the docs of `[*]` paths, the hit-wait hint in the save warning and the `evaluate` wording, and two build-hash gaps: a newline-separated JSON body and a prefetch of a script, stylesheet or font file. A 0.15.0 record, baseline and config read as before. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. `npm i -g tagreeve` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.15.1.
>
> **In 0.15.0:** a minor release after 0.14.2. It adds the wait for a hit, value-class rules, scoped exceptions for `possibleRealData`, optional baseline keys from several records, a step that changes `dataLayer` pushes and a warning for a silent server container, and it has the two fixes of the rc.1 field test. A 0.14.2 record, baseline and config read as before, except that a baseline saved before this release may warn of a class change for a plus-sign phone value. `npm i -g tagreeve` installs it. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.15.0.
>
> **In 0.15.0-rc.2:** 0.15.0-rc.1 plus two fixes from its field test. The wait for a hit ends one grace window after its hit, so a consent step right after it keeps the hit before consent. A plus sign followed by 8 to 15 digits, such as `+4512345678`, classes as `phone`, and a bare digit run stays `numeric`. A saved baseline may warn of that class change. `npm i -g tagreeve@next` installs the candidate. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.15.0-rc.2.
>
> **In 0.15.0-rc.1:** a minor release after 0.14.2, the first candidate for 0.15.0. It adds the wait for a hit, value-class rules, scoped exceptions, optional baseline keys, a step that changes pushes and a warning for a silent server container. A 0.14.2 record, baseline and config read as before. `npm i -g tagreeve@next` installs the candidate. On arm64 (Apple silicon), run `tagreeve server-container build` after the upgrade, because the server image is tagged with the version. On amd64 the command builds nothing. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.15.0-rc.1.
>
> **In 0.14.2:** a patch release after 0.14.1 with no new interface. It fixes two false alarms of `possibleRealData`: the build hash in Meta's config URL (#1853) and the build hash in the folder name of a script, stylesheet or font load (#1872). The record stays at schema version 5. `npm i -g tagreeve` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.14.2.

> **In 0.14.0:** a minor release after 0.13.1, with value classes in the `dataLayer` push shapes and no new command, option, check or record field. It is 0.14.0-rc.1 plus release prep, and the candidate was field-tested with no regression. `run --json`, `pushGroups` and baselines show a closed-set class beside the types of each string path, and a class never holds the value. `diff` reports a class change on a path whose types match and whose classes differ, and a baseline check prints it as a warning, never as drift. A baseline with a string path saved by 0.13.1 loads, skips the classes of those paths and warns once; save it again to compare them. The record stays at schema version 5, and baselines at `baselineSchemaVersion: 1`. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.14.0, with the part "Upgrading from 0.13.1". What is still open is in the same file under "Known in 0.14.0".
>
> **In 0.13.1:** a patch release after 0.13.0, with the fixes from its field test and no new command, option, check, vendor key, flag kind or record field. `earlyIdentifiers` and `deniedIdentifiers` see a raw email, phone, name, address or postcode in a `meta-sgtm` payload, so a run that passed can now fail. `possibleRealData` no longer counts the build hash in an error report of Meta's library, which made runs fail at random. A base64 JSON object in Latin-1 is now read, so a Meta web tag request of that kind is decoded, and another one on the site's own host is flagged in `stub` mode. The HTML report shows the path and the parameter name of an `undecodedPayload` flag. `node-forge` is updated to 1.4.4. The record stays at schema version 5. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.13.1, with the part "Upgrading from 0.13.0". What is still open is in the same file under "Known in 0.13.1".
>
> **In 0.13.0:** a minor release after 0.12.2, with one new vendor key and one new flag kind and no new command, option, check or record field. It is 0.13.0-rc.1 plus release prep, and the candidate was field-tested on real stores. A Meta web tag request to the server container, `<path>/s?a=<base64 JSON>`, is decoded as a `meta-sgtm` hit and stubbed in `stub` mode, so it no longer reaches the server container unseen. A rule that names `meta` does not cover it: add `meta-sgtm`. In `stub` mode, a request to the site's own host that carries an encoded payload and that no decoder matches gets an `undecodedPayload` flag, a warning only. `possibleRealData` no longer counts the event ID that Meta's gateway plugin makes, and a finding inside an encoded custom loader or `meta-sgtm` value names the inner field. A refused run prints no network warning. The record stays at schema version 5, and a 0.12.2 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.13.0, with the part "Upgrading from 0.12.2". What is still open is in the same file under "Known in 0.13.0".
>
> **In 0.12.2:** a patch release after 0.12.1, with the fixes from its field test and no new command, option, check, flag kind or record field. The custom loader may sit under a path prefix, so its hits are decoded and stubbed. A `serverHosts` entry may end in a path prefix, such as `shop.example/path`, and `--server-container` sends a request under it to the container with the prefix removed. `--server-container` exits 2 when an entry without a path matches the site host, because it would send the cart to the container. For a server container that got no request, text output drops the old `note:` line above the message. A blocked `facebook.net` host also marks `meta-gateway` drift lines. The record stays at schema version 5, and a 0.12.1 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.12.2. What is still open is in the same file under "Known in 0.12.2".
>
> **In 0.12.1:** a patch release after 0.12.0, with no new command, option, check, flag kind or record field. A `--server-container` run warns on stderr when no browser request reached the container, and a `side: server` tag rule then says so instead of blaming the container config. A Docker that refuses access gets its own message. In text output, a whole-key `removed` drift line ends with `(vendor host blocked)` when a `vendorHostBlocked` flag of the same run names that vendor; `--json` and `suite.json` keep the line unmarked. The record stays at schema version 5, and a 0.12.0 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.12.1. What is still open is in the same file under "Known in 0.12.1".
>
> **In 0.12.0:** everything in the 0.12.0 release candidates, with one new suite flag, one new scenario option, one new flag kind and two new optional fields, and no new command or check. `suite --baseline` lists the drifted keys of each cell, in the text, `suite.json` (`baseline.changes`) and the HTML report. `possibleRealData` groups its findings by place and host and marks first-party groups, and a request finding has `Flag.realData`. `suite --pause` waits between cells for a store that rate-limits cart requests, and `withdrawWait` sets the gap of the `withdraw` cell; both need a unit, such as `30s`. A run flags a vendor host that a DNS or ad-block filter on the test machine blocks, as `vendorHostBlocked`. Baseline text is shorter: a frame move is one line, new and moved key paths are one count line, and the `Baseline:` line keeps count changes out of the drift total. The record stays at schema version 5, and a 0.11 record reads as before. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.12.0, with the part "Upgrading from 0.11". What is still open is in the same file under "Known in 0.12.0".
>
> **In 0.11.3:** a patch release after 0.11.2, with no new command, option, check or record field. In text mode, `suite --baseline` prints one line of counts per cell for its `dataLayer` path changes, where it printed one line per path; `--json` keeps every line. The server reporter template has a test scenario for its self filter. The record stays at schema version 5, and a 0.11.2 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.11.3. What is still open is in the same file under "Known in 0.11.3".
>
> **In 0.11.2:** a patch release after 0.11.1, with no new command, option, check or record field. A `possibleRealData` host that holds a phone behind a label that reads as a value, such as `123456-555.123.4567.example`, no longer prints the rest of the phone. 0.11.1 printed `(other).123.4567.example`. The server container guide says how to handle GTM API timeouts, and the changelog has the field test of 0.11.0. The record stays at schema version 5, and a 0.11.1 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.11.2. What is still open is in the same file under "Known in 0.11.2".
>
> **In 0.11.1:** a patch release after 0.11.0, with no new command, option, check or record field. A `possibleRealData` finding masks a phone split on dots behind a letter and a hyphen in a request host, such as `a-555.123.4567.example`, where 0.11.0 printed the host as it was. The record stays at schema version 5, and a 0.11.0 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.11.1. What is still open is in the same file under "Known in 0.11.1".
>
> **In 0.11.0:** everything in the 0.11.0 release candidates, plus three fixes after rc.2. The server tag reporter: `tagreeve template server` prints a GTM template for your own server container, and a run with `--server-container` records which server tags fired or failed. The template reports only for requests that carry the `x-tagreeve` marker header, which the recorder adds, so a template published to a real server container by mistake sends nothing for real visitors. The marker is not authentication. Add the Additional Tag Metadata `tagreeveReporter` with value `1` to the reporter tag, so the report leaves out its own entry. The `tags` summary has one entry per container and side, with a `<container>/server` key for server reports, and a `tag` rule with `side: server` says when no server report arrived. Requests to Meta's Conversions API Gateway are decoded as the vendor `meta-gateway`, and in `stub` mode a matched request is answered locally (CHANGELOG.md names the two exceptions). A `tag` name pattern made only of `*` matches a tag with no name. An `addToCart` timeout lists the controls on the page, buttons first. A `possibleRealData` finding names the request host and the query parameter or body field that holds the value, or says `in the URL` for a value in the URL path, and a host label that reads as a value prints as `(other)`. `suite --baseline` no longer compares a cell whose run did not finish, and a baseline no longer reports a gcd letter split with a count change as drift. It was field-tested on a real store with a real server container, through rc.1 and rc.2. The record stays at schema version 5, and a 0.10 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. To upgrade, read "Upgrading from 0.10" or "Upgrading from 0.11.0-rc.2" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.11.0".
>
> **In 0.11.0-rc.2:** fixes after the rc.1 field test, and one new vendor. Requests to Meta's Conversions API Gateway are decoded as the vendor `meta-gateway`, and in `stub` mode a matched request is answered locally (CHANGELOG.md names the two exceptions). The server tag reporter leaves out its own entry when its tag carries the Additional Tag Metadata `tagreeveReporter` with value `1`, so a `tag` rule on any server tag no longer passes on the reporter alone. Import the template from `tagreeve template server` again and add that metadata. `suite --baseline` no longer compares a cell whose run did not finish. With `--server-container`, the server mode warning says which loads still reach the network, and a missing server report names the workspace preview config as the likely cause. An `addToCart` timeout lists the controls on the page, and a `possibleRealData` finding names the request host and the query parameter or body field that holds the value, or says `in the URL` for a value in the URL path. The rc.1 field test ran the server reporter in a real server container, and its four open checks passed. The record stays at schema version 5, and an rc.1 record reads as before. `npm i -g tagreeve@next` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.11.0-rc.2, with the parts "Field test of rc.1" and "Upgrading from 0.11.0-rc.1". What is still open is in the same file under "Known in 0.11.0-rc.2".
>
> **In 0.11.0-rc.1:** the server tag reporter, and three fixes. `tagreeve template server` prints a GTM template for your own server container. Run with `--server-container`, the recorder adds an `x-tagreeve` marker header to each request it sends to the container, and the template reports which server tags fired or failed to the recording proxy. A template published to a real server container by mistake sends nothing, because no real visitor request carries the header. The marker is not authentication. The `tags` summary has one entry per container and side, with a `<container>/server` key for server reports and a `side` field on each entry, and a `tag` rule with `side: server` says when no server report arrived. The report holds no consent state and no event data. A baseline no longer reports a gcd letter split with a count change as drift. The hash messages say "Meta Conversions API" where they said "the Conversions API". A push that an embedded frame makes before it navigates keeps its own document, so the `unloadGap` warning is no longer lost on a busy machine. The server reporter is not field-tested against a real server container yet. The record stays at schema version 5, and a 0.10 record reads as before. `npm i -g tagreeve@next` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.11.0-rc.1, with the part "Upgrading from 0.10". What is still open is in the same file under "Known in 0.11.0-rc.1".
>
> **In 0.10.3:** a patch release after 0.10.2, with no new command, option, check or record field. A failed banner action says why autoconsent gave no result: the rule ran and reported failure, the page navigated first, or no result came within the consent timeout. Before, it always said "autoconsent reported no successful result". The record stays at schema version 5, and a 0.10.2 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.3. What is still open is in the same file under "Known in 0.10.3".
>
> **In 0.10.2:** a patch release after 0.10.1, with no new command, option, check or record field. With `options.consentMode`, when the pushed global defaults set only some of the stated default signals and no Google hit shows a default, `consentModeOrder` adds a note that names the others and says they were not judged, where a pass with no other note said the setup was found. A passing builtin check that says something was not judged now shows that note in `tagreeve run` and the HTML report, not only in the record and `--json`. Some check messages are reworded to say "not judged". The record stays at schema version 5, and a 0.10.1 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.2. What is still open is in the same file under "Known in 0.10.2".

> **In 0.10.1:** a patch release after 0.10.0, with no new command, option, check or record field. `consentModeOrder` adds a note when a late update or a stated default was not judged. `clickIdHandover` compares `fbc` by its fbclid part, so one click with two creation times no longer warns. The variable errors name a step as `steps[<index>]`, as the scenario parser does. A failed banner action names its reason, such as a page that stayed busy. The record stays at schema version 5, and a 0.10.0 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.1. What is still open is in the same file under "Known in 0.10.1".

> **In 0.10.0:** everything in the 0.10.0 release candidates, plus one fix after rc.3. Four new built-in checks: `consentModeOrder` warns when the first `consent default` comes after the first `config` of a frame and layer, or a Google hit that says a signal denied where the banner decision grants it goes out between the decision and its update. `consentStateMismatch` warns when a Google hit says granted after the frame's `dataLayer` denied it with a `consent update` push. `doubleSend` warns when one GA4 or Meta event is sent twice within 1000 ms with no page load between, and leaves out gtag's consent-update resend. `clickIdHandover` warns when a click ID differs between contexts. The scenario option `options.consentMode` names the Consent Mode setup a scenario expects. All four checks warn by default and print no value. An undeclared `{name}` in a variable value that a `start` or `visit` reaches exits 2, where 0.9.2 only warned. A banner action on a page that stays busy now ends after about twice the banner timeout (the scenario option `consentTimeout`, 10 s by default) plus 500 ms. The record stays at schema version 5, and a 0.9 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. To upgrade from 0.9, read "Upgrading from 0.9" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.10.0".

> **In 0.10.0-rc.3:** fixes after the rc.2 field test. An undeclared `{name}` inside a variable value that a `start` or `visit` reaches exits 2, where 0.9.2 only warned. `doubleSend` warns when two equal GA4 hits both carry `gcu=1`. `consentModeOrder` counts a denied Google hit sent inside the banner click handler in the update gap, using an optional `decisionT` field on consent epochs. The record stays at schema version 5. `npm i -g tagreeve@next` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.0-rc.3.

> **In 0.10.0-rc.2:** fixes after the rc.1 field test. `doubleSend` no longer warns on gtag's consent-update resend after an accept: a `ga4` pair is left out when either hit has `gcu=1` or the two hits differ in `gcs` or `gcd`. A record whose body holds U+2028 or U+2029 reads back, and the CLI escapes both when it writes. The record stays at schema version 5. `npm i -g tagreeve@next` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.0-rc.2.

> **In 0.10.0-rc.1:** four new built-in checks and one scenario option. `consentModeOrder` warns when the first `consent default` comes after the first `config` of a frame and layer, or a Google hit that says a signal denied where the banner decision grants it goes out between the decision and its update. `consentStateMismatch` warns when a Google hit says granted after the frame's `dataLayer` denied it with a `consent update` push, outside 2000 ms of a consent command. `doubleSend` warns when one GA4 or Meta event is sent twice within 1000 ms with no page load between, from one frame or from several frames of the same page. `clickIdHandover` warns when a click ID differs between contexts (frame kind and page host), for example the main frame and an embedded frame. The scenario option `options.consentMode` names the Consent Mode setup a scenario expects. All four checks warn by default and can be set to `fail`. The four checks print no value. The record stays at schema version 5. `npm i -g tagreeve@next` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.10.0-rc.1.

> **In 0.9.2:** a patch release after 0.9.1, with no new command, option or record field. A `body.only` rule on `pinterest-capi` no longer fails on the five transport fields. A gcd letter split with a count change is no longer drift in a baseline, so a `run --baseline` that exited 1 for it passes. An undeclared `{name}` in a variable value prints a warning on stderr. The record stays at schema version 5, and a 0.9.1 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.9.2.
>
> **In 0.9.1:** a patch release after 0.9.0, with no new command, option or record field. A `{name}` inside a variable value is now filled, so a start URL or visit path that uses a nested variable opens the filled page, and a variable cycle exits 2. A padded Base64 SHA-256 digest of a canary reads transform `sha256` in an `identifierRoute` flag. The record stays at schema version 5, and a 0.9.0 record reads as before. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.9.1.
>
> **In 0.9.0:** the final 0.9.0, the same as 0.9.0-rc.1 with no changes since the candidate, and with no new command or option. A server call that arrives up to 2000 ms after its answered same-key hit now links exactly, so a rule that only warned can now fail the run. Pinterest Conversions API calls are decoded as `pinterest-capi` and link to browser hits by event ID. Fixes to canaries, consent matrix event names and `dataLayer` iframe loaders. The record stays at schema version 5. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.9.0.
>
> **In 0.8.1:** a patch release with no new command or option. `tagreeve diff --by-page` prints only the path of a recorded page, so a fake canary value in a page URL no longer reaches the text or `diff --json`. The `identifierRoute` pass message is true when every route went to an allowed host. The record stays at schema version 5. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.8.1.

> **In 0.8.0:** everything in the 0.8.0 release candidates, with no code change after rc.4. A consent audit: `tagreeve suite --consent accept,reject,none,withdraw` runs each scenario once per consent state, `options.canaries: true` plants fake click IDs and the run follows them to the vendor requests they reach, and the new `identifierRoute` check fails when a canary reaches a vendor that consent did not allow. The server container links more calls to browser hits and judges an unlinked server call by its own send time. Many fixes to consent commands, `dataLayer` rules, `idHandover`, the identity matcher and `diff`. The record stays at schema version 5. `npm i -g tagreeve` installs it. On arm64, run `tagreeve server-container build` after the upgrade. To upgrade from 0.7.0, read "Upgrading from 0.7.0" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.8.0".

> **In 0.8.0-rc.4:** for `deniedIdentifiers` and `earlyIdentifiers`, an unlinked server call is judged by its own send time when its epoch is granted in both the label and the consent state, and a Google hit that states its own consent states every field granted. A call sent in a denied, undecided, mixed or withdrawn epoch, or in none, stays `cannot evaluate` with `serverSendUnlinked`. On arm64, run `tagreeve server-container build` after `npm i -g tagreeve@next`. The record stays at schema version 5. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.8.0-rc.4.
>
> **In 0.8.0-rc.3:** a Meta Conversions API call links by event ID (of at least 8 characters) to a pixel hit sent up to 5 s after the call, when no consent epoch starts in between. A hit across a consent change still does not link. After `npm i -g tagreeve@next`, run `tagreeve server-container build` on arm64, because the server container image is per version. The record stays at schema version 5. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.8.0-rc.3.
>
> **In 0.8.0-rc.2:** fixes after the rc.1 field test. A server call links to a browser hit by event ID only when the browser hit came first. A server GA4 hit behind a Stape loader links by client ID. `options.identifierRouteAllow` lists hosts, such as a consent tool's, that the `identifierRoute` check does not judge. The report shows one row per group of identifier routes, not one per flag. The record stays at schema version 5. `npm i -g tagreeve@next` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.8.0-rc.2.

> **In 0.8.0-rc.1:** a consent audit. `tagreeve suite --consent accept,reject,none,withdraw` runs each scenario once per consent state and prints what each vendor got in each state. `options.canaries: true` plants six fake click IDs on the start URL, and the run follows each canary (and the run's own identity) to the vendor requests it reaches, through the page URL, a first-party cookie and the local server container. The new `identifierRoute` check fails when a canary reaches a vendor that consent did not allow. The HTML report of a consent suite has a Consent audit section and the run report an Identifier routes section. Fixes: server-side rules read cannot evaluate when the container rejects most requests, a Stape loader request reaches the local container at its real path, the identity matcher needs a whole value, `idHandover` compares session IDs per client ID, `dataLayer` rules and consent command forms handle more real shapes, and `diff` shows a moved `dataLayer` path as one line. The record stays at schema version 5. `npm i -g tagreeve@next` installs it. What is new is in [CHANGELOG.md](CHANGELOG.md) under 0.8.0-rc.1.
>
> **In 0.7.0:** everything in the 0.7.0 release candidates, with no code change after rc.4. Three new built-in checks: `earlyIdentityPush` warns when a `dataLayer` push carries the run's own test identity before consent, `idHandover` warns when the GA4 client or session ID differs between two contexts, and `serverContainerRejected` warns when the local server container rejects most browser requests. All three warn by default and can be set to `fail`. `dataLayer:` rules check which pushes a page makes. A `consent default` pushed as a plain object now counts for `consentModeSetup`. `diff` keeps a cross-epoch join. The fixture site has a plain GTM demo shop. Releases are published from CI with npm provenance. The record stays at schema version 5. `npm i -g tagreeve` installs it. To upgrade from 0.6.2, read "Upgrading from 0.6.2" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.7.0".
>
> **In 0.6.2:** fixes after 0.6.1, with no new command and no new option. A test payment ends by its deadline when a card frame stops answering. A scoped `must` rule can now warn where 0.6.1 failed, so a run can exit 0. `diff --json` has `renamedFrom` and `pushKind`. `tagreeve init` creates nothing when a target is refused. The record stays at schema version 5. `npm i -g tagreeve` installs it. To upgrade from 0.6.1, read "Upgrading from 0.6.1" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.6.2".
>
> **In 0.6.1:** fixes after 0.6.0, with no new command and no new option. A `dataLayer` push that holds data not from the run identity gets a `possibleRealDataPush` warning that never changes the exit code. `diff` names events as recorded. A few baseline, `init`, `wait` and server link cases changed. The record stays at schema version 5. `npm i -g tagreeve` installs it. To upgrade from 0.6.0, read "Upgrading from 0.6.0" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.6.1".
>
> **In 0.6.0:** everything in the 0.6.0 release candidates below, with no code change after rc.3. The record stays at schema version 5. To upgrade from 0.5.0, read "Upgrading from 0.5.0" in [CHANGELOG.md](CHANGELOG.md). What is still open is in the same file under "Known in 0.6.0".
>
> **In 0.6.0-rc.3:** the reporter template sends tag IDs as strings, so real GTM reports are no longer recorded as invalid, and a 0.6.0-rc.2 template still works; the `dataLayer` hook leaves `push` as the page assigned it, and a page that replaces `window.dataLayer` after a Google loader request gets a `dataLayerReassigned` flag; a frame whose `dataLayer` holds pushes the run did not record gets a `dataLayerIncomplete` flag; push shapes have a `kind`, `gtag` or `object`; `consentModeSetup` names the `gcd` letters; the Result line counts baseline warnings; handoff text goes to stderr, so `--json` stdout is only JSON; `wait` with a `url` takes a `timeout`. The record stays at schema version 5. What is still open is in [CHANGELOG.md](CHANGELOG.md) under "Known in 0.6.0-rc.3".
>
> **In 0.6.0-rc.2:** the run record is schema version 5 and holds web tag reports from the `tagreeveTagReport` binding; `tagreeve template web` prints the reporter's GTM template; `tag` rules in `must` and `mustNot` and `expectedTags` in the GTM override file check which tags fired; the `--json` summary and the text summary have a `dataLayer` section; `diff` and `baseline` compare masked push shapes, with `diff --event-map`; `options.dataLayerNames` hooks a `dataLayer` with a custom name; the `consentModeSetup` check warns on a Consent Mode signal that was never set; `tagreeve init` writes `tagreeve/config.yml`; and a server container call that is not an exact link records why. What is still open is in [CHANGELOG.md](CHANGELOG.md) under "Known in 0.6.0-rc.2".
>
> **In 0.6.0-rc.1:** `run` and `suite` write to `tagreeve/runs/<date>/` by default; `tagreeve init` makes the folders; `tagreeve/config.yml` holds `site`, `out` and scenario options and holds `configSchemaVersion: 1`; `--label` names a run; `baseline save` and `suite --baseline` use `tagreeve/baselines/`; a scenario with `network: live` no longer loads; a `wait` timeout lists the controls that block submission; Shop Pay hosts are platform hosts; a server container call links exactly by client ID and event name when only one browser hit fits; and each `dataLayer` event records the frame that pushed it. What is still open is in [CHANGELOG.md](CHANGELOG.md) under "Known in 0.6.0-rc.1".
>
> **In 0.5.0:** a hit rule takes `sentBy: browser` or `sentBy: server`, so a rule on a Google host can ignore the server container's own forwarding; a missing `tagreeve-sgtm` image stops a suite before any scenario starts, and the message lists the local tags; the server container guide shows how to test an unpublished server workspace through its preview environment; and the text and `--json` summaries show query names only and mask value-like path segments, apart from the exceptions under Known in 0.5.0. Records keep the full detail. What is still open is in [CHANGELOG.md](CHANGELOG.md) under "Known in 0.5.0".
>
> **In 0.5.0-rc.2:** the `payment` step finds Shopify card fields by `name` or `autocomplete` and frame path; a server container call just after a handoff is stored without its body and query values; summaries show query names only; hit and cookie rules take `from: <step label>`; every command has its own `--help`; and `--by-page` masks more value-like path segments.
>
> **In 0.5.0-rc.1:** `run` and `suite` take `--server-container` and `--server-container-config`, which run your own published server container in Docker, route the browser's requests for your `serverHosts` to it, and record every call it makes to a vendor, decoded and checked like browser hits; `tagreeve server-container build` builds the image; a `meta-capi` decoder; `suite --stores` runs each scenario against several stores; `platformHost` flags Shopify infrastructure requests; `unloadGap` also covers the end of a run; `--by-page` keys mask value-like path segments; and the old command alias is gone.
>
> **In 0.4.0-rc.3:** the `payment` step types into the exact card frame it checked, and the declaration hint names the failed step's provider. 0.4.0-rc.2 added test-mode declarations for payment hosts, the `earlyIdentifiers` check and better baselines.
>
> **In 0.4.0-rc.1:** a `handoff` step can end at a URL or an element (`until`, `settle`, `timeout`); a `payment` step types a provider's test card on a store you allow, with three opt-in checks; `tagreeve baseline save` and `run --baseline` catch drift in the shape of a run; `--viewport <W>x<H>`; `identity.country` picks the format of the fake identity (US, SE, GB, DE); optional `fill` entries; a `possibleRedirectHop` flag; and the rename to Tagreeve. What is still open is in [CHANGELOG.md](CHANGELOG.md) under "Known in 0.4.0-rc.1".
>
> **Not built yet:** a Shopify bridge, a full Microsoft UET decoder, a `mobile` viewport preset, Firefox and WebKit. There is no MCP server: Tagreeve is a CLI, and agents read `--json`.

## Why

Tracking setups break quietly. A trigger change lets a pixel fire before consent. A container update sends hits to the wrong place. A consent banner update stops the analytics tags. The usual tools for catching this need a person:

- Google Tag Assistant and GTM Preview show which tags fired, but only to a signed-in person clicking through a page.
- Browser extensions decode hits in DevTools, but nothing can call them.
- Commercial auditing services run in their own cloud, on their own schedule.

Tagreeve is built so that a coding agent, a CI job or a person can answer these questions with one command and get structured results:

- What did the site send to each vendor, before and after the visitor's consent choice?
- Which tags fired for each event, and which expected tags did not? See [Report which tags fired](docs/guide/tag-reports.md).
- What does each consent state send, and where does a planted click ID go? See [Audit consent across the four states](docs/guide/consent-audit.md).
- Does an unpublished GTM workspace behave as intended, before you publish it? Run the same scenario with and without `--gtm-override` and compare the two records with `tagreeve diff`. (In 0.2.)

## What it does

1. **Plays a visitor.** A Playwright browser opens your site, answers the consent banner (accept, reject, or no answer), visits pages, fills forms with a fake identity and adds to cart. Steps that a tool must not do, such as paying or logging in, are handoff steps: a person acts in a visible window while recording continues.
2. **Records requests** from the page and from all iframes, including sandboxed iframes such as Shopify custom pixels. Capture from service workers works in Chromium only, and requests to the collector origin from dedicated workers are captured too. Each run reports which sources it covered.
3. **Decodes hits.** Vendor plugins turn raw requests into readable hits: GA4 events and consent state, Google Ads, Meta, Meta Conversions API and Stape server-container traffic. Pinterest is decoded in 0.2. Hosts on the tracker list, such as LinkedIn, Microsoft UET and Reddit, give minimal hits with the vendor name. A full Microsoft UET decoder is not built yet.
4. **Reports tag firing.** An optional GTM template reports which tags fired or failed for each event in the web container. Agents get this without a Google sign-in, and `tagreeve template web --json` gives them the setup steps. Given the container's tag list, Tagreeve also reports which expected tags did not fire. A second template does the same for a server container run with `--server-container`, and `tagreeve template server --json` gives its steps. It lists only the server tags that ran, not the ones that did not.
5. **Checks expectations.** Each scenario lists what must and must not happen, for example "no Meta request before consent" or "GA4 hits after a reject carry no user ID". Tagreeve reports pass or fail, with the evidence. A scenario that names a vendor Tagreeve does not know is rejected when it is parsed.
6. **Checks hashing.** Because Tagreeve knows the fake identity it typed, it can check that the hashed email and phone sent to Google and Meta are correct.
7. **Compares runs.** `tagreeve diff` shows what changed per vendor and per event between two runs, for example before and after a GTM change. `tagreeve suite` does this for a folder of scenarios.
8. **Reports.** `tagreeve report` turns a run or a suite into one HTML file for people who do not read JSONL.

## A scenario

```yaml
# scenarios/undecided-visitor.yml
start: /products/{product}
vars:
  product: fake-tee
steps:
  - consent: none          # the banner must appear, and gets no answer
  - wait: 4s
  - visit: /collections/all
expect:
  mustNot:
    - { vendor: [meta, google-ads], before: consent }
    - { vendor: ga4, ids.user_id: present, consent.analytics: denied }
  must:
    - { vendor: ga4, event: page_view, consent.analytics: denied, count: ">=2" }
```

A Meta web tag that sends to your server container has its own vendor, `meta-sgtm`. Add it to the rule: `{ vendor: [meta, meta-sgtm, google-ads], before: consent }`.

```bash
tagreeve run scenarios/undecided-visitor.yml --site https://staging.example.com
```

## Install

```bash
npm i -g tagreeve
tagreeve install-browser
```

Node 22.18 or later. `npm i -g tagreeve` installs the newest final release, and `npm i -g tagreeve@next` the newest release candidate. Other ways to install, from a git tag or a tarball, are in [docs/cli.md](docs/cli.md).

## Quick start

1. `npm i -g tagreeve`
2. `tagreeve install-browser`. In a project folder, `tagreeve init` makes `tagreeve/scenarios/` and `tagreeve/baselines/`, writes a starter `tagreeve/config.yml` and keeps `tagreeve/runs/` out of git.
3. Write `scenario.yml`:

   ```yaml
   start: /
   steps:
     - consent: none
     - wait: 4s
   expect:
     mustNot:
       - { vendor: [meta, google-ads], before: consent }
   ```

4. `tagreeve run scenario.yml --site https://staging.example.com`
5. Read the summary, and the full record in `tagreeve/runs/<date>/run_<id>.jsonl`.

To share the site between runs, put it in `tagreeve/config.yml`, then leave out `--site`:

```yaml
configSchemaVersion: 1
site: https://shop.example
```

`consent: none` needs a banner that autoconsent detects. If none is shown, the run stops with "banner not shown" and exit code 2. Vendor keys are `ga4`, `google-ads`, `meta`, `meta-capi`, `meta-gateway`, `meta-sgtm`, `pinterest`, `pinterest-capi`, `sgtm`, and every vendor on the tracker list (`linkedin`, `microsoft-uet`, `reddit`) or in a `--tracker-list` file. A scenario that names any other vendor is rejected when it is parsed. `meta-sgtm` covers one request format: a Meta web tag request to `<path>/s?a=<base64 JSON>` that sends an event to a server container. It does not cover every Meta event that reaches a server container.

Stub mode is the default: known collection endpoints are recorded and answered locally. Unknown destinations still receive hits and are flagged as `unknownDestination`, which fails the run. The registrable domain of `--site` is first party: for `--site https://www.shop.co.uk`, `shop.co.uk` and every `*.shop.co.uk` host are not unknown. Data-carrying requests to those subdomains that no decoder matches, such as server-side GTM on `sgtm.shop.co.uk/collect`, are listed as `firstPartySubdomain` flags, grouped by host. They do not fail the run. In `stub` mode, a request to the exact `--site` host with an encoded payload in a query value that no decoder matches is flagged `undecodedPayload`, because it went to the network; a `--tracker-list` entry with `paths` for that host stubs it (see [docs/cli.md](docs/cli.md)). Hosts without a registrable domain, such as IP addresses and `localhost`, are first party only as the exact `--site` host. If a site serves its own assets from another domain, list it under `options: { firstPartyHosts: ['i.example-cdn.com', '*.example-static.com'] }`. To accept specific unknown hosts without calling them first party, use `options: { allowUnknownDestination: ['tracker.example.net'] }`; every other unknown destination still fails. `allowUnknownDestination: true` allows all of them, and the summary still lists them. Requests to Shopify's CDN, telemetry and Shop Pay hosts (`cdn.shopify.com`, `cdn.shopifycloud.com`, `monorail-edge.shopifysvc.com`, `*.shopifysvc.com`, `pay.shopify.com`, `shop.app`) are flagged `platformHost` instead. They are listed but never fail the run. `options: { platformHosts: false }` flags them as `unknownDestination` again. A request sent while a sandboxed `srcdoc` iframe is loading can escape stubbing and recording (see [design §5.3](docs/design.md)). Use `--network live` to let everything through. Tagreeve decodes GA4, Google Ads, Meta, Meta Conversions API, Pinterest and Stape traffic, and stubs the hosts on the tracker list. Hits to other vendors, such as TikTok, are not stubbed unless you add them with `--tracker-list`: they pass through and can only show up as `unknownDestination` flags.

## Override and diff quick start

Run one scenario against the published container and against an unpublished workspace, then compare.

1. Get the preview values for the workspace from the GTM UI, a GTM API client or a GTM MCP server. Tagreeve never calls the GTM API. Write them to `override.json`:

   ```json
   {"container": "GTM-XXXXXXX", "gtmAuth": "…", "gtmPreview": "env-12"}
   ```

2. Run the scenario twice:

   ```bash
   tagreeve run scenario.yml --site https://staging.example.com --out tagreeve/runs/published
   tagreeve run scenario.yml --site https://staging.example.com --out tagreeve/runs/workspace --gtm-override override.json
   ```

3. Compare the two records:

   ```bash
   tagreeve diff tagreeve/runs/published/run_<id>.jsonl tagreeve/runs/workspace/run_<id>.jsonl
   ```

`diff` lists added, removed and changed hits per consent epoch, vendor and event, and changed flag counts per host. Add `--by-page` to pair hits page by page, or `--json` for the full result. It exits 0 whether or not the runs differ; the exit code of each `run` tells you whether its rules passed.

The override fetches the workspace build of `gtm.js?id=<container>` and answers the page with it. If no request matched, or the build did not return 200, the run exits 2. The `gtmAuth` value never appears in the record or in any output. For a site that loads the container through a Stape-style custom loader, the override works through the loader by default. Add `"loader": {"replace": "<script URL>"}` to replace the loader script instead. Details are in [docs/cli.md](docs/cli.md).

## Suite and report quick start

Run a folder of scenarios against the published container and an unpublished workspace, then make a report that people can read without JSONL.

```bash
tagreeve suite scenarios/ --site https://staging.example.com \
  --variant published --variant workspace=override.json
tagreeve report tagreeve/runs/<date>/suite_<id> --html suite-report.html
```

`suite` runs every `*.yml` file in the folder once per variant, and prints a table with the result of each run and the diff between the variants. The runs and a `suite.json` manifest go to `tagreeve/runs/<date>/suite_<id>/`. The exit code is 2 if a run did not finish, 1 if an expectation failed, else 0. A scenario with a `handoff` step is skipped unless you add `--with-handoff`. To cover several storefronts, give `--stores stores.json` instead of `--site`. Every scenario then runs once per store. `report` writes one HTML file with a timeline per vendor and consent state, the expectations, the flags and the diff. It has names and counts only, no script and no network request. `tagreeve report tagreeve/runs/<date>/run_<id>.jsonl --html report.html` makes the report for one run. Details are in [docs/cli.md](docs/cli.md).

## Rules and steps added in 0.3

```yaml
steps:
  - consent: reject
  - click: { role: radio, name: "White (01)" }
  - click: { any: ['[role=radio][title$="White (01)"]', 'text=White (01)'] }
  - select: { "select[name=countryCode]": DE }
expect:
  mustNot:
    - { vendor: sgtm, body.has: [email, phone, "user_data.*", "cookie*"], in: epoch(denied) }
    - { cookie: "_ga*", in: epoch(denied) }
  must:
    - { vendor: sgtm, event: page_view, body.only: [event_name, page_location, page_title, page_referrer] }
options:
  builtins: { deniedIdentifiers: warn }
```

- `body.has` matches hits by the names of the fields they sent, and `body.only` is an allowlist of field names. They read names, never values.
- `cookie` checks which cookies were set, by name, before or after consent. In `stub` mode a stubbed endpoint sets no cookies, so use `--network server` with `options.serverHosts` to see the cookies of a server container.
- `dataLayer` checks the pushes a page makes to its data layer, by event name, key paths and types, never by value. `{ dataLayer: { event: purchase, has: [ecommerce.transaction_id] } }` under `must` needs a purchase push with that path. It takes `before`, `in`, `after` and `from` like `cookie`. Copy the paths from the `dataLayer` shapes in `--json`. See [Rules on dataLayer pushes](docs/cli.md#rules-on-datalayer-pushes).
- `deniedIdentifiers` is a built-in check. It fails when a hit carries `user_id`, `uid`, a hashed `user_data` field or another identifier while the matching consent signal is denied. It is `fail` by default. Set it to `warn` to keep the old exit code while you fix the cause.
- `earlyIdentifiers` is a built-in check. It warns when a hit sent before the first consent answer carries an identifier and its consent signal is unknown, for example a hashed email on a page with no Consent Mode default. It is `warn` by default, so the exit code stays the same. Set it to `fail` to fail the run.
- `consentModeSetup` is a built-in check. It warns when a Google hit shows a Consent Mode signal that was never set, for example a default without `ad_user_data` and `ad_personalization`. It reads the `gcd` value of each hit. It is `warn` by default. Set it to `fail` to fail the run.
- `consentModeOrder` is a built-in check. It warns when a `consent default` comes after `config` in the `dataLayer`, when a Google hit that denies a signal the banner decision grants goes out between the decision and the `consent update` push, and, with the scenario option `options.consentMode`, when the pushed setup differs from the one the scenario expects. It reads the recorded `dataLayer` pushes and the Google browser hits (their times and consent signals), and prints no pushed value. It is `warn` by default. See [consentModeOrder](docs/cli.md#consentmodeorder).
- `idHandover` is a built-in check. It warns when the GA4 client ID or session ID does not carry over between contexts, such as a checkout on another host or in a frame. It names the measurement ID and the contexts and never prints an ID. It is `warn` by default. Set it to `fail` to fail the run.
- `serverContainerRejected` is a built-in check for runs with `--server-container`. It warns when more than half of the browser requests to the container, and at least 2, get status 400 or higher or no answer. Its message gives counts and status codes and never a path or ID. It is `warn` by default. Set it to `fail` to fail the run.
- `serverContainerSilent` is a built-in check for runs with `--server-container`. It warns when the container runs without error, answers at least one browser request with a status below 400, does not reject most of them, and sends no vendor call that Tagreeve decodes. A `mustNot` that passed then reads cannot evaluate, unless it has a note of its own, is `sentBy: browser`, or is a `tag`, `dataLayer` or `cookie` rule. Its message gives counts only. On a silent run where the container logged lines, the record keeps fixed diagnostic categories with counts, never log text. It is `warn` by default. Set it to `fail` to fail the run.
- `identifierRoute` is a built-in check for runs with `canaries: true`. It fails when a fake click ID or the run's fake email or phone reaches a host outside the site while consent forbids it, and warns when only the page URL carries it. A pass means that nothing was found in the searched forms of the URL, body and decoded fields. Headers, including Referer and Cookie, are not searched. `builtins: { identifierRoute: warn }` makes every finding a warning.
- `earlyIdentityPush` is a built-in check. It warns when a `dataLayer` push carries the run's own test email or phone, or a hash of either, while consent is not given. It never prints the value. It is `warn` by default. Set it to `fail` to fail the run.
- `click` and `wait` take `{ role, name }` or `{ any: [selectors] }`, so a theme change does not break every scenario. `select` chooses an option of a `<select>` by value, then by label, and reads it back.

## Tracker list

In `stub` mode, Tagreeve stubs and records requests to a curated list of tracker hosts, so a pixel without a decoder no longer leaks to the vendor. The list is small, kept in the repo, and each entry links to the vendor's own docs. A listed request becomes a minimal hit with the vendor name, so rules, flags and `diff` work on it. Add your own entries with `--tracker-list`:

```json
[{"vendor": "acme", "host": "t.example.com", "paths": ["/collect"], "source": "https://docs.example.com/pixel"}]
```

```bash
tagreeve run scenario.yml --site https://staging.example.com --tracker-list trackers.json
```

`vendor` is a lowercase key you can then use in `expect` rules. `host` is an exact host or `*.domain`. `paths` is optional. See [docs/cli.md](docs/cli.md) for the matching rules.

## Safe by default

- **Known collection endpoints are stubbed by default.** Scripts load normally, but requests to known collection endpoints are recorded and answered locally. Unknown destinations pass through, so test hits can still reach vendors that way. Requests to hosts outside the site's registrable domain are flagged when they are `fetch`, `xhr`, `ping` or `beacon` requests, or images or other requests that carry a query or a body. They are flagged as `unknownDestination`, except requests to known Shopify platform hosts, which get the flag `platformHost` and never fail a run. Scripts, stylesheets, fonts and documents are not flagged. Requests a sandboxed `srcdoc` iframe sends while it loads can escape stubbing and recording (design §5.3). Tagreeve lets them through because blocking by host would stop vendor scripts from loading and make a broken setup look compliant. Use `--network live` to let everything through.
- **Fake identities.** Every run uses a generated test identity. Tagreeve flags any email, phone number or hashed identifier in a recording that does not belong to that identity.
- **No log-ins, and payments only as an opt-in test.** On a hosted site a log-in is always a handoff step for a person, who should use test accounts. A payment is a handoff step too, except for the opt-in `payment` step, which types a provider's documented test card after three checks: `--allow-test-payment <host>`, the host in your allowlist file, and the provider's test mode, which you declare for the host in that file or which the page shows inside the card form. Only loopback hosts, such as the fixture shop, may be automated through a fake payment form.
- **You own the data.** There is no Tagreeve-hosted service. Everything runs on your machine. The opt-in server container feature runs your own container in your Docker, and the container downloads its own configuration from Google as it always does.

## For agents

There is no MCP server. An agent uses the CLI: `run --json`, `diff --json` and `suite --json` print structured results. Every record has a stable ID, and every result names the run and step.

Tagreeve will not change GTM containers or sign in to Google. An agent that edits a workspace with a GTM API client (for example a GTM MCP server) passes the workspace preview values to Tagreeve for one run with `--gtm-override`.

## Packages

| Package | Job | State |
| --- | --- | --- |
| `core` | IDs, clock, record types, record schema version, JSONL run store, fake identity | 0.5 |
| `recorder` | Launch the browser, play steps, capture requests, responses, cookies and dataLayer events, GTM override, Done control, locators, `server` mode, server container | 0.5 |
| `decoders` | One plugin per vendor, with synthetic fixtures as tests | 0.5 (GA4, Google Ads, Meta, Meta Conversions API, Pinterest, Stape, server-container data client, tracker list; hit field names) |
| `consent` | Banner handling through DuckDuckGo autoconsent, Consent Mode probe, epochs | 0.1 |
| `expect` | Scenario format, expectations, `deniedIdentifiers`, diff engine | 0.5 |
| `cli` | `tagreeve run`, `diff`, `suite`, `report`, `baseline`, `server-container build`, `template web`, `template server`, `install-browser` | 0.5 |
| `gtm` | Tag-firing reporter templates (web, printed by `tagreeve template web`; server, printed by `tagreeve template server`) | web reporter in 0.6.0-rc.2; server reporter in 0.11.0 |
| `platforms/shopify` | Custom-pixel bridge, sandbox URL handling, checkout handoff | not built yet |

## Related tools

- **EDPS website-evidence-collector** records cookies and beacons, including before consent. Tagreeve adds vendor decoding, expectations and diffs. Tag reports are in the [tag reports guide](docs/guide/tag-reports.md).
- **DuckDuckGo autoconsent** handles consent banners. Tagreeve uses it.
- **Snowplow Micro** does local, assertable event collection for Snowplow trackers.
- **ObservePoint**, **DataTrue** and **Trackingplan** are commercial services for tag auditing and monitoring.
- **Avo**, **Segment Protocols** and **Amplitude Data** govern the schema of your own product events.

## License

[MIT](LICENSE)
