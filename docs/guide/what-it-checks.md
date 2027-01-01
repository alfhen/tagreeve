# What Tagreeve checks

A website often sends data to other companies. For example, it tells Google Analytics that a visitor opened a page. These messages are tracking requests. Each tracking request goes to a vendor, such as Google or Meta.

Visitors can say no to some tracking. A cookie banner asks them. The answer is the visitor's consent. A site must not send some requests until the visitor says yes.

A tracking setup can break and show no error. A small change can make a vendor receive data it should not get. Tagreeve plays a visitor in a real browser, records every tracking request, and checks them against your expectations. An expectation is a rule about which requests the site may send, and when.

## The idea

```mermaid
flowchart TB
  scenario["Scenario"] --> browser["Tagreeve plays<br/>the visitor in Chromium"]
  site["Your site"] <--> browser
  browser --> record["Record of every<br/>tracking request"]
  record --> check["Check against<br/>your expectations"]
  check --> result["Pass or fail,<br/>with evidence"]
```

Tagreeve plays a scenario in a browser, records the tracking requests, checks them against your expectations and reports pass or fail.

A scenario is a short YAML file. It lists what the visitor does and what you expect. [Your first run](./first-run.md) shows one.

## Tracking requests

Tagreeve reads each tracking request and turns it into a hit. A hit has the vendor, the event and the consent values the request carries. An event is the action the site reports, such as `page_view`. Consent values are the consent signals that a Google hit carries in its own parameters. Tagreeve decodes hits for GA4 (Google Analytics 4), Google Ads, Meta, Pinterest and `sgtm`. An `sgtm` hit goes to a server-side Google Tag Manager container, for example one hosted by Stape. It also recognises a short list of other trackers.

A page also pushes events to its `dataLayer`. A `dataLayer` rule checks those pushes by event name, key paths and types, never by value. `must` with `has` needs a push that holds every listed path, for example `{ dataLayer: { event: purchase, has: [ecommerce.transaction_id] } }`. `mustNot` fails when a push of that event in scope holds a listed path, or, with no `has`, when there is any such push. It takes `before`, `in`, `after` and `from` like a cookie rule. A `must` can also name the value classes a path may hold with `classes`. It reads a class, never a value. See [Rules on dataLayer pushes](../cli.md#rules-on-datalayer-pushes).

## Consent states

The visitor's consent changes over time. Tagreeve calls each period an epoch. A period starts when the consent state changes.

```mermaid
flowchart TB
  u["Undecided<br/>banner shown, no answer"] -->|visitor accepts| g["Granted"]
  u -->|visitor rejects| d["Denied"]
  g -->|visitor withdraws| w["Denied again<br/>label: withdrawn"]
```

Every visitor starts undecided, then accepts or rejects. An accepting visitor can withdraw later.

You write expectations per state. For example: "Meta must send nothing while the visitor is undecided." Tagreeve checks each hit against the epoch it falls in. For `in: epoch(granted)` and `in: epoch(denied)`, Tagreeve reads the consent values a Google hit carries instead of the epoch. `before: consent` uses the time of the hit for every vendor.

[Reading a run's results](./reading-results.md) shows how epochs appear in the output.

Google tags also send the Consent Mode signals they were set up with. Tagreeve warns when a Google hit shows a signal that was never set, for example a setup that misses `ad_user_data` and `ad_personalization`.

Tracking also needs the same visitor ID in every part of the site. Google Analytics keeps a client ID and a session ID. A checkout on another host or in a frame can start with new ones, and the visit then looks like two visitors. Tagreeve warns when the IDs do not carry over. The warning names the measurement ID and the two places, and never prints an ID. See [idHandover](../cli.md#idhandover).

With `--server-container`, the local container can answer most browser requests with an error while the run still looks fine. Tagreeve warns when more than half of the requests to the container, and at least 2, were rejected. GTM diagnostic pings are left out of that count, and the message says how many. The warning gives counts and status codes only. See [serverContainerRejected](../cli.md#servercontainerrejected).

The local container can also run without error, answer at least one browser request with a status below 400 without rejecting most of them, and send no vendor call that Tagreeve decodes. Tagreeve then warns with counts, and a `mustNot` that passed reads cannot evaluate, because it passed on no evidence, unless the rule has a note of its own, is `sentBy: browser`, or is a `tag`, `dataLayer` or `cookie` rule. See [serverContainerSilent](../cli.md#servercontainersilent).

A Google load of the local container can also fail: a destination that answered with an error status, no answer or no answer yet. A GA4 property whose destination did not load gets no calls, and the run can still pass because another property got some. Tagreeve then warns with counts, and a `mustNot` on `ga4`, `google-ads` or no vendor that passed reads cannot evaluate. A load that never reached Tagreeve's proxy shows only against a baseline, which keeps how many destinations the container asked for. See [serverContainerForward](../cli.md#servercontainerforward).

A vendor script can also answer 404 on your tagging server, for example after a container change. The hits it would have sent are missing, and nothing else flags it. Tagreeve warns with the host, a masked path, the status and a count, never a query, when a script from a `serverHosts` host or a vendor host of the built-in list answers 400 or more, or when the browser blocks the load and records no status, for example after an HTML, JSON or nosniff answer (the message says `blocked by the browser, status unknown`; this is not a `vendorHostBlocked` case, which reads only its four network codes). Name a tagging server on its own domain in `serverHosts` in stub mode too: there it changes no answer, adds its scripts to this check, and `identifierRoute` stops flagging IDs sent to it. The check is `tagScriptFailed`. It gives no result when the run loaded no such script, and it only warns unless you set it to `fail`. See [tagScriptFailed](../cli.md#tagscriptfailed).

With `canaries: true`, Tagreeve puts fake click IDs on the start URL. It then searches the requests to other hosts for them and for the run's fake email and phone, in several encodings. The `identifierRoute` check fails the run when a planted value reaches such a host while the visitor's consent forbids it. A value found only in the page URL gives a warning. A pass says only that nothing was found in the searched forms and parts: headers, including Referer and Cookie, are not searched, and the message counts the requests it skipped.

On a read-only run, `readOnlyBlocked` warns about writes that were blocked and not sent. It names only masked hosts and paths, methods and counts. Set it to `fail` when a blocked write should fail the run. See [readOnlyBlocked](../cli.md#readonlyblocked).

## Stub mode

By default, a run is in stub mode. In stub mode, Tagreeve records each known tracking request and then answers it itself. Your test visits do not add fake traffic to real reports.

```mermaid
flowchart TB
  page["Site in the browser"] -->|tracking request| pw["Tagreeve"]
  pw -->|"answers itself<br/>(stub)"| page
  pw -.->|"not sent"| vendor["Vendor"]
```

In stub mode, Tagreeve records a known tracking request and answers it itself, so the vendor does not get it.

Scripts and pages still load. For example, the Google tag script and the Meta pixel script (the code that sends Meta hits) come from the vendor as usual. Only the tracking requests are answered locally.

A few rare requests can still get through. One example is a request that a sandboxed iframe (a small page inside your page with limited rights) sends while it is still loading. The [design](../design.md#53-network-modes) lists these cases.

Tagreeve sends a request it does not know on to its host. It flags that request as an unknown destination, and the run fails unless you allow it. Live mode (`--network live`) sends every request on. Use live mode only when you want test hits to reach a real vendor account.

## Fake identity

A scenario can fill forms, for example at checkout. Tagreeve never uses a real person's data. It makes a fake identity for each run: a name, an email address and a phone number that belong to no one.

Because Tagreeve knows what it typed, it can check what the site sends. Many sites turn an email address into a hash before they send it. A hash is a fixed code made from the address. The same address always gives the same hash. Tagreeve can compute the hash of the fake email address, so it can tell if the site sent another value. If the record file holds an email address or phone number that is not the fake one, Tagreeve reports it as possible real data.

Tagreeve never automates a log-in on a site on the internet. A payment there is a handoff step too: a person does it in a visible window while Tagreeve keeps recording. The one exception is an opt-in `payment` step that types a payment provider's documented test card. It runs only when you name the host on the command line, list the host in a file in your own config folder, and the provider is in test mode. You declare that for the host in the same file, or the page shows the provider's test mode inside the card form. See the Test payments paragraph in the [CLI reference](../cli.md).

## Platform-specific checks

Most checks work on any site. A few are specific to one platform. `sandboxPageUrl`, the flag `platformHost` and the option `platformHosts` are Shopify-specific: they look for the sandboxed iframe that Shopify custom pixels run in, and for Shopify's own hosts. A request to a listed platform host gets the `platformHost` flag on any site, with or without Shopify, and the flag never fails a run. With `platformHosts: false` the same request is an `unknownDestination`. The flag applies only to a browser request that would otherwise be an unknown destination: a third-party request with no decoder or tracker-list match that carries data. A first-party request never gets it, and `platformHosts: false` does not make one an unknown destination. A request from a server container is always an `unknownDestination` in that case, even to a listed host, and it can fail the run. `sandboxPageUrl` matches the page path `/web-pixels@…/sandbox/` or `/wpm@…/sandbox/` on any host, so it can fail a run on any site. The docs mark each of them as Shopify-specific.

## Go deeper

- [Your first run](./first-run.md) installs Tagreeve and runs a scenario.
- [Reading a run's results](./reading-results.md) explains the output.
- [The design](../design.md) has every detail, including how Tagreeve captures requests from sandboxed iframes.
