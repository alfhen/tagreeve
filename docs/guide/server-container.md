# Run your server container locally

Tagreeve can run your own server-side Google Tag Manager container on your machine and record the calls it makes to vendors. This guide sets that up. You need a working [first run](./first-run.md), Docker, and a published server container.

The container is opt-in. A run without `--server-container` never looks for Docker.

## Set up

1. Install Docker and start it. If Docker is missing, a run with `--server-container` exits 2 before any browser starts and says `Docker is needed for --server-container`. If Docker is installed but not running, it exits 2 and says `Docker is installed, but its engine does not answer`. If Docker refuses this user, it exits 2 and says `Docker is installed, but it refused access`. The build command on arm64 gives the same three messages.
2. Get the image. Run:

   ```bash
   tagreeve server-container build
   ```

   On amd64 the command prints Google's image reference and builds nothing. Pull that reference with `docker pull`. Without the pull, the first run exits 2 because the image is missing.

   On Apple silicon (arm64), Google's image is amd64 only, so the command rebuilds it for arm64 in your own Docker. The image tag holds the Tagreeve version, so run the command again after each Tagreeve upgrade. Tagreeve never pushes an image.

   When the `tagreeve-sgtm:<version>` image that the build command makes on arm64 is missing, the message lists the `tagreeve-sgtm` tags that exist on your machine, or says `none`. After an upgrade you see the old tag there and need the new one. On amd64 the message has no list, and it has none when `docker image ls` fails. `suite --server-container` checks the image once, before any scenario starts, and exits 2 if it is missing.
3. Get the container config. In the Google Tag Manager admin, open your server container, then Admin, then Container settings, then "Manually provision tagging server". The page shows a long config string. Copy it. Below, `<container-config>` stands for that string.
4. Save the config to a file that only you can read, in a folder outside any repository. A folder under your home directory works:

   ```bash
   mkdir -p -m 700 ~/.config/tagreeve
   (umask 077; cat > ~/.config/tagreeve/sgtm-config.txt)
   ```

   Paste the config, press Enter, then press Ctrl-D. On macOS, `(umask 077; pbpaste > ~/.config/tagreeve/sgtm-config.txt)` copies it from the clipboard. If the file already exists, run `chmod 600 ~/.config/tagreeve/sgtm-config.txt`. Do not open the file in an editor, which can leave swap or backup files that keep the config.

   Do not put the config in a command line, and do not run `export TAGREEVE_SERVER_CONTAINER_CONFIG=...`. Your shell keeps both in its history. Tagreeve refuses a config file that other users can read. If you use the environment variable `TAGREEVE_SERVER_CONTAINER_CONFIG`, set it from a source that your shell history does not keep.
5. In the scenario, use server mode and name your container's domain in `serverHosts`:

   ```yaml
   start: /
   options:
     network: server
     serverHosts: [sgtm.example.com]
   steps:
     - consent: reject
     - wait: 4s
   ```

   If the container sits under a path on the site's own host, add a path prefix to the entry, such as `serverHosts: [shop.example/path]`. A request under the prefix goes to the container with the prefix removed, so `/path/g/collect` goes as `/g/collect`. A request on that host outside the prefix does not. An entry without a path that matches the site host makes `--server-container` exit 2, because it would send the whole site to the container, the cart included.

6. Run it:

   ```bash
   tagreeve run scenario.yml --site https://test.example.com --network server --server-container --server-container-config ~/.config/tagreeve/sgtm-config.txt
   ```

   Use a test identity and a test copy of your site. The container may pass visitor data to Tagreeve's recording proxy, and the run records it.

## Test an unpublished workspace

The config from step 3 makes the container serve the published version. To test a server workspace that is not published, use a config built from that workspace's preview environment. Both configs are the base64 of a string of the same form:

| Config | String before base64 | Where `<env id>` and `<auth>` come from |
| --- | --- | --- |
| Live container | `id=GTM-PWTEST1&env=<env id>&auth=<auth>` | Inside the config from step 3. You do not decode or build it: use that config as it is. |
| Workspace preview | `id=GTM-PWTEST1&env=<env id>&auth=<auth>` | The workspace's preview environment. You build this string by hand. |

The values for a workspace differ from the live ones. The preview environment must exist. A quick preview on the workspace in Tag Manager creates it.

The workspace's preview URL, or its share-preview link, holds both values. The `gtm_preview` parameter is `env-<n>`: `<env id>` is the number `<n>`, as in the live string. The `gtm_auth` parameter is `<auth>`. Treat the URL as a secret too.

Build the config without putting `<auth>` in a command line, where your shell keeps it:

1. Write the plain string from the table into a file that only you can read, in a folder outside any repository:

   ```bash
   (umask 077; cat > ~/.config/tagreeve/plain.txt)
   ```

   Paste the string, press Enter, then press Ctrl-D. Do not open the file in an editor, which can leave swap or backup files that keep the auth value.
2. Encode it into the config file:

   ```bash
   (umask 077; tr -d '\r\n' < ~/.config/tagreeve/plain.txt | base64 > ~/.config/tagreeve/sgtm-workspace-config.txt)
   ```

   The `tr` drops the final newline, which would otherwise become part of the auth value. On Linux, use `base64 -w0` so the output is one line.
3. Delete `plain.txt`, and any swap or backup file next to it (for example `.plain.txt.swp` or `plain.txt~`).

Pass the config file with `--server-container-config`, as in step 6. Keep it as secret as in step 4: mode 0600, outside any repository. Tagreeve gives the config to the container as it is, so the run serves the workspace build.

## Install the server tag reporter

The server tag reporter shows which tags of the container ran and their status. It is a tag template that you import into your server container.

1. Run `tagreeve template server --json` and read `template`, the `.tpl` text. Without `--json`, `tagreeve template server` prints the text alone. Nothing calls the GTM API.
2. In a workspace of your server container, open Templates, then Tag Templates, then New, open the menu and choose Import. Pick a file with the `template` text.
3. Add one tag of the new type with the trigger All events. In its Additional Tag Metadata, add the key `tagreeveReporter` with the value `1`, and add it to no other tag. The report then leaves out the reporter's own entry. Without it the reporter counts itself.
4. In each server tag's Additional Tag Metadata, turn on "Include tag name" with the key `name`. Without it, tag names are `null`. A rule by name then works only when the run's `expectedTags` names that tag for the same container ID. A name pattern made only of `*` needs no name.
5. Never publish the workspace for this. Test it with a config built from the workspace's preview environment (see "Test an unpublished workspace").
6. Run with `--server-container`. Tagreeve adds the header `x-tagreeve: 1` to each request it sends to the container. The template reports only when it sees that header. The header is not a secret and not authentication.
7. Read the report. In `--json`, the server entry of the container is under the container ID plus `/server`, for example `GTM-PWTEST1/server`. Its `reports` must be greater than 0, and `notFired` is `null`. The summary has a `Tags GTM-PWTEST1/server` line.

If you or your agent make these changes through the GTM API, a call can answer "request deadline exceeded" and still have worked. A timed-out create may have made the workspace, template or tag, and a timed-out delete may not have removed it. Before you retry a create, list the workspaces, templates or tags to see whether it is there. After a delete, list them again to confirm it is gone. A blind retry can leave two workspaces or two templates.

The report's payload holds the event name, the client name, the container ID and version, and for each tag that ran its ID, status, execution time and name. It holds no event data and no consent state. See [Report which tags fired](./tag-reports.md#the-server-reporter) for what it cannot tell you.

Three more facts about the server report:

- **Only events give a report.** The template reports when the container handles an event. A request to the container that no client turns into an event, such as a cookie-setting path, runs no tags and gives no report. A `reports` count lower than the number of requests to the container is normal.
- **`gtmUniqueEventId` is null.** A server container has no `dataLayer`, so the shipped template sends no such ID. A report from the shipped template has `gtmUniqueEventId: null`. The proxy keeps a finite ID that another sender supplies. A web report keeps it.
- **The version is not in the report.** The template sends the version in its payload, but the stored `tagReport` record has no version field. Tagreeve stores the container version in `Run.containerVersions`, keyed by container ID, for web and server reports. When a report has no version, nothing is stored for it, so an entry can be missing. For the server container the key is the ID that the report names. In a workspace preview the version string is `QUICK_PREVIEW`.

## What happens in a run

Requests from the browser to a host in `serverHosts` go to the local container instead of your live one. Loads are not sent to it: scripts such as `gtm.js`, stylesheets, fonts and pages from those hosts use the network. The container sends its own calls to vendors, for example GA4, Google Ads or the Meta Conversions API. Tagreeve's proxy records each call and answers it as `stub` mode would. The call is not sent on.

The run waits up to 5 seconds after the last step for late calls.

## What leaves your machine

The container downloads its configuration from Google, as it always does. Tagreeve forwards three kinds of request to `www.googletagmanager.com` for this, and nothing else:

- `GET` or `HEAD` for paths that start with `/static/serverjs/`
- `GET` or `HEAD` for `/server.js`
- `GET` or `HEAD` for `/s/gtag/destination`

Nothing else leaves the machine from the container. The browser's hits are stubbed as in any other run. Requests to a host in `serverHosts` go to the local container and stay on your machine, except loads: scripts such as `gtm.js`, stylesheets, fonts and pages from those hosts use the network. As in any stub run, the site's own requests and requests that are not tracking hits also use the network.

## Read the results

The summary has a `Server container` line. It shows whether the image started, how many vendor calls the container made, how many link to a browser hit, and how many requests were forwarded to Google. `forwarded` counts the requests the container itself sends to Google. When the `serverContainerRejected` check warns or fails, the line also shows how many requests were rejected; that count is about browser requests to the server hosts, not the container's own calls. For example:

```text
Server container: image ok; 7 vendor calls, 5 linked exactly, 1 probable, 1 unlinked; 3 requests forwarded to Google
```

When a Google load of the container fails (a destination answered with an error status, got no answer or was still open when the run ended), the `serverContainerForward` check warns with counts, and a `mustNot` that passed on `ga4`, `google-ads` or no vendor reads `cannot evaluate`. The record has the optional `run.serverContainer.passThroughAnswers`. A destination that the container never asked for leaves no trace in one record: save a baseline from records that ran a container, and `run --baseline` warns when a later run asked for fewer destinations. See [serverContainerForward](../cli.md#servercontainerforward). GTM diagnostic pings, `/a?id=GTM-...` requests to the container, are left out of the rejected and silent counts, and the message says how many.

The proxy answers every call the container makes, but it records only the calls that arrive before the run stops recording: one second after the last call, and at most five seconds after the last step. The record has the optional `run.serverContainer.unrecorded`, `{ late, incomplete }`. `late` counts vendor calls answered after the recording stopped, until the container stops. `incomplete` counts vendor calls whose connection closed before the proxy read them. A call cut off by the run's own stop is not counted, and neither are Google loads or server tag reports. The record holds counts only and keeps no such call. The `Server container` line adds a part only for a count above 0. Nothing is checked: no result or exit code changes. A count above 0 means the container sent a call that the record does not hold, so a `mustNot` that passed on that vendor judged less than the whole run.

When the container runs without error, answers at least one browser request with a status below 400, does not reject most of them, and sends no vendor call that Tagreeve decodes, the `serverContainerSilent` check warns, and a `mustNot` that passed reads `cannot evaluate`, unless the rule has a note of its own, is `sentBy: browser`, or is a `tag`, `dataLayer` or `cookie` rule. When the container logged lines, the record has the optional `run.serverContainer.diagnostics`: counts of those lines by fixed category, such as `tlsError` or `connectionError`. It never holds log text. A record from before 0.15.0 has no such field, an older record may have it only on a silent run, and the verdict does not depend on it. Read the counts to see where to look in your container's own log. See [serverContainerSilent](../cli.md#servercontainersilent).

The report gives each server vendor its own row, for example `Google Ads (google-ads), sent by the server container`. Each call in a row is placed in the consent epoch of the browser hit it is linked to, so one row can span several epochs. Calls with no link are in an unlinked column after the last epoch. Notes on a result tell you how far to trust that link:

- `serverSendProbableLink`: the call was linked to a browser hit by a value both hold, such as a client ID, and not proven. A probable link can warn but cannot fail a run. A rule with an exact `count`, or with `body` or `identity.hashesMatch`, gets this note too when placing the probable calls by their link, by their own time or not at all could change its verdict. A client ID link is exact only when the call has the same client ID and event name as one browser hit whose request to the container was still waiting for its answer, or was answered at most 2000 ms before the call, with no consent change between the hit and the call. A container that answers first can now give an exact link, so such a call can now fail a run where it only warned before. If another browser hit with the same client ID and event name was sent before the call, answered or not, the link stays probable. A call more than 2000 ms after the answer stays probable. The link is also only probable when another browser request to the container shares a client ID with the call, or has no decoded hit, and was sent between that hit and the call, because the call may belong to that request. A send from `pagehide` or `visibilitychange` is answered in the page and never reaches the container, so it does not count as that other request.
- `serverSendUnlinked`: no browser hit was found for the call. A check that depends on consent cannot judge it, so that check warns. The exception is `deniedIdentifiers` and `earlyIdentifiers`: a call with no link that was sent at a time in a granted epoch whose consent state denies no field is judged by its send time, and the pass message counts it. A rule with an exact `count`, or with `body` or `identity.hashesMatch`, warns too when some placement of the unlinked calls could change its verdict. A plain exact count is decided by how many calls are placed. A rule with `body` or `identity.hashesMatch` tries every placement of up to 10 calls in scope, and warns without a search when more are in scope. Some rules that failed in 0.6.1 now warn, so a run can exit 0 where it exited 1.

A rule that should judge only the browser, or only the container, takes `sentBy: browser` or `sentBy: server`. A browser-only `mustNot` on a Google host then ignores the container's own calls. See [Rules by sender](../cli.md#rules-by-sender).

When the container ran with no error and no browser request to a `serverHosts` host was routed to it, the run prints `Warning: No request reached the server container.` on stderr, and a suite cell adds its name. A request that passed does not count, because a service worker took it. A send while the page unloads does not count either, because it is answered in the page. A reject consent cell adds `A reject cell may send nothing by design.` The usual cause is a site that now sends to another host. The host the site sends to shows in the run as hits, as a `firstPartySubdomain` flag or as an `unknownDestination` flag. Put it in `options.serverHosts`. A `side: server` tag rule with no report then says `no request reached the server container`.

With `--json`, the call counts are in the `serverContainer` field. If the container fails to start or stops during the run, the record is still written and the run exits with code 2. See the [CLI reference](../cli.md) for the details, and [Reading a run's results](./reading-results.md) for the rest of the summary.

### Make a link exact

Send a unique event ID with each event, for example the GA4 parameter `event_id`, and have the container's tags pass it on. A call whose event ID and event name match exactly one browser hit sent at or before the call, or at most 5000 ms after it with no consent epoch starting in between (a later hit needs an event ID of 8 characters or more), links by event ID, and that link is `exact`. This is the way to make a leak through the container fail a run. Whether the GA4 tag in sGTM passes `event_id` on is something to check in your own container, in a field test. A Pinterest Conversions API call (`api.pinterest.com/v5/ad_accounts/AD_ACCOUNT_ID/events`) links the same way to the Pinterest tag hit with its event ID, though the tag's `addtocart` and the API's `add_to_cart` differ in form, so Tagreeve compares those two names without case and `_`.

The client ID link is narrower. It is `exact` only when exactly one browser hit with that client ID and event name was sent to the container before the call, and its request was still waiting for an answer, and no other browser request to the container shares one of the call's client IDs, or has no decoded hit, and was sent between that hit and the call. A send from `pagehide` or `visibilitychange` does not count as that other request. On a run with several pages, one client ID is on every hit of the same event name, so two or more hits usually match and the link stays `probable`. Do not count on it.

A Stape loader request packs the GA4 query into one encoded parameter. Tagreeve reads the client ID from the query it unwraps, in memory only, so a loader hit links by client ID like a plain `/g/collect` hit. The ID is never written to the record or the output.

### Why a call is not exact

`--json` has `serverContainer.notExact` with counts for the calls that are not `exact`. Each such call counts once under each rule, and the record gives the same two reasons on the hit as `linkMiss`. Neither holds an ID or a value.

| Rule | Field | Value | Meaning |
| --- | --- | --- | --- |
| Event ID | `eventId` | `none` | The call has no event ID or no event name. The container may not pass `event_id` on. |
| | | `noMatch` | No browser hit sent at or before the call, or after it within 5000 ms with no consent epoch starting in between, has that event ID and event name. |
| | | `several` | More than one browser hit that counts for the link (see above) has them. |
| Client ID | `clientId` | `noClientId` | The call has no event name or no client ID of at least 8 characters. |
| | | `noSameKeyHit` | No earlier browser hit to a `serverHosts` host has that client ID and event name. |
| | | `severalSameKeyHits` | Two or more do. |
| | | `answeredBefore` | One does, but the call came more than 2000 ms after its answer, a consent change came between the hit and the call, or it has no answer time. |
| | | `concurrentRequest` | One does, but another browser request to the container shares a client ID with the call, or has no decoded hit, and was sent between that hit and the call, whether the first request was still waiting for its answer or already answered. The call may belong to that request. |

`none` means the call had no event ID or no event name. A Google Ads conversion call often carries no event ID, so it often counts as `none`. A high `eventId.none` count often means the page sends no event ID or the container does not pass it on. To tell which, send a unique `event_id` from the page and read `linkMiss` on the hit. A high `clientId.answeredBefore` count means calls come more than 2000 ms after the answer, or after a consent change. These counts only explain a link that is not exact. They do not show that an exact link went to the right browser hit.

## What it does not show

- The Stape loader in the stock image: the image has no Stape loader, so it would answer a loader request with 400 and fire no GA4 client tag. Tagreeve sends a loader request for `/g/collect` or `/data` at its real path, so those tags fire. It loses what Stape's hosting layer does with a loader request: its own headers, Cookie Keeper and any change to the path or body. The run says how many requests it sent this way (`loaderUnwrapped`). The custom loader may sit under a path prefix. A loader request for any other path is sent as it is.
- Stape-only hosting features: the custom loader's domain features, Cookie Keeper, the geo and bot headers Stape adds in front of the container, store ID headers, request logs and the CDN. A cookie that Cookie Keeper would set, or a header a tag reads from the hosting layer, is missing.
- Unpublished workspaces with the live config. The container loads the published version. For a workspace, use a config from its preview environment (see "Test an unpublished workspace").
- Sends from `pagehide` or `visibilitychange`. The page gets the answer, also for a `serverHosts` host, so the container never receives the hit and makes no vendor call for it.
- Calls to a host that no decoder knows. They are recorded and flagged as unknown destinations.

Tags that Stape ships as templates, such as the Data Client and the Facebook client, are part of your container and do run. The calls of template tags such as Meta Conversions API, Pinterest and Criteo are not yet proven to reach the proxy.

A suite with `--server-container` starts one container for each run, so it is slow.

## Keep the config secret

The config lets anyone run your container. Treat it like a password. Keep it out of:

- the repository, including scenario files and fixtures (keep the config file outside it, for example under `~/.config/tagreeve/`)
- issues, pull requests and chat messages
- CI logs and command lines in shared logs
- screenshots

Tagreeve does not print the config and does not write it to a record or a log line. Delete the file when you no longer need it.

A call the container makes can carry a secret of its own, such as an `access_token` in the URL or body, or an `Authorization` header. The record replaces the value with `[redacted]`. A call with a secret replaced has `secretsRedacted` on its request, a sorted list of the lower-case names, for example `["access_token"]`. The list never holds a value. A call with no secret has no such field.

If a crash leaves a container or network behind, the next run removes the ones whose owner process is gone. Objects that carry another host's label, for example on a shared remote Docker, you remove by hand with `docker rm` and `docker network rm`. They are named `tagreeve-sgtm-*` and carry the labels `tagreeve.owner.pid` and `tagreeve.owner.host`.
