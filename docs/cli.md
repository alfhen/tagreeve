# CLI

## Install

```bash
npm i -g tagreeve
tagreeve install-browser
```

`npm i -g tagreeve` installs the newest final release, and `npm i -g tagreeve@next` the newest release candidate. The current release is `0.14.1`. The first Tagreeve release was 0.4.0-rc.1. Versions up to 0.3.0 were published under the old name, as the README explains. Tagreeve needs Node 22.18 or later.

You can also install a release from its git tag:

```bash
npm i -g --install-links github:alfhen/tagreeve#v<version>
```

Tags before `v0.4.0-rc.1` install the old command name, not `tagreeve`. `--install-links` is needed because without it npm 10 links the global package to a temporary clone that it then deletes. Installing from a branch such as main does not work. Only release tags carry a built `dist/`.

Or build a tarball in a checkout and install that:

```bash
pnpm install && pnpm build && pnpm pack
npm i -g ./tagreeve-<version>.tgz
```

`install-browser` runs the Playwright CLI that ships with Tagreeve, so the Chromium revision matches.

## Commands

### `tagreeve run <scenario.yml> --site <url>`

Plays the scenario in Chromium, records every request, decodes the hits, checks the expectations and writes one JSONL file.

| Option | Meaning |
| --- | --- |
| `--site <url>` | The site to test. Scenario paths are resolved against it. Without `--site`, `site` from `tagreeve/config.yml` is used. With neither, `run` exits 2 with `--site is required`. |
| `--config <file>` | Reads the project config from this file instead of `tagreeve/config.yml`. A file that does not exist exits 2. See "Project config". |
| `--network stub\|server\|live` | `stub` (default) answers known collection endpoints locally. `server` is `stub`, except that collection requests to the hosts in `options.serverHosts` pass through (see Rules on cookies). Sends from a page while it unloads are still answered in the page, also to those hosts. `live` lets every hit through and warns on stderr that hits reach real vendor accounts. Overrides `options.network` in the scenario. `live` is only allowed here: a scenario that sets `network: live` is an error, also when the command line passes `--network live`. |
| `--label <name>` | Names the run: 1 to 40 lowercase letters, digits or hyphens, such as `ca-307-live`. Anything else exits 2. Without `--out`, the folder is `tagreeve/runs/<YYYY-MM-DD>-<label>/`. With `--out`, the folder is used as given and the label is still stored in `Run.label`. The text summary starts with a `Label: <label>` line, and `--json` has `label`. Without a label there is no line and no key. |
| `--out <dir>` | Directory for the record. The default is `tagreeve/runs/<YYYY-MM-DD>/`, with the local date, and Tagreeve makes it when it does not exist. An `out` in the project config replaces `tagreeve/runs` and still gets the date and the label: `<out>/<YYYY-MM-DD>[-<label>]/`. The file is `<dir>/run_<id>.jsonl`. The note below is printed only when neither `--out` nor an `out` in the project config is set. If `./runs/` holds a `run_*.jsonl` file or a `suite_*` folder, `run` prints one note on stderr that records now go to the new folder, and the note names that folder with its real date. Pass `--out runs` to keep using the old one. |
| `--seed <n>` | Seed for the fake identity. Overrides `options.seed`. |
| `--headed` | Show the browser window. Scenarios with a `handoff` step are always headed. |
| `--viewport <W>x<H>` | Sets the browser viewport in CSS pixels, such as `390x844`. Each side is an integer from 200 to 4000. Anything else, including `mobile`, exits 2. Overrides `options.viewport`. It sets the window size only: the user agent and the client hints stay desktop, so a narrow viewport does not make the browser report itself as a mobile device. A site that checks the user agent or the hints still serves its desktop tags. The record has `Run.viewport` and the report header shows `Viewport`. |
| `--allow-test-payment <host>` | Lets a `payment` step type a payment provider's documented test card. The host must equal the `--site` host and be in the allowlist file. See Test payments. It needs `--site` on the command line: a `site` from the project config is not enough, and `run` exits 2 and names the flag. |
| `--net-log` | Launches Chromium with `--log-net-log` and records collection requests that no browser hook reports: sends from a frame while it unloads, and early sends from a sandboxed `srcdoc` iframe while it loads. They carry `captured: "netlog"` and no body. The initiator is `unload` when the request started after a navigation request (not the first page load or its redirects) and up to 1.5 s after its response, and `netlog` otherwise. An early `srcdoc` send on a later page can still be labelled `unload`. This is a guess from timing. Needs `--network live` on the command line: the command refuses it in `stub` mode with exit code 2, because those requests would leave the machine. The log is written to a private temporary directory, not the output directory, and removed when the run ends, including on SIGINT and SIGTERM. Off by default. See design §5.3. |
| `--autoconsent-rules <file>` | Extra autoconsent rules. Can be repeated. Without it, `tagreeve/autoconsent/*.json` is used, sorted by name, when the folder has `.json` files. A folder or a dangling link with a `.json` name is not listed. The flag replaces them. A default path of the wrong kind, such as a folder where a file is expected, is skipped like a missing one. A default path that cannot be read exits 2 with its relative path. |
| `--gtm-override <file>` | Runs the page against an unpublished GTM workspace build. See below. |
| `--tracker-list <file>` | Adds tracker entries to the built-in list. See below. Without it, `tagreeve/trackers.json` is used when it exists. The flag replaces it. A default file that exists but cannot be read exits 2 with its relative path. A default path of the wrong kind, such as a folder, is skipped like a missing one. |
| `--server-container` | Runs your own server container in Docker and records the calls it makes to vendors. Needs `--network server` (or `options.network: server`) and `options.serverHosts`, or it exits 2. It also exits 2 when a `serverHosts` entry without a path, a wildcard without a path included, matches the site host, because that would send every request to the site, the cart included, to the local container. Name the path the container is served under, such as `shop.example/path`. Every non-load request to a `serverHosts` host goes to the local container instead of the live one. These requests are recorded with `outcome: stubbed`, and their response is the local container's. Its vendor calls are decoded and checked like browser hits, answered locally and never sent on, apart from three Google requests that it needs to load its configuration. Each call is a request with `captured: "serverContainer"`, and a hit decoded from it has `via` when it links to a browser hit. The run waits up to 5 s after the last step for late calls. If the container does not start or ends during the run, the record is written with `Run.serverContainer.error` and the flag `serverContainerFailed`, and the exit code is 2. If the container ran with no error and no browser request to a `serverHosts` host was routed to it, `run` and `suite` print `Warning: No request reached the server container.` and the hosts on stderr, and a `suite` cell adds its name. A request that passed (a service worker took it) does not count, and neither does a send while the page unloads, which is answered in the page. A reject consent cell adds `A reject cell may send nothing by design.` The warning adds no JSON field. To find the host the site sends to now, look at the run's hits, or at the `firstPartySubdomain` and `unknownDestination` flags. Build the image first on arm64 with `tagreeve server-container build`. |
| `--server-container-config <file>` | The container config for `--server-container`, in a file with mode 0600. Without it the config is read from `TAGREEVE_SERVER_CONTAINER_CONFIG`. The config is a secret: Tagreeve never prints it or records it. |
| `--baseline [<file>]` | Compares the hits of the run with a baseline file made by `tagreeve baseline save`, after the expectations. Without a file, it uses `tagreeve/baselines/<scenario>.json`, and the `Defaults:` line and `--json` `defaults` name that path. Put the bare form after the scenario or at the end: a word after `--baseline` that does not start with `-` is taken as the file. A key or tuple on one side only is drift and makes the exit code 1. Hits that moved across one consent answer are a warning, not drift. A missing or invalid file exits 2 before the browser starts. See `tagreeve baseline`. |
| `--var <k=v>` | Overrides a variable the scenario declares under `vars`. A name the scenario does not declare exits 2. Can be repeated. A value can use another variable's `{name}`; it is filled until none is left. When a value holds a `{name}` that no variable declares and it fills the start or a `visit` path, directly or through another variable, the run exits 2 before the recorder starts. The error names the place, the variable and the name, and never prints the value. A value that the start and the `visit` paths do not use is not checked. A variable cycle in the start or a `visit` path exits 2. |
| `--json` | Prints a JSON summary on stdout instead of the text summary. |

`tagreeve run --help` prints this command's own help.

With `--server-container`, the text summary has a `Server container` line, for example `Server container: image ok; 7 vendor calls, 5 linked exactly, 1 probable, 1 unlinked; 3 requests forwarded to Google`, followed by what the local container does not show. Google's stock server container image has no Stape loader. Tagreeve sends a loader request to a `serverHosts` host for `/g/collect` or `/data` at its real path, so the GA4 client or the Data Client answers it. `Request.url` stays the loader URL the browser sent. The custom loader may sit under a path prefix, such as `/<prefix>/<loader id>`, in both the decoding and the unwrap. A loader request for any other path is sent as it is. The local run loses what Stape's hosting layer does with a loader request: its own headers, Cookie Keeper and any change to the path or body. It is not a Stape run. When it did this, the line adds `; <n> Stape loader request(s) sent as their real path`, and `--json` has the count in `serverContainer.loaderUnwrapped`. The record has `run.serverContainer.loaderUnwrapped` as `{ loader, requests, loses }`, set only when a request was sent this way. `forwarded` counts the requests the container itself sends to Google (its own pass-through requests), not browser requests. The rejected count is about browser requests to the server hosts, not the container's own calls. When [serverContainerRejected](#servercontainerrejected) warns or fails, the line gets `; <n> of <m> requests rejected` after the container counts. A failed container reads `failed (<error class>)`, and the stand-in container of the test seam reads `stand-in container (test seam)`. `--json` has `serverContainer` with `calls`, `exact`, `probable`, `unlinked`, `forwarded`, `notExact` and, when the container failed, `error`. `notExact` is `{ eventId: { none, noMatch, several }, clientId: { noClientId, noSameKeyHit, severalSameKeyHits, answeredBefore, concurrentRequest } }`: counts of why the calls that are not `exact` are not, with each such call counted once under each field. It holds no IDs and no values. The text line does not show it. The text summary lists hits per vendor and event, consent epochs, flags (`unknownDestination` and `firstPartySubdomain` grouped by host, `platformHost` as one line per platform with the request count, the host count and the request count by purpose, and `sandboxPageUrl` grouped by vendor, each with a count and up to three example paths, or one for `sandboxPageUrl`; `possibleRealData` and `possibleRealDataPush` are one line each, with a count; the `--json` summary keeps every flag), each expectation with PASS, FAIL or WARN (failures show the message; a passing built-in result shows its message only when it says something was not judged, such as a `consentModeOrder` note that an update gap or a stated default was not judged, and a passing rule result never shows one; every expectation shows up to five evidence IDs and a count of the rest), and the path of the JSONL file. When a result has a note, a `note:` line with fixed text follows its `PASS`, `WARN` or `FAIL` line. The `--json` summary has the note code in `note` on that result. The text holds no field values. A flag's request, in the text and in `--json`, reads `METHOD scheme://host/path?name&name`: query names only, never values, and a value-like query name or a bare query item reads `(other)`, and so does a path segment that looks like a value, such as an email, a phone number or a hash. The URL can be absolute, protocol-relative or relative. The URL runs to the end of the detail, or to ` as the page` in a `<vendor> received <url> as the page` detail, so a space inside it does not end it. The record keeps the full flag detail. The `result` records are appended to that file.

When the run recorded pushes to the `dataLayer`, the text summary has one line after the hits, for example `dataLayer: 14 pushes, 6 events (add_to_cart, purchase, view_item, …); shapes in --json`. The event list shows page events first, in alphabetical order, then `consent …`, `gtag …` and `gtm.*` labels. `--json` has `dataLayer: { pushes, steps: [{ step, events: [{ event, kind, frame, count, paths: [{ path, types, classes? }], ids }] }] }`. A group is one event name and push kind in one frame kind (`main`, `embedded` or `unknown`) in one step. `kind` is `gtag` for a `gtag()` command and `object` for any other push, so `gtag('event', 'purchase', …)` and `{ event: 'purchase', … }` are two groups. A `gtag()` call pushed as a plain object with the keys `0` to `n-1` (at most 16, and `0` a string) reads as the command it holds, with paths from position 2, or from position 1 for a `set` command. Keys that start with `gtm.` (GTM's own stamps, such as `gtm.uniqueEventId`) are ignored when the object is read as a command; any other extra key keeps it a plain object. `paths` are the key paths of the pushed object with the value types seen (`string`, `number`, `boolean`, `null`, `object`, `array`), and `ids` are the `dle_` records. An array index reads `[*]`, as in `ecommerce.items[*].item_id`. String leaves also have a sorted `classes` set: `empty`, `gid variant`, `gid product`, `gid other`, `uuid`, `hash`, `email`, `url`, `date`, `currency code`, `numeric`, `phone` or `text`, with the first matching class used. The GID classes describe Shopify IDs. Other types have no class, and the class contains no value. A key or event name that looks like a value, such as an email, a Shopify GID or a token, reads `(other)`. No pushed value is printed. `gtm.*` pushes have a count and no paths. A consent command shows as `consent default` or `consent update` with its signal names. A push of a known `gtag` command reads `gtag <command>` (`config`, `consent`, `event`, `get`, `js` or `set`), a push that starts with any other string reads `gtag (other)`, and a push with no event name reads `(no event)`. A group lists at most 200 paths and none deeper than 8 levels, and a cut group has no mark. The key is absent when the run recorded no pushes.

When the page sent tag reports, or the run has a `--gtm-override`, the text summary has a `Tags` line after the `dataLayer` line for each container and side, for example `Tags GTM-PWTEST1: 6 fired, 1 failed (13 Meta - PageView: failure), 1 expected did not fire (45 GA4 - Purchase)`. `fired` counts every tag that appeared in a report, failed ones included. A run with an override and no report from its container prints `Tags: no reports from GTM-PWTEST1. Install the reporter: tagreeve template web --json`. A server report gets its own line, for example `Tags GTM-PWTEST1/server: 2 fired`. `--json` has `tags: { "<container>" or "<container>/server": { side: "web" | "server", reports, fired: [{ id, name, nameFrom, count, statuses }], notFired: [{ id, name }] | null } }`. `nameFrom` is `report`, `expectedTags` or `null`; `count` is the number of report entries, and `statuses` counts them per status. `notFired` is set only for the web entry of the override container that sent a web report (an empty list when `expectedTags` is empty), and is `null` otherwise. A container with no report is `{ "reports": 0, "hint": "tagreeve template web --json", "side": "web" }` (the hint is for the web side only). A tag name that holds an email, a phone or another value reads `(other)`. The key is absent without reports and without an override. See [Rules on tags](#rules-on-tags).

Tracker list: `--tracker-list <file>` takes a JSON array of `{ "vendor", "host", "paths"?, "source" }` entries, with the same checks as the built-in list. `vendor` is a lowercase key that is not a built-in decoder key (`ga4`, `google-ads`, `meta`, `meta-capi`, `meta-gateway`, `meta-sgtm`, `pinterest`, `pinterest-capi`, `sgtm`), `host` is an exact host or `*.domain`, `paths` are path prefixes and `source` is an https link to the vendor's docs. In `stub` mode, a request to a listed path is stubbed for every resource type, and a request to a listed host without paths is stubbed unless it is a script, stylesheet, font or document load. A whole-host image or other request with no query and no body is stubbed but gives no hit. Each other such request becomes a minimal hit with the entry's vendor, the event and page when the URL has a common parameter for them, unknown consent and transport `tracker-list`. A listed vendor is a valid `vendor:` key in the scenario, and its requests are not flagged as `unknownDestination`. A request that a built-in decoder matches stays with that decoder. The file is read before the scenario, and a bad file exits 2. To stop the requests of the site's own host that `undecodedPayload` names, list that host with `paths`, for example `[{ "vendor": "shop-tag", "host": "shop.example", "paths": ["/api/collect"], "source": "https://example.com/shop-tag-docs" }]`. An entry with `paths` matches the path and every path under it, for every resource type, scripts and documents included, so `/api` also stubs `/api/cart`. Do not name a custom loader's path, because the loader may serve the tag manager library from it. An entry without `paths` would stub every data request to the site. `source` takes any https link, such as the docs of the tag. `localhost` cannot be listed, so run a local site on `127.0.0.1`.

Blocked vendor hosts: when a browser request to a vendor host fails with `net::ERR_CONNECTION_REFUSED`, `net::ERR_NAME_NOT_RESOLVED`, `net::ERR_ADDRESS_INVALID` or `net::ERR_BLOCKED_BY_CLIENT`, the record gets one `vendorHostBlocked` flag for that host, in every network mode. The flag names the host, its vendor keys, the number of failed requests and each code with its count, and holds no path, query or URL: `bat.bing.com (microsoft-uet): 3 requests failed: 2 with net::ERR_CONNECTION_REFUSED, 1 with net::ERR_NAME_NOT_RESOLVED. A DNS or ad-block filter on this machine may block it.` A vendor host is a host of a built-in decoder or library (Google, Meta and Pinterest domains, `s.pinimg.com`, `snap.licdn.com`, `www.redditstatic.com`) or a host of the tracker list in force, whatever the path. Tagreeve reads only the error code and makes no DNS lookup of its own. `run` prints the flag under `Flags`, `--json` lists it in `flags`, `suite` prints `Warning: <cell>: <detail>` on stderr for each cell that has one, and `baseline save` prints it. The flag never changes a result, a hit, drift or an exit code. A blocked `www.googletagmanager.com` stops the whole container, so every tag in it goes missing. Other codes, such as `net::ERR_ABORTED`, and server container calls are not counted. A blocked library host also stops the collection requests that its library sends, so the collection host gets no flag for them. A blocked Meta library host, such as `connect.facebook.net`, names `meta` and `meta-gateway`, because the library sends the gateway hits. For example, with `s.pinimg.com` blocked, the Pinterest library never loads and sends nothing to `ct.pinterest.com`. A request the page sends to a collection host without the library is not stopped, and gets its own flag if it fails with one of the codes above. Microsoft UET loads its library and sends its hits on one host, `bat.bing.com`, so that host gets the flag. When a vendor named in the flag has a whole-key `removed <vendor> ...` drift line, the text of `run --baseline` and the suite "Baseline drift" block end that line with ` (vendor host blocked)`. A `removed tuple`, `added` or `count` line gets no mark, because the key still has hits of that vendor. The mark is in text output only: `baseline.changes` in `--json` and `suite.json` stays unmarked.

First-party hosts: the registrable domain of `--site` is first party, so `--site https://www.shop.co.uk` does not flag `shop.co.uk` or `*.shop.co.uk` as `unknownDestination`. Data-carrying requests to those subdomains that no decoder matches are listed as `firstPartySubdomain` and do not fail the run. IP addresses and `localhost` are first party only as the exact `--site` host. In `stub` mode, a request that passed to the exact `--site` host with a base64 JSON object, or a base64 path with a query, in a query value is listed as `undecodedPayload` when no decoder or tracker list entry matches it. A payload that is not valid UTF-8 is read as Latin-1, as plain `btoa` writes text with `é`, and counts only when it is a JSON object. There is one flag per masked path, masked parameter name and kind, with the request count, and it holds no value and no decoded text. For a JSON payload the detail names `--tracker-list`, unless the path holds `(other)` or ends in a slash. For a path payload it says that the request looks like a custom loader request. `suite` prints the flag on stderr per cell. The flag never changes a result or an exit code. Scenario options:

| Option | Meaning |
| --- | --- |
| `cartRequest` | Regular expression matched against request URLs. In an `addToCart` step, a matching request counts as a cart change, for a site whose cart endpoint the built-in check does not know. |
| `network` | `stub` or `server`, the same as `--network`, which wins. `live` is not allowed in a scenario (it is a scenario error that names `--network live`). `stub` still lets an unknown destination through and `server` lets a hosted `serverHosts` host through, so a committed scenario can reach a real vendor account. |
| `viewport` | `{ width, height }`, integers from 200 to 4000. The same as `--viewport`, which wins. See the `--viewport` row for what it does not change. |
| `firstPartyHosts` | List of hosts or `*.domain` wildcards that are also first party, for example `['i.guim.co.uk', '*.shopifycdn.com']`. A wildcard matches subdomains, not the bare domain. |
| `platformHosts` | Shopify-specific. `false` flags requests to known platform hosts (Shopify's CDN and telemetry hosts (`cdn.shopify.com`, `cdn.shopifycloud.com`, `monorail-edge.shopifysvc.com`, `*.shopifysvc.com`) and the Shop Pay hosts (`pay.shopify.com`, `shop.app`)) as `unknownDestination` again. The default is `true`: they get the flag `platformHost`, which is listed in the summary and the report and never fails a run. |
| `withdrawWith` | A selector for the site's cookie settings link, for example `"#cookie-settings"`. `suite --consent` needs it for the `withdraw` state, where the cell clicks it to reopen the banner. See `suite`. |
| `withdrawWait` | How long the `withdraw` cell of `suite --consent` waits between the accept and the click on `withdrawWith`: a duration with a unit, such as `withdrawWait: 3s`, from `0s` to `60s`, default `1s`. A bare number is refused. A longer gap keeps a hit the accept triggered out of the withdrawn epoch. It has no effect in the other cells. |
| `canaries` | `true` puts six fake click IDs, `gclid`, `gbraid`, `wbraid`, `fbclid`, `msclkid` and `ttclid`, on the start URL, each `TEST-<PARAM>-<seed>-<cell>-0001`. The run then searches every request to a host outside the site for them and for the identity's email and phone, and adds the `identifierRoute` check. A start URL that already has one of these parameters exits 2, also when a tab, newline or carriage return is hidden inside the name. A `#` in the start URL, written or from a variable, keeps the canaries before it. The search also matches the padded Base64 form of a hashed value and a canary value followed by `=`. See [identifierRoute](#identifierroute). |
| `identifierRouteAllow` | List of hosts or `*.domain` wildcards whose `identifierRoute` routes are not judged, for example the consent tool's own hosts: `['*.cmp.example']`. A wildcard matches subdomains, not the bare domain. See [identifierRoute](#identifierroute). |
| `unloadGapIgnore` | List of dataLayer event names or `*` globs, for example `['consent_*']`, that the `unloadGap` warning never reports. The warning covers frame pushes shortly before a navigation and before the run ends. Use it for custom events that are not meant to produce a hit. |
| `serverHosts` | List of hosts or `*.domain` wildcards for `--network server`. An entry may end in a path prefix of one to four segments, such as `shop.example/path`, for a container that sits under a path on the site's own host. It matches a URL when the host matches and the path equals the prefix or continues it after a `/`, and the path is case-sensitive. With `--server-container` the prefix is removed before the request goes to the container, so `/path/g/collect` goes as `/g/collect`, and the longest matching prefix wins. A request on the same host outside the prefix does not go to the container. A segment holds letters, digits and `. _ ~ -`, with no `*`, query, `#`, trailing `/` or `.` and `..` segment. Collection requests to them pass through, and every other one is still stubbed. A host other than `localhost`, `127.0.0.1` or `::1` prints a warning on stderr. With `--server-container` the warning says that, of the requests to those hosts, library loads and script, stylesheet, font and document loads reach the network, and that the other requests go to the local container. A wildcard on a public suffix (`*.com`), a vendor host (Google, Meta, Pinterest) and a tracker-list host are scenario errors. `server` mode without `serverHosts` exits 2. A `pagehide` or `visibilitychange` send to a server host is answered in the page, so the cookies it would set are not seen. A passing cookie rule in `server` mode can miss them. |
| `allowUnknownDestination` | `true` allows every unknown destination. A list of hosts or wildcards allows only those, and every other unknown destination still fails. |
| `consentMode` | The Consent Mode setup the scenario expects. For scenarios only: `tagreeve/config.yml` refuses it as an unknown option. A mapping with at least one of these keys. `mode`: `basic` or `advanced`. `default`: `denied`, `granted`, or a mapping of `ad_storage`, `analytics_storage`, `ad_user_data` and `ad_personalization` to `granted` or `denied`; `denied` and `granted` mean all four. `accept`: the signals an accept grants, from the same four, all four when absent. `region`: up to 20 region codes such as `DK` or `US-CA` that the scenario expects a regional default for. A bad key or value is a scenario error that names the key. See [consentModeOrder](#consentmodeorder). |
| `builtins` | Severity per built-in check: `fail` (the default) or `warn`. The names are `unknownDestination`, `sandboxPageUrl` (Shopify-specific), `possibleRealData`, `deniedIdentifiers`, `earlyIdentifiers`, `consentModeSetup`, `consentModeOrder`, `consentStateMismatch`, `earlyIdentityPush`, `idHandover`, `doubleSend`, `clickIdHandover`, `serverContainerRejected` and `identifierRoute`. `earlyIdentifiers`, `consentModeSetup`, `consentModeOrder`, `consentStateMismatch`, `earlyIdentityPush`, `idHandover`, `doubleSend`, `clickIdHandover` and `serverContainerRejected` are `warn` by default and every other check is `fail`. Any other name or severity is a scenario error. See [Exit codes](#exit-codes). |
| `dataLayerNames` | List of up to 8 global names, for example `[myLayer]`, that the recorder hooks besides `dataLayer`. Use it when the container loads with a custom `l=` name. Each name is a plain identifier of up to 64 characters (letters, digits, `_`, `$`), and not `location`, `Shopify`, `__proto__`, `constructor` or `prototype`. A push to a named layer is recorded with `layer` set to its name. A global is hooked only when it is absent or a configurable array. Without the option, a Google loader with an `l=` name that is not hooked gives one `dataLayerNotHooked` flag that names the option. The flag lists each missed name once, at most five, and says how many more there are. A name that is not a plain identifier, or that looks like a value, reads `(other)`. |
| `identifierFields` | List of field names or `*` globs, for example `['visitor_key', 'x_*']`, that `deniedIdentifiers` and `earlyIdentifiers` treat as analytics identifiers, matched against the field names of each hit. |

Locators: `click` and `wait` take a selector string, or a mapping:

```yaml
- click: { role: radio, name: "White (01)" }
- click: { any: ['[role=radio][title$="White (01)"]', 'text=White (01)'] }
- wait: { role: button, name: "Add to cart" }
```

`role` and `name` are Playwright's `getByRole(role, { name })`. `exact: true` (with a `name`) matches the whole name. `any` is a list of selectors. The step uses the first one that matches an element within the step timeout, and the step record stores its position in `locator` (the step label is not changed). `any` cannot be combined with `role`. `fill`, `select` and `addToCart` take selector strings only. When a `click`, `wait` or `addToCart` times out, the error lists up to ten buttons, radios, checkboxes, links, tabs and options on the page, as role and accessible name cut at 60 characters, for example `Controls on the page: button "White (01)", button "Black (02)".` The names are accessible names from the accessibility tree, and for a button or link that is usually its visible text. An `addToCart` timeout lists the button controls first and then the other controls in page order, still at most ten, so links and other controls above a button no longer push it out of the list. Past ten buttons, the rest are still cut. `click` and `wait` timeouts keep page order. No other page text and no form value is listed. A name that is an email, has a run of 6 or more digits or looks like a hash is printed as `(hidden)`. For a `role` locator with the role button, radio, checkbox, link, tab or option, the list holds only the controls of that role, closest name first, for example `Closest radio controls: "White (01)", "Black (02)".` The order uses shared words, then shared prefix length, then edit distance, and ties keep page order. If the page has no control of that role, the error says `No radio controls on the page.` and then gives the general list. Any other role, such as `textbox`, gets the general list. No list is made while a handoff is waiting.

`wait` also takes a URL: `wait: { url: "*/thank-you*" }` waits up to the step timeout for the top-level URL of a page to match. `timeout` sets another limit for this step, a duration such as `2s`, `90s` or `2m`: `wait: { url: "*/thank-you*", timeout: 90s }`. `url` takes no other key. Selector and locator waits do not take `timeout`. A string is a path glob (`*` is any run of characters), matched against the path and query. `{ url: { matches: "^https://.*/thank-you$" } }` is a regular expression matched against the whole URL. The URL of any open page can match, not only the first, like `handoff until`, so a checkout that opens payment in a popup still works. When the step times out, the message ends with the controls that block submission on those pages (when the last `click` step before the `wait` clicked a submit control inside a form, only the controls of that form; in every other case, all of them). A click on an element inside a submit button, such as a `<span>` in a `<button type="submit">`, counts as a click on the button. When the remembered form is no longer in the page, for example because the submit reloaded it, the list holds every blocking control of the page as it is then, for example `page did not reach /thank-you* within 30s. Blocking controls: checkbox "terms" (required, not ticked).` The reasons are `required, not ticked` (a required checkbox that is not ticked), `invalid` (the control fails its `validity`) and `aria-invalid`. Each entry shows the role or input type, the name and the reason. The name is the `aria-label`, else the `name`, else the `id` of the control, never text from the page, never the value, placeholder or error text, and at most ten are listed. A control with none of the three shows its kind only. A role or input type outside the known list reads `control`. A name that looks like an email, a hash or a run of six or more digits reads `(hidden)`, and a name longer than 60 characters is cut. Only the top-level document of each page is read, never a frame. Tagreeve does not tick the checkbox.

A `fill` entry can be optional: `"input[name=phone]": { value: phone, optional: true }`. If the field is not attached and visible within `options.optionalTimeout` (default 2s, from 100ms to 30s), the step skips it and goes on. The record lists the selectors in `Step.skippedFields`, never a value. The text summary prints `SKIPPED FIELD <selector> (not present)` under the step, and `--json` has `skippedFields`. A field that is present but cannot be filled (disabled, read-only, wrong type) still fails the step. Only `fill` has the optional form.

`select` chooses an option of a `<select>`: `select: { "select[name=countryCode]": DE }`. It matches the option value first, then the option label. Quote a number (`"01"`), because YAML drops leading zeros and the step is refused otherwise. After the change it reads the select back. If the option is not selected, the step fails with `value not applied (still: <option label>)`. A select that is a card field (for example `autocomplete=cc-exp-month`) fails with the same handoff message as `fill` on a site that is not on this machine. The chosen option value and label join the run identity as extra values under the rule below, so a hashed country can match in `identity.hashesMatch`. `fill` on a select still works as before.

Run identity: a run has a seeded fake identity (name, email, phone, address). In `fill`, a value that is an identity field name (`email`, `firstName`, `lastName`, `phone`, `address1`, `city`, `zip`, `country`) types the generated value. Any other value is typed as written, and it joins the run identity as an extra value. Its hash is then not reported as `possibleRealData`, and it can match a hashed name or address value in `identity.hashesMatch`, for example a city such as `Berlin` that the generated address cannot replace. An extra value never matches a hashed email or phone. A value joins the run identity only after it is typed into a field that is not a card or password field, whatever the selector: Tagreeve checks the field when it fills it. If the run stops before that, the value is not in the run record. A scenario can also set identity fields itself with a top-level `identity` key. It replaces the generated value, so `fill` and `identity.hashesMatch` use it:

```yaml
identity:
  country: SE
  phone: "+46701740620"
```

`identity.country` picks the format of the generated name, address, zip and phone. A two-letter value is upper-cased. US, SE, GB and DE have a format. Any other country keeps US-shaped data under its label, and the run prints `Warning: identity.country DK has no local format; name, address, zip and phone are US-shaped`. Zips come from Faker patterns (GB from a UK postcode pattern) and can be real postcodes. A postcode alone is not personal data.

Use fictional numbers and `example.com` emails only. A phone number inside one of these ranges set aside for fiction gets no warning, and any other number does. The warning says why the number looks real and which range to use for the country, for example `looks like a real phone (it is not in a fictional range and its mobile prefix is a real one for DE); use +49 30 23125000 to 23125999`. The warning never fails a run:

- US: 555-0100 to 555-0199, from [NANPA](https://www.nationalnanpa.com/).
- Sweden: 070-174 06 05 to 070-174 06 99, from [PTS](https://pts.se/).
- Germany: 030 23125 000 to 999, from the [Bundesnetzagentur drama numbers](https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/DramaNumbers/artikel.html).
- UK, from the [Ofcom drama numbers](https://www.ofcom.org.uk/phones-and-broadband/phone-numbers/numbers-for-drama): 07700 900000 to 900999, 020 7946 0000 to 0999, 01632 960000 to 960999, and 0xxx 496 0000 to 0999 for Leeds, Sheffield, Nottingham, Leicester, Bristol, Reading, Birmingham, Edinburgh, Glasgow, Liverpool and Manchester.

The warning covers numbers written as `+` and digits, and the common US shapes. Values that a person types during a `handoff` step are unknown to Tagreeve. To have them count as the run identity, declare the same value under `identity`, or the run reports their hashes as `possibleRealData`.

`identity.hashesMatch` reads hashed email and phone values from Meta, Meta Conversions API events (`meta-capi`) and the server container's data client (`sgtm`), and hashed email values from Pinterest and from Pinterest Conversions API events (`pinterest-capi`, the first value of `user_data.em` only). A Conversions API field with several values, such as `em: [a, b]`, is checked value by value: the first is the hit param `hashedEmail` and the others are `hashedEmail.1`, `hashedEmail.2` and so on. The other Conversions API fields (`fn`, `ln`, `ct`, `zp`, `country`) are indexed the same way, for example `user_data.city.1`. On a `meta-capi` hit, a filter on `ids.hashes.<field>.matchesIdentity` is computed from the run identity and the record keeps null; it is true when every value of the field matches the run identity, and false when one does not. Only `sgtm` may send city, postal code and country as plain text; on a Conversions API event a plain `ct`, `zp` or `country` fails the check. On an `sgtm` hit it reads `user_data` (`email_address`, `phone_number`, `first_name`, `last_name`, `street`, `city`, `postal_code`, `country`, at the top level or under `address`) and shows each as the hit param `user_data.<field>`.

When a hit carries no identity field at all, the message says so, and that matching done server side, for example by a conversions API, is not visible to Tagreeve. A hit with fields that do not match keeps `Not matching: <field>`. When a hit carries only plain city, postal code or country, the message says it carried no hashed identity field. When a Meta hit carries only other fields, such as `fn` or `ln`, it says the hit carried no hashed email or phone, and names those fields. Tagreeve does not check them.

`identity.hashesMatch` cannot be in the same entry as `body.has` or `body.only`. Use two entries.

On an sgtm hit, every hashed user_data field that the hit sends must match the run identity, not only email and phone. On a `meta-capi` hit, `em`, `ph`, `fn`, `ln`, `ct`, `zp` and `country` are all checked, and a plain `ct`, `zp` or `country` fails. On a Meta hit, only the hashed email and phone are checked. On a Pinterest hit, only the hashed email is. A field that the hit sends empty, or does not send, is skipped. On an `sgtm` hit, a city, postal code or country sent as plain text is skipped, because Google's user data format allows that. If one field is wrong, the rule fails, and the message names the hit params that do not match and the fields that do, for example `Not matching: user_data.country. Matching: email, first name and last name.` A field name that looks like a value, such as an email address, a phone number or a long digit run, is shown as `(other)`, so no value is printed. A site can add a value that the scenario did not type, such as the country of its default market. Declare that value under `identity`, for example `identity: { country: SE }`, so that its hash matches.

To withdraw consent, reopen the banner with a `click` on the site's cookie settings link, then answer it with `consent: reject` (`consent: withdraw` is the same answer). Without the click the step fails with "banner not shown (withdraw needs the banner reopened first)".

```yaml
steps:
  - consent: accept
  - click: "#pw-cookie-settings"
  - consent: withdraw
```

`addToCart` clicks the selector and then needs proof that the cart changed: a cart request, or an `add_to_cart` dataLayer event. Cart requests it knows are a Shopify POST to `/cart/add`, `/cart/change` or `/cart/update` and a GET of `/cart/add?id=`, a POST to `/cart` (Hydrogen), Magento `/checkout/cart/add/...`, WooCommerce `?wc-ajax=add_to_cart` and a Storefront `cartCreate` or `cartLinesAdd` mutation. A request counts once its response arrived with a 2xx or 3xx status (a form POST often answers with a redirect). A request that is still pending, failed or got a 4xx or 5xx response does not count. Without proof the step fails with "click did not add to cart", for example when the click only opened a variant picker. When a cart request of the step got a 4xx or 5xx answer, the message names it: `click did not add to cart: the store answered 429 (rate limited) to /cart/add.js`. A 429 adds ` (rate limited)` after the status. With several such answers the last one is named, and the path shows value-like segments as `(other)`, with no query, host or body. For a cart endpoint it does not know, set the `cartRequest` option, or use a plain `click` step, which checks nothing. Through the library, `cartCheck` and `cartTimeoutMs` in the play options replace the check and the 5 s wait.

A `handoff` step waits for a person. In the headed window a small pill with the handoff text and a **Done** button sits in a corner of the top document. Click Done, or press Enter in the terminal: the first of the two ends the wait. The pill is a closed shadow root on one element, `#tagreeve-handoff`, installed by a context init script. It is not drawn in sandboxed iframes, it survives navigations during the handoff, and it makes no network request. While the wait lasts, the terminal prints `Still waiting for the handoff: <text>` every 60 seconds. All handoff text (the instructions, the Enter prompt, the reminder and the end message) goes to stderr, with or without `--json`, so stdout under `--json` holds only the JSON. The host is a child of `<html>`, a sibling of `<body>`, and its styles are inline with `!important`, so `body { display: none }` does not hide it. The pill is part of the page, so a page can still hide it (a script that edits the element, or a rule such as `html { display: none }`), and a capture-phase listener on `window` or `document` sees a click on it. The pill is at most `min(420px, 100vw - 32px)` wide, so it keeps 16 px of room on each side of a narrow window. Its corners have a 14 px radius. The label uses the room the pill has left after the padding, the gap and **Done**, and wraps to at most four lines. A longer text is cut after the fourth line with an ellipsis, and the full text is in the `title` of the label. **Done** is a button as high as the pill, at its right edge, and it stays whole. It does not move when a page control is under it, but you can drag it. Enter in the terminal is the fallback when the pill is hidden.

A handoff can end by itself. Write it as a mapping:

```yaml
- handoff:
    text: "Pay with the test card."
    until: { url: "/thank-you*" }      # or { role: heading, name: "Thank you" }, { selector: "#order" }
    settle: 10s
    timeout: 10m
```

`until` takes the URL forms of `wait`, or a locator (`role` and `name`, `any`, or `selector`) that must be attached and visible on any open page. When it holds, recording goes on for `settle` (5 s by default), the terminal prints `Handoff ended: reached <until as written>`, and the step ends. Done and Enter still work, also during `settle`. `settle` needs `until`. `timeout` has no default and also works without `until`. When it runs out, the step fails with `handoff did not reach <until> within 10m` (`handoff timed out after 10m` without `until`). The step record's `handoffEnd` is `done`, `enter`, `until` or `timeout`. The string form `handoff: "text"` is unchanged.

During a `handoff` step, requests that are not tracking hits are stored without their body and query values (`redacted: handoff`), so passwords typed by the person are not kept. For those requests the query values of the frame URL and of the `Referer` and `Origin` headers are redacted too. Later requests that are not redacted keep the page URL as it is.

Payments and log-ins are handoff steps on any host other than `localhost`, `127.0.0.1` or `::1`. Filling a card or password field on another host fails the run.

**Test payments.** One opt-in exception: a `payment` step may type a payment provider's documented test card on a hosted store. Log-ins are never automated.

```yaml
- payment: { provider: shopify-bogus, card: "1" }
- click: { role: button, name: "Pay now" }
- wait: { url: "*/thank-you*" }
```

The providers are `shopify-bogus` (cards `1`, `2`, `3`), `shopify-test` (the test card numbers in Shopify's docs) and `fixture` (Tagreeve's own fixture shop, loopback sites only). Any other card value is a scenario error. Expiry and CVC are fixed values from the provider's docs. The name on the card is the run's fake name. These checks all pass before anything is typed, or the run exits 2 or the step fails:

1. `--allow-test-payment <host>` names the exact `--site` host. A scenario with a `payment` step and no flag, or with a flag for another host, exits 2 before the browser starts.
2. The host is in the user-level file `$XDG_CONFIG_HOME/tagreeve/test-payment-hosts.json`, or `~/.config/tagreeve/test-payment-hosts.json`. It is a JSON array. Each entry is an exact host, or an object `{ "host": "shop.example.com", "testMode": "shopify-test" }` that declares the store to be in test mode for that provider. The file may mix both. A declaration applies to that host and that provider only. An unknown provider id, a loopback host or the `fixture` provider in a declaration is an error that names the file and the entry number. The file must not be writable by group or others. Otherwise the run exits 2 before the browser starts.
3. At the step, the page is on the allowed host and each card frame is served from the provider's card host. Then, with no declaration for the host and the provider, the provider's test-mode marker must be visible inside the nearest element that holds every card frame. Text elsewhere on the page does not count. Otherwise the step fails with `test mode not detected` or `card frame not found (<field>): <reason>`, where the reason is `not found`, `not visible`, `served from another host` or `served from another path`. When a card frame stops answering before the step can read it, the step fails with one of two messages. While Tagreeve looks for the card frames, it is `card field <field> could not be filled: the card frame could not be read`. While it reads the test-mode marker, it is `test mode could not be checked: the card frame could not be read`. The frame lookup and the test-mode check end by the shorter of the step timeout and 5 s. The fill of every card field shares the step deadline, so the step ends within one step timeout plus the grace. Each of these waits ends at most 500 ms after its deadline, and the grace does not restart at each wait inside it. After `test mode not detected` the error adds a line that shows the declaration to write in the allowlist file. The line names the provider of the step that failed, and appears only when the allowlist file would accept that entry. When the failed step cannot be identified, the line lists each distinct provider of the scenario's `payment` steps that the allowlist would accept, joined with ` or `.

The step types into the first matching card iframe that is visible and served from the card host at the document path of that field (on Shopify, `number-ltr.html`, `expiry-ltr.html`, `verification_value-ltr.html` or `name-ltr.html`, with `-rtl` accepted), and into the one visible input in that frame that has the field's `autocomplete` or `name`. A frame with the right title and host but another path is skipped, and the step fails with `card frame not found (<field>): served from another path: /build/<hash>/foo.html`. It resolves the input first and checks the frame's host and path again before each short fill try, so a frame that navigates during the fill gets no typing. If the frame has moved to another host or path, or to another document that is also accepted, while the step counts or fills the input, the reason is `the card frame is gone or not served from the card host`. The same reason is given when the input has left the page during the fill. The path in the input count reason is the path of the document that was counted. If a field does not have exactly one matching visible input at the step deadline, the step does not guess: it fails with `card field <field> could not be filled: 2 visible inputs match in /build/<hash>/number-ltr.html: [name=number autocomplete=cc-number type=text] [name=number-copy autocomplete=cc-number type=text]`. The number is the count of visible inputs that match the field's selector. The list shows every visible input in the frame, so it can hold inputs that do not match. For each one it gives the `name`, `autocomplete` and `type`, never a value, and a typed value inside an attribute is replaced with `[value]`. If the card frame stops answering while Tagreeve reads the frame state during the fill, the step fails with `card field <field> could not be filled: the card frame could not be read`. If it stops answering after the deadline, when the step builds the input count reason, or when the read of the input attributes fails, the reason is the input count form with `inputs not readable` in place of the list, for example `2 visible inputs match in /build/<hash>/number-ltr.html: inputs not readable`. Any other fill error keeps its first line as the reason, with every typed value removed.

The step has its own code path. `fill`, `select` and `evaluate` still refuse card fields on hosted pages. From the first key until the run ends, every request that is not a tracking hit is stored without its body and query values (`redacted: handoff`), including the card submit that the later Pay click sends. No card number, expiry or CVC goes into a record, a message, the summary or the report. The step record has `payment: { provider, mode: "test", testMode }`, set after the first key is typed, where `testMode` is `declared` or `marker`. The text summary prints `TEST PAYMENT: <provider> on <host> (test mode declared)` or `(test mode on page)`, and `--json` has `testPayment: { provider, host, testMode }`. The gates stop mistakes. They do not stop a person who sets all three on purpose.

A `host:` rule in `expect` matches the request's host with its port (`127.0.0.1:4173`) or its bare hostname (`127.0.0.1`). It is an exact, case-sensitive match on one of these forms. An IPv6 host may be written with or without brackets (`::1`, `[::1]`, `[::1]:4173`). `ids.hashes` matches a hit with any hashed ID present, and `ids.hashes.<param>` and `ids.hashes.<param>.matchesIdentity` read one hashed parameter. Any other name under `ids.hashes` is a scenario error. A `possibleRealData` failure gives the number of findings, then groups them by place and host: `<place> at <host> x<count>`, with no ` at` when there is no host. Groups are sorted by count, then by text. The message shows five groups and `and <n> more group` (`groups` when n is above 1). A finding with several places counts once in each of its groups. A group whose findings are all first party, by the registrable domain of the run's site or `firstPartyHosts`, ends with `(first party)`, whatever its place. A shown marked group adds the sentence `A value sent to a first-party host may come from the landing URL.` once at the end of the message. A flag from a 0.11 record has no `realData` field and is its own group, shown with its detail. The flag detail still lists the first five places of one request, and `realData` on the flag holds all of them. Each finding names where the value was found: the hit parameter path (for example `user_data.country`), a query parameter, `the URL` or `the body`. A finding for a request also names the request host, as in `in hx at px.tracker.example.com`. It never prints a full URL or a path. A query parameter name or a host label that reads as a value prints as `(other)`. When the labels before the host's last two hold an email or a phone, they print as one `(other)`, and each of the last two prints as it is or as `(other)` if it reads as a value. A host that still reads as an email or a phone after this, such as a phone split on dots across its last labels, prints whole as `(other)`. This holds when a label that reads as a value is joined by a hyphen to the first group of the phone, such as `123456-555.123.4567.example`. A JSON or form body is scanned leaf by leaf, and a finding names the path (for example `customerHashed.country`). A body that is plain text, or a form body with names only, is `the body`. A multipart body is split into parts, and a text field is scanned and named by its field name. A binary part is skipped only when the body is binary as a whole. In a body that is text as a whole, every part is scanned, whatever its own content type says. Any other body with several lines is checked line by line. A path segment that looks like a value prints as `(other)`. A name that holds an email- or phone-shaped value prints whole as `(other)`. A finding does not hold the value it found. The event ID that Meta's gateway plugin makes, `ob3_plugin-set_` and 64 hex characters in any letter case, is not a finding when it is the whole value of `eid` in a `meta` request or of the top-level `event_id` in a `meta-gateway` request. Any other value in those fields, that form in any other field, in another vendor's request or in a nested `event_id`, and a `dataLayer` push, are still scanned. In a request to `connect.facebook.net` with the path `/log/error`, which is the error report of Meta's library, the 64 hex characters after `hme=` are not counted, also when the `=` is percent-encoded. That is the build hash of the library's config script, which the report copies into its trace. Any other hash or personal value in the same report is still reported. The same 64 hex characters are not counted when Meta's config URL (`http` or `https`, the host `connect.facebook.net`, the path `/signals/config/<digits>` and a query) is a whole value: the request URL, a query, form or multipart value, or a JSON string at any depth, including a JSON string that holds JSON. The URL may be written with `\/` or percent-encoded once or twice. A hash under another name on that URL, another host, path or name, a longer hex run, and a config URL inside longer text, such as a stack trace, are reported as before. A body or part is skipped when it has a `content-encoding` other than `identity`, a binary content type, or 10% or more control or replacement characters in 16 or more characters, whatever its content type. A text body padded with many control characters is skipped for that reason, which is a known trade-off. The URL is still scanned. The recorder scans each `dataLayer` push in the same way, key by key. A push with a value that is not from the run identity gets a `possibleRealDataPush` flag, with the push ID and the step in `recordIds`. Its detail says how many values of which kinds were found and names the key paths as above, never a value. This flag only warns: the `possibleRealData` check does not count it, and it never changes the exit code. The text summary shows one `possibleRealDataPush: x<n>` line, and `--json` keeps every flag. Push flags exist only when the recorder writes them during `run`. Nothing adds them to a stored record.

### Rules on payload fields

`body.has`, `body.only` and `body.ignore` check which fields a hit sent. They read the names of the non-empty fields in the whole decoded payload: the query string, a JSON or form body, and the decoded `dtdc` object. The keys are called `body.*` even so. Only names are read and shown. A value never appears in a rule, a message or the evidence.

```yaml
expect:
  mustNot:
    - { vendor: sgtm, body.has: [email, phone, "user_data.*", "cookie*"], in: epoch(denied) }
  must:
    - { vendor: sgtm, event: page_view, body.only: [event_name, page_location, page_title, page_referrer] }
```

- `body.has` is a list of field names. A hit matches when it has any of them. Nested names use dots (`user_data.email_address`) and array items collapse to `[]` (`items[].price`). A name may use `*` for zero or more characters, so `cookie*` matches `cookie` and `cookie_data`. A name that starts with `**.` is a leaf name: `**.email` matches `email`, `customerHashed.email` and `a.b.email`, on a dot boundary, so not `useremail`. This differs from `*.email`, which needs a dot and misses a top-level `email`.
- A plain name with no `*` matches a top-level field only. When it matches nothing, but a nested field ends in that name, the message adds `no top-level match; nested fields with this name: customerHashed.email` and the result has `note: nestedNameOnly`. The outcome does not change. Use `**.email` to match at any depth. The other keys of the entry (`vendor`, `event`, `in`, `before`, `after`, `count` and so on) select the hits first.
- `body.only` is an allowlist. It is not part of the match. The other keys select the hits, and the entry fails if any selected hit has a field outside the list and outside the default ignore list of its vendor. This holds under `must` and under `mustNot`. Under `must`, no selected hit (or too few for `count`) also fails. The message names the hit and the fields, for example `hit_x has fields outside body.only: email, phone (2 of 14)`.
- `body.ignore` adds names to the ignore list of one `body.only` entry. It is only valid with `body.only`.
- Each is a non-empty list of names of at most 64 characters. `body.has` and `body.only` cannot be in the same entry. Anything else is a scenario error with a line number.
- A rule without these keys never reads fields.

A rule that cannot see the whole payload does not pass. If a selected hit has no recorded field names (a record from before schema version 2), the result is `cannot evaluate: field names not recorded`. If a selected hit has a body that was cut at 64 KiB, or a JSON body that did not parse, the result is `cannot evaluate: body not fully recorded`. This applies to `must` and `mustNot` alike, unless a field that is visible already decides the rule (a listed field in a cut body is a plain failure). The result carries `note: fieldsNotRecorded` or `note: cannotEvaluateBody`.

Default ignore lists for `body.only`, by vendor of the hit. A vendor that is not listed has no default list. A name may use `*`.

| Vendor | Ignored fields |
| --- | --- |
| `ga4` | `v`, `tid`, `gtm`, `_p`, `_s`, `sid`, `sct`, `seg`, `dl`, `dr`, `dt`, `en`, `cid`, `ul`, `sr`, `_eu`, `_et`, `gcs`, `gcd`, `npa`, `dma`, `dma_cps`, `are`, `frm`, `pscdl`, `tfd`, `ec`, `uaa`, `uab`, `uafvl`, `uam`, `uamb`, `uap`, `uapv`, `uaw`, `_ss`, `_fv`, `_nsi`, `_c`, `_ee`, `_z`, `_gaz`, `tag_exp`, `_tu`, `ngs` |
| `meta` | `id`, `ev`, `dl`, `rl`, `if`, `ts`, `sw`, `sh`, `v`, `r`, `ec`, `o`, `fbp`, `it`, `coo`, `rqm`, `ler`, `cdl`, `plt`, `pmd[*]`, `expv2[*]`, `cs_est`, `a` |
| `meta-capi` | `event_name`, `event_time`, `event_id`, `event_source_url`, `action_source` |
| `meta-gateway` | `website_context.*`, `smart_setup.*`, `event_meta_info.*` |
| `meta-sgtm` | `user_agent`, `meta_data.ad_storage`, `meta_data.ad_user_data` |
| `pinterest-capi` | `event_name`, `event_time`, `event_id`, `event_source_url`, `action_source` |
| `sgtm` | `v`, `tid`, `event`, `en`, `dtdc` |

`meta-sgtm` covers one request format: a Meta web tag request to `<path>/s?a=<base64 JSON>` with an event name, an event ID and a pixel ID in `meta_data`. It does not cover every Meta event that reaches a server container. The hit keeps the event name, the pixel ID, the event ID and the page URL. `_fbp` and `_fbc` are recorded as present only, and `fields` holds names, never values. Consent is `unknown`.

The lists are exported from `@tagreeve/decoders` as `GA4_BODY_ONLY_IGNORE`, `META_BODY_ONLY_IGNORE`, `META_CAPI_BODY_ONLY_IGNORE`, `META_GATEWAY_BODY_ONLY_IGNORE`, `META_SGTM_BODY_ONLY_IGNORE`, `PINTEREST_CAPI_BODY_ONLY_IGNORE` and `SGTM_BODY_ONLY_IGNORE`.

### Rules by sender

With `--server-container`, the container's own calls to vendors are decoded as hits too. `sentBy` in a hit rule picks who sent the hit.

```yaml
expect:
  mustNot:
    - { vendor: ga4, host: region1.google-analytics.com, sentBy: browser }
  must:
    - { vendor: ga4, host: region1.google-analytics.com, sentBy: server }
```

- `sentBy: browser` matches hits from requests the browser sent. `sentBy: server` matches hits decoded from a server container call. Without `sentBy` a rule matches both. Any other value is a scenario error that names the rule.
- It works in `must` and `mustNot`, with every other filter key. Cookie rules do not take it.
- Without `--server-container` no hit comes from the container, so `sentBy: server` matches nothing.
- When [serverContainerRejected](#servercontainerrejected) does not pass, a `must` that found too few hits and a `mustNot` that passed, with `sentBy: server` or no `sentBy`, read `cannot evaluate` with the note `serverContainerRejected` and a warning, because the container may have dropped the calls that make server hits. `sentBy: browser` rules keep their verdicts.
- A `sentBy: browser` rule never judges a server container call, so the notes `serverSendUnlinked` and `serverSendProbableLink` do not apply to it.

### Rules from a step

`after: <step label>` and `from: <step label>` limit a rule to hits and cookies from a labelled step on. `after` starts when the step ends. `from` starts when the step starts, so it includes what the step does itself. For a `visit` step, the page-load hits belong to `from` only:

```yaml
steps:
  - visit: /products/fake-tee
    label: product
expect:
  must:
    - { vendor: ga4, event: page_view, from: product }
    - { vendor: ga4, event: page_view, after: product, count: 0 }
```

A rule takes one of `from` and `after`, not both: that is a scenario error that names the rule. Both keys work on cookie rules and on server hits the way `after` always did.

### Rules on cookies

`cookie` checks which cookies were set, by name. A value is never read, recorded or shown.

```yaml
expect:
  mustNot:
    - { cookie: _dcid, before: consent }
    - { cookie: "_ga*", in: epoch(denied) }
  must:
    - { cookie: pw_consent, in: epoch(granted) }
```

- `cookie` is a name or a glob (`*` matches zero or more characters, so `_ga*` matches `_ga` and `_ga_PWTEST`), or a list of them. Names of at most 64 characters.
- The entry stands alone. It takes `before: consent`, `in: epoch(...)`, `after: <step label>` and `from: <step label>` as a hit rule does, and nothing else. `vendor`, `event`, `count`, `body.*` and the other hit keys are scenario errors.
- Two sources count. A `Set-Cookie` header on any response, from any host, is placed at its request's time, and the evidence is that request ID. A cookie in a checkpoint (set by a script, or earlier) is placed at the checkpoint's time and the evidence is the checkpoint ID. A checkpoint only shows that the cookie was present then, not when it was set, and the message says so. To test a script cookie before consent, add a `checkpoint` step before the consent step. When a header and a checkpoint show the same name, the result cites the request.
- When the evidence is a `Set-Cookie` header, the message says what the checkpoints show, with a count of requests: `found _dcid from Set-Cookie (7 requests); stored by the browser`. A checkpoint taken after the request was sent holds a cookie with that name, and its domain matches the response host by RFC 6265 domain-match (`Domain=example.com` set by `sgtm.example.com` counts). A checkpoint counts only if it was taken more than 50 ms after the request was sent, so one that ran while the response was still arriving is ignored. If the last checkpoint taken before the request already holds a same-named cookie, the message says `the cookie was already set before this response`. It makes no claim about storage and has no `cookieNotStored` note. Otherwise, if a later checkpoint exists and none holds the cookie, the message says `no later checkpoint has it` and the result has `note: cookieNotStored`. The rule still fails: the server tried to set the cookie. With no checkpoint after the request, the message says nothing about storage. A response still in flight at the last checkpoint can read as not stored. When one name has several `Set-Cookie` responses, the text ranks stored, then not stored, then already set, then unknown. When names differ, each group is listed: `stored by the browser: a; the cookie was already set before this response: b`. A consent tool can delete a stored cookie, so the text reports the checkpoints and makes no claim about the browser. Only names and counts are shown, never a value.
- A time is placed in an epoch like a hit's, with the same grace window. A cookie set less than the grace window before the consent answer counts after it. Wait before the consent step when a test depends on it.
- A rule with `before`, `in`, `after` or `from` that matches a checkpoint without a time (a record from before 0.3) cannot be placed. The result is `cannot evaluate` and never passes.
- Cookie names are guarded like field names: a name that looks like a value is shown as `(other)`.

In `stub` mode a stubbed endpoint sets no cookies. A cookie rule can pass for that reason, so a passing result in `stub` mode ends with `stub mode: stubbed endpoints set no cookies` and has `note: stubNoCookies`. To see the cookies of a server container, run with `--network server` and list its host in `options.serverHosts`, or use `--network live`. In `server` mode a send from `pagehide` or `visibilitychange` to a server host is still answered in the page, so a cookie that such a send would set is not seen, and a passing cookie rule can miss it.

### Rules on tags

`tag` checks the tag reports of the web tag reporter (see [`tagreeve template web`](#tagreeve-template-web)). A match is one tag entry in one report, and the evidence is the `tag_` record ID of that report.

```yaml
expect:
  must:
    - { tag: { id: "77" } }
    - { tag: { name: "GA4 - *", event: purchase }, after: checkout }
  mustNot:
    - { tag: { name: "Meta *", status: [failure, exception, timeout] } }
```

- `tag` holds exactly one of `id` or `name`. `name` is a tag name or a glob. Optional keys: `container` (a container ID), `event` (the `dataLayer` event name, or a glob), `status` (one status or a list of `success`, `failure`, `exception` or `timeout`; any other value exits 2) and `side` (`web` or `server`; default both). Without `status`, any status matches, so a tag that sent data and then failed still counts. A number `id` in the rule, such as `id: 13`, is read as its decimal string and matches tag `13`.
- The entry takes `count`, `after` and `from`, and nothing else. `before` and `in` are scenario errors: consent scopes on tag rules are not built.
- A rule with no report for its container and side cannot be evaluated. It fails with `note: noTagReports` and never passes. That includes a page without the reporter and a run from before record version 5. The text note says to install the reporter and run with `--gtm-override`, for web tags. A rule with `side: server` and no server report fails with `note: noServerTagReports` instead. Its text says to install the server reporter with `tagreeve template server --json` and run with `--server-container`, using a container config from the workspace preview environment. On a run where the server container ran and no browser request reached it, the message says `no request reached the server container` and tells you to check `options.serverHosts`; in a reject cell it adds `A reject cell may send nothing by design.` For this idle container the text output prints no `note:` line above the message, and the HTML report shows the message as its note in place of the hint. `run --json` keeps `note: noServerTagReports`. On a run where the container ran and a request reached it, the message says so and names the likely cause: the config serves the published version, not the workspace preview. The message stays the generic one when the run record has a container error, such as `exited`, or when the `serverContainerRejected` check fails (more than half of the browser requests to the container, and at least 2, rejected). The HTML report shows this result as CANNOT EVALUATE, not FAIL.
- A name pattern needs a name, unless it is made only of `*`. A tag's name is the one in the report (Include tag name), else the one in the override file's `expectedTags` for that container. If a tag has neither and the verdict depends on it, the rule cannot be evaluated and fails with `note: tagNameUnknown`. A pattern made only of `*`, such as `*` or `**`, matches every tag, also one with no name, so it never gives `tagNameUnknown`. A tag rule by `id` needs no name. The HTML report shows it as CANNOT EVALUATE too.
- Names are shown through the value guard: an email or phone in a tag name reads `(other)`. So does a name with a hex or digest token, also when `.`, `_`, `+`, a bracket or a quote joins it to a word (`thanks_<32 hex>`). A plain name such as `GA4 page_view` is shown as it is.
- "Did not fire" does not fail a run. `notFired` in `tags` lists the expected tags with no entry in a web report. Use a `must` rule to fail on one tag. A full tag list holds tags that a given scenario never triggers, and a report lost at a navigation looks the same as a tag that did not fire.

### Rules on dataLayer pushes

`dataLayer` checks the pushes a page makes to its data layer. A match is one recorded push, and the evidence is its `dle_` record ID. The rule reads key paths and types only, so no pushed value is in a message or in evidence.

```yaml
expect:
  must:
    - { dataLayer: { event: purchase, has: [ecommerce.transaction_id], types: { ecommerce.value: number } } }
  mustNot:
    - { dataLayer: { event: purchase }, before: consent }
    - { dataLayer: { event: purchase, has: [ecommerce.coupon] }, after: checkout }
```

- `dataLayer` holds `event` (required) and, optionally, `has`, `types`, `kind` and `frame`. `event` is the name the `--json` push shapes show, with no Shopify-to-GA4 mapping. A command shows as `consent update` or `gtag config`. A name that reads `(other)` in the shapes exits 2. An unknown key in the selector exits 2 and is named in the message, except a key that looks like a value, which is shown as `(other)`.
- `has` lists key paths, as the `--json` push shapes print them: `ecommerce.items[*].item_id`. The globs of `body.has` work: `*` matches any characters and a leading `**.` matches a name at any depth. A path that names an object or array, such as `ecommerce` or `ecommerce.items`, matches a push that holds it, and `types` reads `object` or `array` there. A numbered index such as `items[3]` exits 2 with a hint to write `[*]`.
- `must` with `has` passes when at least the counted pushes (`count`, default `>=1`) of that event in scope hold every listed path. `mustNot` with `has` passes when no push of that event in scope holds any listed path. `mustNot` with no `has` passes when no push of that event is in scope.
- `types` maps a path to one of `string`, `number`, `boolean`, `null`, `object` or `array`, and any other type exits 2. It holds when every matching push has exactly that type at the path. A push with no such path does not hold it. `types` is only valid under `must`.
- `kind` is `gtag` (a `gtag()` call) or `object` (any other push). `frame` is `main`, `embedded` or `unknown`. Without them, any kind and frame match.
- `before`, `in`, `after`, `from` and `count` stay at rule level and select the same windows as for cookie rules, by the time of the push. `count` is only valid under `must`.
- A `dataLayer` rule cannot be combined with `vendor`, a hit filter or a `body.*` key. It exits 2 and names the key.
- When the `dataLayer` hook is incomplete in the rule's scope (`dataLayerIncomplete` or `dataLayerNotHooked`), a `mustNot`, or a `must` with `types` or an upper or exact `count` (`<=`, `<`, `=`), that would pass shows as `WARN` with a message that the pushes could not all be read, and the exit code stays 0. A `must` that only asks for a push stays a plain pass. A failing rule stays a fail. A `dataLayerNotHooked` loader counts for its whole document, up to the next navigation (a `visit` step, or a document request in the loader's own frame that did not abort with `net::ERR_ABORTED`). A loader in an embedded frame also ends at a main-frame document request with the same page number. A document request in a popup (another page number) or in another frame is not a boundary. When the loader or the request has no page number, the embedded loader is not bounded this way. When the loader or the request has no frame, any main-frame document request counts.
- A `dataLayer` rule never gets the `serverSendProbableLink` or `serverSendUnlinked` note: it reads pushes, not hits.
- A rule reads each push in full. The 200-path and depth-8 caps of the `--json` push shapes do not apply to it, so a path past them still counts for `has`, `types` and `count`.
- To write a rule, copy the event, kind, frame and paths from `dataLayer.steps[].events[]` in a run's `--json` output.

### GTM override

`--gtm-override <file>` takes JSON with the values of a GTM preview. Tagreeve never calls the GTM API, so you supply them.

```json
{"container": "GTM-XXXXXXX", "gtmAuth": "…", "gtmPreview": "env-12", "expectedTags": [{"id": "45", "name": "GA4 - Purchase"}]}
```

`container` must match `^GTM-[A-Z0-9]+$`. `expectedTags` is stored in the run record. The summary compares it with the web tag reports of the override container and lists the expected tags that did not fire (`notFired`, see [Rules on tags](#rules-on-tags)). It also fills a tag name that the report left out. It never fails a run. See [design §8.5](design.md#85-what-the-server-container-sends-on).

When the page requests `https://www.googletagmanager.com/gtm.js?id=<container>`, Tagreeve fetches `gtm.js?id=<container>&gtm_auth=<gtmAuth>&gtm_preview=<gtmPreview>&gtm_cookies_win=x` and answers the page with that build. The page's own request URL is not changed. If the page's request has `l=<name>` (a data layer that is not `dataLayer`) or `gtm_debug`, they are copied to the preview fetch. The override applies to that run in the test browser only. It applies when the page loads the container script itself, and when a Stape-style custom loader fetches it. In the loader case the loader script stays in place and its request is answered with the preview build; the record says `way: "loader"`. A real Stape custom loader script has a URL like `https://load.<sgtm host>/<random>.js?<key>=<obfuscated>`, and nothing in the URL names the container. For a cross-origin script request with a `.js` path and a query to the site's registrable domain or a `firstPartyHosts` host (on a loopback site, loopback hosts only), Tagreeve fetches the script and, if its body holds the container ID, answers with the preview build instead. The record says `way: "loader"`, with a `loses` note, because the loader script is replaced. Query values are never listed in messages, since they may hold per-site keys. That fetch runs in Playwright's request client, not Chromium, so it uses the Playwright cookie jar and stores any `Set-Cookie` from the script response. A script that answers with a redirect is not fetched further: Chromium follows it, and a hop to a collection endpoint is stubbed or flagged `stubBypass` as usual. Scripts on other hosts are left to Chromium. Scripts served from the site's own origin are neither sniffed nor listed.

To replace a loader yourself, add `"loader": {"replace": "<script URL>"}` to the override file. The request for exactly that URL is then answered with the preview build, and the record says `way: "replace"`, with a `loses` note. To reuse one rule across stores, add `"loader": {"match": "<regex>"}` instead: any script request (resource type `script` only) whose URL matches the regular expression is answered the same way and recorded as `way: "replace"`. On the replace way, `l` and `gtm_debug` are copied only if the replaced script URL carries them. Each match is listed in `run.gtmOverride.applied` as `{way, url, status}`. Passing `gtm_auth` and `gtm_preview` through the loader is not built. Tagreeve also sniffs unknown loader scripts for the container ID, but only when the override file has no `loader` key.

The run fails with exit 2 if no request matched ("no container request matched"; the message lists the cross-origin script URLs it checked, without query values, and suggests `loader.replace` or `loader.match`), or if the preview fetch did not return 200, or if `loader.replace` is set and the page never requested that URL. A 404 usually means the environment has no version. The JSONL is still written, and `run.gtmOverride.applied` lists each match with its status.

The `gtmAuth` value is removed from the record and from all output, in any form: plain, URL-encoded, or inside nested URL-encoding and base64 layers, up to 8 layers (each URL-decode, base64 decode or query-value step counts as one). A base64 value glued to unseparated text, such as `abc<base64>xyz`, may not be decoded. A request URL parameter, a request body, a result record, a step error or any other string that holds it in any decoded form becomes `[redacted]`. The record keeps `gtmAuth: "[redacted]"`.

Tests can set `TAGREEVE_TEST_GTM_ORIGIN` to a loopback origin (`http://localhost`, `http://127.0.0.1` or `http://[::1]`, with an optional port, and no path) to fetch every `gtm.js` from there instead of from `www.googletagmanager.com`. Any other value is an error. The run records it as `testGtmOrigin` and the CLI prints a warning. It is not read from the scenario or the override file.

### `tagreeve diff <a.jsonl> <b.jsonl>`

Compares two runs of the same scenario, for example one with a GTM override and one without. It does not open a browser.

| Option | Meaning |
| --- | --- |
| `--by-page` | Adds the page path to the key that pairs hits, so the same event on two pages is compared page by page. For a Shopify custom pixel the `/web-pixels@<hash>/.../sandbox/<mode>` prefix is stripped from the key, so runs on different Shopify deploys still pair. A path segment becomes `*` when it is over 64 characters, holds `@` or a percent-encoded byte, reads as an email, phone number or hash, is a run of 32 or more hex digits, holds 6 or more digits in a row (or is mostly digits), or is a token of 22 or more letters, digits, `_` or `-` with upper case, lower case and a digit. The digit, hex and token rules also run on the segment with its dashes removed, which is why a UUID is masked. So `/checkouts/cn/<token>` is keyed as `/checkouts/cn/*`, and a product slug over 64 characters is keyed as `*`. A plain lower-case token with few digits is kept. The record keeps the raw page. Added and removed lines show its path as `recorded as <path>` when it differs from the key, and the JSON result has the path as `page` on each added, removed and changed hit. The path never holds the query or the fragment. A page that is not a URL is cut at the first `?` or `#`, and reads `(other)` when what is left does not start with `/`. A hit with no page uses the URL of the frame that sent it, or an empty page if there is none. |
| `--across-frames` | Treats a `dataLayer` push as the same event whichever frame sent it. Without it, an event that moved from an embedded frame to the top frame is listed as removed and new. With it, the event is the same and the move is listed. Any other command exits 2 on this option. |
| `--event-map <file>` | Reads a JSON file that renames `dataLayer` events and key paths of the first run to those of the second, so a renamed event is the same event. `{ "events": { "old": "new" }, "paths": { "new": { "old.path": "new.path" } } }`. `paths` is keyed by the event name after the rename. The recorded name and the name from `events` also work as keys, except a name that is also a target in `events`: in a swap or a chain of renames, each `paths` entry then applies to one event only. A path rename covers the path and the paths below it, including array items. The target `.` moves the paths below the source to the root and drops the push's own `event` key, so `{ "purchase": { "ecommerce": "." } }` maps a `{ event, ecommerce }` push of the first run to a `gtag('event', name, params)` push of the second. When two source keys match a path, the longer one wins. The source `.` goes the other way and takes no other key in the same event: `{ "purchase": { ".": "ecommerce" } }` moves every root path of a `gtag('event', name, params)` push of the first run under `ecommerce` and adds the `event` key, to match an object push of the second. Names use letters, digits and `_ . : - space`, and key paths also `[*]`, `(` and `)`. A user entry for a Shopify name wins over the built-in table. Without one, a Shopify standard event and its GA4 name (`checkout_completed` and `purchase`, `product_added_to_cart` and `add_to_cart`) are the same event in every `dataLayer` comparison, in `diff` and in a baseline, without this option. A file that is missing, is not valid JSON or has a bad key exits 2 with a message that names the file and the key position, never key or value text: `"events" key 2 is not an event name`, `top-level key 1 is not "events" or "paths"` or `"paths" key 1, key 2 is not a key path`. Positions count the keys in the order they are written in the file. Any other command exits 2 on this option. |
| `--all-flags` | Shows flag count changes for hosts the scenario allows with `allowUnknownDestination`, and for platform hosts (`platformHost` flags), which never fail a run. They are hidden by default, because platform telemetry hosts often change by one between identical runs, and the summary says how many it hid. The JSON result always has them, with `allowed: true`. |
| `--json` | Prints the full diff result as JSON instead of the text summary. |

The text summary is grouped by consent epoch label, then vendor, then event. Under each event it lists hits that were added (only in the second run), removed (only in the first), and changed. A changed hit is one that pairs up but differs in a consent field, in `gcs` or `gcd`, or in whether an ID is present. Hits are paired by epoch label, vendor and event (and the page path with `--by-page`), in time order: the first hit of a group in one run with the first in the other, and so on. The step is not part of the match, so a hit that lands in a different step in the two runs still pairs. Each line shows the step of the hit. A changed line shows `step "a" -> "b"` when the step differs, and with `--by-page` it shows `recorded as <path a> -> <path b>` (no query or fragment) when either page path differs from the key. A hit left over in a group after pairing is reported as added or removed. When a group has a different number of hits in the two runs, its event also gets a line such as `count 2 -> 1 (pairing by order)`, which with `--by-page` also shows the page, because the pairing may then match the wrong hits. A line at the end lists flag counts that changed per host. `diff` also compares the shapes of the `dataLayer` pushes (the `dataLayer` field of the `--json` summary), per consent epoch, event, push kind and frame kind (`main`, `embedded`, `unknown`). It pairs events by the name the run recorded. The built-in table and `--event-map` join only an event that is left over on one side with one left over on the other, and every line names the event as the second run pushed it (or as the first run pushed it, for a removed event). A joined pair has `renamedFrom`, the first run's name, and the text reads `purchase (renamed from checkout_completed)`. Two events of one run that map to one name stay two events. A joined pair in two different epochs is made only when the epochs are neighbours and the push kind, the frame kind and the key path types are equal, because only then is it a move. That move goes to the epoch of the join, so it is never also reported as removed and added. Same-name moves with no join are matched greedily, in order, which is a known limit. It lists an event that is gone or new, a key path that is missing or new, and a type change, for example `type change value: number -> string in purchase [epoch undecided, frame main, kind object]`. When types match, a different class set gives a `class change` line and a `classChanges` entry; a type change takes priority. Key paths, types and classes come from the masked shapes, so no pushed value is printed. The order and the number of pushes are not compared. An event that moved to the next or previous consent epoch is a move, not a change. In the `--json` result the section is `dataLayer`, with `eventsAdded`, `eventsRemoved`, `pathsAdded`, `pathsRemoved`, `typeChanges`, `classChanges`, `moved`, `pathsMoved`, `kindChanged` and `changed`. Each entry of the first six has `epoch`, `event`, `frame` and, when the push kinds were not merged, `kind`, and `renamedFrom` when the event was joined. `kindChanged` is a list of `{ epoch, event, frame, from, to }`, with `renamedFrom` when the event was joined: an event that has one group on each side with a different push kind (`gtag` or `object`). Each one also adds a `push kind changed` warning, which reads `push kind changed: purchase (renamed from checkout_completed)` for a joined pair. A kind change compares the two groups without the `event` key path of the object form, because the gtag form holds the event name in its arguments, so it adds no `pathsAdded` or `pathsRemoved` entry for `event`. A gtag body with its own `event` key keeps the path on both sides. `pathsMoved` lists a key path that is missing in one epoch and new in the neighbour epoch with the same event, push kind, frame, path and types, as `{ event, path, types, frame, from, to }`, with `renamedFrom` when the event was joined and `pushKind` when the push kinds were not merged. It is in neither `pathsAdded` nor `pathsRemoved`, and the text reads `moved path <path> (<types>) in <event> from epoch <a> to <b> [frame <f>]`. `moved` is a list of `{ event, kind, from, to }`, where `kind` is the type of the move, `epoch` or `frame`. An epoch move also has `frame` and a frame move has `epoch`. A move has `renamedFrom` when the event was joined, and `pushKind` (`gtag` or `object`) when the push kinds were not merged. `kind` stays the move type. `changed` is true when any of the lists other than `moved` and `pathsMoved` is not empty, so a kind change alone gives `changed: true`. A move is not a change. It is present only when either run has pushes. Push changes never change the exit code.

Exit codes: `diff` exits 0 whether or not the runs differ. A file that is missing, is not JSONL, or does not start with a `run` record exits 2 with a message that names the file. A run record with a newer schema version than Tagreeve knows prints a warning and the diff goes on. A file whose last line is cut off (a crashed run) is read up to that line, and the diff prints a warning that names the file and the line.

### `tagreeve baseline save <run.jsonl> [<baseline.json>]`

Writes the shape of one run to a small file you can commit, so a later run can be checked for drift in CI. It does not open a browser. With one path, it writes `tagreeve/baselines/<name>`, makes the folder and prints the path. With two paths, it makes the folder of the second one too. When it cannot make a folder or write the file, it exits 2 with a message that names the output path and the error code only. In the one-path form the output path is the default path. The name is `<scenario>[.<store>][.<variant>].json`: the scenario file name without `.yml`, the store of a `suite --stores` cell, and the variant unless it is `published`. A record of schema version 3 or lower that has a variant has no store, so with one path `baseline save` exits 2 and asks for an explicit path. It does the same when the scenario, store or variant in the record could not name a file inside that folder, such as a name with a path separator or `..`, so a crafted scenario name cannot write elsewhere. Every refusal of the one-path form starts with the record path. The one for a name says which part it was (scenario, store or variant), and none quotes a value. When the record has a `vendorHostBlocked` flag, it prints `Warning: <detail>` on stderr and a line that the baseline saves those hits as missing, then still writes the file and exits 0.

| Option | Meaning |
| --- | --- |
| `--by-page` | Adds the page path to each key, as in `diff`. The path only: no query, no host. Segments that look like a value are stored as `*`, by the same rules as in `diff`. The baseline holds no per-order token of those shapes. |

A record from a `suite --consent` cell is saved under `tagreeve/baselines/consent/<state>/`, with the plain name inside. See "Consent matrix" under `suite`.

The file holds `baselineSchemaVersion`, the `scenario` name, the `site` host (no scheme, port or path), `byPage` and a sorted list of keys, and optionally a `dataLayer` section of push shapes. A key is the consent epoch label, the vendor and the event. Under each key are the tuples seen: the four consent states, the raw `gcs` and `gcd` values, the names of the IDs that are present, and a hit count. It holds no hit ID, time, URL, query, cookie or value (the `dataLayer` section holds key paths, types and string value classes only, per push kind: `gtag` or `object`). A baseline saved by 0.6.0-rc.2 has no push kinds. It compares with the kinds merged, and the compare warns "dataLayer push kinds not compared" until you save it again. There is no `approve` command: to accept a change, save the baseline again and review the file diff in the pull request.

Then check a new run against it:

```bash
tagreeve run checkout.yml --site https://shop.example --baseline baselines/checkout.json
tagreeve run checkout.yml --site https://shop.example --baseline   # tagreeve/baselines/checkout.json
```

Drift is a key or tuple that is on one side only. A changed consent field or ID presence shows as one tuple removed and one added. A tuple that differs only in its `gcd` letters is not drift: `p` and `q` (default and update, denied) and `t` and `v` (the same pair, granted) count as one state, so a change between them is a warning, for example `gcd letters changed for ga4 view_product [epoch denied]: 13p3p3p2p5l1 -> 13q3q3q2q5l1 (same consent state). This is not drift.` Every other letter change, such as `p` to `t`, or a change in `gcs`, stays drift. Its count change is still listed. When a gcd letter change comes with a count change and every hit pairs (for example `p` x2 becomes `p` x1 and `q` x3), the extra hits are count changes and not drift. A split is the same: when `13p3p3p2p5l1` x1 becomes `13q3q3q2q5l1` x1 and `13p3q3q2q5l1` x1, one hit changed its letters and the second new tuple of the same state is a count change, so it is not drift. A new tuple that differs by `gcs`, by IDs or by `p` to `t` stays drift. A paired tuple's count line starts from the count of its pair. A count change is listed and is not drift. The summary gets a `Baseline` block that reads `drift (1 added, 2 removed; 2 count changes, not drift)`, with the count changes after the semicolon and outside the drift part. With one count change it says `1 count change, not drift`, and with none the part is left out: `drift (1 added, 2 removed)`. The `--json` summary gets a `baseline` field with `drift`, the counts of added, removed and count changes (also at 0), `warnings` and the `changes` lines, which hold no mark. In the text summary, a whole-key `removed <vendor> ...` line ends with ` (vendor host blocked)` when a `vendorHostBlocked` flag of the same run names the vendor. A `removed tuple`, `added` or `count` line gets none. Drift sets `ok` and `pass` to false and the exit code to at least 1. Hits that moved across one consent answer are not drift. This holds when the total for a vendor and event (and page, with `--by-page`) is the same and only two neighbouring consent epochs differ, in either direction. Each move is a warning, for example `moved meta PageView from undecided to granted. This is not drift.` When the hit moves into `undecided`, the warning says it now fires before the consent answer. The moved hits may differ in consent fields but not in ID presence. A move across two answers, a changed total or a changed ID is drift. Scenario names are compared without `.yml` or `.yaml`. A baseline from another scenario name or another site host prints a warning and the compare goes on. The run is shaped as the baseline was, so `--by-page` is the file's choice. A baseline also holds an optional `dataLayer` section with the masked push shapes: key paths, types and classes per consent epoch, event, push kind and frame kind, and no value. Class changes are warnings, never drift. A baseline with a string path that has no classes compares that path without classes and warns once until saved again. A baseline with no string paths needs no class comparison. Unknown classes make the dataLayer section invalid. Push changes against it are warnings that start with `dataLayer`, for example `dataLayer missing path ecommerce.value (number) in purchase [epoch undecided, frame main, kind object]`. A key path that moved to the neighbour epoch is one `dataLayer moved path ...` warning. They are never drift and do not change the exit code. A baseline with no such section, saved before 0.6.0-rc.2, loads, and the run adds the warning `dataLayer pushes not compared`. Save it again to compare pushes. In the text summary, a `dataLayer removed event` line and a `dataLayer new event` line with the same event, epoch and push kind (or both without a kind) and a different frame print as one line, `dataLayer moved event add_to_cart from frame embedded to main [epoch undecided]`, where the removed line was. This pairing is stricter than `diff --across-frames`: it forms only when exactly one removed line and one new line match. An ambiguous pair is refused and both of its lines stay. The text summary also folds every `dataLayer new path` and `dataLayer moved path` line into one line after the other warnings, `dataLayer new or moved paths: 3 new, 1 moved. Run with --json for the paths.`, with only the parts whose count is above 0 and no key path. A `dataLayer missing path`, `dataLayer type change` and `dataLayer class change` line stay one by one, because they say the page may have stopped sending a key a tag reads. A `dataLayer moved event ... from epoch` line and a `dataLayer new event` line are not paths and stay. `--json` keeps every line, so `run --baseline --json` is the place for each new path. The `Result` line counts the baseline warning lines the text summary shows, with the fold line as one with the warnings of the expectations, for example `Result: pass with 4 warnings`; `ok`, `pass` and the exit code do not change. `baselineSchemaVersion` stays 1. A baseline file whose `dataLayer` section is not valid is refused with `<file> has an invalid dataLayer section`. So is one whose groups are only partly kinded, which only a hand edit makes, and `run` exits 2.

`baseline` and `diff` answer different questions. `diff` pairs the hits of a key in order and reports each one. A baseline compares sets of tuples, so a reordering of hits is not drift and a new tuple inside a key is.

### `tagreeve suite [<dir>] [--site <url> | --stores <stores.json>]`

Runs every scenario in a directory, once for each GTM build you name, and prints one table. It reads `*.yml` and `*.yaml` files in `<dir>` (not subdirectories). Without `<dir>`, it uses `tagreeve/scenarios/` when that folder exists. Every file is parsed first. If one is not a valid scenario, the command lists the problems and exits 2 before a browser opens.

```bash
tagreeve suite scenarios/ --site https://staging.example.com \
  --variant published --variant workspace=override.json
```

| Option | Meaning |
| --- | --- |
| `--site <url>` | The site to test. Never together with `--stores`. The site comes from `--site`, then `--stores`, then `site` in the project config, then `tagreeve/stores.json`. With none of them, `suite` exits 2 and names the options. When the config has `site` and `tagreeve/stores.json` exists, `suite` exits 2 and asks for `--site` or `--stores`. |
| `--config <file>` | As in `run`. |
| `--stores <file>` | A stores file: run every scenario against each store. See "Several stores". Without `--site` and `--stores`, `tagreeve/stores.json` is used when it exists. A stores file that exists but cannot be read exits 2 with its relative path. A default path of the wrong kind, such as a folder, is skipped like a missing one. |
| `--variant <name[=file]>` | A GTM build to test. Can be repeated. `published` means no override and takes no file. `name=file` serves an override file in the `--gtm-override` format. The name matches `^[a-z0-9][a-z0-9_-]*$`, and a name given twice exits 2. Default: `published`. |
| `--with-handoff` | Also runs scenarios that have a `handoff` step, after all others, in a headed window with a person at each handoff. Without it they are `SKIPPED`, which counts as a pass. |
| `--pause <duration>` | Waits this long before each cell that runs, except the first: `<n>ms`, `<n>s` or `<n>m`, from `0s` to `10m`. A bare number, even `0`, and a value out of range, such as `-1s`, are refused with a message that names the range and the value. Prints `Pausing <duration> before <cell>.` to stderr for each wait. Skipped cells do not wait. `suite.json` does not record it. There is no retry. |
| `--with-test-payment` | Also runs scenarios that have a `payment` step. It needs `--allow-test-payment <host>` too, as in `run`. Without both they are `SKIPPED`, which counts as a pass. With both, a failed gate exits 2 before any run. |
| `--allow-test-payment <host>` | As in `run`. It needs `--site` or `--stores` on the command line. Without them `suite` exits 2 and names the flag, also when `tagreeve/stores.json` holds the host, because a default file never supplies the host a test payment runs on. A `site` from the project config does not count either. |
| `--baseline [<folder>]` | Compares each cell with its own baseline file in the folder (default: `tagreeve/baselines/`), named `<scenario>[.<store>][.<variant>].json` as in `baseline save`. Every file is read before any browser starts. A missing, invalid or unreadable file exits 2 and the message lists each one, with a hint that fits the kind. Two cells that map to the same file name (for example scenarios `a.workspace.yml` and `a.yml` on the `workspace` variant) exit 2 and name both cells. A cell whose only failure is drift is `FAIL (baseline drift)`; a cell with other failures adds `baseline drift` to its list, as in `FAIL: 2 rules, baseline drift`. The suite exits 1 on drift. Under each drifted cell's count line, the text output lists its change lines, at most 20 lines, then `and <n> more`. A whole-key `removed` line of a vendor named in a `vendorHostBlocked` flag of that cell's own run ends with ` (vendor host blocked)`, as in `run --baseline`. The mark is in the text only: `--json` and `suite.json` hold the lines unmarked. A cell without drift prints none. A cell whose run did not finish (exit 2) is not compared with its baseline, as in `run --baseline`: it has no `baseline` field, prints no compare warning and is not under `Baseline drift`, and its `Errors` line ends with `, baseline not compared`. In text mode, the `dataLayer missing path`, `new path`, `moved path`, `type change` and `class change` warnings of a cell are not printed one by one. The cell gets one `Warning: <cell>: dataLayer paths changed: ...` line with the count of each kind, and no key path. A cell without path changes gets no such line. The frame moves of a cell are one `Warning: <cell>: dataLayer events moved frame: 19 from embedded to main, 2 from main to unknown. Run with --json for the events.` line, with a count for each frame pair and no event name. An epoch move (`dataLayer moved event ... from epoch ...`) stays its own line. Other warnings stay one line each. The stderr lines are the same with `--json`: the stdout manifest and `suite.json` do not change, and stderr is a log. For each path line of a cell, run `run --baseline --json` for it. A skipped cell needs no file. Without `--baseline`, a saved baseline changes nothing. A bare `--baseline` goes last: a word after it is taken as the folder, and if the scenario folder is then missing, the error says so. |
| `--consent <states>` | A comma-separated list of `accept`, `reject`, `none` and `withdraw`. Runs every scenario once for each state. See "Consent matrix". An unknown or repeated state exits 2. |
| `--network`, `--out`, `--label`, `--seed`, `--viewport`, `--var`, `--tracker-list`, `--autoconsent-rules`, `--server-container`, `--server-container-config`, `--json` | As in `run`. Without `--out`, the `suite_<id>/` folder goes in `tagreeve/runs/<YYYY-MM-DD>/` (`<YYYY-MM-DD>-<label>/` with `--label`), and `suite` prints the same note about an older `./runs/`, after the payment checks. The suite errors for a missing site, a missing scenario folder, a config `site` together with a default `tagreeve/stores.json`, and a test payment that is not allowed also print the `--help` hint. `--server-container` starts one container for each run, not one for the suite, because each run needs its own capture window. A suite with it is slow. Every scenario must be in server mode. `--gtm-override`, `--headed` and `--net-log` are not options of `suite`. A `--var` that no scenario declares exits 2. |

The runs go one after another, with one browser at a time, and with no pause between them unless you give `--pause`. A store can rate-limit its cart requests. It may answer HTTP 429 to a POST to `/cart/add.js`, `/cart/update.js` or `/cart/change.js` from the second cell on, and the later cells then end `ERROR (exit 2)` with the status in the `addToCart` message, unless an `add_to_cart` dataLayer event shows the cart changed anyway. A 429 on a request the cart rules do not match, such as a GET of `/cart.js`, shows no status, and the cell then ends with the plain `click did not add to cart` message. To space the runs, give `--pause <duration>`, for example `--pause 30s`. The suite then waits that long before each cell that runs, except the first, including the variant and consent cells of one scenario. It does not retry a 429. Or put the scenarios in several folders and run `tagreeve suite` once for each folder with time between the runs. Or run the failed scenario with `tagreeve run` later. `tagreeve run` plays the scenario as written, so for a cell made with `--consent` repeat that cell's consent steps and variant first. A store that rate-limits may need several minutes of rest before the same run passes. `--variant` and `--consent` add cells, so they add requests too. The variants of one scenario use the same seed, so they have the same fake identity. Output goes to `<out>/suite_<id>/`: one record per run, named `<scenario>.<variant>.jsonl` (with `--stores`, `<scenario>.<store>.<variant>.jsonl`, see Several stores; each has `Run.variant` set, and `Run.label` with `--label`; with `--stores` it also has `Run.store`), and the manifest `suite.json`. The manifest has the site origin, the variants, one cell per scenario and variant (with `--stores`, per scenario, store and variant) with its status, exit code and record file name, the failed rule count and the failed built-in check names on a failed or warned cell, and the diff counts. A cell compared with `--baseline` has `baseline.changes`, the same change lines `run --baseline --json` holds, with no mark: names, never a value, for every compared cell, also one without drift. Both `--json` and the HTML report hold all of them. With a `--by-page` baseline, `changes` holds the masked page path of a cell, as the baseline file does. The manifest holds no other path, no query value, no override file path and no run message.

When a scenario has two or more variants, the suite compares the first variant with each other one, with the same engine as `diff`. The table shows the counts per pair:

```
scenario        published   workspace      diff (published -> workspace)
checkout        PASS        FAIL: 1 rule   +1 added, 1 changed
consent-reject  PASS        PASS        no change
checkout-pay    SKIPPED     SKIPPED
```

A difference between variants is not a failure. Your rules decide. A run that exits 2 (for example, the banner was not shown) shows `ERROR (exit 2)` and does not stop the suite. A failed or warned cell says what failed: `FAIL: 5 rules, deniedIdentifiers` counts the failed rules and names the failed built-in checks, and `WARN: 1 rule` does the same for warnings. It never prints a rule or a message. The report uses the same text. The suite's exit code is the worst cell, in this order: 2, then 1, then 0. With `--json`, stdout is the manifest instead of the table.

#### Consent matrix

`--consent accept,reject,none,withdraw` shows what each vendor got in each consent state.

```bash
tagreeve suite scenarios/ --consent accept,reject,none,withdraw --site https://staging.example.com
```

The matrix point is the first `consent` step of the scenario. Each cell is a copy of the scenario with that step set to the cell's state. The `withdraw` cell answers `accept` there, then plays `wait` (`options.withdrawWait`, default `1s`), `click: <options.withdrawWith>` and `consent: withdraw`. A tag that the accept triggers can still send just after the withdraw decision, and the matrix then counts that hit in the withdrawn epoch, so `withdraw 1 hit` can come from the accept and not from the withdraw. Set `options.withdrawWait` with a unit, such as `3s` (up to `60s`): a longer gap keeps a hit the accept triggered out of the withdrawn epoch. To check it another way, run the same steps with `tagreeve run`, with a longer `wait` between `consent: accept` and the `click` (see "To withdraw consent" above), and compare the hits in the withdrawn epoch. Every check that can exit 2 runs before any browser starts: a scenario with no `consent` step, a first `consent` step that is `withdraw`, `withdraw` in the list without `options.withdrawWith`, a second `--variant` and `--baseline`. `--stores` works with it.

A scenario's own rules run in the cell of its own state only, because they were written for the state the scenario answers. The other cells run the built-in checks, and their `suite.json` cell has `rulesSkipped`, the number of rules left out. The table has one column for each state. Each cell has `labels: { "consent": "<state>" }`, the records are named `<scenario>[.<store>].<state>.<variant>.jsonl`, and each record has `Run.consentCell`. The exit code is the worst of the cells.

`suite.json` also has `consent`, the list, and `consentMatrix`: one entry for each scenario and store that wrote a record, `{ scenario, store?, vendors, vendorsNotInAccept }`. Each vendor has a hit count, events, field names and ID names for each state, and `notInAccept`: for each state other than `accept`, the events and fields that its accept records lack. `vendorsNotInAccept` lists the vendors that accept lacks. The counts leave out hits that a `reject` or `none` cell received after a later `consent: accept` step (the `granted` epoch), and the `withdraw` count holds only the hits of the `withdrawn` epoch. The count is by browser hit time: a server container hit takes the time of the browser hit it links to, so a server hit sent after the withdraw that links to a browser hit sent before it is not counted as withdrawn. An unlinked server hit is not counted for `withdraw`. The matrix holds names and counts, never a field value, an ID or a URL. Names go through the value guard: an event, field, ID or `hashes.<key>` name that looks like a value, such as an email, a phone number or a hash, reads `(other)`. A plain word that is a person's name or a domain is not caught. An event name with spaces or a `:`, such as `Add To Wishlist` or `gtm:foo`, reads as itself when it has at most 6 words, at most 64 characters, at most 3 digits and no `@`, and no run of its words reads as a value when joined. Any other such name reads `(other)`.

After the table, the text output has one line for each vendor, for example:

```
ga4: accept 12 hits; reject 3 hits, 2 fields not in accept; none 0; withdraw 2 hits
```

A suite without `--consent` has no `consentMatrix` and no such line. `tagreeve report` of a consent suite folder writes the **Consent audit** section, then the run sections of each cell (run ID, timeline, expectations with evidence IDs, flags). It opens with the line that the report shows what was sent and flags likely problems and that people decide what is allowed, and says that a pass means no planted value was found in the searched forms (URL, body and decoded fields; request headers were not searched). It shows the `consentMatrix` table, a row for each vendor with its hit count in each state, then one column for each state. A column has the cell verdict, the failed and warned rules and built-in checks, the `identifierRoute` routes grouped by sink host, field, transform, route kind, consent epoch and verdict, with the source names and request count, the `consentModeSetup` result, and the searched and skipped list. A cell that ran without the scenario's rules says how many it skipped. Each column is read from its own record, chosen by `Run.consentCell`: a record that names another state is not shown, and a record that is missing leaves the column empty. Both add a warning to the page. The section holds names and counts only, never a canary, identity or observed value. A consent suite has no verdict list, results table or diff section. See the [consent audit guide](guide/consent-audit.md).

`tagreeve baseline save` of a cell record writes `tagreeve/baselines/consent/<state>/<scenario>[.<store>][.<variant>].json`, the plain default name inside a folder for the state. No plain `run --baseline` reads that folder. A record without `consentCell` keeps its plain name.

#### Several stores

`--stores` runs the same scenarios against more than one storefront, such as one store per market. The file is JSON:

```json
{
  "storesSchemaVersion": 1,
  "stores": [
    { "name": "us", "site": "https://shop.example.com" },
    { "name": "se", "site": "https://shop.example.se", "country": "SE", "vars": { "product": "tee-se" }, "autoconsentRules": "rules-se.json" }
  ]
}
```

A file holds 1 to 50 stores. `name` matches `^[a-z0-9][a-z0-9_-]*$` and is unique. `site` is an http or https URL. `vars` override the vars a scenario declares, and `--var` overrides both. A store var that no scenario declares exits 2 and names the store and the var. `country` sets `identity.country`. A scenario that sets another country gets a warning, and the store's country is used. `autoconsentRules` is a path relative to the stores file, added to `--autoconsent-rules` for that store. A file that is missing, not a file or not readable is an error when the stores file is read, before any run. An error names the file and the store index, never a value.

Every scenario runs once per store and variant, with one seed. Records are named `<scenario>.<store>.<variant>.jsonl`. Each cell has `labels: { "store": "<name>" }`. The table gets a `store` column after `scenario`, with one row per scenario and store. Diffs compare the variants within one store. Tagreeve does not compare stores with each other.

`--allow-test-payment <host>` still names one host. A payment scenario runs only for the store whose host equals it, and its cells for the other stores are `SKIPPED`. If no store has that host and a payment scenario would run, `suite` exits 2 and the message names the flag.

With `--baseline`, a cell has `baseline: { file, drift, added, removed, countChanges, changes }`: the file name without its folder, the counts, and `changes`, the change lines of the cell as `run --baseline --json` holds them, with no mark. The "Baseline drift" line and the report note print the counts as `1 added, 2 removed; 2 count changes, not drift`, with `1 count change, not drift` for one and no count-change part for none; `countChanges` stays in the JSON also at 0. `changes` is empty when nothing differs. A cell without drift can still hold `count ... (not drift)` lines. With a `--by-page` baseline, a line names the masked page path and no host. A line holds no ID value. The text output lists at most 20 lines per drifted cell, and ends a whole-key `removed` line of a vendor named in a `vendorHostBlocked` flag of that cell's run with ` (vendor host blocked)`. `suite.json` and `--json` hold all of them, unmarked. A `suite.json` from 0.11 has no `changes`, and `report` still reads it. A cell whose run did not finish (exit 2) has no `baseline` field. The table lists the drifting cells under `Baseline drift`. `report` marks the cell the same way and adds a drift note with the file and the counts, then lists every change line of the cell, with no cap.

`suite.json` has `suiteSchemaVersion: 3`, `label` when `--label` is given, `defaults` and `stores`, a list of `{ name, site }` with the origin only. A diff has a `store`. Store vars are not written. Without `--stores`, `stores` is `[]`, cells have empty `labels` and nothing else changes.

`defaults` lists each file or folder used because its flag was not given, as `{ setting, path }` with a fixed relative path such as `tagreeve/trackers.json`. The settings are `scenarios`, `trackerList`, `autoconsentRules` (one entry per file), `stores`, `config` and `baseline`. `defaults` lists input files found by a path default, including the default `tagreeve/config.yml`. It does not list the record folder, which is `path` in the summary, and it does not list an `out` that came from `--config`. A bare `--baseline` gives the file (`run`) or the folder (`suite`). For the four path defaults of `scenarios`, `trackerList`, `autoconsentRules` and `stores`, a default path of the wrong kind, such as a folder where a file is expected, is skipped like a missing one. A default path that cannot be read exits 2 with its relative path. A folder or other non-file at `tagreeve/config.yml` is not skipped: `run` and `suite` exit 2 with `Cannot read tagreeve/config.yml`. The key is absent when no default was used. The text table and the text summary of `run` show one line, such as `Defaults: tagreeve/trackers.json (tracker list)`, and the `--json` summary of `run` has the same `defaults` list.

### `tagreeve report <run.jsonl | suite dir> --html <out.html>`

Writes one HTML file that people can read without knowing JSONL. It opens no browser and reads no network. `--html` is required, and the command refuses to overwrite its own input. A missing file, or a file that is not a run record, exits 2, as `diff` does.

The input is one record, or a suite directory from `suite`. A suite directory needs its `suite.json`. The `--out` folder of `suite` also works when it holds exactly one `suite_*` folder with a `suite.json`: `report` uses it and names it on stderr. With several, the error lists them. A record that the manifest names and that is missing becomes a warning in the page.

A run report has these parts:

- **Title.** `Tagreeve run: <scenario> on <host>, <date>`. It is also the page `<title>`.
- **Header.** Variant, label (when the run has one), run ID, date, network mode, viewport (when the run set one), site host, Tagreeve version and record schema version.
- **Verdict.** One plain-language line built from the marks and counts. It names the vendors that send hits or identifiers, by plain name such as Google Analytics 4 or server container, and the consent state. Then it counts the failed rules (`must`, `mustNot` and unreadable rules) and names each failed or warned built-in check, for example `no leaks; 1 rule failed; built-in check sandboxPageUrl failed`. A result that cannot be evaluated reads `could not be checked`. `deniedIdentifiers` and `earlyIdentifiers` are each left out of a run only when that run's own report already names that check's identifier findings, so a failed `deniedIdentifiers` stays in the line when only early identifiers are named, and the reverse. In a suite verdict this is decided per run: a run that names the finding does not hide the same check failing in another run. `no leaks` when there are none. It holds no value.
- **Timeline per vendor.** One row per vendor, headed `Name (key)`, and one segment per consent epoch, each with a mark and a hit count. The mark also has a text label, so it reads without colour.
- **Expectations.** Each result as PASS, WARN, FAIL or CANNOT EVALUATE, with the rule's key names, up to five evidence IDs and, on a failed or warned result, `on failure: fail` or `on failure: warn`. A passing result shows no severity. A passing built-in result whose message says something was not judged shows that message under its row. A rule result never shows its message.
- **Flags** and **fields.** The flag kinds with counts and hosts. An `undecodedPayload` flag is also listed with its detail, which names the path and the parameter, in a closed list. The other kinds show counts and hosts only. The report also lists the field names seen on denied hits.
- **Identifier routes.** Only for a run with `canaries`. One row for each group of `identifierRoute` flags that share the sink host, sink field, transform, route kind, consent epoch and verdict. A row lists the source names of its routes (with any cookie hop), the sink field and transform, the number of distinct requests, the sink host, the consent epoch the requests left in, and the verdict PASS, WARN or FAIL of the `identifierRoute` check. A FAIL is never merged into a WARN or PASS row. The record still holds one flag for each route and request. Rows come from the structured `Flag.route`, not from the flag text. Under them, **Searched and skipped** lists the forms searched, the parts searched (URL, body and decoded fields), the parts not searched (request headers, including `Referer` and `Cookie`), the request count and the skipped requests by reason. It holds no canary, identity or observed value.

A run with `--server-container` also shows each vendor that the server container sent on as its own timeline row, for example `Google Ads (google-ads), sent by the server container`. The row places a hit in the epoch of the browser hit it links to, and marks a segment that rests on a probable link (`1 hit, 1 by probable link`). Hits with no link are in an `unlinked` column after the last epoch. A short note under the timeline says what the local container does not show. The verdict counts hits that could not be linked and hits placed by a probable link. A result with the note `serverSendUnlinked` reads CANNOT EVALUATE.

A suite report has these parts, in this order: a title such as `Tagreeve suite: published vs workspace on shop.example.com, 2026-10-31`, a header with the suite ID, the label (when the suite has one), the variants and the exit code, a verdict per variant, which adds the number of runs to a built-in check (`built-in check sandboxPageUrl failed in 4 runs`), a results table, the run sections for each scenario and variant, and last a diff section per variant pair. A flag change with no host reads `unloadGap: 0 -> 1`. `report` reads suite manifests of version 1, 2 and 3. For a suite with stores, the results table has a Store column and a row per scenario and store, the run sections are headed `<scenario> on <store>, <variant>`, the verdict has one line per store and variant, and each diff section names its store.

The marks, worst first:

| Mark | Meaning |
| --- | --- |
| `leak` | A hit that `deniedIdentifiers` flags, or that is in the evidence of a failed `deniedIdentifiers` result at either severity, or of a failed `mustNot` with a consent scope (`in: epoch(denied)`, `in: epoch(withdrawn)`, `before: consent` or a `consent.<field>: denied` filter). A failed `mustNot` with no consent scope does not mark a hit. |
| `unchecked` | A hit with a denied signal whose body was not fully recorded, or that has identifier names whose own consent signal is unknown. A result that cannot be evaluated also gives `unchecked`, never `leak`. Tagreeve cannot call it clean. |
| `mixed` | Granted and denied hits in one segment, or a hit with some signals granted and some denied. A hit with any denied signal is never shown as plain `full`. |
| `early` | A hit with unknown consent in the undecided epoch, with the label "before an answer". The page set no Consent Mode default, so the hit fired before the person answered. A page with a denied default gives `ping` instead. |
| `full` | Hits with every known signal granted, or with no signal known after an answer. |
| `ping` | Hits sent while consent is denied, with no identifier names recorded. `cid`, `fbp` and click IDs are not identifiers here. |
| `nothing` | No hit. |

Only names and counts are shown: no request URL, query value, body, page path, cookie value, hash, identity value or result message, except the not-judged note of a passing built-in result. A rule result's message is never shown. A result's `note` is shown as a fixed sentence, for example "stub mode: stubbed endpoints set no cookies, so this pass says nothing about server cookies". A scenario's `params`, `ids` and `page` keys show their names and never their values. Every string from the records is escaped. The file has no script, no link, no image and no font, one inline style and a `Content-Security-Policy` meta tag. It does not claim that a site complies with a law.

```bash
tagreeve report tagreeve/runs/<date>/run_<id>.jsonl --html report.html
tagreeve report tagreeve/runs/<date>/suite_<id> --html suite-report.html
```

`report` for a record from before schema version 2 shows `not recorded` where field names are missing.

### `tagreeve server-container build`

```bash
tagreeve server-container build
```

On arm64 it builds the Docker image that the server container feature runs, and tags it `tagreeve-sgtm:<tagreeve version>`. It prints the image ID. It needs Docker and pulls large images, so it is a command of its own: a run never builds an image. It exits 2 when `TAGREEVE_SERVER_CONTAINER_BASE` is set and is not a digest reference. On arm64 it first asks Docker for its version. If Docker is missing, it exits 2 and says `Docker is needed for --server-container. Install it from https://docs.docker.com/get-docker/`. If Docker is installed but its engine does not answer, it exits 2 and says `Docker is installed, but its engine does not answer. Start Docker and try again.` If the `docker` command cannot run, or the Docker socket refuses this user, it exits 2 and says `Docker is installed, but it refused access. Check that this user may run the docker command and use the Docker socket, then try again.` It also exits 2 when the build fails. On amd64 it builds nothing and does not call Docker. With a valid or unset override it exits 0 and prints the image reference: the override, or Google's default.

On an arm64 machine (Apple silicon) the image is built here from Google's image, which is amd64 only. The build copies Google's app files and `node_modules` into a Node 24 distroless image and rebuilds the native `re2` module for arm64. Tagreeve holds the Dockerfile in its own code, writes it to a temporary folder and builds from that folder. It pulls Google's image under Google's terms, never pushes an image, and never puts a file of Google's in a place other than your Docker. On an amd64 machine no build is needed: the command prints the image reference to pull and use as it is.

The Google image and the base images are pinned by digest. `TAGREEVE_SERVER_CONTAINER_BASE` overrides the Google image reference. It must be a digest reference (`name@sha256:<64 hex>`).

### `tagreeve init`

Sets up the folders in the current directory. It makes `tagreeve/scenarios/` and `tagreeve/baselines/`, writes a starter `tagreeve/config.yml`, and adds `/tagreeve/runs/` to `./.gitignore`. The config holds `configSchemaVersion: 1` and comment lines that name the allowed keys (`site`, `out`, `options`), with no values. It skips the line when git already ignores the `tagreeve/runs/` folder itself, or when `.gitignore` already has it. A rule that matches only the files, such as `*.jsonl`, does not count, so the line is still added. It writes no scenario, never overwrites a file, and prints what it created or skipped, for example `Created tagreeve/config.yml` or `Skipped tagreeve/config.yml: it exists`. It exits 0. Before it writes anything, it checks every target. If any target is refused, it creates nothing, prints one error on stderr and exits 2. A target is refused when `tagreeve/scenarios` or `tagreeve/baselines` is not a folder, when `tagreeve/config.yml` or `.gitignore` is not a regular file, or when a link at one of them cannot be followed (it dangles or loops). If a write fails later, it prints `Could not write <relative path>: <reason>` on stderr and exits 2. For a refused folder, it prints `<path> is not a folder` on stderr and exits 2. For a refused config, it prints `tagreeve/config.yml is not a file`, with no `Skipped` line for it. For a refused `.gitignore`, it prints `Could not write .gitignore: a file or folder is in the way`. Only a failed write leaves lines for the steps already done on stdout.

`--json` prints `{ "items": [{ "path": "tagreeve/scenarios/", "action": "created" }, …] }` on stdout and nothing else. When a target is refused it prints `{ "items": [] }`, then exits 2. When a write fails it prints `{ "items": [...] }` with the items done so far, then exits 2. `action` is `created`, `skipped` or `added`. `init` takes no other option: any other option is a usage error with exit 2.

`run` and `suite` print one warning on stderr when the record folder is inside a git work tree and git does not ignore it: `Warning: <folder> is not in .gitignore. Records hold full request bodies; do not commit them. Run tagreeve init or add the folder to .gitignore.` The warning never fails a run. Git is asked about a file inside the folder, so a rule such as `records/**`, `*.jsonl` or `run_*.jsonl` counts as ignoring it. It is silent outside a git work tree, or when `git` is not installed.

### `tagreeve template web`

Prints the GTM template of the web tag reporter to stdout, byte for byte, and exits 0. It needs no network, and Tagreeve never calls the GTM API. You import the template in a GTM workspace yourself, or an agent does it with its own GTM access. An unknown name (the message does not repeat it and names `web` and `server`), no name, an extra argument, or any option other than `--json` exits 2 with usage. `--help` and `-h` exit 0, and a bare `--` ends the options.

`--json` prints one object for an agent:

```json
{
  "templateVersion": 1,
  "name": "web",
  "fileName": "tagreeve-tag-reporter.tpl",
  "template": "<the .tpl text>",
  "setup": {
    "trigger": { "type": "customEvent", "eventName": ".*", "regex": true },
    "consent": "noAdditionalConsentRequired",
    "tagMetadata": { "includeTagName": true, "key": "name" },
    "publish": false
  },
  "steps": ["…"]
}
```

`steps` are short imperative sentences in order: import the template in a workspace, add one tag of that type with the trigger and consent above, turn on "Include tag name" with the key `name` in each tag's Additional Tag Metadata (or list the names in `expectedTags`), never publish the version, run with `--gtm-override`, and check that `tags[<container>].reports` in the `--json` output is greater than 0. An entry with `reports: 0` and a `hint` means the install failed. One step says the `--gtm-override` file holds `gtmAuth`, a secret the agent must not print or keep in its transcript. `templateVersion` is the version of the shape of this object. The `setup` labels (`customEvent`, `noAdditionalConsentRequired`) describe the setup and are not GTM API values. `publish` is always `false`. Outside `template`, the object holds no GTM container ID, no `gtmAuth` value and no run or record ID. In `template`, the only GTM ID is the fake `GTM-PWTEST1`.

### `tagreeve template server`

Prints the GTM template of the server tag reporter to stdout, byte for byte, and exits 0. You import it in a server container workspace yourself, or an agent does it with its own GTM access. Tagreeve never calls the GTM API. The exit codes and the rules for names and options are those of `template web`.

`--json` prints one object for an agent:

```json
{
  "templateVersion": 1,
  "name": "server",
  "fileName": "tagreeve-server-tag-reporter.tpl",
  "template": "<the .tpl text>",
  "setup": {
    "trigger": { "type": "allEvents" },
    "tagMetadata": { "key": "tagreeveReporter", "value": "1" },
    "publish": false
  },
  "steps": ["…"]
}
```

`steps` are short imperative sentences in order: import the template in a server container workspace, add one tag of that type with the trigger All events, add `setup.tagMetadata` to that tag's Additional Tag Metadata and to no other tag (the report then leaves out its own entry, and without the metadata the reporter counts itself), never publish the version, run with `--server-container` and a `--server-container-config` built from the workspace preview environment (see [Test an unpublished workspace](guide/server-container.md#test-an-unpublished-workspace); the live config serves the published version, which does not have the tag), and check that `tags[<container>/server].reports` in the `--json` output is greater than 0. The step says that no such entry means the install failed. It can also mean the scenario sent no request to the container. One step says the server container config is a secret the agent must not print or keep in its transcript. `setup` has no consent setting. `publish` is always `false`.

### `tagreeve install-browser`

Installs Chromium with the Playwright version Tagreeve depends on.

### `tagreeve --version`

Prints the version.

## Project config

`tagreeve/config.yml` holds the settings that every run of a project shares. `run` and `suite` read it from the current directory only, never from a parent folder. `--config <file>` reads another file instead. A `--config` file that does not exist exits 2. Without the flag, a missing `tagreeve/config.yml` is fine.

```yaml
configSchemaVersion: 1
site: https://staging.example.com
out: records
options:
  allowUnknownDestination: [cdn.example.com]
  firstPartyHosts: ['*.example.com']
  builtins:
    earlyIdentifiers: fail
```

| Key | Meaning |
| --- | --- |
| `configSchemaVersion` | Required. Always `1`. Put `configSchemaVersion: 1` on the first line. Without it every run exits 2 and the error names the line to add. |
| `site` | An http or https URL with no user name or password. Used when `--site` is not given. |
| `out` | A folder. Records go to `<out>/<YYYY-MM-DD>[-<label>]/`, as the default folder does. Only `--out` is used exactly as given. |
| `options` | `allowUnknownDestination`, `builtins`, `firstPartyHosts`, `platformHosts`, `serverHosts`, `unloadGapIgnore`, `dataLayerNames` and `identifierFields`. Each is checked like the same option in a scenario. |

The config never overrides a scenario. A scenario's own option wins, and a list in the scenario replaces the config's list. `builtins` merges per check, and the scenario wins for a check it sets. A flag on the command line wins over both.

`serverHosts` says which hosts are your server. It does not turn server mode on. Server mode still comes from `--network server` or a scenario's `network: server`. A scenario with `network: server` and no `serverHosts` takes the hosts from the config.

The config is plain YAML. An anchor, an alias, a tag (such as `!!str`), a merge key (`<<`) or a key that is not a plain string (a quoted or block-scalar key is not) exits 2 with `<file>: line <n>: anchors, aliases, tags and merge keys are not allowed in the project config`. A plain key with a control character exits 2 with `<file>: line <n>: a key holds a control character`, and the key is not printed. A YAML syntax error, or a second YAML document, exits 2 with `<file>: line <n>: not valid YAML`. No message holds any text from the file.

The config cannot widen what a run may do, and it never holds a secret. These keys exit 2, at the top level and in `options`: `network`, `serverContainer`, `serverContainerConfig`, `allowTestPayment` and `gtmOverride`. So does any key that is not in the table. The error names the file, the key and the line, and never the value:

```text
tagreeve/config.yml: line 3, gtmOverride: not allowed in the project config. Pass it on the command line.
```

`--allow-test-payment` needs `--site` on the command line (or `--stores` for `suite`). A `site` in the config is not enough, because the flag names the host of the `--site`.

When the file comes from the default path, the text summary lists it on the `Defaults:` line, and `--json` has `{ "setting": "config", "path": "tagreeve/config.yml" }` in `defaults`. A `--config` path is not listed, and neither is an `out` from the config.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Every expectation and built-in check passed, or failed only as a `warn` check. |
| 1 | At least one expectation or built-in check failed, or `--baseline` found drift, in `run` or in a `suite` cell. |
| 2 | Usage error, invalid scenario, a missing or invalid `--baseline` file (for `suite`, any cell's file), `baseline save` that cannot name or write its file (one path on a suite record of schema version 3 or lower, a name that cannot be a file name in the folder, or a folder or file it cannot write), a `payment` step without `--allow-test-payment <host>` for the `--site` host or without that host in the allowlist file, an invalid stores file, `--site` together with `--stores`, a store variable that no scenario declares, `server-container build` with a `TAGREEVE_SERVER_CONTAINER_BASE` that is not a digest reference (on any arch), or on arm64 without Docker or with a failed build, a missing server container image for `run` or `suite` with `--server-container`, or the run failed (for example the banner was not shown, or a card field was filled on a non-loopback host). If Chromium is missing, the message says to run `tagreeve install-browser`. |

A usage error prints its message and one line, `Run tagreeve <command> --help for the options.`, on stderr. It does not print the full help. `--help` prints it. The line names the command when the arguments name one, also when an option comes before the command. An unknown option prints one short message, for example `Unknown option --bogus.`. An option with no command exits 2 with `Give a command before the options.`; `--help` alone still prints the help. Every command takes `--help` and prints its own options, for example `tagreeve diff --help`.

The JSONL file is still written when a step fails, up to the failing step.

`Run.pingwrightVersion` is the Tagreeve version that wrote the record. It keeps the name from before the rename, so older records and older readers still read it. The report labels it `Tagreeve`. A `tagReport` record has no version: `Run.containerVersions` holds the container versions, keyed by container ID. A `tagReport` from the shipped server template has `gtmUniqueEventId: null`.

A built-in check can be set to `warn` with `options.builtins`. A warned check still runs. Its `result` record keeps the evidence and has `severity: "warn"`. The text summary shows it as `WARN` with its message. It does not change the exit code. `expect` rules are not affected. Use it for a failure you accept, such as `sandboxPageUrl` on a Shopify custom pixel, so that a clean run exits 0 in CI:

```yaml
options:
  builtins: { sandboxPageUrl: warn }
```

The `--json` summary has `severity` on every result, `expect` rules included. A rule with no recorded severity reads `fail`, which is what the exit code uses. `pass` is true when every result passed, warnings included, and the run shows no baseline drift. `ok` is true when no result failed at `fail` severity and there is no baseline drift, which is when the exit code is 0. A CI script can read `ok`.

A CI job can gate on the exit code, or on `ok` in the `--json` summary:

```bash
tagreeve run checkout.yml --site https://staging.example.com
tagreeve run checkout.yml --site https://staging.example.com --json | jq -e .ok
```

### deniedIdentifiers

The `deniedIdentifiers` check fails when a hit carries an identifier field while the consent signal for that field's class is denied. It reads the field names that the decoders record in `Hit.idFields`. It never reads or prints a value. Google hits (`ga4`, `google-ads`) are judged by their own `gcs` and `gcd`. Every other hit, a server hit included, is judged by the consent epoch it falls in. An unknown signal is not flagged. The check reads hit fields only, not the `Cookie` header of a request, so an identifier that goes out only in a cookie header is left to the [cookie rules](#rules-on-cookies).

| Class | Field names | Signal that must not be denied |
| --- | --- | --- |
| Analytics id | `user_id`, `uid`, `up.user_id`, any other field with a 64-character hex value, and the names in `identifierFields` | `analytics` |
| Ads identity | `external_id`, `ud`, `ud[*]`, `user_data`, `user_data.*`, `em`, `ph`, `hashed_email`, `customer_hashed`, `cookieData`, and for `meta-sgtm` the payload fields `email`, `phone`, `firstname`, `lastname`, `address` and `postcode`, when the value is a non-empty string. A 64-character hex value under one of these names elsewhere in a `meta-sgtm` request (a query parameter or a POST body field) is judged the same way | `adUserData`, or `ads` when `adUserData` is unknown (Google hits with `gcs` but no `gcd`, and hits in an epoch that has no `adUserData`) |
| Client-ID hash | `clientIdHash`, `client_id_hash`, `cid_hash` | `analytics` |

These are not flagged on purpose: `cid`, `client_id`, `_ga`, `fbp`, `fbc` and `gclid`. GA4 cookieless pings carry a random `cid`.

The result lists vendor, field names and the denied signal, and its evidence is the hit IDs. If a hit sent while consent is denied has no recorded field names (a version 1 record) or a body that was cut, the check reports `cannot evaluate` and fails, with `note` set to `fieldsNotRecorded` or `cannotEvaluateBody`. The same holds for a denied hit whose body was not fully recorded: cut at 64 KiB, JSON that did not parse, or a `--net-log` POST hit, which has no body.

Upgrading to 0.3 can change exit codes. The check is `fail` by default, like the other built-in checks, so a run that sent a hashed custom parameter on a denied hit now exits 1. To keep the old exit code while you fix it, set the check to `warn`:

```yaml
options:
  builtins: { deniedIdentifiers: warn }
```

### earlyIdentifiers

The `earlyIdentifiers` check warns when a hit sent before the first consent answer carries an identifier field and the consent signal for that field's class is unknown. This is the case on a page with no Consent Mode default, where a tag can send a hashed email before the visitor sees the banner. It uses the same field classes, signals and ignored names as [deniedIdentifiers](#deniedidentifiers), and it reads field names only.

Both checks read the fields of decoded hits. They do not read the `Cookie` header of a request. An identifier that travels only in a cookie header is not seen: a Pinterest hit sent before consent can pass `earlyIdentifiers` because its identifiers are in the `Cookie` header. The [cookie rules](#rules-on-cookies) cover those.

A field is never reported by both checks. A field whose signal is denied belongs to `deniedIdentifiers`, so a hit with one denied and one unknown identifier is in both results. A granted signal, and any hit after an answer, is not flagged. A hit with only `cid`, `fbp`, `fbc` or `gclid` is not flagged.

The default severity is `warn`, so the exit code does not change. The result reads `1 hit carries identifiers before the consent answer: meta ud[em] (ads unknown).` The field names are the ones the decoder recorded, and the signal is `ads` when `adUserData` is unknown. The evidence is the hit IDs. A hit before the answer with no recorded field names or a body that was cut reports `cannot evaluate`, like `deniedIdentifiers`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { earlyIdentifiers: fail }
```

In the report, a flagged hit gets the `leak` mark with the label `identifiers sent before an answer`, judged per field: a hit with `em` is `leak`, and a hit with only `fbp` stays `early`. The label `identifiers sent while denied` wins when a hit is in both checks. The verdict reads `identifiers go out to <vendor> in the undecided state`.

### consentModeSetup

The `consentModeSetup` check warns when a Google hit (`ga4` or `google-ads`) shows a Consent Mode signal that was never set. It reads the `gcd` value of each hit, so it judges the hit as the browser sent it and not the order of dataLayer pushes. A signal is never set when its `gcd` letter is `l`. A default for `ad_storage` and `analytics_storage` without `ad_user_data` and `ad_personalization` is the usual case: the setup was written for Consent Mode v1 and misses the two v2 signals.

The result names the Google tag ID and the signals, groups them per tag ID, and links to [Google's Consent Mode page](https://developers.google.com/tag-platform/security/guides/consent). Its evidence is the hit IDs. It prints the four signal letters of the `gcd` per tag ID (for example `gcd letters: rrll`), at most five tag IDs and three letter sets per tag ID, with `and <n> more` after the fifth tag ID. When the check fails, the letter sets that hold an `l` come first. A letter the decoder does not know reads `?`. It never prints the full `gcd` value. A GA4 hit is named by its `tid`, a Google Ads hit as `AW-` and its conversion ID when that is digits only. A hit with no tag ID is grouped by vendor as `GA4 (no tag ID)` or `Google Ads (no tag ID)`. A conversion ID comes from the hit's own parameters and never from a page parameter such as `ep.conversionId`. The check counts the Google hits that carry a `gcd`: when none does, it says that no Google hit carried a readable `gcd` and the setup was not judged, and when some do not, it says how many hits carried no readable `gcd` and that the setup was not judged for them. The run output and the report show that note under the PASS line. Those hits do not change the result. Server container hits are not judged: their consent signals come from the browser hit they link to.

A `consent default` counts as pushed in the array form and as a plain object with the keys `0`, `1` and `2`, which is what a frame relays: it copies its arguments into such an object and posts that object to the page. So the gtag `arguments` form counts, recorded as an array or as an index-key object. A literal nested array such as `[['consent', 'default', {...}]]` does not count. Keys that start with `gtm.` of an index-key consent default are ignored, so a stamp such as `gtm.uniqueEventId` does not hide it; any other extra key keeps it a plain object, which is not a consent command.

When every signal is set, the hits show a default and no frame pushed a `consent default` to the dataLayer, the check passes and says "default set outside the dataLayer (template API, TCF or other)". That is information, not a warning. The `gcd` letters are documented only by the community, not by Google, so treat the result as a hint to look at the setup. The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { consentModeSetup: fail }
```

### consentModeOrder

The `consentModeOrder` check judges the order of the Consent Mode calls in the `dataLayer`. It is added to a run when a `consent default` was pushed in some frame, or when the scenario sets `options.consentMode`. A run with neither has no `consentModeOrder` result. It is a warning by default. It reads the recorded `dataLayer` pushes and the Google browser hits, with their times and consent signals. A consent call that does not show there, such as a template API call, gives a pass with a note and never a warning. It never prints a pushed value other than a signal name and `granted` or `denied`, and its evidence is hit and push IDs.

It judges four things:

- **Queue order.** Each frame and each layer (`dataLayer` or a name from `dataLayerNames`) is judged apart. If the first `consent default` comes after the first `config` command of that queue, it warns and names the frame kind, the layer and both pushes. Later defaults and later documents of the same queue are not judged. A default after `gtm.js` with no `config` is not a fault, since a consent tool can push its default after `gtm.js`: the check passes and says order was not judged. The array form and the `arguments`-like object form both count.
- **The update gap.** When the main frame has a `consent update` push, a Google browser hit sent after the banner decision starts (the start of the click, so a hit sent inside the click handler counts) and before that push, which says a signal denied where the decision grants it, warns and names the hit. A hit after the update, a hit that already says granted and a hit of another vendor are not reported. An accept with no update push in the `dataLayer` passes and says the update was not in the `dataLayer`. When the update came more than the pair window (2 s) after the banner action and changes the state, it starts its own epoch (an update that repeats the state starts none), so a denied Google hit sent in between gives a note that the update gap was not judged, not a warning.
- **The expected setup.** Only with `options.consentMode`. `default` and `region` are compared with the default pushes of the main frame. Each global default before the first decision and the first main-frame update is compared on its own, and later defaults are not. A signal the push sets to another value than the expected one warns and names the signal, and a region with no regional default pushed warns. A regional default is judged by its push only: the test machine has no region. After an accept, the main frame state must grant the `accept` signals and keep the others as the default. After a reject it must deny all four. A reject with no update push passes when the default already denies all four. When the scenario states a `default` or a `region` and the main frame pushed no matching default before the first decision (for a `default`, none that sets a stated signal), and no hit shows a default, the check passes and says the stated default or region was not judged. When the main-frame global defaults before the first decision set only some of the stated default signals, and no hit shows a default, a note names the signals none of them set, and says the stated default for them was not judged. It names signals only.
- **The mode.** `mode: basic` warns on a Google browser hit sent before the visitor's decision. `mode: advanced` warns on such a hit that grants a signal the default denies. Both need the undecided epoch to have an end, a banner action or an update. When it has none, they pass and say the decision was not seen.

When `options.consentMode` is set, the hits show a default and no frame pushed one, the check passes and says the default was set outside the `dataLayer`, and judges no order. The `gcd` letters are documented only by the community, so treat a result as a hint to look at the setup. To make the check fail a run, set it to `fail`:

```yaml
options:
  consentMode: { mode: advanced, default: denied, accept: [analytics_storage] }
  builtins: { consentModeOrder: fail }
```

### consentStateMismatch

The `consentStateMismatch` check compares what a Google hit says about consent with what the `dataLayer` of the same frame says. The hit says it in `gcs` and `gcd`. `deniedIdentifiers` trusts that value, so a hit that says granted after a reject is not caught by it. This check warns when the two disagree. It is a warning by default.

It is added to a run when a Google browser hit (`ga4` or `google-ads`) states a consent signal and its frame pushed a consent command. A run with nothing like that has no `consentStateMismatch` result. Each frame is judged apart: the state at the hit is replayed from the consent pushes of the hit's own frame, in every layer, in the array and the `arguments`-like object form. A default with a `region` list and a default after an update are ignored.

A hit is reported when its own signal says granted and the frame's state denies that signal by a `consent update` push, with no other consent command of the frame within 2000 ms before or after the hit. The message names the frame kind, the vendor, the tag ID and the signal names, and links to [Google's Consent Mode page](https://developers.google.com/tag-platform/security/guides/consent). The evidence is the hit IDs and the IDs of the denying pushes. It never prints a `gcs` or `gcd` value or a pushed value.

The message counts the hits it skipped, each for one reason:

- **No frame.** The request has no frame, as in a record made before version 5.
- **Ambiguous.** Two layers of the frame disagree about a signal.
- **Unstable window.** A consent command of the frame is within 2000 ms of the hit. Tags queue commands and GA4 batches events, so such a hit can carry the old or the new state.
- **Default-only denial.** The signal is denied only by a `consent default` push. Consent can be raised outside the `dataLayer`, so the check does not judge it.
- **New document.** A page load of the hit's page falls between the denying update and the hit, since a new page may set consent in a way the `dataLayer` does not show. A popup's page load does not count for the page that opened it.

A hit is in one result at most for one signal: `deniedIdentifiers` judges a signal the hit says denied, `earlyIdentifiers` one that is unknown before the first answer, and this check one that the hit says granted. Server container hits and hits of other vendors are not judged. The `gcd` letters are documented only by the community, so treat a result as a hint to look at the setup. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { consentStateMismatch: fail }
```

### earlyIdentityPush

The `earlyIdentityPush` check warns when a `dataLayer` push carries the run's own test email or phone, a hash of either, or an extra email or phone of the identity, or its hash, while consent is not given. A push counts when it falls in an `undecided`, `denied` or `withdrawn` epoch, or in a `mixed` epoch where `ad_user_data` or `analytics_storage` is denied. The grace window of the run applies as it does for hits, so a push just before an accept is not early. A hash is read as a hash of the email or of the phone, in hex, base64 or base64url.

An email counts as the run's own only when the whole value is the run's email, so `other.buyer@example.test` does not count for `buyer@example.test`. A phone counts only when its digits equal the run's phone digits, its national digits or an extra phone's, in any spacing. A hash is also found as a whole value, such as a percent-encoded base64 digest, and under a key. A key that is the run's email, phone or a hash of either counts too, whatever its value is, and the result shows the masked key path. A value read from a base64 decode keeps the looser rule, because junk can be glued to it: a base64 form of a foreign email that contains the run's email still counts as the run's own. The same rule decides which emails and phones `possibleRealData` and `possibleRealDataPush` report as foreign.

The result names each push by its `dle_` ID, the key path and the kind: `email`, `phone`, `email hash` or `phone hash`. It never prints a value. The push records hold the values, as they hold every push. A foreign value is not this check's business: it stays a `possibleRealDataPush` flag. With no identity in the options or in the run record, the check passes and says it could not check.

The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { earlyIdentityPush: fail }
```

### idHandover

The `idHandover` check warns when the GA4 client ID (`cid`) does not carry over between contexts. Hits are grouped by measurement ID (`tid`). A context is the frame kind, main frame or sub frame, plus the host of the page. A checkout in a frame, or on another host, is a second context. When two contexts of one measurement ID share no client ID, the result warns and names the measurement ID and both contexts.

The session ID (`sid`) is compared per client ID, and only for a client ID that both contexts have under the measurement ID. A client ID with no session ID in one context is skipped. When the session IDs of one shared client ID have no value in common, the result warns with the label `session ID differs`. A hit is left out when its analytics consent is denied (`gcs=G100` or `G110`; `gcd` decides only when `gcs` gives no known value), because a cookieless ping gets its own client ID. A hit with no consent signal is counted. Server container hits and hits without a client ID are left out. A run with one context passes, and its message says only one context qualified for comparison, names it, and says the ID handover was not judged.

The result never prints an ID, a hash, a length or a prefix. Its evidence holds hit IDs only. The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { idHandover: fail }
```

### clickIdHandover

The `clickIdHandover` check warns when a click ID differs between contexts. It compares `gclid`, `fbp` and `fbc`. A context is the frame kind, main frame or sub frame, plus the host of the page, as in `idHandover`. The group is the ID name, so `gclid` sent by a `ga4` hit in one context and by a `google-ads` hit in another is one ID, and so is `fbp` of the Meta pixel and of a Conversions API request that the browser sends. When two contexts both sent an ID and share no value, the result warns, says the ID differs and names both contexts. `fbc` has the form `fb.<index>.<creation time>.<fbclid>`, and two contexts that build it from one fbclid at different times send different strings for one click. So `fbc` is compared by its fbclid part, the text after the third `.`, when the value has that form, and as a whole string otherwise. `fbp` and `gclid` are compared as whole strings.

An ID that one context only sent is not a difference, since not every hit carries a click ID. The check passes and says which IDs were compared and which were seen in one context only and not judged. Server container hits, requests with no frame and hits whose own `ads` consent is denied are left out. A hit whose analytics consent alone is denied is compared. `gbraid`, `wbraid` and `fbclid` are not read as IDs of their own. A run in which no click ID was sent has no `clickIdHandover` result.

The result never prints an ID, a hash, a length or a prefix. Its evidence holds hit IDs only. The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { clickIdHandover: fail }
```

### doubleSend

The `doubleSend` check warns when one event is sent twice. It finds the double sends of a side-by-side migration: a pixel frame and a theme that both send `purchase`, or two tags that one push fires. Two browser hits are a double send when they have the same vendor, the same tag ID, the same event name, equal decoded params, and were sent at most 1000 ms apart, with no page load between them. The vendors are `ga4` (tag ID `tid`) and `meta` (tag ID `pixelId`; a hit with none is compared on the vendor alone). `google-ads` hits are left out, since one `gtag` call sends the same event to three endpoints. For `ga4` the two hits must also share the client ID, so the main frame `page_view` of the site and the one of a sandboxed pixel, which have two client IDs, are not a double send. A `ga4` hit with no client ID is not compared. A `ga4` pair is not a double send when one hit has `gcu=1` and the other not, or the two hits differ in `gcs` or `gcd`, since that is gtag's resend after a consent update. Two hits that both have `gcu=1` and equal `gcs` and `gcd` are still a double send. Server container hits are never compared. The event name goes through the built-in Shopify table, so `checkout_completed` and `purchase` count as one event.

The result names the vendor, the tag ID, the event name, how often it was sent and the frame kinds, for example `ga4 purchase for G-PWTEST0001 was sent 2 times from the main frame and sub frame`. Two hits from two frames of one page are reported, also two different sub frames, unless a page load lies between them. Hits on two pages, such as a page and its popup, are not paired. For one frame the message adds what the `dataLayer` of that frame shows for pushes of the event in the same document and at most 1000 ms from the first hit: `the event was also pushed twice` for two equal pushes (without `gtm.*` keys and functions), `the event was pushed 2 times with different contents` for two or more pushes that differ, and `one push or none was recorded` otherwise. The check does not say which push caused which hit.

A run with no two hits that qualify has no `doubleSend` result. The result never prints a param, a client ID, a transaction ID or a pushed value. The event name prints as `(other)` when it looks like a value. Its evidence holds hit IDs only. The window and the tag key are fixed, not options. The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { doubleSend: fail }
```

### serverContainerRejected

The `serverContainerRejected` check warns when the local server container answers most browser requests with an error. With `--server-container`, a run can print `Server container: image ok` and pass while the container rejects the requests it gets. The check counts the browser requests that went to the container: requests to a host in `serverHosts` that are not library loads or script, stylesheet, font or document loads, and that are not unload sends, redirect hops or calls the container made itself. A request is rejected when its status is 400 or higher, or when it has no response. The result warns when more than half of the counted requests, and at least 2, are rejected. With no counted request it passes.

The message gives the counts and the status codes in ascending order, for example `22 of 27 requests to the server container were rejected (400: 22).`, with `no answer` last. It names no path, query, host or ID. Its evidence holds the request IDs of the rejected requests. The text summary adds `; 22 of 27 requests rejected` to the `Server container:` line. `--json` has no field besides the result.

GTM's sampled usage pings, such as `/fps/<base64>/a?v=3`, hold no events. The local container answers them with a 400, so they count as rejected. They are harmless: a few of them in a run are not a sign that the container drops events.

The check is added only to runs that had a server container, and only when the container ran with no error. A run whose container failed, `exited` included, gets no result, and neither does a run without `--server-container`. The record does not store `serverHosts`, so the check counts against the `serverHosts` of the scenario and config at the time of `run` or `evaluate`. If the hosts changed since the run, `evaluate` counts against the new list. When the check does not pass, a rule that can read server hits and whose verdict rests on missing server hits reads `cannot evaluate`. That is a `must` that found too few hits, or a `mustNot` that passed, with `sentBy: server` or no `sentBy`. The result has `pass: false`, severity `warn`, the note `serverContainerRejected` and the message `cannot evaluate: the server container rejected most browser requests`, so the run still exits 0. A `must` that passed, a `mustNot` that failed and every `sentBy: browser` rule keep their verdicts. A rule that already carries a note keeps it, except the `nestedNameOnly` hint. This holds when the check itself is set to `fail`. The default severity is `warn`. To make the check fail a run, set it to `fail`:

```yaml
options:
  builtins: { serverContainerRejected: fail }
```

### identifierRoute

With `options.canaries: true`, a run plants fake click IDs on the start URL and searches for them. The `identifierRoute` check judges what it finds by the consent the request left under. It is added only to a run that has a `canarySearch` flag, so a run without canaries keeps its results and exit code.

Two flags come from the search. An `identifierRoute` flag is one canary seen in one request to a host outside the site, its `firstPartyHosts` and its `serverHosts`. Its `route` holds `kind`, `source` (a canary name such as `gclid`, or the identity's `email` or `phone`), and `sink` with the request ID, host, vendor, field name and transform. The kind is `pageUrl` when the value is only in a page or referrer field such as GA4 `dl`, `direct` when it is under its own name or is the identity, `cookie` when a checkpoint saw the value in a first-party cookie before the request, and `unknown` otherwise. A `cookie` route has one hop with the cookie name and the checkpoint, and its line reads `url param gclid -> cookie _pw_click (checkpoint relay) -> request to www.googleadservices.com, param x, base64`. A call that the server container sent has one hop to the browser hit it was linked to, with the link confidence, and its line reads `identity email -> hit (meta Purchase) -> server call (meta-capi, em[], sha256), link exact`. A cookie name that looks like a value reads `(other)`. A field name that looks like a value reads `(other)`. The flag never holds a canary value. The run has one `canarySearch` flag. Its detail names the forms searched, the parts searched and the parts not searched, and counts the requests searched and the requests skipped by reason: compressed or binary body, body cut at 64 KiB, and net-log request with no body. The text summary shows up to 5 route lines and the searched line.

The searched forms are the exact value, URL-encoded, base64, base64url, the SHA-256 in hex, base64 and base64url (trimmed and lower-cased), and the `GCL.` and `fb.1.` cookie prefixes. A Base64 digest with `=` padding reads the same transform as the unpadded one, and a canary followed by `=` reads `plain`. The search covers the URL, the body and the decoded fields. Headers, including Referer and Cookie, are not searched, and neither is a skipped request.

One rule judges every sink. A request that decoded into a Google hit with its own consent (`gcs` or `gcd`) takes that consent. Every other request takes the consent of its epoch, with the grace window. A route fails when that consent is `undecided`, `denied` or `withdrawn`, or `mixed` with `ad_user_data` or `analytics_storage` denied. A `pageUrl` route that consent forbids only warns, because a cookieless ping sends the page URL by design. A route that consent allows passes. A call that the server container sent fails when every epoch up to the call forbids it, whatever its link. When the run has a grant, an `exact` link decides by the linked browser hit: the call fails when that hit is in a forbidden epoch and passes when it is not. A `probable` link warns with the note `serverSendProbableLink`, and a call with no link warns with the note `serverSendUnlinked`.

A failing message lists up to 5 route lines, such as `url param gclid -> request to www.googleadservices.com, param x, base64`, and the evidence is the request ID of each route. It holds no canary value, identity value or hash.

`options.identifierRouteAllow` lists hosts or `*.domain` wildcards, such as the consent tool's own hosts. A route to a sink host that matches is not judged. It adds no fail, no warn and no request ID to the evidence. The result message counts it for each host, as `allowed by identifierRouteAllow: 2 routes to api.cmp.example, 1 route to cdn.cmp.example`. The flags stay in the record unchanged. A wildcard matches subdomains, not the bare domain, and a value that is not a list of hosts exits 2.

A pass means that no planted value was found in the searched forms and parts of the requests that were searched. It does not mean that nothing leaked. The message says what was searched: the forms, the URL, body and decoded fields, the number of requests, that headers (Referer and Cookie) were not searched, and how many requests were skipped. The check is `fail` by default. `builtins: { identifierRoute: warn }` turns every finding into a warning.

```yaml
options:
  canaries: true
  builtins: { identifierRoute: warn }
```
