# Reading a run's results

A run gives you two things: a text summary on screen and a record file. The record file holds everything Tagreeve saw during the run. This guide uses the scenario from [Your first run](./first-run.md), played against Tagreeve's own test shop. The shop has deliberate faults, so the run fails. All values are fake.

## The text summary

```text annotated
Hits
  ga4: page_view x3
  sgtm: (no event) x1
  meta: PageView x1
  google-ads: page_view x1
dataLayer: 6 pushes, 3 events (add_to_cart, page_view, view_item); shapes in --json
Consent epochs
  undecided (to end)
Flags
  unknownDestination: 127.0.0.1:57305 x1 (/unknown-pixel)
  sandboxPageUrl: ga4 x1 (/web-pixels@0.0.0-fixture/sandbox/modern/)
Expectations
  FAIL mustNot: {"vendor":["meta","google-ads"],"before":"consent"}
       Expected no matching hits before consent, found 2 matching hits (2 before narrowing).
       evidence: hit_01M66G9M2S992B5DF1MZ15ZQ08, hit_01M66G9M2T97WBWV5AA85VFM3W
  FAIL builtin: unknownDestination
       Expected no requests to unknown destinations, found 1: 127.0.0.1 x1.
       evidence: flg_01M66G9M2VCB4KHQ2ZD3ZQ9J4R, req_01M66G9DWR5CH6SQB4MF2XJWHX
  FAIL builtin: sandboxPageUrl
       Expected no hit to carry a sandbox URL as its page, found 1: http://localhost:57308/web-pixels@0.0.0-fixture/sandbox/modern/.
       evidence: hit_01M66G9M2S992B5DF1MZ15ZQ07
  PASS builtin: deniedIdentifiers
  PASS builtin: earlyIdentifiers
  PASS builtin: consentModeSetup
  PASS builtin: earlyIdentityPush
  WARN builtin: idHandover
       Expected the GA4 client and session ID to carry over between contexts, found 1 difference: G-PWTEST0001: client ID differs between main frame on localhost and sub frame on localhost.
       evidence: hit_01M66G9M2S992B5DF1MZ15ZQ05, hit_01M66G9M2S992B5DF1MZ15ZQ06
  PASS builtin: possibleRealData
Result: fail (3 of 9) with 1 warning
Record: tagreeve/runs/2026-11-03/run_01M66G9DA0714WFS5QHQM5A0NX.jsonl
```

The summary has six parts:

| Part | What it shows |
| --- | --- |
| Hits | Each vendor and event, and how many times it was sent. |
| dataLayer | The number of pushes to the `dataLayer` and the event names. Shown when the page pushed something. |
| Consent epochs | The periods of consent in the run. |
| Flags | Things worth a look. Some flags have a built-in check that fails the run, such as `unknownDestination`. Other flags only inform. |
| Expectations | Your expectations and the built-in checks, each with PASS, FAIL or WARN. |
| Record | The path of the record file. |


This is the full output. It is not shortened. Here is how to read the less obvious lines:

- `sgtm` is a server-side Google Tag Manager container. It is a server that receives hits from the site and passes them on. `(no event)` means the hit has no event name.
- `127.0.0.1:57305` is a host the site called that Tagreeve does not know. The test shop sends one request to it on purpose.
- `sandboxPageUrl` (Shopify-specific) is a flag for a hit that gives a sandboxed iframe's address as the page. A sandboxed iframe is a small page inside your page with limited rights. Shopify uses one for its custom pixels.
- `(2 before narrowing)` is the number of hits that matched `vendor` in the whole run. Tagreeve then kept only the hits that `before: consent` selects. Here both hits stayed.
- `evidence` lists the IDs of the records behind the failure.

## What the page pushed to the dataLayer

With `--json`, the summary has `dataLayer` with the shape of each push: the event, the frame it came from, how many times it was pushed, the key paths with their types, and the IDs of the records. Compare the shapes before and after you rebuild a GTM config to see whether the page still sends the same data. An array index reads `[*]`, so `items[3].item_id` is `items[*].item_id`. A key or event name that looks like a value, such as an email, a Shopify GID or a token, reads `(other)`. No pushed value is printed. The full push, with its values, is in the record file.

String leaf paths include a sorted set of value classes, such as `numeric` or `empty`, next to their types. The class holds no value. The three GID classes describe Shopify IDs. A baseline class change is a warning, not drift. A baseline with a string path that has no classes warns once and can be saved again to compare it.

## Hits sent by the server container

With `--server-container`, the summary has a `Server container` line, and the report shows the vendors that your server container sent on in their own rows. Each such hit is judged by the browser hit it came from, not by the time the container sent it. The container may send a call after the visitor changed their answer, and the answer that counts is the one the browser hit was sent under.

Only an exact link can fail a run on time or consent. When a failure rests on a link by a shared value (`probable`), it shows as `WARN` with a note. If the same run also has an exact leak, it still fails. A hit with no link cannot be judged for consent. Rules and checks that need its consent state show `WARN` and `cannot evaluate`, with the note `serverSendUnlinked`. The exception is `deniedIdentifiers` and `earlyIdentifiers`: an unlinked hit sent in a granted epoch is judged by its send time, and the pass message counts it. For `deniedIdentifiers` and `earlyIdentifiers` this also holds when a probable leak sits next to the unlinked hit. A `mustNot` rule that already fails on a probable link keeps the note `serverSendProbableLink`. The local container does not show Stape-only features, tags that need the hosting layer, unpublished workspaces (with the live config; a config from a workspace's preview environment shows them), or calls that no decoder matched.

## Consent epochs

An epoch is a period with one consent state. The run above ends in one epoch, `undecided`, because the scenario never answered the banner. A scenario that rejects the banner has two epochs.

```mermaid
flowchart TB
  subgraph e1["Epoch 1: undecided"]
    h1["hits sent while<br/>no answer was given"]
  end
  subgraph e2["Epoch 2: denied"]
    h2["hits sent after<br/>the visitor rejected"]
  end
  e1 -->|"reject"| e2
```

A reject ends the undecided epoch and starts a denied epoch, and Tagreeve puts each hit in the epoch where it was sent.

Expectations use epochs. `before: consent` means "in the first epoch, while the visitor is undecided". `in: epoch(denied)` means "in an epoch where consent is denied". A Google hit is the exception: Tagreeve reads the consent values the hit carries, not the epoch. So a GA4 hit sent with denied values matches `in: epoch(denied)`, even while the visitor is undecided. See [Consent states](what-it-checks.md#consent-states). The [design](../design.md#73-consent-epochs-and-timing) has the exact timing rules.

## Expectations and built-in checks

An expectation is a rule from your scenario. `must` needs at least one matching hit. `mustNot` needs none. The failing line above shows which expectation failed, why, and the IDs of the hits that broke it.

Built-in checks run on every run. You do not write them:

- `unknownDestination` fails if a request went to a host that is not your site and that Tagreeve does not know. The scenario can allow a host with `options.allowUnknownDestination`.
  A request to a known Shopify platform host, including the hosts of Shop Pay, is not an unknown destination. Such a request is Shopify-specific and gets the flag `platformHost`, which is listed in the summary and never fails a run. With `options.platformHosts: false`, those requests are flagged `unknownDestination` again, and that fails the run by default. The exemption covers browser requests only. A call from a server container to a platform host is still flagged `unknownDestination`, and that fails the run by default.
- `sandboxPageUrl` (Shopify-specific) fails if a vendor received the address of a sandboxed iframe as the page address. The vendor then reports the wrong page. Shopify custom pixels run in such an iframe.
- `deniedIdentifiers` fails if a hit carries an identifier, such as a user ID or a hashed email, while the matching consent signal is denied. See [deniedIdentifiers](../cli.md#deniedidentifiers). It reads the fields of hits, not the `Cookie` header of a request.
- `earlyIdentifiers` warns if a hit sent before the first consent answer carries an identifier and its consent signal is unknown. It reads hit fields only, so an identifier that goes out only in a `Cookie` header is left to the cookie rules. It does not change the exit code unless you set it to `fail`. See [earlyIdentifiers](../cli.md#earlyidentifiers).
- `consentModeSetup` warns if a Google hit shows a Consent Mode signal that was never set, for example a default without `ad_user_data` and `ad_personalization`. It reads the `gcd` value of the hit. See [consentModeSetup](../cli.md#consentmodesetup).
- `consentModeOrder` warns if the `consent default` is pushed after `config`, or if a Google hit is sent after the banner decision and before the `consent update` push and denies a signal that the decision grants. See [consentModeOrder](../cli.md#consentmodeorder).
- `earlyIdentityPush` warns if a `dataLayer` push carries the fake identity's own email or phone, or a hash of either, while consent is not given. The result names the push and the key path, never the value. See [earlyIdentityPush](../cli.md#earlyidentitypush).
- `idHandover` warns if the GA4 client ID, or the session ID where the client ID matches, differs between two contexts, such as a checkout on another host or in a frame. The result names the measurement ID and both contexts, never an ID. See [idHandover](../cli.md#idhandover).
- `clickIdHandover` warns if `gclid`, `fbp` or `fbc` differs between two contexts, such as the top frame and an embedded frame. It passes when a click ID is seen in one context only. The result names the ID and both contexts, never a value. See [clickIdHandover](../cli.md#clickidhandover).
- `possibleRealData` fails if the record holds an email address, a phone number or a hash that does not belong to the fake identity. A finding that an unexpired `options.exceptions` entry covers, by request host and path, leaves the check and shows as one warning for that entry, with its reason and count. See [Exceptions](../cli.md#exceptions). A hash is a fixed code made from a value, such as an email address. The message groups the findings by place and host, such as `hx at px.tracker.example x3`, and never prints a value. A value inside an encoded query parameter, such as a custom loader request, is named by its inner field, such as `uid`, so it groups with direct requests that carry the same field. The outer parameter name is named when no inner field holds the value. A group marked `(first party)` is on your own site's domain, so the value may come from the landing URL. See the [CLI page](../cli.md) for the rules. A platform's own telemetry, such as Shopify's event collection, can copy the URLs of loaded scripts into its body. A vendor library URL can hold a hashed value, so the check can find it in that body, though the library load itself is not checked. The group is marked `(first party)` only when the telemetry goes to a host on your own site's domain. The check can start failing with no change on your side. The event ID that Meta's gateway plugin makes (`ob3_plugin-set_` and 64 hex characters) is not counted, but only in the event ID field of a Meta pixel or gateway request. Any other hash there, and that ID anywhere else, is still reported. The build hash of Meta's library is not counted either, but only after `hme=` in an error report sent to `connect.facebook.net/log/error`. The rest of that error report is still checked. A second exception covers the same hash in Meta's config URL (`connect.facebook.net/signals/config/<id>`): only its `hme` hash is skipped, and only when the whole value is that URL. That is a plain value such as a JSON string in the telemetry body (also one line of a body with one JSON document per line). A percent-encoded URL, a config URL inside longer text, any other hash on that URL or in the same request, are checked as before. A prefetch of a script, stylesheet or font file is read as that kind of load, so only the file-name and folder rules decide it: a build hash in its folder is not counted, and a hash in its query still is. The result for a hex run longer than 64 characters is unchanged.
- `possibleRealDataPush` is a flag, not a check. A `dataLayer` push that holds an email, a phone number or a hash that is not from the fake identity gets it. It is a warning and never fails a run: the `possibleRealData` check does not count it and the exit code does not change.

The HTML report shows a built-in check's status, note and evidence, but not its message. Read the message in the text summary or with `--json`.

The [CLI page](../cli.md) lists the options that change these checks. One of them, `options.builtins`, sets a check to `warn`. The summary then shows `WARN` for it and the exit code stays 0.

Only a `must` rule takes `classes`, which lists the classes a path may hold. A push whose string value at that path has a class you did not list, such as `text` where only `numeric` was listed, fails the rule. A string such as `"12.50"` has the class `numeric`. A value that is not a string, such as the number `12.5`, has no class: it fails the rule, and the message names its type. A `[*]` path must be held by every item of each array it walks: an item without the key reads `absent` and fails the rule, and the message counts the items, such as `1 of 3 items`. To allow items without the key, list `absent` too, as in `[gid variant, absent]`. An empty array reads `absent`. As with `types`, a passing rule warns when the hook is incomplete in its scope. The message names the path, the class and the count of pushes, never the value. See [Rules on dataLayer pushes](../cli.md#rules-on-datalayer-pushes). For example, this scenario passes when every item of every purchase carries a Shopify variant ID and the currency is a code:

```yaml
start: /shop
steps:
  - visit: /shop/checkout
    label: checkout
expect:
  must:
    - { dataLayer: { event: purchase, classes: { "ecommerce.items[*].item_id": gid variant, ecommerce.currency: currency code } } }
```

## Identifier routes

A run with `canaries: true` plants fake click IDs on the start URL. The HTML report then has an Identifier routes section: one row for each group of planted values that reached the same host other than the store, in the same field and encoding, of the same route kind, in the same consent epoch and with the same verdict. A row shows the route (where the values came from, any cookie they passed through, and the field and encoding they left in), the number of requests, the sink host, the consent epoch of the requests and the verdict of the `identifierRoute` check. Six click IDs sent in seven requests to one host are one row that says 7 requests. The record keeps every route. A value found only in a page URL field is a WARN.

Under the rows, Searched and skipped lists what the search covered: the URL, the body and decoded fields. Request headers, including `Referer` and `Cookie`, were not searched. It also counts the requests searched and the requests skipped, with the reason. A pass means no planted value was found in the searched forms. It does not mean the value never left. The section shows names and counts only. To compare the four consent states, see [Audit consent across the four states](./consent-audit.md).

## The record file

The record file is a JSONL file. Each line is one JSON object, and its `type` says what it is: `run`, `step`, `request`, `response`, `hit`, `dataLayerEvent`, `consentEpoch`, `flag`, `checkpoint` and `result`. Every record has an `id` that starts with a short prefix, such as `hit_`. The summary prints these IDs as evidence. Search the record file for an ID to see the whole line. This finds the first evidence hit from the summary above:

```bash
grep hit_01M66G9M2S992B5DF1MZ15ZQ08 tagreeve/runs/2026-11-03/run_01M66G9DA0714WFS5QHQM5A0NX.jsonl
```

Programs can read the file, or the output of `tagreeve run --json`. The [design](../design.md#4-data-model) lists every field.

## Compare two runs

`tagreeve diff` compares two record files of the same scenario. It does not open a browser. Use it to see what a change did, for example a new version of your Google Tag Manager container.

```mermaid
flowchart TB
  a["Run A<br/>(before)"] --> d["tagreeve diff"]
  b["Run B<br/>(after)"] --> d
  d --> r["Added, removed<br/>and changed hits"]
```

`tagreeve diff` pairs the hits of run A with the hits of run B, and lists hits that were added, removed or changed.

```bash
tagreeve diff tagreeve/runs/a/run_A.jsonl tagreeve/runs/b/run_B.jsonl
```

This part of a diff comes from two different scenarios: run A rejected the banner and run B gave no answer. Normally both runs use the same scenario.

```text
Epoch undecided
  ga4
    page_view
      added (step "wait-2"): hit_01M66F9D0J8K09EP6VRBY9AYEE
      count 2 -> 3 (pairing by order)
```

Here is what the lines mean:

- `Epoch undecided`, `ga4` and `page_view` are the group: an epoch, a vendor and an event.
- `step "wait-2"` is the step that was running when the hit arrived. Tagreeve names a step by its kind and its position, so `wait-2` is the `wait` step at position 2 in the scenario.
- `count 2 -> 3` means run A had two hits in this group and run B had three. Tagreeve pairs the hits in time order, so with different counts it may pair the wrong hits. Check such a group by hand.

The diff groups hits by epoch, vendor and event. A changed hit is a paired hit whose consent values differ, or where an ID is present in one run and missing in the other. The command exits 0 even when the runs differ. The exit code of each `run` tells you whether its expectations passed. Options like `--by-page` are in the [CLI page](../cli.md).

A baseline saved from several records, with `tagreeve baseline save <run.jsonl> --with <run.jsonl>`, marks a key that is missing from any of them as optional. A later run that lacks an optional key gets a note, not drift. A key that the run adds is still drift, even in an optional key's group. A key that every record has stays strict.

A baseline from a `run --region <name>` record holds `region: <name>`. A run whose region differs from its baseline's, with a region or without, exits 2 before the browser starts. See the [CLI page](../cli.md).

A scenario step that changes `dataLayer` pushes (`mutatePushes`) exists to prove that a suite catches a break. If the step changed no push, the run warns `mutatePushes changed no push`, and the record holds `mutatedPushes: 0`. That makes the mutation check inconclusive, and the other checks still run. `tagreeve baseline save` refuses its record. See the [CLI page](../cli.md) for the step.

## A request to your own host was not stubbed

In `stub` mode, the text summary lists an `undecodedPayload` flag under `Flags` when a request to the site's own host carries an encoded payload in a query value, no decoder knows it, and so it went to the network. For example: `shop.example/api/collect: 2 request(s) with an encoded payload in "d" matched no decoder, so stub mode did not stub them. A tracker list entry for this path stubs them, and every other request to the path or under it (--tracker-list).` The flag holds no value and no decoded text. A path or a name that looks like a value shows as `(other)`.

- If the detail names `--tracker-list`, the payload is JSON. A path that holds `(other)` or ends in `/` gets no advice, so the detail ends after `so stub mode did not stub them.` Add an entry for the site's own host with `paths`, as the [CLI page](../cli.md) shows. The entry matches the path and every path under it, so `/api` also stubs `/api/cart`.
- If the detail says the request looks like a custom loader request, do not list its path. The loader may serve the tag manager library from it.
- An entry without `paths` would stub every data request to the site.
- `localhost` cannot be listed. Run a local site on `127.0.0.1`.
- The flag never changes a result or an exit code.

## A vendor's hits are missing on one machine

The text summary lists a `vendorHostBlocked` flag under `Flags` when the browser could not reach a vendor host. The detail names the host, the vendor, and the error codes. For example, `net::ERR_CONNECTION_REFUSED` or `net::ERR_NAME_NOT_RESOLVED`.

- If one vendor's hits are missing on one machine only, look for a `vendorHostBlocked` flag first.
- With `--baseline`, a whole-key `removed <vendor> ...` line of that vendor ends with `(vendor host blocked)` in the text output. A `removed tuple` line gets no mark. The mark means the hits may be missing because the host is blocked, not because the store dropped the tag. `--json` and `suite.json` keep the line unmarked.
- A DNS filter on that machine may block the host.
- A hosts file entry may send the host to a dead address.
- An ad blocker may refuse the request.
- Tagreeve reads only the error code, so it cannot say which of these it is.
- A blocked `www.googletagmanager.com` stops the whole container, so every tag in it goes missing, not one vendor.
- Run again on a machine without the filter, or allow the host, before you save a baseline. `baseline save` warns about the flag, because the baseline would save those hits as missing and a later run would show them as drift.
