# Report which tags fired

Tagreeve can tell you which Google Tag Manager tags fired or failed for each event, and which tags you expected did not fire. It needs no Google sign-in during the run. You add one small reporter tag to your web container workspace, and Tagreeve reads what it reports.

This guide installs the reporter, runs a scenario against your unpublished workspace and reads the result. You need a working [first run](./first-run.md) and a web container that you can edit. All IDs below are fake. `GTM-PWTEST1` stands for your container.

Tagreeve never calls the GTM API. The reporter reaches Tagreeve through a function that only the Tagreeve test browser has, so on a real visitor's page it does nothing.

```mermaid
flowchart LR
  c["Workspace with<br/>the reporter tag"] --> p["Page in the<br/>test browser"]
  p -->|"tagreeveTagReport<br/>after each event"| r["Tagreeve recorder"]
  r --> s["tags in the<br/>run summary"]
```

The reporter tag runs after each event in the page, hands its list of tags to the recorder, and the run summary shows them under `tags`.

## Install the reporter with an agent

These steps are for a coding agent that has its own access to your GTM account, for example a GTM API client that the person has signed in. Tagreeve gives the agent the template and the setup. The agent does the GTM work.

1. Run `tagreeve template web --json` and read the object it prints. It has `template` (the `.tpl` text), `fileName`, `setup` and `steps`. It needs no network.

   ```bash
   tagreeve template web --json
   ```

2. In a GTM workspace of your web container, import `template` as a custom tag template. Save the text to a file named `fileName` if the import needs one. Use a workspace, not a published version.
3. Add one tag of the new type. Give it the trigger from `setup.trigger`: a Custom Event trigger whose event name is `.*`, with "Use regex matching" on. Set consent to "No additional consent required" (`setup.consent`). With any other consent setting, the reports for the time before consent go missing.
4. In each tag's Additional Tag Metadata, turn on "Include tag name" with the key `name` (`setup.tagMetadata`). Without it, a report has tag IDs and no names. You can also list names in `expectedTags`, see below.
5. Do not publish the workspace version, and do not create a published version for this. `setup.publish` is always `false`. The reporter belongs in a workspace or an environment.
6. Ask your own GTM client for a preview environment that carries the unpublished workspace version. Its environment ID and its authorization code are the preview values. The values come from your own GTM client. Tagreeve never calls the GTM API. Write them to a file outside the repository, with the container ID, in the format of [`--gtm-override`](../cli.md#gtm-override). Name it `workspace-override.json` and give it mode 0600, as in [project layout](./project-layout.md#what-stays-outside-the-repo). Do not print the auth value, and do not commit the file.

   ```json
   {"container": "GTM-PWTEST1", "gtmAuth": "<auth>", "gtmPreview": "<env id>"}
   ```

7. Run your scenario against the workspace, with `--json`:

   ```bash
   tagreeve run tagreeve/scenarios/checkout.yml --site https://test.example.com --gtm-override ~/.config/tagreeve/workspace-override.json --json
   ```

8. Check the install. Read `tags["GTM-PWTEST1"].reports` in the output. It must be greater than 0. The install failed when the entry is `{ "reports": 0, "hint": "tagreeve template web --json" }`, or when the text summary has a `Tags: no reports from GTM-PWTEST1` line. An entry with `reports: 0` is still an entry, so a check that only asks whether `tags` has content passes a failed install.

If the check fails, look at the tag's trigger, its consent setting and whether the run used the workspace's preview values. The [`--gtm-override`](../cli.md#gtm-override) section lists what makes a run exit 2.

## Install the reporter by hand

The same steps work in the GTM web interface.

1. Run `tagreeve template web > tagreeve-tag-reporter.tpl`. This prints the template text byte for byte.
2. In your web container, open Templates, then Tag Templates, then New, open the menu, choose Import and pick the file. Save it.
3. Open Tags and add a tag of the new type. For the trigger, make a Custom Event trigger with the event name `.*` and tick "Use regex matching". Under Advanced Settings, Consent Settings, choose "No additional consent required".
4. In each tag you want to see by name, open Advanced Settings, Additional Tag Metadata, tick "Include tag name" and keep the key `name`.
5. Do not publish. Keep the change in the workspace, or put it in a GTM environment that only you test with.
6. Find the environment ID and the auth value in the dialog that shows both for your workspace's preview environment. The exact dialog and its wording are unverified, so check them in your own GTM. Put the values in `workspace-override.json` as in the agent steps, outside the repository and with mode 0600 (see [project layout](./project-layout.md#what-stays-outside-the-repo)).
7. Run with `--gtm-override` and read the `Tags` line of the summary.

## The server reporter

A server container can report its tags too. This works only with the [local server container](./server-container.md), because the report goes to Tagreeve's recording proxy on your machine. A remote server container cannot reach it.

1. Run `tagreeve template server --json` and read the object. It has `template`, `fileName`, `setup` and `steps`, as for the web reporter. Without `--json`, `tagreeve template server` prints the `.tpl` text.
2. In a workspace of your server container, import `template` as a custom tag template, and add one tag of that type with the trigger All events. Do not publish. In the reporter tag's Additional Tag Metadata, add the key `tagreeveReporter` with the value `1`, and add it to no other tag.
3. In each server tag's Additional Tag Metadata, turn on "Include tag name" with the key `name`. Without it, server tags have IDs and no names. A `tag` rule by name with `side: server` then works only when the run's `expectedTags` names that tag for the same container ID. A name pattern made only of `*`, such as `{ tag: { name: "*", side: server } }`, needs no name.
4. Test the workspace with a config built from its preview environment, as in [Test an unpublished workspace](./server-container.md#test-an-unpublished-workspace). The live config serves the published version, which has no reporter.
5. Run with `--server-container`. Tagreeve adds the header `x-tagreeve: 1` to each request it sends to the container, and the template reports only for those requests.
6. Check the install. The entry key is the ID of your server container plus `/server`, which can differ from your web container ID. Read `tags["GTM-PWTEST1/server"].reports` in the `--json` output. It must be greater than 0. No such entry means no report arrived: check the install, and check that the scenario sends a request to the container.

A report's payload holds the event name, the client name, the container ID and version, and for each tag that ran its ID, status, execution time and name. It holds no event data and no consent state. The summary shows it as its own line, `Tags GTM-PWTEST1/server`, and a `tag` rule with `side: server` reads it.

The version is not a field of the `tagReport` record, for web or server reports. Tagreeve keeps it in `Run.containerVersions`, keyed by container ID, when a report carries one. A server report from the shipped template has `gtmUniqueEventId: null`, because a server container has no `dataLayer`. A request to the container that is not an event, such as a cookie-setting path, gives no report.

The `x-tagreeve` header is not a secret and not authentication. Any caller can send it. It only tells the template to report.

## Read the result

The text summary has one `Tags` line for each container and side. A server report has its own line, `Tags GTM-PWTEST1/server: …`. For example:

```text
Tags GTM-PWTEST1: 6 fired, 1 failed (13 Meta - PageView: failure), 1 expected did not fire (45 GA4 - Purchase)
```

`fired` counts every tag that appeared in a report, failed ones included. `--json` has the detail:

```json
{
  "tags": {
    "GTM-PWTEST1": {
      "side": "web",
      "reports": 9,
      "fired": [{ "id": "13", "name": "Meta - PageView", "nameFrom": "report", "count": 3, "statuses": { "failure": 3 } }],
      "notFired": [{ "id": "45", "name": "GA4 - Purchase" }]
    }
  }
}
```

Each entry has a `side`, `web` or `server`. The server entry of a container is under the key `<container>/server`. `count` is the number of report entries for the tag, and `statuses` counts them by status. `nameFrom` says where the name came from: `report`, `expectedTags` or `null` when no name is known. A name that holds an email address, a phone number or a value-like token reads `(other)`. The full field list is in the [CLI reference](../cli.md#tagreeve-run-scenarioyml---site-url).

### Expected tags

GTM only reports tags that fired. To find tags that did not, list the tags you expect in the override file:

```json
{
  "container": "GTM-PWTEST1",
  "gtmAuth": "<auth>",
  "gtmPreview": "<env id>",
  "expectedTags": [{ "id": "45", "name": "GA4 - Purchase" }]
}
```

`notFired` lists the expected tags that appeared in no web report. It is set only for a container that sent at least one report, and it never fails a run. A name in `expectedTags` also fills a tag name that the report left out. Only the summary shows it; the record keeps what GTM sent.

### Fail a run on one tag

A `tag` rule in a scenario turns a tag report into a pass or a fail:

```yaml
expect:
  must:
    - { tag: { id: "45" } }
  mustNot:
    - { tag: { name: "Meta *", status: [failure, exception, timeout] } }
```

A rule with no report for its container cannot be evaluated. It fails with `noTagReports` and never passes. A name pattern on a tag with no name fails with `tagNameUnknown` when the verdict depends on that tag. A pattern made only of `*`, such as `*` or `**`, matches a tag with no name, so it never does. Name the tags with Include tag name or `expectedTags`, or use a tag `id`. For `noTagReports`, install the reporter template in the container and run with `--gtm-override`, so the page loads that workspace and the reporter sends its reports. A rule with `side: server` and no server report fails with `noServerTagReports`. For that one, install the server reporter with `tagreeve template server --json` and run with `--server-container`, using a config from the workspace preview environment. If the server container ran and no browser request reached it, the message says `no request reached the server container` and points to `options.serverHosts`. The text summary prints no `note:` line for this case, and the HTML report shows the message as its note. If a request reached it, the text summary says the container ran and names a config that serves the published version as the likely cause. It keeps the generic message when the container's run record has an error, such as a container that exits during the run, or when more than half of the browser requests to it, and at least 2, were rejected, not counting GTM diagnostic pings (see [serverContainerRejected](../cli.md#servercontainerrejected)). The HTML report shows all three as CANNOT EVALUATE. See [Rules on tags](../cli.md#rules-on-tags) for the keys.

## What the reports cannot tell you

- A report can be lost at a navigation. The page may unload before the reporter hands over the list for the last event. A tag that is missing from the reports and a report that was lost look the same, so a full `expectedTags` list can hold tags that a scenario never triggers or whose report was lost.
- The reporter is a tag too. In the 0.6.0-rc.2 field test on one store, its own entry showed in `tags[]` once for each event. It has no name unless its own Additional Tag Metadata sets one. Tagreeve does not filter it out, because a filter by name would also hide a user tag with that name. The server reporter does leave out its own entry, when its tag carries the Additional Tag Metadata key `tagreeveReporter` with the value `1`. A server reporter tag without that metadata still counts itself.
- A report is whatever the page function receives. Any script on the page can call `tagreeveTagReport` in the test browser, so a hostile page could forge a report. Use reports to check your own container, not to audit a site you do not control.
- Only tags that fired appear. A tag that GTM blocked by trigger or consent leaves no entry.
- A server report lists only the tags that ran. It has no list of server tags that did not run, and the server entry has `notFired: null`. `expectedTags` gives no such list for it. It only fills in a missing tag name when its container ID matches the report's.
- A server report has no event data and no consent state. It cannot show what a server tag sent. The recorded vendor calls of the container show that (see [Run your server container locally](./server-container.md)).
- The `x-tagreeve` header is not a secret and not authentication. A report proves only that the request carried it.
- Real sGTM behaviour is tested only by the rc.1 and rc.2 field runs, on one store (see the field results in [design §8.3](../design.md#83-server-tag-firing-reporter)). The e2e tests use a stand-in container. In those runs the reporter ran in a real server container and the report reached the proxy. Whether the event callback runs after the last tag in every case is still open. The `reports` count shows only that reports arrived. To check that the last tag is in a report, compare the reported tags with an independent observation of your container.
- What one run on one store showed. In a workspace preview, the container version string was `QUICK_PREVIEW`, so `Run.containerVersions` held `QUICK_PREVIEW`. Every tag had the status `success`, so the `timeout` status is still unverified. On one purchase run, the purchase tag's report survived the thank-you navigation. One run does not prove that, so the navigation limit above stays.
- GTM gives `tags[].id` as a number. Since 0.6.0-rc.3, Tagreeve reads a report from a 0.6.0-rc.2 template. A report that is rejected is kept as an `invalidReport`, for example with the error `tagReport:tagId` and a `got` field that names the type of the rejected value.
