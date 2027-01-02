# Fixture site

A fake shop for Tagreeve tests. It is the private workspace package `@tagreeve/fixture-site`. Nothing here is real: all IDs, names and card numbers are fake.

```ts
import { startFixtureSite } from '@tagreeve/fixture-site';
const { url, sgtmUrl, thirdPartyUrl, close } = await startFixtureSite();
```

For manual use, run `pnpm fixture` in the repo root. It prints the URLs.

Opened in a normal browser, the shop sends live GA4, Google Ads, remarketing, Consent Mode and Meta `/tr` hits to Google and Meta, with fake IDs but real page URLs and client IDs. Block them first. The sandboxed pixel's POST to `https://collector.tagreeve.invalid/` fails there, because only Tagreeve or a `context.route` answers that origin.

## Servers

All servers listen on port 0 (random).

| Name | URL | Role |
| --- | --- | --- |
| `url` | `http://localhost:<p1>` | The shop. |
| `sgtmUrl` | `http://127.0.0.1:<p2>` | Mock server-container host. `/pwstape?pk=<base64 path>`: 200 with a tiny script when the decoded path starts with `/gtag/js`, 204 otherwise. `sgtmRequests` lists `METHOD /path` of every request it received. |
| `thirdPartyUrl` | `http://127.0.0.1:<p3>` | Unknown third-party host. Answers every path with a 1x1 GIF. |
| `paymentFrameUrl` | `http://127.0.0.1:<p5>` | Card frame host for `/checkout/test-payment` and its variants. Answers only `GET /card-frame`, `GET /card-frame-extra-input`, `GET /card-frame-number`, `GET /card-frame-exp`, `GET /card-frame-csc`, four Shopify-shaped documents under `/build/pwtest0/` (`number-ltr.html`, `expiry-ltr.html`, `verification_value-ltr.html`, `decoy.html`), `POST /card-extra` and `POST /card-submit`. Each extra post adds the expiry and CVC to `cardExtras`. Each submit adds the posted card number (a test card value) to `cardSubmits`. |

`localhost` and `127.0.0.1` are different sites, so requests to every 127.0.0.1 server are cross-site.

## Pages

`/`, `/products/fake-tee`, `/collections/all`, `/cart`, `/checkout`, `/checkout/payment`, `/thank-you`. Every page loads `/fixture-config.js` and `/assets/site.js`.

`/sgtm-plain` posts a `lead` body to `sgtmUrl` `/data` with the phone typed in the checkout form in national form (`0XX XXX XXXX`) and the typed zip, both in plain text, as `user_data.phone_number` and `user_data.postal_code`. Visit it after the identity form was submitted.

`/server-container` sends a Meta pixel `Purchase` hit with an event ID and a `POST /capi` to `sgtmUrl`. `?email=` is the email in that body. `?extra=1` adds a `POST /capi` with an unrelated event ID and a fake email, and a `POST /data`, a path no decoder knows. With `--server-container`, the stand-in container answers these instead of `sgtmUrl`.

## Element IDs

| ID | Where | Notes |
| --- | --- | --- |
| `#pw-consent-banner` | every page | Hidden once a choice is stored. |
| `#pw-accept`, `#pw-reject` | banner | Store `pw_consent` and send a Consent Mode update. |
| `#pw-cookie-settings` | footer link, every page | Reopens the banner. Rejecting then sends an update to denied. |
| `#pw-web-pixel` | every page | The sandboxed iframe. |
| `#add-to-cart` | `/products/fake-tee` | Pushes the item to the cart in `localStorage` (`pw_cart`). |
| `#cart-count`, `#checkout-link` | `/cart` | |
| `#email`, `#first-name`, `#last-name`, `#phone`, `#address1`, `#city`, `#zip` | `/checkout` | Identity form. |
| `#country` | `/checkout` | Options US, GB, DE, SE, NO. The default is guessed from the region of `navigator.language`, so scenarios must set it explicitly. |
| `#phone` | `/checkout?phone=off` | The page has no phone field, like a store that hides it. |
| `#continue` | `/checkout` | Goes to `/checkout/payment`. |
| `#card-number` (`cc-number`), `#card-expiry` (`cc-exp`), `#card-cvc` (`cc-csc`), `#pay` | `/checkout/payment` | Fake card form. `#pay` goes to `/thank-you`, or to `/thank-you?pattern=1` when the flag below is set. |

Pattern variant: `/checkout?pattern=1` sets the `pw_pattern` flag in `sessionStorage` when the identity form is submitted. Every identity-form submit, with or without the flag, stores the typed fields in `pw_checkout`. With the flag, `#pay` goes to `/thank-you?pattern=1`, where Meta `Purchase` carries `ud[em]`, the SHA-256 of the typed email (trimmed, lower case). `/checkout?pattern=sgtm` sets the flag to `sgtm`. Then `#pay` goes to `/thank-you?pattern=sgtm`, where Meta `Purchase` carries no hashed data and a server-container `/data` hit (through the mock Stape host) carries a `dtdc` payload with `event_name` `purchase` and `user_data` hashes of the typed email, phone (E.164), first name, last name and city. Plain `/checkout` and `/thank-you` are unchanged. The scenario shape is in [docs/shopify-checkout.md](../../docs/shopify-checkout.md).

## Consent

The choice is stored in the first-party cookie `pw_consent` (`accept` or `reject`). Before any tag, the page calls `gtag('consent','default', ...)` with all four signals denied and `wait_for_update: 500`. A choice sends `gtag('consent','update', ...)`.

## Requests

- `gtag.js` for `G-PWTEST0001` from googletagmanager.com, with `config` for `G-PWTEST0001` and `AW-000000001`. Needs internet access.
- Meta `fbevents.js` from connect.facebook.net, `fbq('init', '100000000000001')` and `PageView`. Needs internet access.
- `/products/fake-tee`: GA4 `view_item`. `#add-to-cart`: GA4 `add_to_cart`, Meta `AddToCart`.
- `/checkout`: GA4 `begin_checkout` on continue.
- `/thank-you`: GA4 `purchase` (`transaction_id` `fixture-order-0001`), Meta `Purchase`, Google Ads conversion `send_to` `AW-000000001/fake-label`.
- Mock Stape loader, on every page, to `sgtmUrl`: `/pwstape?pk=<base64 of '/gtag/js?id=G-PWTEST0001'>` (script), `/pwstape?pk=<base64 of '/g/collect?v=2&tid=G-PWTEST0001&cid=...&en=page_view&dl=...'>`, and `/pwstape?pk=<base64 of '/data?v=2&tid=...&dtdc=<base64 JSON>'>`. The `dtdc` JSON has `page_location` and `page_hostname`.
- Unknown destination: an image from every page to `thirdPartyUrl/unknown-pixel?x=1`.
- Sandboxed iframe at `/web-pixels@0.0.0-fixture/sandbox/modern/` (the hash comes from the page's `?pixel=<hash>` query and defaults to `0.0.0-fixture`; the server answers any `/web-pixels@<hash>/sandbox/modern/` path, so a test can change the hash between two runs) (`sandbox="allow-scripts allow-forms"`): POSTs JSON `{source:'fixture-pixel', event:'page_viewed', href}` to `https://collector.tagreeve.invalid/report`, and POSTs a GA4-style hit to `https://region1.google-analytics.com/g/collect` with `dl` set to its own sandbox URL. Both use `mode: 'no-cors'` and a simple content type, because an opaque-origin frame cannot pass a CORS preflight. The collector origin does not resolve, so a test must answer it with `context.route`.

## Fake GTM containers

A fourth server, `containerUrl` (`http://127.0.0.1:<p4>`), answers `/gtm.js?id=GTM-PWTEST1` with a small local script. It is not real GTM. Tests route `https://www.googletagmanager.com/gtm.js` to it with `context.route`. Nothing is hosted by Tagreeve.

| Request | Answer |
| --- | --- |
| `id=GTM-PWTEST1` | The `published` build. |
| `id=GTM-PWTEST1&gtm_auth=pwfake-auth-0001&gtm_preview=env-99&gtm_cookies_win=x` | The `workspace` build. |
| `id=GTM-PWTEST1` plus `build=workspace` without the full fake set, or any partial or wrong set | 404. |
| `id=GTM-PWNOVER` (a container with no version), or any other id | 404. |

The fake values are exported as `fakeWorkspace` from `src/containers.ts`. The site's `receivedGtmAuth` lists every `gtm_auth` value the container host or the Stape-style host received, for a positive control.

Differences between the builds, seen on the pages below:

| | published | workspace |
| --- | --- | --- |
| Consent Mode default | all four signals `denied` | `ad_storage` `granted`, the other three `denied` |
| Undecided GA4 `page_view` `gcs` | `G100` | `G110` |
| GA4 events | `page_view`, `container_event` | also `workspace_only`, and `ws_echo` (sent through `sgtmUrl` on every container page except `/container/direct`) |
| Meta events | `PageView`, `ViewContent`, `AddToCart` | no `AddToCart` |
| Echoes `gtm_auth` | no | yes, on every container page except `/container/direct`: in an image URL and a beacon body to `thirdPartyUrl` (`/gtm-echo.gif`, `/gtm-echo`), as `Referer` of `/gtm-referer.gif`, sent by a hidden iframe at `/container/echo-frame?gtm_auth=...` that the build adds, and in a Stape-style `/g/collect` (`dl`) and `/data` (`dtdc` `page_location`) pair to `sgtmUrl`, base64 inside base64 |

The container sets the Consent Mode default itself and the pages never decide consent, so every container page is undecided. The `gcs` values come from the real gtag.js, and the e2e asserts both.

Pages (they load no shop scripts, and they load the real gtag.js and fbevents.js from the internet, so stub the collection paths):

- `/container/direct`: `<script src="https://www.googletagmanager.com/gtm.js?id=GTM-PWTEST1">`.
- `/container/echo`: the same. Its URL is clean; the workspace build adds `/container/echo-frame?gtm_auth=...` (an `unsafe-url` referrer policy) as a hidden iframe.
- `/container/echo-frame`: the hidden iframe that the workspace build adds. Not a page to open by hand.
- `/container/noversion`: loads `GTM-PWNOVER`, which is 404. The page still runs.
- `/container/tags`: loads the container and calls `pwContainer.reportTags()`, then adds a hidden sandboxed iframe of the same page, so the container runs in both frames. Each frame reports twice, for `gtm.js` and `container_event`. The reporter is opt-in: no other page calls `reportTags`, so no other page's record changes. The shim in `src/template-shim.ts` runs the sandboxed JavaScript of the shipped `web-tag-reporter.tpl` with stand-ins for `addEventCallback`, `callInWindow`, `copyFromDataLayer` and `getContainerVersion`, each limited to the template's declared permissions. `callInWindow` calls `window.tagreeveTagReport` when it exists and returns `undefined` when it does not. It also posts a copy of each report to `thirdPartyUrl/tag-report-log`, and the site's `tagReportLog` lists those bodies for a positive control. The published build reports tags `11` (`GA4 - Config`, `success`) and `12` (no name, `failure`). The workspace build reports `11`, `13` (no name, `failure`), `14` (no name, `success`), `77` (`GA4 - Workspace Only`), `88` (a name with the fake email) and `89` (a name with the fake `gtm_auth`). Tag `45` never fires. The container version is `3` (published) or `4` (workspace).
- `/container/stape`: loads the container as `sgtmUrl/pwstape?pk=<base64 of /gtm.js?id=GTM-PWTEST1>`.
- `/container/stape-script`: loads the container as a Stape custom loader script, `sgtmUrl/pwload-a1b2c3.js?k=<reversed path>`. The path is the reversed string `/gtm.js?id=GTM-PWTEST1`, not base64.
- `/container/redirect-script`: loads `sgtmUrl/pwredir-d4e5f6.js?k=x`, which answers 302 to `sgtmUrl/g/collect` (a GA4 hit). It is not a container.
- `/container/sandbox-script`: the same loader script inside a sandboxed iframe (`/web-pixels@0.0.0-fixture/sandbox/container-script/`).
- `/container/sandbox`: a sandboxed iframe (`/web-pixels@0.0.0-fixture/sandbox/container/`) with the same Stape-style loader. Real gtag.js cannot run in an opaque-origin frame, so the frame sends the same GA4 and Meta events itself, as a custom pixel does. Its GA4 `dl` is the sandbox URL.

## Unload beacons page

`/unload-beacons` has the banner and a sandboxed iframe (`sandbox="allow-scripts"`, `/web-pixels@0.0.0-fixture/sandbox/unload/`) that, like GA4 for a visitor who has not consented, holds an `add_to_cart` hit and flushes it in `pagehide`, as one `navigator.sendBeacon` and one `fetch` with `keepalive`, to `https://sgtm.tagreeve.invalid/g/collect` (`ep.via=beacon` or `keepalive`, `gcs=G100`). The host does not resolve, so nothing leaves the machine even when stub mode does not catch the requests. `#add-to-cart` tells the frame to hold the hit. The page also loads `site.js`, so it has the usual banner, gtag and modern pixel. `/unload-beacons-bare` is the same page without `site.js`: no banner and no third-party tags, so live-mode tests send nothing off the machine.

## Unload Request body page

`/unload-request-body` has no banner and no tags. In `pagehide` it sends `fetch(new Request(url, { method: 'POST', body, keepalive: true }))` to `https://sgtm.tagreeve.invalid/g/collect`. The body holds two GA4 events, `add_to_cart` and `view_item`, one per line.

`/meta-gateway` (`meta-gateway.html`) has no banner and no tags. On load it posts one Conversions API Gateway event as `text/plain` to `/events` on the fixture's own origin. The JSON body holds the fake pixel `100000000000001` under the top-level key `fb.pixel_id`, the event `PageView`, fake `fb.fbp` and `fb.clickID` values, and `website_context` and `smart_setup` objects.

`/compressed-beacon` has no banner and no tags. On load it posts 400 high bytes as `text/plain` to `https://replay.tagreeve.invalid/collect`. The bytes start with the gzip magic and hold the email-shaped value `visitor@other-person.example`.

`/body-paths` has no banner and no tags. On load it sends two POST requests to `https://replay.tagreeve.invalid/collect`. One is a JSON body with a SHA-256 value under `customerHashed.country`. The other is `multipart/form-data` with a text field `contact` that holds `visitor@other-person.example` and a binary file part.

`/line-separator-body` has no banner and no tags. On load it posts a `text/plain` body to `https://replay.tagreeve.invalid/collect`. The body is `before`, the Unicode paragraph separator (built with `String.fromCharCode(0x2029)`), then `after`.

## Unload gap page

`/unload-gap` has the banner and a sandboxed iframe (`/web-pixels@0.0.0-fixture/sandbox/gap/`). 1.8 s after it loads, the frame pushes `{event: 'consent_update'}` (no hit) and `{event: 'item_added'}`, and sends a `/data` hit named `item_added` to `https://sgtm.tagreeve.invalid` at once. In `pagehide` it sends a GA4 `add_to_cart` with `sendBeacon`, which stub mode does not capture. The scenario should wait about 3 s before it navigates.

## Pinterest page

`/pinterest` loads the standard Pinterest tag snippet and the real `s.pinimg.com/ct/core.js` (needs internet access). Tag ID `2612345678901`, fake email `pinterest-fixture@example.com`. On load, with no consent step, it fires `init`, `pagevisit`, `addtocart` and `checkout` to `ct.pinterest.com`. Stub collection paths so no hit leaves the machine. The page has no banner, on purpose.

## Tracker page

`/tracker` needs no internet access. It loads `thirdPartyUrl/i18n/pixel/events.js` (script), POSTs `thirdPartyUrl/api/v2/pixel?event=Purchase&url=...` (a TikTok-style pixel), and loads `http://criteo.localhost:<p3>/m/collect?event=viewItem&callback=pwCriteo` as a script (a Criteo-style JSONP collection). Neither host is in the built-in list. Tests list host `127.0.0.1` for tiktok and `criteo.localhost` with path `/m/collect` for criteo in a `--tracker-list` file.

## Stable IDs page

`/stable-ids` loads the shop banner and, after 1.5 s and again after 2.5 s, POSTs one fake SHA-256 client ID under `clientIdHash`, `client_id_hash`, `external_id`, `uid`, `user_id`, `id` and `uuid` to `thirdPartyUrl/stable-ids/data`, and loads `thirdPartyUrl/stable-ids/session?hmac=<hex>&id=<same hash>`. With `?leak=email` it also POSTs the hash of `other.person@example.com` as `external_id` once.

## Server container Data Tag page

`/sgtm-data-tag` posts a `purchase` body to `sgtmUrl/data?v=2&event=purchase` (a JSON body sent as `text/plain`). The values are SHA-256 hashes of the identity typed in the checkout form, read from `sessionStorage` (`pw_checkout`), so a scenario fills `/checkout` and then visits this page. `?form=top` (default) is the Stape Data Tag protocol 2 shape: `email_address`, `first_name`, `last_name`, `street`, `city`, `postal_code` and `country` as hashed top-level fields, and an empty `phone_number`. `?wrong=postal` or `?wrong=country` hashes `00000` or `FR` for that one field, so a run must fail `identity.hashesMatch`. `?form=nested` sends `event_name`, `page_location` and `customerHashed.email` only. `?form=flat-email` sends the same with a top-level `email`. Both hash the typed email. In every form, the email is `pw-fixture@example.com` when nothing was typed, not only in `nested` and `flat-email`. `?eid=<id>` adds a top-level `event_id` to the body, which never has a client ID. `?form=list` sends a `user_data` object with `email_address` and `phone_number` as one-item lists and `address` as a one-item list of objects.

## Shared hashes page

`/shared-hashes` loads the shop banner and the script `/assets/app-<64 hex>.js` (served from `assets/hashed-app.js`). After 1.5 s it sends a GraphQL persisted-query POST (`{"id":"<hex>"}`) to `thirdPartyUrl/graphql/persisted`, and a GET to the same path with `id` and an `extensions` query holding `persistedQuery.sha256Hash`. All hex values are made up. With `?leak=email` it also sends `em=<hash of other.person@example.com>` to `thirdPartyUrl/shared-hashes/collect`. `?leak=nested` sends the hash of the same address as `variables.customer.id` on the persisted-query POST, and `?leak=pixel` requests an image at `thirdPartyUrl/shared-hashes/u-<hash>.gif`. The page also loads the script `thirdPartyUrl/extensions/<uuid>/test-app-426-<64 hex>/assets/loader.js`, a build hash in a folder name; the third-party host answers it with a small JavaScript file. `?leak=folder` adds `?uid=<hash of other.person@example.com>` to that script's URL. `?prefetch=folder` adds a `<link rel="prefetch">` of `thirdPartyUrl/extensions/<uuid>/test-app-426-<another 64 hex>/assets/loader.js`; Chromium requests it as an `other` request with `sec-purpose: prefetch`.

## Meta Purchase without hashes page

`/meta-purchase-no-hash` loads the shop banner and, after 0.8 s, sends one Meta `Purchase` hit for the fake pixel `100000000000001` with no `ud[em]` or `ud[ph]` values.

## Deliberate defects

- Reproduces a real failure: when `navigator.userAgent` contains `HeadlessChrome`, the banner grants consent itself, stores `accept` and never shows.
- GA4 `purchase` sets `user_id` `fixture-user-0001` whatever the consent state.
- The sandboxed pixel sends its sandbox URL as the GA4 page URL (`dl`).
- The delivery country default depends on the browser language.
- An unknown third-party destination is contacted on every page.

## Notes for tests

- The Meta pixel ID is `100000000000001`, not `000000000000001`. fbevents.js rejects IDs that start with 0 ("Invalid PixelID"), and then sends no `/tr` request. With this ID, `/tr` requests fire.
- GA4 sends `page_view` at once but other events (`add_to_cart`, `purchase`) several seconds later, and drops them if the page navigates away first. Wait for them before navigating.
- Real tags load from Google and Meta, so e2e runs need internet access. Stub collection paths with `context.route` so no hit leaves the machine.

## Delayed hit page

`/delayed-hit` needs no internet access. It sends one GA4 `page_view` image hit to `www.google-analytics.com` after `?delay=<ms>` (default 1500), with `?gcs=<value>` (default `G100`). Stub the collection path so no hit leaves the machine. Scenarios use it to land the same hit in different steps.

## Page-load hit page

`/page-load-hit` has no scripts. It sends one GA4 `page_view` image hit to `www.google-analytics.com` from the markup, so the hit leaves before the `load` event and a visit step always ends after it. Stub the collection path so no hit leaves the machine. Scenarios use it where a step-boundary rule must not depend on timing.

## Read-only pages

The `/read-only/*` pages need no internet access. `/read-only/form` has buttons and forms that send one write each: `#send-own` to the shop, `#send-third` to the third-party host (standing in for a form service), `#send-ga4` to `www.google-analytics.com/g/collect`, `#send-telemetry` to a Shopify telemetry host (only click it in a read-only run, which answers it locally), `#send-cart` to `/cart/add.js`, `#send-allowed` to `/read-only/allowed` with `fetch` and `#send-allowed-form` to the same path with a form. The other pages reach a write another way. `/read-only/hop-navigation` posts a form to `/read-only/hop`, which answers 307 to the other host's `/read-only/receive` with a fake email in the query. `/read-only/hop-fetch` and `/read-only/allowed-307` send the same write with `fetch`: `/read-only/hop-fetch?via=top|frame|cross` posts from the top frame, from a child frame and from the top frame to the other host, and `/read-only/allowed-307` posts from a button. `/read-only/srcdoc` has a sandboxed `srcdoc` iframe whose script posts to the third-party host as it starts. `/read-only/unload` sends a beacon and a keepalive fetch on a real `pagehide`, and queues a `fetchLater` write. After half a second it dispatches a `pagehide` of its own that sends a plain fetch and an XHR, then a `pageshow`, so those two complete in a plain browser and the real unload is not already marked as leaving. `/read-only/unload-sandbox` embeds the same page, served as `/read-only/unload-frame`, in a sandboxed frame. `/read-only/no-referrer` posts to the shop's `/read-only/allowed` from a page with a no-referrer policy. `/read-only/allowed-307?status=300` posts to `/read-only/hop-300`, which answers 300 with a Location of `/read-only/after-300`, a receiver Chromium never follows. `/read-only/allowed-307?status=302-300` posts to `/read-only/hop-302`, a 302 to the GET `/read-only/get-300`, which answers 300 with a Location of `/read-only/landed`; the shop records a GET of the landing path in `site.receivedWrites`. `/read-only/opaque` is served with a sandbox policy, so its origin is opaque although its URL is the shop's: `#send` posts to the shop's `/read-only/allowed` from the top frame, and only the request's Origin header (`null`) shows it is not the site's. `/read-only/private` posts a fake email address in a query and a body, so a test can check that a block keeps neither. The shop and third-party servers record each write they receive in `site.receivedWrites` as `<shop|third> <METHOD> <path>`. A receiver path is `/read-only/receive` with an optional suffix. A test with read-only on asserts that the list stays empty.

`/read-only/background` sends a load-time POST to the second loopback host and a POST while the page hides. `/read-only/shopify` sends a beacon or fetch to the Shopify telemetry path on the site origin.

## Pages for 0.3

`/sgtm-leak`, `/identifiers`, `/cookies` and `/select` load `/assets/banner.js`, not `site.js`: a banner (`#pw-consent-banner`, `#pw-accept`, `#pw-reject`, `#pw-cookie-settings`), a Consent Mode default with all four signals denied, and no sandboxed pixel, no unknown pixel, no gtag.js and no fbevents.js. `/tiles`, `/handoff` and `/handoff/second` load neither script and have no banner, so a scenario must not use a consent step on them. All of these pages need no internet access. Hits to `google-analytics.com` and `facebook.com` are images that a test or a stub-mode run answers locally. Hits to `sgtmUrl` go to the loopback mock host. A run with these pages can exit 0. A scenario that adds a page with `site.js` sets `builtins: { sandboxPageUrl: warn }`.

`/sgtm-leak` uses the identity typed in `/checkout`, read from `sessionStorage` (`pw_checkout`), with fakes (`pw-fixture@example.com`) when nothing was typed. `/identifiers` has its own form (`#email`, `#phone`): the scenario fills it with identity steps before the consent step, and the typed values are also stored in `pw_checkout`.

| Page | Switches | What it sends | Consent step |
| --- | --- | --- | --- |
| `/sgtm-leak` | `?mode=allowlist`, `?mode=huge` | POSTs a JSON body (as `text/plain`) to `sgtmUrl/data?v=2&event=page_view` on load, and `event=after_consent` after the banner is answered. The default body holds `event_name`, `page_location`, `page_title`, `email`, `phone`, `address`, `cookie_data` and `clientIdHash`. `allowlist` holds `event_name`, `page_location`, `page_title`, `page_referrer`. `huge` is the default body plus a `padding` field, over 64 KiB. | Accept or reject. The first hit is in the undecided epoch, the second in the epoch of the answer. |
| `/identifiers` | `?state=denied` (default) or `granted`; `?control=1` | Nothing until the banner is answered, then 400 ms later: GA4 `/g/collect` with `uid` and `ep.token`, Meta `/tr` `Purchase` with `ud[em]` and `external_id`, and `sgtmUrl/data?v=2&event=purchase` with `user_data.email_address` and `external_id`. All hashes are the SHA-256 of the email typed in `#email` when the hits go out (the stored or default identity if the field is empty). `state` sets `gcs` on the GA4 and server hits (`G100` or `G111`). `control` sends only a GA4 hit with `cid` and a Meta `PageView` with `fbp`. | Reject for `denied`, accept for `granted`. |
| `/cookies` | `?when=before` (default) or `after` | `/session/start` on the shop answers `Set-Cookie: _pwid=pwfake-0001` (204). `before` requests it on load, `after` only once the banner is answered. A script sets `_ga_PWTEST`. A fetch to `sgtmUrl/pwcookie?pk=<base64 of /data?v=2&event=page_view>` (Stape loader form) answers `Set-Cookie: _pwdcid=pwfake-client.0001`. `/pwcookie` is a separate path, so `/pwstape` answers do not change. | `after` needs accept or reject. |
| `/tiles` | `?theme=button` (default), `radio`, `radio-mixed`, `plain` | Nothing. `radio-mixed` is `radio` with a link (`Size guide`) and a button (`Help`) before the radios. Tiles titled and labelled `White (01)` and `Black (02)` (the name is visible text inside the tile, and nowhere else on the page before a click): `role=button`, `role=radio`, or a `div` with a `title`. A click shows the title in `#selected`. | None. |
| `/select` | `?send=hash`, `?broken=1`, `?autocomplete=cc-exp-month` | A `<select name="countryCode">` (`#country-code`) with values and labels (`DE` / `Germany`). `#current` shows the value. `send=hash` posts `sgtmUrl/data?v=2&event=country_selected` with `country` set to the SHA-256 of the lower-case value. `broken=1` resets the select to `""` inside the change event. `autocomplete=cc-exp-month` makes it a month select (`#exp-month`, values `01` to `12`) with that autocomplete value, a card field. | Accept or reject for `send=hash`. |
| `/set-cookie-unstored` | none | Loads the banner. On load, requests `/session/unstored` on the shop, which answers `Set-Cookie: _pwunstored=pw-fixture-cookie-value; Domain=other.example`. The domain does not match the host, so the browser always rejects the cookie, whatever its third-party cookie policy. | Accept or reject. |
| `/set-cookie-already` | none | Loads the banner. On load, a script sets `_pwalready`. One second later it requests `/session/already`, which answers `Set-Cookie: _pwalready=pw-fixture-cookie-value; Domain=other.example`. The browser rejects that header, but the script's cookie is already in the jar, so a checkpoint taken before the request holds the name. | Accept or reject. |
| `/meta-early` | none | Loads neither `site.js` nor `banner.js`: no banner and no Consent Mode default. Sends one Meta `PageView` image hit for pixel `100000000000001` at once, so the consent state stays unknown. | None. |
| `/flag-detail` | the query is carried on | Loads neither banner nor tags. Sets cookie `_pwflag` from `?sid=`, requests `thirdPartyUrl/unknown-pixel` with the page query (an `unknownDestination` flag), and loads the sandboxed pixel frame with the same query, so its GA4 hit has the sandbox URL with the query as the page (a `sandboxPageUrl` flag). |
| `/stub-bypass` | the query is carried on | A child frame loads `/stub-bypass/hop` with the page query. That document request answers 302 to `/g/collect` on the fixture host with the query added. Chromium follows the redirect without routing it, so a `stub` mode run has a `stubBypass` flag. |
| `/handoff-patched` | none | A button `#handoff-submit` and an inline script that patches the `Node.prototype.textContent` setter, the `HTMLElement.prototype.style` getter and `getRootNode` before any other script. They record what they receive in `window.__pwPatched` (`textContent`, `style`, `rootNodes`). The page never calls them itself. | None. |
| `/handoff`, `/handoff/second` | `?listener=1` | A form (`#note`, `#handoff-submit`, result in `#saved`) and a link `#to-second`. `listener=1` adds a document-level click listener that loads a GA4 image from `www.google-analytics.com`. | None. |

For a stub-mode run, `/pwcookie` is a Stape loader request, so stub mode answers it and the `Set-Cookie` is not seen. Only a mode that lets the request through shows it. List `sgtmUrl` as an allowed destination, because the mock host is not a known vendor.

## Pages for 0.4

| Page | Switches | What it sends or does | Consent step |
| --- | --- | --- | --- |
| `/handoff/until` | none | A link `#pw-to-thank-you` to `/thank-you-late`. Sends nothing. | None. |
| `/thank-you-late` | none | 2 s after load, a GA4 `purchase` image hit for `G-PWTEST0001` (`transaction_id` `fixture-order-0002`) to `www.google-analytics.com`. A handoff that ends at the URL match with no settle time misses it. | None. |
| `/terms-required` | none | A form with a field holding the fake email `pw-fixture@example.com`, a required terms checkbox "I agree to the terms and conditions" and Pay. The form goes to `/thank-you` only when the box is ticked. Sends nothing. | None. |
| `/terms-footer` | none | The form of `/terms-required`, and a footer newsletter form with an empty required email field "newsletter-email". Sends nothing. | None. |
| `/terms-aria-invalid` | none | The same field and checkbox, without `required`. A click on Pay sets `aria-invalid="true"` on an unticked box and goes nowhere. Sends nothing. | None. |
| `/terms-none` | none | The same field and Pay, with no checkbox. Pay goes nowhere. Sends nothing. | None. |
| `/terms-reload` | none | The same field and an unticked checkbox, in a `novalidate` form. Pay reloads the page as `/terms-reload?retry=1`, where the box has `aria-invalid="true"`. The form that Pay clicked is gone after the reload. Sends nothing. | None. |
| `/terms-fields` | none | The same aria-invalid email field and a mix of blocking controls with error text next to them, to prove that a control name never holds page text. City has a `role=alert` message in its label. Region has an `aria-describedby` target. Postcode has an `.error` span. Street has an `aria-errormessage` target. State has an `<output>`. Suburb has a `role=status` message. Town has a `.text-danger` span. The `news` checkbox has `aria-labelledby` and `aria-errormessage` sources that hold error text. The `accept_terms` checkbox has a plain label. A disabled required field, a disabled checkbox and a hidden field are not blocking. Pay goes nowhere. Sends nothing. | None. |
| `/checkout/test-payment` | `?marker=off`, `?marker=outside` | A top page on `localhost` with a test-mode marker `#pw-test-mode` inside the payment form (the strict check needs it in the card container), a plain `#card-number` input on the top page, a card iframe from `paymentFrameUrl` (`/card-frame`, cross-origin) with `#cc-number`, `#cc-exp` and `#cc-csc` (`cc-*` autocomplete), and `#pay`. `#pay` asks the frame to post its card number to its own origin, then goes to `/thank-you-late`. `marker=off` leaves out `#pw-test-mode`. `marker=outside` puts it above the form, outside the card container. Loads neither banner nor tags. | None. |
| `/checkout/test-payment-dup-first`, `/checkout/test-payment-dup-second` | none | Like `/checkout/test-payment`, but the card container holds two iframes with the id `card-frame`, both served from `paymentFrameUrl`. One is hidden with `display:none`. The hidden one comes first on `-dup-first` and second on `-dup-second`. The marker sits in the same container. | None. |
| `/checkout/test-payment-dup-input` | none | One card frame (`/card-frame-extra-input`) that holds a hidden second `#cc-number` input before the visible one. | None. |
| `/checkout/test-payment-split-inside`, `/checkout/test-payment-split-outside` | none | One iframe per field (`#card-frame-number`, `#card-frame-exp`, `#card-frame-csc`), each in its own wrapper, inside `#card-container`. The marker is a child of `#card-container` on `-inside` and a sibling above it on `-outside`. The number frame posts the card number, the other two post their value to `/card-extra`. | None. |
| `/checkout/test-payment-shopify-fields` | none | Split frames like `-split-inside`, but each document has Shopify's shape: a path under `/build/pwtest0/` ending in `number-ltr.html`, `expiry-ltr.html` or `verification_value-ltr.html`, and inputs with `name` and `autocomplete` and no id. The number document also holds eight visible autofill inputs (`name=autofill-*`). Each document posts to `/card-extra`: the number document the autofill values (`autofill:` and the values joined by `\|`), the others `exp:` and `csc:` with their value. | None. |
| `/checkout/test-payment-shopify-decoy` | none | Like `-shopify-fields`, with a decoy iframe first. It has the id `card-frame-number`, the title "Card number", the card host and the path `/build/pwtest0/decoy.html`, and holds an input with `id="cc-number"`. It posts `decoy:` and its value to `/card-extra`. | None. |
| `/viewport` | none | Pushes a dataLayer event `layout_mobile` when `innerWidth` is below 600, else `layout_desktop`, and sends a GA4 image hit with that event name. Pushes `ua_mobile: true` when the user agent contains `Mobile`. | None. |
| `/datalayer-frame`, `/datalayer-frame-child` | none | The page pushes a dataLayer event `top_push`. It embeds `/datalayer-frame-child` in an iframe, which pushes `embedded_push`. | None. |
| `/id-handover-frame`, `/id-handover-frame-child` | `?frame=rotate-cid`, `?frame=rotate-sid` | The page sends a GA4 hit for `G-PWTEST0001` with a fake cid and sid. It embeds `/id-handover-frame-child` in an iframe with `sandbox="allow-scripts"`. The child reads its cid and sid from its src query and sends a hit with them. `rotate-cid` puts a different cid in the src, `rotate-sid` a different sid with the same cid. | None. |
| `/datalayer-frame-loader`, `/datalayer-frame-loader-child` | `?popup=1` | Loads neither `site.js` nor `banner.js`. The page pushes `top_push` and embeds `/datalayer-frame-loader-child` in an iframe. The child loads the fake container with `l=myLayer`, which the hook does not cover, and pushes `embedded_push` to `dataLayer`. The link `#go` goes to `/datalayer-frame`. With `?popup=1` it opens that page in a popup. | Needs `TAGREEVE_TEST_GTM_ORIGIN` set to `containerUrl`, so no request leaves the machine. |
| `/datalayer-wrap` | none | Pushes `before_loader`, runs a fake loader chosen by query, then pushes `after_loader_1` and `after_loader_2`. `?wrap=through` wraps `dataLayer.push`, calls the saved push, then sets `gtm.uniqueEventId` on each pushed event. `?wrap=drop` wraps it and never calls the saved push, so later pushes never reach the array. `?wrap=native` assigns `Array.prototype.push`. `?wrap=guard` runs an identity-guarded install three times and counts wrapper runs in `window.pwWrapRuns`. `?reassign=1` loads `gtm.js?id=GTM-PWTEST1` and then sets `window.dataLayer = []`. `window.pwOwnPushes` counts the page's own pushes. | `?reassign=1` needs `TAGREEVE_TEST_GTM_ORIGIN` set to `containerUrl`, so no request leaves the machine. |
| `/datalayer-shapes` | none | Loads neither `site.js` nor `banner.js`. Pushes a `consent default`, a `purchase` with four `ecommerce.items`, a key that is a fake email, a Shopify GID key and an event named with the fake email. An embedded frame (`?child=1`) pushes a key that is a fake checkout token. | None. |
| `/datalayer-kinds` | none | Loads neither `site.js` nor `banner.js`. Pushes `gtag('event', 'purchase', ...)`, a `{ event: 'purchase', ecommerce }` object, a plain object without `event` that holds the fake value `pw-planted-value-1`, and a consent update as an object with the keys 0, 1 and 2. | None. |
| `/datalayer-alias` | `?mode=alias` (default), `?mode=adopt`, `?mode=status` | Loads neither `site.js` nor `banner.js`. `alias` sets `window.myLayer = window.dataLayer`, then makes 3 pushes to `dataLayer`. `adopt` makes one push, then adds a same-origin iframe (`/datalayer-alias-child`). `status` loads the fake container with `l=status`, a name the hook cannot trap because `window.status` is an accessor. | None. |
| `/datalayer-alias-child` | none | The iframe of `/datalayer-alias?mode=adopt`. Runs `window.dataLayer = parent.dataLayer`, then makes 2 pushes. | None. |
| `/datalayer-build` | `?build=a` (default), `?build=b` | Loads neither `site.js` nor `banner.js`. Build a pushes a `purchase` with `ecommerce.value` and a numeric `value`, and an embedded frame (`?child=1`) pushes `add_to_cart`. Build b drops `ecommerce.value`, makes `value` a string and pushes `add_to_cart` from the top frame. | None. |
| `/datalayer-renamed` | none | Loads neither `site.js` nor `banner.js`. Loads the fake container with `l=myLayer`, which pushes a consent default to `window.myLayer`, then pushes `renamed_one` and `renamed_two` there. Nothing goes to `dataLayer`. The page requests `/datalayer-renamed-count?n=<items in myLayer>` (3), which answers 404 and counts the pushes without the hook. The fake `gtm.js` pushes to whichever identifier `l=` names. | None. |
| `/datalayer-theme` | `?mode=plain` (default), `?mode=theme`, `?mode=redefine`, `?mode=unshift`, `?n=1..20` | Loads neither `site.js` nor `banner.js`. An inline `<head>` script pushes items that carry the fake value `pw-planted-value-1` and the fake URL `https://planted.example.test/x`, counts what it adds in `window.pwOwnPushes` and stores the raw array in `window.pwRaw`. `plain` makes `n` pushes (default 3). `theme` gives the array its own `push` that skips any wrapper (a `consent update` is buffered for 50 ms), then makes `n` pushes, a consent default first (default 8). `redefine` replaces the `window.dataLayer` property with a new array and makes 3 pushes. `unshift` makes one push, then adds `n` items in front with `Array.prototype.unshift` (default 3). | None. |
| `/datalayer-identity` | `?after=1` | Loads `banner.js` but not `site.js`. Pushes a `login` with the fixture email `pw-fixture@example.com` and a `login_hashed` with its SHA-256 hex at once, before any banner answer. With `?after=1` it makes both pushes after the banner is answered. A scenario that sets `identity.email` to the fixture email makes them the run's own data. | None. |
| `/datalayer-event-map` | `?build=a` (default), `?build=b` | Loads neither `site.js` nor `banner.js`. Build a pushes `checkout_completed`, `legacy_promo` and `cart_update` with `cart.total`. Build b pushes `purchase`, `promo_selected` and `cart_update` with `cart.amount`. | None. |
| `/datalayer-rules` | `?complete=1` | Loads `banner.js`, so the page pushes a consent default and the banner answer pushes a consent update. Pushes a `purchase` object at once, before the answer, with `ecommerce` value, currency, coupon, affiliation and one item. It has no `transaction_id`; `complete=1` adds one. The `ecommerce` strings are the sentinels `pw-rule-sentinel-coupon`, `-sku`, `-name` and `-order`. The `-order` sentinel is the affiliation and also the `transaction_id`, so every sentinel is in the pushes of both variants. | None. |
| `/meta-early-ids` | `?ids=fbp` | Loads neither `site.js` nor `banner.js`: no banner and no Consent Mode default. Sends one Meta `Purchase` image hit for pixel `100000000000001` at once, with `ud[em]` (the SHA-256 of the fake fixture email). `ids=fbp` sends `fbp` instead of `ud[em]`. | None. |
| `/consent-mode-hits` | `?gcs=G111`, `?gcd=13r3r3l3r5`, `?push=default` | Loads neither `site.js` nor `banner.js`: no banner. Sends one GA4 `page_view` image hit for tag `G-PWTEST0001` at once, with the `gcs` and `gcd` from the query. `push=default` first pushes a `consent default` to the dataLayer. | None. |
| `/consent-mode-order` | `?order=late`, `?grant=ad`, `?update=early`, `?update=late` | Loads neither `site.js` nor `banner.js`. Has its own banner that the fixture rules answer. Pushes a `consent default` that denies all four signals and a `config` command for tag `G-PWTEST0001`, the default first. `order=late` pushes the `config` first. `grant=ad` makes the default grant `ad_storage`. Without `update` it sends one GA4 `page_view` image hit at once, with a denied `gcs` and `gcd`. With `update=early` or `update=late` it sends no hit at load. The banner accept sends the hit 100 ms later and pushes a `consent update` that grants all four signals: at once for `early`, 300 ms after the accept for `late`. | Accept, for the `update` variants. |
| `/consent-first-click` | none | Loads neither `site.js` nor `banner.js`. Has its own banner (`#accept`, `#reject`) that only `rules/first-click.json` answers. That rule's first `optIn` step is a plain `click` on `#accept`, so the click handler runs inside autoconsent's message. A 200 ms `wait` step follows it, so the action ends well after the hit. Pushes a `consent default` that denies all four signals and a `config` command for tag `G-PWTEST0001`, and sends no hit at load. The accept handler pushes an `accept_click` event, sends one GA4 `page_view` image hit with a denied `gcs` and `gcd`, and pushes a `consent update` that grants all four signals 600 ms later. | Accept, with `--autoconsent-rules fixtures/site/rules/first-click.json`. |
| `/consent-busy-click` | none | Loads neither `site.js` nor `banner.js`. Same banner as `/consent-first-click`, answered by `rules/first-click.json`. The accept handler keeps the page busy for about 6 s and sends no hit. | Accept with a short timeout, with `--autoconsent-rules fixtures/site/rules/first-click.json`. |
| `/consent-update-gap` | `?hit=sync` (default), `?hit=delay`, `?hit=after` | Loads neither `site.js` nor `banner.js`. Has its own banner (`#pw-accept`, `#pw-reject`) that the fixture rules answer. Pushes a `consent default` that denies all four signals and a `config` command for tag `G-PWTEST0001`, and sends no hit at load. The accept pushes a `consent update` that grants all four signals 600 ms after the click, and sends one GA4 `page_view` image hit with a denied `gcs` and `gcd`: inside the click handler for `sync`, 100 ms after the click for `delay`, 50 ms after the update push for `after`. Right after the hit it pushes a `hit_sent` event, which has a page-clock time. | Accept. |
| `/consent-state-mismatch` | `?leak=1`, `?frame=1` | Loads neither `site.js` nor `banner.js`, and has no banner. Pushes a `consent update` that grants all four signals, 200 ms later one that denies all four, and 2500 ms after the denial sends one GA4 `page_view` image hit for tag `G-PWTEST0001` that says granted in its `gcs` and `gcd`. `leak=1` adds an extra key with a test token to the denying update. `frame=1` makes the page push and send nothing: it embeds `/consent-state-mismatch-frame`. | None. |
| `/consent-state-mismatch-frame` | None | The frame of `/consent-state-mismatch?frame=1`. Makes the same pushes and sends the same hit as the page does without a query. | None. |
| `/double-send` | `?mode=top`, `?mode=listener`, `?mode=one`, `?mode=different` | Loads neither `site.js` nor `banner.js`, and has no banner. Without `mode` it sends one GA4 `purchase` image hit for tag `G-PWTEST0001` with a fake client ID, embeds `/double-send-frame` and 300 ms later makes the frame send the same hit. `mode=top` sends the hit from the page only. `mode=listener` attaches one `purchase` listener twice, so one event pushes `purchase` twice and sends two equal hits from the page. `mode=one` pushes `purchase` once and sends two equal hits. `mode=different` sends two hits that differ in one param. | None. |
| `/double-send-frame` | None | The frame of `/double-send`. Sends the same `purchase` hit when the page messages it. | None. |
| `/server-container-pinterest` | `?email`, `?eid`, `?delayMs` | Loads `banner.js` only with `delayMs`. Sends a Pinterest tag `addtocart` hit with event ID `pw-pin-event-1` to `ct.pinterest.com`, and a `POST /capi?pinterest=add_to_cart` to `sgtmUrl` with event name `add_to_cart`, event ID `eid` (default `pw-pin-event-1`) and `email`. With `delayMs` it sends once, at the first consent answer, and asks the stand-in container to wait. The stand-in container then makes a fourth call, to the Pinterest Conversions API. | Reject, for the scenario `pinterest-capi-server`. |
| `/server-container-link` | `?n`, `?en`, `?cid`, `?eid`, `?copy=1`, `?after=1`, `?reject`, `?send`, `?delayMs`, `?gap`, `?loader`, `?path`, `?pings` | Loads neither `site.js` nor `banner.js`. With `n` or `en` in the query, POSTs `n` GA4 `/g/collect` hits (default 1) named `en` (default `purchase`) to `sgtmUrl`, one after another, `gap` ms apart. `cid` sets the client ID. `eid` sets `ep.event_id` and `event_id`. `copy=1` adds `ga4=copy`, `after=1` adds `answer=after`, `reject=<status>` adds `reject=<status>` to every hit but the first, which the stand-in container answers with that status (400 to 599) and sends no vendor calls for, `send=none|ga4|custom|late|lateforward` adds `send=<value>`, so the stand-in container sends no vendor call and logs a known diagnostic line and a free-text line for its first two hits, sends one GA4 call, sends one call to a host no decoder reads, instead of its usual calls, or keeps calling every 40 ms for up to 12 s (see the stand-in container), `delayMs` delays the vendor calls (see the stand-in container), and `loader=stape` sends each hit to `/pwloader?k=<base64 of the real path and query>`, where `path` sets the wrapped path (default `g/collect`). `pings=N` sends `N` GTM diagnostic pings (`GET /a?id=GTM-PWTEST1`) to `sgtmUrl` after the hits, and the stand-in container answers each with a 400. When the hits from the query have all been answered, the page sets `data-hits-done` on `<body>`, so a scenario can `wait: "body[data-hits-done]"`. `window.pwSendLinkHits(options)` sends the same hits from a scenario `evaluate` step. | None. |

`/unload-gap` takes a `mode` switch that the gap frame reads. With a `mode`, the server writes it into the iframe `src` and leaves out the page's inline script. Without `mode` the page is as described above. `?mode=custom`: 1.8 s after load the frame pushes `custom_add`, sends a `/data` hit named `custom_add` and a GA4 `/g/collect` hit named `custom_add_ga` to `https://sgtm.tagreeve.invalid`, and sends nothing in `pagehide`. `?mode=close`: the frame pushes `add_to_cart` and holds the hit until `pagehide`. The scenario does not navigate, so the hit goes out only when the page closes.

`/unload-gap-checkout` has the banner and a sandboxed `srcdoc` iframe. 1.8 s after it loads, the frame pushes `checkout_completed` (the Shopify name for `purchase`) and sends a `/data` hit named `checkout_completed` to `https://sgtm.tagreeve.invalid`. In `pagehide` it sends a GA4 `purchase` with `sendBeacon`, which stub mode does not capture. The scenario does not navigate, so the run end is the unload point.

`/unload-gap-frame-nav` has the banner and an iframe of `/unload-gap-frame-nav-frame`. 0.4 s after the frame loads, it pushes `add_to_cart`, sets `window.name` and navigates to its own URL. 0.4 s after the new document loads, it sends a GA4 hit named `other_frame_ga` to `https://sgtm.tagreeve.invalid`. The two documents share one frame and one URL. The scenario does not navigate, so the run end is the unload point. With `?main=1` the frame is removed. The main frame waits for a click on a banner button, then 0.4 s later pushes `add_to_cart` and navigates to `/`. If the banner is hidden or missing, it does this at once after load.

## Plain GTM pages

A small shop with a stand-in Google Tag Manager container and no Shopify page, host, name or frame. It needs no network. Each page loads `assets/banner.js` and `assets/plain-gtm.js` from the shop itself.

| Path | Notes |
| --- | --- |
| `/plain/product` | A fake tee with a link to the checkout. |
| `/plain/checkout` | A form with the field IDs `email`, `first-name`, `last-name`, `phone`, `address1`, `city`, `zip` and `country`. The submit button `#place-order` goes to `/plain/thank-you`. |
| `/plain/thank-you` | Pushes `gtag('event', 'purchase', ...)` with an `ecommerce` object (`transaction_id`, `value`, `currency`, `items`). |

`banner.js` sets a Consent Mode default of denied and pushes a `consent update` on the banner answer. `plain-gtm.js` is the stand-in for `gtm.js` and `gtag.js`. On each page it pushes `gtm.js`, a `page_view` event, `gtm.dom` and `gtm.load`. It sends a GA4 hit for each event (`tid=G-PWTEST0001`) and, for `purchase`, a Google Ads conversion for `AW-000000001`. Every hit carries `gcs` and `gcd` for the consent state at that moment. Any other path under `/plain/` is a 404.

## Click ID relay pages

Two plain pages that load `assets/banner.js`. They need no network.

| Page | Switches | What it sends or does | Consent step |
| --- | --- | --- | --- |
| `/real-data-first-party` | none | Loads neither `site.js` nor `banner.js`. After 0.5 s it POSTs the JSON body `{"page_url":"<fake 64 hex hash>"}` to `/real-data-first-party/collect` on the shop and loads an image at `thirdPartyUrl/real-data-first-party/pixel.gif?hx=<same hash>`. The hash is not the run identity's. | None. |
| `/exception-paths` | `?only=a` | Loads neither `site.js` nor `banner.js`. After 0.5 s it POSTs the JSON body `{"page_url":"<fake 64 hex hash>"}` to `/exception-paths/known` and to `/exception-paths/other` on the shop. The hash is not the run identity's. With `only=a` it posts to `/exception-paths/known` only. | None. |
| `/click-id-handover` | `?mode=same` | Loads neither `site.js` nor `banner.js`, and has no banner. Sends one GA4 `page_view` image hit for tag `G-PWTEST0001` with a fake `gclid`, and embeds `/click-id-handover-frame`, which sends the same hit with a different fake `gclid`. `mode=same` gives the frame the value of the page. | None. |
| `/click-id-handover-frame` | `?gclid=<value>` | The frame of `/click-id-handover`. Sends a GA4 `page_view` hit with the `gclid` of its own query. | None. |
| `/click-id-relay` | none | Reads `gclid` from the URL and writes it to the first-party cookie `_pw_click`. Sets `_pw_other=TEST-NOCANARY-0001`, which is not a canary. Sends a GA4 `page_view` for `G-PWTEST0001` whose `dl` is the page URL, once, after the consent answer (accept or reject). | Accept or reject. |
| `/click-id-relay-send` | `?send=granted` | Sends the `_pw_click` value base64 encoded in a Google Ads conversion request for `AW-000000001`, as the parameter `x`. With `send=granted` it sends only once consent is granted. | Accept for `send=granted`. |
| `/vendor-blocked` | `?port=<port>` | Loads a script from `http://blocked.localhost:<port>/lib.js?v=1`. A test closes the loopback port first, so the load fails with `net::ERR_CONNECTION_REFUSED`. Sends no data. | None. |
| `/datalayer-frame-gain` | `?v=a` (default), `?v=b` | Loads neither `site.js` nor `banner.js`. Version a pushes a short `view_item` with an old `legacy` key from the top frame, and the full `view_item` with its `ecommerce` keys from an embedded frame (`?child=1`). Version b drops `legacy` and pushes the full `view_item` from the top frame, so the event keeps a top-frame push on both sides. | None. |
| `/tag-scripts` | `?s=<statuses>`, `?p=<file>`, `?q=<query>`, `?t=<type>`, `?own=1` | Loads neither `site.js` nor `banner.js`. Loads one script for each status in `s` (comma separated, default `404,404,200`) from `http://tags.localhost:<third-party port>/pwtag/<status>/<p>?<q>&pwi=<index>` (`p` defaults to `lib.js`; `pwi` keeps the browser from merging equal loads). The third-party host answers that status. An answer of 400 or more is `text/javascript` unless `t` names another content type: `html` (`text/html`), `json` (`application/json`) or `plain+nosniff` (`text/plain` with `X-Content-Type-Options: nosniff`). Chromium ends such a load with `net::ERR_BLOCKED_BY_ORB` and the record keeps no response. `own=1` loads them from the shop's own origin, which answers 404 for each. Sends no data. | None. |
| `/vendor-blocked-hit` | `?port=<port>` | Loads a script from `http://blocked.localhost:<port>/lib.js`. A test serves that script, which sends one pixel to its own host. With the port closed, the load fails with `net::ERR_CONNECTION_REFUSED` and no pixel is sent. | None. |
| `/loader-prefix` | none | Loads neither `site.js` nor `banner.js`. POSTs three requests to `sgtmUrl` at `/pwpath/pwloader?k=<base64 of the real path and query>`, one after another. The real paths are a GA4 `/g/collect` hit, a `/data` hit (with `standin=data`, which the stand-in container answers with 202) and `/not-a-collection`. | None. |
| `/server-host-path` | none | Loads neither `site.js` nor `banner.js`. POSTs a GA4 `purchase` hit to `sgtmUrl` at `/pwsgtm/g/collect` and sends a `GET` to `sgtmUrl` at `/other`. | None. |
| `/meta-sgtm` | none | Loads neither `site.js` nor `banner.js`. Sends five image requests with fixture IDs: `/s?a=<base64 JSON>` on the shop origin and `/pwpath/s?a=<base64 JSON>` on `sgtmUrl`, each with the fake pixel `100000000000001`, an event ID, fake `_fbp` and `_fbc` values and `ad_storage` and `ad_user_data` as `true`; `/s?a=` with JSON that has no `meta_data`; `/s?q=shoes`; and a control request to `/pwcontrol` on `sgtmUrl`. | None. |
| `/meta-sgtm-identifiers` | none | Loads neither `site.js` nor `banner.js`. Sends three `/s?a=<base64 JSON>` image requests on the shop origin with the fake pixel `100000000000001`, before any consent answer: one with a raw `email`, `phone` and `firstname`, one with the SHA-256 of that email in `email`, and one with `email`, `phone`, `firstname`, `lastname`, `address` and `postcode` as `false`. | None. |
| `/undecoded-payload` | none | Loads neither `site.js` nor `banner.js`. On load it sends one image request to its own host at `/pwpath/t?d=<base64 JSON>`. The JSON holds the fake key `pw_fake_key` and the fake value `pw-fake-value-0001`. No decoder knows the path. | None. |
| `/latin1-payload` | none | Loads neither `site.js` nor `banner.js`. On load it sends two image requests to its own host, with a base64 JSON payload written by plain `btoa` from text with `é`, so the bytes are Latin-1: `/s?a=` with the four Meta web tag fields and the fake pixel `100000000000001`, and `/pwlatin?d=` with the fake key `pw_latin_key`. | None. |
| `/datalayer-classes` | `?build=a` (default), `?build=b` | Pushes a purchase with differing currency and item ID forms. A consumer wraps `push`, reads the push before it calls the push it wrapped and shows the item ID in `#read`, and `window.cachedPush` keeps that wrapped push for a later call. A test sees whether a change to a push reached a consumer before the record. | None. |
| `/region` | none | Pushes `region_seen` to the dataLayer with `navigator.language`, the time zone and the `Accept-Language` header the server saw, and sends GA4 `lang_<language>` (such as `lang_de_de`). | None. |

## Stand-in server container

`standInContainerPath` (from `@tagreeve/fixture-site`) is the absolute path of `src/stand-in-container.ts`, an executable Node script that stands in for the server container image. A test sets `TAGREEVE_TEST_SERVER_CONTAINER_CMD` to it. The runner then starts it in place of `docker run`, with `PORT`, `HTTP_PROXY` and `NODE_EXTRA_CA_CERTS`. It needs no Docker and no network.

- It listens on `127.0.0.1:$PORT`. `GET /healthz` answers `200` once its start-up fetches are done: the config fetch and one load for each destination, so two with the default destination.
- At start it fetches `https://www.googletagmanager.com/server.js?id=GTM-PWTEST1&gtm_auth=pw-fixture-auth` and then `/s/gtag/destination?id=<ID>` for each destination, through the proxy, and logs each start-up URL in full to stderr, then the status it got. The first URL carries the fake `gtm_auth`. The body of the config answer may hold `destinations=G-PWTEST0001,G-PWTEST0002`. With none, it loads `G-PWTEST0001` alone. `/healthz` waits for the loads for at most one second, so a held answer does not keep it from starting.
- With a destination list, a hit gets one GA4 `POST` for each destination that answered `200` with a body, in place of the single GA4 call, and the line `TypeError: Cannot read properties of undefined (reading 'data')` for each that did not. A request to `/a` (a GTM diagnostic ping) is answered `400`.
- Like a careless container, it also logs the fixture config, its `HTTP_PROXY` and each vendor call URL, so the leak checks have something to find. It reads its CA once at start, and `close()` waits for calls under way.
- A `POST` to `/g/collect`, `/pixel` or `/capi` is answered `200`. Then it makes the vendor calls: a GA4 `POST` to `www.google-analytics.com/g/collect` for each destination that loaded (one with the default destination), a Google Ads `GET` to `www.googleadservices.com/pagead/conversion/000000001/`, and a Conversions API `POST` to `graph.facebook.com/v21.0/100000000000001/events?access_token=pw-fixture-access-token`. The event name, event ID and email come from the query or a JSON or form body. The email is hashed with SHA-256 unless it already is a hash.
- `pinterest=<event_name>` on the triggering request adds one more call after the others: a Pinterest Conversions API `POST` to `api.pinterest.com/v5/ad_accounts/100000000000002/events` with `Authorization: Bearer pw-fixture-pinterest-token`. Its body has that event name, the event ID, `action_source` `web`, `event_source_url` and the hashed email in `user_data.em`. The ad account `100000000000002` and the token are fake values. Without `pinterest` there are three calls with the default destination.
- `send=late` on the triggering request makes it call, every 40 ms for up to 12 s or until it is closed, one host no decoder reads (a vendor call) and the destination load from Google. The calls never go quiet for the recorder's 1 s, so the recorder stops recording at its 5 s limit and the calls after that are late. `send=lateforward` makes the same rounds with the Google load only, which is a forward and never a late call. `e2e/server-container-unrecorded.e2e.test.ts` runs both.
- `delayMs` (0 to 5000, default 0) on the triggering request delays the vendor calls by that long after the answer.
- `ga4=copy` on the triggering request makes the GA4 call carry the request's `cid` (or `client_id`) and event name and no event ID. Without it the GA4 call has the fixed client ID `pw-client.1` and an `ep.event_id`. With `ga4=copy` but no `cid` or `client_id` on the request, it also uses `pw-client.1`, so there is no exact link.
- `answer=after` on the triggering request answers `200` only after the vendor calls have finished. Without it the answer comes first.
- Like the real image it reads only the upper-case `HTTP_PROXY`, tunnels with `CONNECT`, and trusts only the CA in `NODE_EXTRA_CA_CERTS`. It never opens a direct connection: with no proxy it sends nothing.
- `tagreport=server` on the triggering request makes it run the shipped server tag reporter template (`readServerTagReporterTemplate()`) after the vendor calls, in a Node sandbox of the server APIs. Each API is granted only what the template's permissions declare, and a call without its permission is refused and logged as `Template refused`. The template reports only for a request with the `x-tagreeve: 1` header, which `--server-container` adds. The report is a `POST` to `https://collector.tagreeve.invalid/server-tag-report` through the proxy, from the container `GTM-PWTEST1`, client `GA4`. It lists tag `201` (`success`) and tag `202` (`failure`). The template reads only `event_name`. The report holds no event data, consent state or config. Without the query value there is no report. `e2e/server-tag-reports.e2e.test.ts` runs it.
