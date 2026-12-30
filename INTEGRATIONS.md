# Reporting destinations

## Start locally

Open Review on a finished or limited local assignment. Open Export local findings. Select up to 50 rows per page. Use Export Markdown or Export JSON. Changing pages clears the selection. These files contain report text and may be sensitive. The sample has its own review summary. It cannot send tickets.

## Connect a workspace

Use a private named workspace dedicated to the destination. Keep the proof destination Local. Use Settings to inspect the binding and token-file presence. Under that workspace, create private/destination.json with owner-only permissions. Assignments are approved individually. Add all IDs for a linked family if you want to review them together. Find IDs in the proof history or the CLI assignment list.

~~~json
{
  "version": 1,
  "project": "library",
  "origin": "https://library.example.org",
  "assignments": ["a302e12b-859c-4668-9a72-c573745b8f49"],
  "provider": "github",
  "repository": "example/library",
  "labels": ["proof"],
  "codeOnly": false,
  "instructions": "Keep the approved typography."
}
~~~

For external evidence imports the target is a label, not a URL. Add the optional importTarget field with the exact approved import label, such as library-demo. Only do this when you have verified the imported evidence belongs to this site.

Place a dedicated token in private/destination.token. Use mode 700 on private and 600 on both files. Never put a token in JSON, chat, the site or your checkout. Use an operator-controlled directory in the installed workspace. For GitHub, grant Issues write on the one repository. [GitHub issue creation](https://docs.github.com/en/rest/issues/issues#create-an-issue) can notify subscribers. Inspect all titles and text, including mentions, before sending.

For an HTTP receiver, replace provider with http, remove repository and labels and add an endpoint such as https://issues.example.org/api/reports. Use only a trusted HTTPS receiver. The request is a POST containing a JSON report, bearer authentication and an Idempotency-Key. The receiver must persist the key and return a durable receipt such as {"reference":"BUG-42"} for both the first and repeated request. A generic webhook acknowledgment is insufficient.

The version 1 report contains id, title, observed, expected, steps, severity, language, build, route, evidence and instructions. Only these fields are included. Free text can still contain sensitive information. No attachments are sent. Code-only reports require codeOnly set to true and are labeled as unverified in the browser.

## Review and confirm

Reload Review, verify the destination, select eligible rows, then review the exact batch. Confirm sending starts delivery. After a missing reply, check the remote system manually using the Proof Parlour ID. A reserved or uncertain report cannot be automatically retried. Preserve destination-receipts.sqlite and its journal files with workspace backups. Changing destinations is not a retry mechanism.

## CLI

Pass one JSON object on stdin to proofparlour --project library explore destinations. Start with {"action":"list","assignments":["a302e12b-859c-4668-9a72-c573745b8f49"]}. Use action preview with the same assignments and ids from report.id. Check every returned report, destination and label. Only with explicit operator approval, use action send with the same arrays, the returned approval and confirmed set to true. Approval expires in ten minutes and is consumed once. Responses include receipts, uncertain outcomes and an unsent count. The CLI accepts up to 100 IDs.

## Organization settings

An organization with several applications can keep its rules in one JSON file: the name of its reporting tool, its sites, which application owns each page and where its reports may go. Install it with the full path of the file:

~~~sh
proofparlour --project library explore organization install /home/me/example-settings.json
~~~

~~~json
{
  "version": 1,
  "id": "example",
  "reportingTool": { "key": "example-desk", "name": "Example Reports" },
  "hosts": ["example.org"],
  "destinations": ["example-desk"],
  "apps": {
    "site": {
      "sites": [{ "origin": "https://www.example.org", "prefix": "", "target": "example-site" }],
      "paths": ["/"],
      "exact": ["/shop/help"]
    },
    "shop": {
      "sites": [{ "origin": "https://www.example.org", "prefix": "/shop", "target": "example-shop", "languages": ["fr"] }],
      "paths": ["/shop"],
      "plain": true
    }
  },
  "instructions": "Keep findings for each application separate."
}
~~~

- **hosts** covers each host and its subdomains. Reports for those sites may go only to the listed **destinations**: local, swarm, jira, custom (GitHub Issues or HTTP) or the key of your reporting tool. New proofs of those sites must use a listed destination too.
- **paths** decides which application owns a page. The longest match wins and **exact** pages win over any path. Set **plain** to accept only lower-case addresses.
- **formerly** lists addresses the site had before, for example `["https://old.example.org"]`. Use it when a site moves to a new address. Reports saved under a former address then show the new one, keep their number and status, are found as duplicates and can be checked again at the new address. Nothing is sent again. An approval given before the move must be given again, because the page address in the preview changed. Versions without this setting refuse a file that uses it.
- **languages** lists address prefixes, such as /fr, that show the same page in another language.
- **reportingTool** sets the name shown in Studio and the key stored with saved records. Choose the key once. Changing it later hides existing records from Studio. Add **textLimit**, from 500 to 5000, when the tool accepts longer reports. It counts the whole report, attribution included, and is 500 when you leave it out. Raise it only after the receiving tool and your adapter accept that length. Answers and retest notes stay within 500. Versions without this setting refuse a file that uses it.
- **instructions** is read by your coding agent when it plans a proof.

The settings apply to every project of the installation. Installing also writes organization.lock, which remembers the covered sites. If the settings file is missing, edited in place or readable by other users, reports for those sites cannot be sent anywhere until you install it again. Local proofs, exports and other sites' Swarm, GitHub or HTTP connections keep working. Shared reporting tool connections in Studio wait for the settings. Run proofparlour --project library explore organization to see the state. To stop using the settings, delete both organization.json and organization.lock from the installation directory, normally ~/.local/share/proofparlour.

This protects one installation. Another machine without the settings does not know which sites are yours, so install them there before you start.

## Adding an integration

Implement the HTTP contract in a service you control or contribute a typed provider in workers/destinations.mjs. Validate the destination against the project, never accept a URL from evidence, and test using a mock transport. Local export requires no provider. Direct Jira and Linear submission and generic status synchronization are outside this preview. Existing managed adapters use their own credentials, authorization checks and receipt ledgers.
