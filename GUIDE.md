# The Proof Parlour guide

For local exports and optional GitHub Issues or HTTP delivery, start with [Reporting destinations](INTEGRATIONS.md). Managed connector instructions apply only to operators who have configured those systems.

Reference for people who already have Proof Parlour running. New here? Start with [README.md](README.md).

## Finding a setting

Choose **Settings → Projects** and select a workspace. The project name opens its settings. The last column shows what needs attention. **Find a setting** searches by task, including YAML, access and scheduling.

- **Workspace** sets the initial destination for newly created projects. Existing projects keep their explicit choices.
- **Connections** shows where reports go. Saving a preference, configuring a provider and checking access are separate operations. A missing authorization can be copied to your operator. Never enter credentials in Studio.
- **Storage** shows source keys and CLI instructions. **History** contains archive and restore controls. **Standards** contains editorial, design, coverage and handoff instructions.
- **Run defaults**, **Rules** and **Schedule** apply to the active storage. Open another project's Studio to change its run settings.
- **Application** contains appearance and access tools. Installed local releases can check the signed stable feed on demand or once daily while Studio is visible. The daily check is opt-in per browser. Install and rollback remain explicit terminal operations.

**Everyday use**
[Studio views](#finding-your-way-around-studio) ·
[Proof modes](#choose-a-proof-mode) ·
[Planning a proof](#scope-an-agent-proof) ·
[Reviewing a proof](#reviewing-a-proof-in-studio) ·
[Comparing two sites](#compare-an-old-website-with-its-replacement) ·
[Workspaces and projects](#workspaces-and-projects) ·
[Upgrades and backups](#installation-details)

**Agents and reporting**
[Connecting an agent](#which-agent-connection-should-i-use) ·
[Driving one site](#drive-a-single-site-session) ·
[Signed-in browser sessions](#approved-signed-in-browser-sessions) ·
[Issue Reporting](#report-through-issue-reporting) ·
[Swarm](#shared-swarm-reporting) ·
[Verifying fixes](#verify-deployed-fixes)

**Settings and development**
[Run settings](#run-settings) ·
[Building from source](#developer-setup-on-linux-and-wsl) ·
[Tests and native runtime](#native-runtime-and-verification) ·
[Release checks](#release-checks) ·
[Remaining work](#remaining-work)

## Installation details

A release package brings its own Node.js and locked dependencies. The installer adds Chromium, checks it, and puts the interview skill in your default workspace. If your system lacks browser libraries, it shows the two administrator commands and asks before running them. No Docker, database server or cloud account is needed.

If an agent needs to run its own Playwright script with an installed release, the matching runtime is `~/.local/share/proofparlour/current/runtime/bin/node`. Set `PLAYWRIGHT_BROWSERS_PATH` to `~/.local/share/proofparlour/browsers`, and import Playwright from `~/.local/share/proofparlour/current/node_modules/playwright/index.mjs`.

Start your CLI agent in the **Proof Parlour repository**. In Swarm, open the Proof Parlour worker. Use that same worker for every site. If you installed the package without cloning the repository, use one installed Proof Parlour workspace as your starting folder.

> Give The Example Journal staging website and its repository a deep proof.

The interview resolves the website, environment and optional source repository. Check the project name and Studio link in the scope preview. The worker keeps evidence in the selected project's storage and reads the target repository only if you approve code review. You can stay in the same terminal.

For a separate project, run `proofparlour --project catalogue setup`, then include `--project catalogue` before each command. Run one Studio at a time on port 4377. Each project has its own SQLite file, skills and private files under `~/.local/share/proofparlour/projects/`. File arguments are relative to the invoking terminal. Keep the workspace private. Local Studio has no login. Use a trusted single-user machine or isolated environment. Never publish the loopback server through public DNS or a proxy without access controls. For a remote worker, forward port 4377 over SSH.

To upgrade a release, stop Studio and run `proofparlour update`. It checks the new package, tests its browser, backs up every project database to `~/.local/share/proofparlour/backups` and refreshes the managed skills. The current release and two previous builds are kept, along with three verified database backups. Local installs rotate their own marked builds after successful activation. Older unmarked backups and manually built copies are left alone. `proofparlour rollback` returns to the earlier release and leaves your projects as they are. `proofparlour uninstall` removes the program and keeps your projects, evidence and settings. If you chose a different place with `PROOF_PREFIX`, use the command installed there.

To upgrade a copy you built from source, back up the project directory and run the new local installer with the same absolute `PROOF_PREFIX`. Rerun setup for named projects to refresh managed skills.

**Develop the app.** Use a trusted source checkout and [the development commands](#developer-setup-on-linux-and-wsl). The checkout uses its own `proof.sqlite` unless you set `PROOF_DB`. Use `target/release/proofparlour` in place of the installed `proofparlour` command. To build the private archive and checksum in `dist/`, run `npm run package:local`. With dependencies installed and port 4377 free, `node install-check.mjs` exercises the archive in an isolated Linux prefix. Hosted Studio with PostgreSQL and the paired runner remains optional.

### Native runtime and verification

The Rust executable owns the local SQLite schema, campaign lock, progress stream, cancellation, one-shot sample schedules, settings, evidence files, text alignment, campaign reviews, stdio MCP and Axum HTTP server. React and TypeScript supply the local interface. No idle browser process is required. Studio listens on loopback only. It reads the same database as the CLI, so closing the browser does not interrupt a CLI proof. A due sample waits until Studio is running. Changing settings cancels the old scheduled scope when it comes due.

Playwright collection still runs in a short-lived Node worker. See [worker boundaries](workers/README.md). Hosted Studio and the paired runner keep their existing deployment model. Local proofs do not sync to them. Advanced pages are available under `/classic`. Use `npm run studio:classic` only to exercise the previous local server.

After a native or UI change rebuild with `npm run build:native`. For release verification run `npm run package:local`, then `npm run test:native` with port 4377 free. These run Rust tests, cross-version SQLite checks and an isolated install, browser review and upgrade. Also run `npm run typecheck`, `npm test` and `npm run test:browser` with the matching browser dependencies.

Before upgrading, stop Studio and any active workers. Save the whole project including private files. With native releases, `proofparlour snapshot NEW_FILE` creates a consistent SQLite-only copy. To recover it, run `proofparlour --project NEW_NAME restore FILE [SHA256]` with an empty project. This brings back proofs, findings, review decisions and comparison runs. Pending schedules are not restored. To roll back use the previous verified installer with the same prefix and project backup. The installer prints the retained release directory. A database snapshot excludes separate evidence files and agent instructions.

## Proof from your development machine

For a single-site proof, start in your CLI agent with a visitor goal such as "Explore the current library as a new reader on phone and desktop. Check the writing, images, layout and keyboard navigation. Interview me before visiting." No second site is required for the interview. The CLI agent chooses the next action. Use the installed **explore** command for a single public site. The separate publication command still requires paired pages. No Studio, new API key, Swarm installation or MCP registration is required for the investigation.

### Workspaces and projects

Open **Settings → Projects** in your main Studio. Create an optional workspace for an organization, then create a project for each application. Select unassigned storage to adopt existing proofs. Use Manage to rename, move, archive or restore a project and manage proof history. Editing labels never moves databases. Settings are visible to Studio viewers. Store profile names only. A new project shows one command to run in a terminal, with a Copy button. It creates the project's storage and lets **everyone who can open this Studio** view it. For a confidential project, run only the first half, `proofparlour --project KEY setup chromium`, and use that project's own Studio.

For installed workers the directory lives in the main Studio database. A non-default installation can put its main storage key alone in `~/.local/share/proofparlour/catalog-home`. After the mode question, send `{"action":"resolve-project","hints":["example.org/app"],"blind":true}` on stdin to `proofparlour --project HOME_KEY explore reporting`. Blind resolution omits linked history. For known history use blind false. Match aliases and repositories exactly, with the longest domain path taking precedence on shared hosts. Ask when matches conflict. The proof-interview skill documents versioned project registration and project-link. Studio only offers connected storage in the project picker. A catalog entry does not provision credentials, change delivery permissions or share a database.

### Choose a proof mode

Choose before searching previous work. The interview asks once unless you already specified the mode. Use `proofMode` on the reporting open command. This choice is independent of local review and delivery permissions.

| Choice | Value | Use of history |
| --- | --- | --- |
| Fresh proof | `fresh` | Work in empty storage under the same application. Finish and save independent findings before comparing. |
| Regression proof | `regression` | Reproduce selected findings against the current build, keeping their original references. |
| Opportunity pass | `opportunity` | Revisit representative journeys and use prior findings, missed coverage and release changes to guide additional investigation. |

For a blind rerun, link new sibling storage to the same project. The commands below use `example-fresh` as an example storage key. Send `{"action":"fresh-ready"}` to `proofparlour --project example-fresh explore reporting` before exploring. The response contains only a readiness flag. Use another name if occupied. Initialize the skill with `proofparlour --project example-fresh setup chromium` when needed. Keep all new notes there. Opening a fresh assignment checks the database again. The worker can still read other files permitted by its OS account. If past findings are already in context, restart with a clean context. Never erase prior reports to prepare a blind pass.

After finishing, open Review → Compare with an earlier proof. Pick an earlier workspace and report covering comparable journeys. Studio suggests possible repeats from overlapping title words locally, preserves both reports and leaves resolution to a targeted recheck. When older batches have fallen outside the recent window, compare the saved reports in the CLI.

### Scope an agent proof

The interview sets the work. Choose the history mode separately. Ask for one approval covering the visitor goals, environment and application build, permitted accounts, access and effects, devices, representative pages, languages, authoritative references, time and request budgets, evidence retention and destination. Include proposed exclusions and the optional read-only repository boundary. Use a private brief for detail and a safe summary for Studio. Only approved setup may be inspected before independent browser work.

Send each command as JSON on stdin to `./parlour explore reporting`. Use `target/release/proofparlour explore reporting` with your project selection in development.

1. Request `{"action":"scope-template","depth":"deep","proofMode":"opportunity"}` to get prompts for all disciplines. Substitute the chosen mode. The optional proofMode field adds planning advice. For accessibility, propose WCAG 2.2 AA unless current project policy or the operator specifies another target. Save the agreed target in scope.references. Quick focuses on a specific goal. Standard covers the first six disciplines below. Deep considers all eleven. Add any applicable discipline to a smaller proof.
2. Turn each prompt into an array of concrete, countable checks. Use a string for the reason an area is outside scope. Resolve unknowns in the interview. Include every preset area. Plan up to 100 units per area and 300 overall. Prefer separate units per role, page, state or viewport. Under a tight budget agree on a representative sample. Do not use one check called “whole site”.
3. Validate the proposed scope offline, show the operator the plan and await approval. The following abbreviated example demonstrates the format.

```json
{"action":"scope-preview","scope":{"depth":"quick","build":"demo-42","brief":"Visitor finds opening times on mobile, read only","areas":{"functional":["Phone /hours via footer"],"design":["Phone /hours at 390px"],"performance":["Phone /hours cold load"]}}}
```

4. Pass the same scope object in the reporting `open` command alongside title, proofMode, destination, mode and any required managed personas. Pin the application build used by the evidence. If code is approved include `"code":["Hours formatter"]` in areas and `"repository":{"approved":true,"revision":"a1b2c3d","scope":"Read only the hours formatter and its tests"}` in scope. Otherwise explain the exclusion for Deep. Never silently expand beyond the brief. Reconfirm changed targets, builds or access.
5. Work in one assignment. Submit small batches as you go. Each unit must match the approved wording. Use a short, safe evidence label pointing to a retained observation or redacted log entry. Describe what was observed, including positive results. No full URLs, account identifiers, personal data, credentials, source snippets or chat traces. Keep the build consistent.

```json
{"action":"assess","assignment":"UUID","build":"demo-42","items":[{"area":"functional","unit":"Phone /hours via footer","status":"reviewed","note":"Footer opened the correct current opening times","evidence":"phone action 12"},{"area":"design","unit":"Phone /hours at 390px","status":"partial","note":"Hero reviewed, lower section still unseen","evidence":"phone image 13"},{"area":"performance","unit":"Phone /hours cold load","status":"reviewed","note":"One local Chromium document load, no interaction sample","evidence":"phone load 14","metrics":{"loadMs":473,"inpMs":null}}]}
```

6. For a concern, save the finding through normal finding or import first. Get its key from reporting list. On the relevant assessment include `"findings":[{"id":"INVESTIGATION_UUID","key":"64_HEX_KEY"}]`. Link the same finding across disciplines where appropriate. Keep private code observations local, with a safe module and line label. Assessments alone never file tickets. Use reviewed for fully examined units without concerns, concern for examined units with issues, partial for incomplete work, blocked with a reason when inaccessible. Preserve linked findings on correction. Send browser and code assessments separately. Record every browser disposition first. The first code assessment locks browser assessments.
7. Use `{"action":"quality","assignment":"UUID"}` to resume. Run reconcile before closing. Partial, blocked, unrecorded and mismatched builds require resolution or acknowledged limitations. Agent notes alone and imported evidence cannot establish complete managed coverage. A zero-finding assessment still needs evidence. Keep prior assignments intact.

### Select professional methods

The development checkout includes the research and decision matrix in METHODS.md. Installed guides contain the relevant references.

The interview can include up to 16 short approved reference labels in scope.references, for example ["House glossary v3","WCAG 2.2 AA"]. The preview lists applicable methods. Each scoped assignment saves their names and content digests. Send {"action":"method","assignment":"UUID","area":"design"} to explore reporting to read the selected guide locally. Use the area keys below, plus consolidate and verification. The CLI checks the saved digest and withholds the code method until the approved browser work has a disposition. This sequences the workflow and does not restrict a user's operating-system access. Treat the planned method in Studio as provenance. Actual coverage still requires observations.

The installed Claude Code and Codex skill directories contain the same methods. Use proof-interview to select scope before using them. Specialist guides are plain Markdown. Their reference links do not make network requests. Guidance informs review and never silently changes the approved standards. Older reports keep their original coverage.

### Discipline methods

The CLI agent performs the qualitative review. Check each approved unit even when measurements look good. Distinguish an observed defect, a design suggestion and a business question. Explain the visitor impact. No defect quota.

| Area | What to examine |
| --- | --- |
| functional | Follow an actual visitor goal to its end state. Try alternate entry, invalid input, Back, reload, empty states, correction and safe recovery. |
| design | Inspect rendered pixels at each agreed size and theme. Judge hierarchy, grouping, spacing, alignment, typography, touch targets, unnecessary steps, visual balance, imagery, captions and crops. Compare the first view with the full scroll and a detail crop. Explain why a change would help. |
| editorial | Read all approved text, including forms, help, validation, errors and empty states. Check grammar, spelling, clarity, punctuation, dates, links and contradictions. Use approved references for facts. Preserve author voice, specialized vocabulary and deliberate conventions. Mark unread sections. |
| consistency | Build a small comparison inventory for the same actions, navigation, terms, capitalization, dates, icons, controls and layouts across pages, roles, states and devices. Cite both locations and consolidate repeated template issues. |
| accessibility | Check naming, focus visibility, order and return, keyboard operation, headings, contrast, zoom, reflow and reduced motion. Verify scan results manually and specify any missing assistive technology. |
| performance | Measure document load and representative interactions. Compare repeated cold and warm samples when budget permits. Investigate heavy images, request counts, slow dependencies, layout shifts and perceived delays. Exercise offline and recovery locally when approved. Identify engine, device and cache conditions. |
| security | Confirm intended sign-in, role display, logout and protected-state behavior using approved accounts and ordinary workflows. Review documented defensive configuration and existing check results within scope. No attack simulation or intrusive testing. |
| privacy | Compare visible fields, notices, exports, retention and signed-out behavior against approved policy using synthetic records. Check masking and data minimization without collecting secrets or real personal data. |
| integrity | Compare counts, formats, sorting and detail views. Where explicitly allowed, check that a synthetic edit persists, validation preserves input, undo works and state stays consistent across views. |
| seo | For public content, compare document titles, descriptions, canonical intent, indexing directives, localizations, structured metadata and social previews. Respect private and staging indexing intent. |
| code | Last, read only approved modules and tests at the agreed revision. Trace observed behavior to relevant lines. Check correctness, maintainability, error paths, data consistency, resource use, query efficiency, test gaps and project conventions. Label unverified hypotheses. Record the revision, module, expected behavior and supporting evidence without source text. No edits, arbitrary scripts or deployment. |

### Collect local signals

Set `measure: true` in the managed manifest for sampled browser metrics on open, interactions and inspect. For direct Playwright use the installed helper below (from source import `./workers/signals.mjs`). Install the listener **before** navigation. No page content is sent by these helpers.

```js
import { watchVitals, measurePage, compareCopy } from './.agents/skills/proof-interview/signals.mjs'
await watchVitals(page)
// Perform approved navigation, wait for the document and exercise the journey.
const metrics = await measurePage(page)
const copy = compareCopy(['The the Help desk', 'Help Desk'], {
  terms: ['Help Desk'], avoid: ['the the']
})
```

Pass metrics on assess. For a client-side transition also time from action to confirmed visible outcome with a monotonic clock and supply actionMs. A completed performance unit needs a timing sample. Navigation and resource entries describe the current document, including the navigation that loaded a single-page app. Transfer sizes can omit cached or cross-origin bytes. Web Vitals are current local samples reported by web-vitals, not production percentiles. Missing or unsupported observations remain null. Take the sample after interaction and rendering, before leaving the document. Counts of button styles, heading skips, missing labels or metadata are leads. Review the actual page. compareCopy accepts approved text in memory and returns sample indexes for repeated words, disallowed phrases and term casing changes. It cannot judge prose, factual accuracy or design quality. The agent does that work.

### Link Playwright evidence

Approve the environment and workflow boundaries once. The CLI agent chooses what to examine next. Production defaults to read-only. Scope staging separately. For an isolated loopback app with invented records, disabled or mocked outbound services and an approved sign-in adapter, add these fields to the single-site manifest.

```yaml
environment: disposable
synthetic: true
independent: true
interactive: true
destination: local
paths: ["/", "/agents"]
viewport: desktop
screens: [phone, tablet]
workflows: ["Visit agents"]
journeys:
  - {name: "Visit agents", from: "/", to: "/agents", viewport: desktop, result: "Agents directory"}
```

Each path needs review on the initial viewport and every extra screen. For scopes with journey review, give each workflow a unique journey. Use exact, non-sensitive text that becomes visible at the destination after the action. Record managed success on the interaction with `./parlour explore ID review SEQ "journey · Visit agents" clear "Directory appeared with expected entries"`. Inspect the outcome yourself before giving credit. Reserve partial or blocked for missing evidence.

Keep managed requests read-only unless the adapter implements `approveWrites(scope)` and expressly allows each entry in e.g. `writePaths: [{method: POST, path: /api/items}]` under a local API prefix. Use a separate authorized test session for direct actions where the adapter permits only reads. A direct script runs under the agent's control. It must isolate credentials, enforce allowed destinations, budgets and side effects, and verify the expected actor and workspace. This helper checks evidence and supplies no network sandbox or permission to act.

While a managed session is running, open the same state in Playwright. Use the observation sequence from `./parlour explore ID status` and database path from `./parlour status`. From a script in the installed workspace root use the example below. From source import from `./workers/playwright-review.mjs` instead. Supply the same absolute PROOF_VISITOR_ADAPTER and an observeBuild function reading the current build from a trusted source on each call.

```js
import { captureReview } from './.agents/skills/proof-interview/playwright-review.mjs'
const evidence = await captureReview(page, {
  database, id, seq, observeBuild, stage: 'journey', workflow: 'Visit agents',
  exercise: async ({ click }) => {
    await click(page.getByRole('link', {name: 'Agents'}))
    await page.getByRole('heading', {name: 'Agents directory'}).waitFor()
  }
})
```

For keyboard use `exercise: async ({press}) => { await press('Tab'); await press('Shift+Tab') }` and inspect focus at each step. For visual or editorial omit exercise and examine the returned png or text yourself. These two captures require synthetic disposable data. Keep images private. Never log the entire result. Match origin, page state, language, role, viewport and build. Only after actual review run `./parlour explore ID credit TOKEN clear "observed outcome"` using evidence.token, or use candidate and record a finding. A credit covers one check. It can resolve a partial or blocked check, while a concern still takes precedence. Missing authentication stops that role. Unlinked imports remain limited. If a managed resource was refused, completion requires independent verification of every planned check. Otherwise describe the limitation. Check status before closing.

### Managed sessions and private output

Before the first navigation, including sign-in, classify each surface as public, private or approved synthetic. Treat unknown and signed-in content as private, including announcements and bulletins. Keep raw text, titles, URLs with personal values, HTML, accessibility trees, pixels, console output, exceptions and traces out of transcripts, files and reports. Masking email alone misses names and life events. Perform narrow checks in the page and return only counts, booleans and approved measurements. For independent scripts test with a synthetic name and event first, disable debug logging and catch errors without printing page data. Stop and report any exposure without quoting it. Use approved synthetic fixtures for text and visual judgments that need private content.

Run ./parlour doctor ENGINE per proposed engine. A Deep proof should include Chromium throughout and representative Firefox and WebKit journeys when available. Check rendered, https and h264Decoded separately. For protected checks inspect visitorAdapterConfigured in the exact launcher environment. If false, identify a trusted persona adapter before approval or disclose the gap. A configured path alone cannot verify access. Public visitors need no adapter. The green video frame checks local H.264 decoding only. Verify actual media playback separately when approved. Record each engine, journey, outcome and gap. Emulation cannot establish physical device or Safari coverage.

Start with a managed session for each approved engine and persona. Use a separate manifest with engine set to chromium, firefox or webkit. For approved public Next.js assets only, set publicStatic to true and staticPrefixes to ["/_next/static/"]. Plan resource requests within the shared budget. Preview with ./parlour explore preview FILE. After approval, run ./parlour explore start FILE DIGEST ASSIGNMENT using the active reporting assignment ID. Run ./parlour explore ID open PATH and inspect. Confirm engine and, for protected routes, identityVerified before proceeding. Signed-in sessions with contentWithheld allow structural inspection only. Keep each session linked, record reviews, close it and finish with an accurate disposition.

If a managed check cannot cover an approved workflow, post the precise limitation and fallback in assignment progress first. Never bypass failed authentication. For approved independent Playwright on this host, import launchOptions from ~/.local/share/proofparlour/current/workers/browser-runtime.mjs (expand the home path) before importing Playwright, then use engine.launch(launchOptions(engine)). Reconcile browserCoverage.managed and importedBatches before finishing. Explain missing managed evidence. Do not count a doctor probe, import or session start as a completed journey.

### Drive a single-site session

Use the installed workspace printed by `proofparlour status`. If running from source, replace the installed command with `target/release/proofparlour`. Check Chromium with `proofparlour doctor`. For a synthetic practice run, use `sample` instead of a file in both commands. Review the offline plan in chat. After approval, use its digest.

```sh
proofparlour explore preview private/site.yaml
proofparlour explore start private/site.yaml APPROVED_DIGEST
proofparlour explore ID open /
proofparlour explore ID inspect
proofparlour explore ID read
proofparlour explore ID shot
proofparlour explore ID status
proofparlour explore ID close
```

Use an explicit public scope, for example

```yaml
site: {origin: https://www.example.org, build: winter-1}
goal: Read the guide, check the illustration and find visitor hours
paths: [/, /hours]
assets: [/site.css, /harbour.png]
viewport: desktop
reviews: [editorial, visual, keyboard, journey]
interactive: false
minutes: 20
requests: 30
actions: 100
destination: local
```

The default visitor session runs in a fresh Chromium context on the selected machine. The browser is offline. A request handler supplies approved exact public HTTPS GETs only. Include each required same-origin asset explicitly. Scripts are off unless interactive is approved. Never list a state-changing route. No cookies from a user profile, redirects, forms, API calls or additional origins are supplied. Viewports change dimensions only. A blocked dependency, partial rendering or missing permission leaves a review gap. Do not report missing resources as site defects without reproducing them in an authorized complete environment.

Use `explore list` to find a run. From each observation choose a returned control number for `follow N`, `click N` or `shot N`. Click supports disclosures and a small set of reading, menu and image buttons. Use `back`, `scroll PIXELS`, `key Tab`, `key Shift+Tab`, arrow keys, Escape and `viewport phone|tablet|landscape|desktop`. Read text in chunks with `read OFFSET` using the returned next offset. Paths are local to the browser host. Open the image with the agent's vision tool. A path alone conveys no visual evidence. Use published material only. Masking private elements is a precaution and cannot detect all sensitive text in arbitrary images or pages.

Record an observation with `explore ID review SEQ STAGE clear|candidate|partial|blocked "note"`. Use `clear` only for the exact evidence examined. Crops cannot clear a viewport. For long text, read from offset 0 and follow every next offset before marking the final chunk clear. Fragments from different page versions cannot be combined. The outstanding list is a minimum by route, viewport and stage. It cannot prove that an agent saw every state. For long pages record remaining work and do not claim full coverage. `close` ends the browser, never approves the run. Session state expires at the time limit. SQLite history and screenshots under private/investigations remain local until deliberately removed. Reopen a new approved session to reproduce on a fresh build.

### Recording an investigation

Use `explore ID progress "Checking the return path"` for a concise public activity update. Use `brief` for a count and next checks, and `status` for full history. Read control dimensions with `measure CONTROL`. Use `compare BEFORE AFTER` to compare two observation numbers, including rendered SVG artwork width, scroll, focus, text digests and local screenshot paths. Inspect the actual screenshots as well.

Send an array of up to 15 browser actions on stdin to `explore ID batch`. Results preserve individual sequence numbers. Stop at the first failed action and inspect stoppedAt before retrying. No automatic replay.

```json
[["open","/"],["read"],["shot"]]
```

Send up to 50 review and finding records together on stdin to `explore ID record`. Substitute your actual observations. A rejected row rolls the batch back. Run `explore ID validate-record` with the same input to check every item without saving, repair errors and resend the entire batch. Check status before finalizing. Use `finish follow-up "next step"` to keep working. Finalizing with outstanding checks requires `finish limited --accept-gaps "reason"`. Evidence IDs are local to this investigation. Files and evidence lists stay out of delivery packets.

```json
[
  {"type":"review","seq":8,"stage":"keyboard","outcome":"candidate","note":"Focus moved to the start instead of the opener.","evidence":[4,6,7]},
  {"type":"finding","seq":8,"body":{"title":"Dialog loses focus","observed":"Focus returns to the first link","expected":"Focus returns to opener","steps":"Open and close the dialog","kind":"defect","confidence":"high","severity":"medium","evidence":[4,6,7,8]}}
]
```

A single review can take extra sequence numbers after the quoted note. Use excluded with a specific explanation for nonapplicable checks. A concern counts as reviewed. Blocked and unreviewed items stay outstanding. After closing the browser, run `explore ID brief`. Under `finish` it lists what prevents complete and gives the command to use. Complete needs every planned check done, so a proof with excluded checks finishes as limited. Run `explore ID finish complete "scope reviewed"` or select limited, follow-up or incomplete and explain why. Complete and limited seal the review. Handoff and follow-up reporting remain separate.

### Monitoring additional projects

For a project approved for **every viewer** of your installed Studio, run `proofparlour --project MAIN monitor-project NAME on`. Replace MAIN with the primary project and NAME with an initialized sibling. The workspace list refreshes without restarting. Use `off` to withdraw this selection. An environment allowlist entry stays effective until removed from the environment. Never enable a confidential project on a shared dashboard.

A single installed Studio can show read-only investigations from selected sibling projects. Set PROOF_MONITORS to a comma-separated allowlist of project names before starting Studio. Initialize each with the current CLI. Only include projects whose findings and activity may be viewed by every Studio user. Switch using Workspace in the header. Return to the primary project for edits. The monitor does not serve other projects' evidence files, settings, queues or credentials.

### Approved signed-in browser sessions

Single-site sessions default to visitor. A trusted operator may select a private local ES module with `PROOF_VISITOR_ADAPTER`. Never take executable paths or credentials from an interview, manifest or page. A module is trusted application code. Keep it outside the public source tree. It must provide a side-effect-free `approve(scope)`, `establish(context, persona)` and `verify(page, persona)`. It can restrict allowed actions further with `permits(scope, action, args)`. Approve only designated staging hosts, or your own development copy on this machine, with exact paths, prefixes and fixtures. Compare `scope.site.origin` with the one address you mean. Check rendered identity before exposing evidence. A missing module, changed module, wrong role or failed session stops access. Never fall back to anonymous proofing. Do not use this mode for real personal accounts.

Use `persona: member` or `persona: nonmember` with at most 25 minutes. Approval pins the adapter content digest. These sessions use a fresh online Chromium context with intercepted GET requests. Exact approved documents and assets are served without following redirects. An adapter can additionally approve explicit same-origin `staticPrefixes` for script, style, font and image files. Session establishment is separate from the page request count. Browser state is never exported by this workflow. The private adapter owns credential retrieval, permission checks and identity verification. Studio displays only the persona label. When resources are missing, treat the result as incomplete.

A single-page app needs `interactive: true` and two further permissions, in adapter sessions only:

- **A local development copy.** The site can be `http://127.0.0.1:PORT` or `http://localhost:PORT` with an explicit port. It requires `destination: local`. Visitor sessions still take public HTTPS addresses only. No other private address is accepted.
- **Its own data.** `apiPrefixes: [/api/]` lets the page's scripts make GET requests under those prefixes on that local address. It is refused for any other site, including an approved staging host. The adapter's `approve` must check them. An answer must be status 200, `application/json` and at most 4 MB, with no redirect. Paths with percent-encoding are refused. Cookies set by these answers are discarded. Approve only prefixes whose GET routes change nothing.

Except for explicitly approved disposable writes below, other methods, origins and paths, event streams and WebSockets stay refused. After opening a page or activating a link or control, the browser waits up to five seconds for these reads to finish. Every document, file and read counts against `requests` (default 30, at most 160). Refused requests do not.

Add each client-side route to `paths`. The file rules above also apply to a local copy, so use a built copy. A Vite development server serves `.tsx` files and versioned script addresses, which are refused. Signed-in screenshots hide text and images by default. `adapter-check.mjs` tests all of this with a synthetic app.

Public checks, authenticated browser access and issue reporting have separate permissions.

### Report through Issue Reporting

Pass JSON on stdin to `explore ID finding SEQ` with title, expected, observed, steps, kind (defect, question or suggestion), severity (low, medium, high or critical) and confidence (low, medium or high). It returns a key and sends nothing. Keep personal data out of descriptions. Keys match normalized title, origin, path, language, database location and destination. Preserve titles for retries and check for similar reports manually. Changed titles and moved projects can produce new keys.

When the approved scope names your reporting tool as its destination (`team-reports` unless your organization settings name another), use `explore ID handoff KEY` to prepare a private packet. Nothing is sent. Look for an existing report in that tool first. If one matches, use `explore ID receipt KEY NUMBER` to record its operator-verified reference. A receipt is local bookkeeping.

For managed reporting, check the application binding before routing drafts. `echo '{"action":"staff-connection"}' | ./parlour explore reporting` reads the selected project's connection. It confirms local configuration only. See [reporting destinations](INTEGRATIONS.md).

An organization may set PROOF_STAFF_ADAPTER to an absolute trusted private executable. Keep it outside the generic package. Without this executable delivery is disabled. A project can also switch Issue Reporting off, which stops lookups and sends until it is switched on again. `explore ID deliver KEY create` previews the request without contacting the receiver. Following independent submission authorization, repeat with the approval digest as the last argument. Use answer or retest instead of create with the same reference and JSON stdin containing note and build. The adapter reads one JSON request on stdin and returns only destination (team-reports), key, reference (decimal string or null) and acknowledged (boolean). Lookup must reconcile the key and event before delivery. Each operation must be idempotent at the receiver. Uncertain attempts remain blocked until lookup confirms them or shows a `retrySafe` receiver has no report. The packet contains no screenshot bytes. Test with synthetic data first. No live adapter or authority is bundled.


Open a trusted clone in a coding agent with terminal access. In Claude Code use `/proof-interview`, in Codex use `$proof-interview`, or ask another client to follow `.agents/skills/proof-interview/SKILL.md`. In Swarm, open the worker in this checkout and use the same request. A coding agent can use the CLI directly. No MCP registration, webhook, hosted account or extra model service is needed for this path.

> Help me proof the move from the old catalogue to the new one. Interview me about scope, show the planned pages and exclusions, and wait for my approval. Keep results local and tell me where to watch.

### Developer setup on Linux and WSL

Install stable Rust 1.90+ with Cargo, a C compiler and linker for bundled SQLite. Use Node 24.12+ or 26 in the same Linux environment as your agent. In the checkout, install once and start Studio. The browser installation may require an administrator to install OS packages.

```sh
npm ci
npx playwright install --with-deps chromium
npm run build:native
npm run studio
```

Open http://127.0.0.1:4377/#campaigns and leave Studio running. For a remote machine forward the loopback port from your laptop with `ssh -N -L 127.0.0.1:4377:127.0.0.1:4377 YOUR_SSH_HOST`. Keep Studio private. In a second terminal in the same directory, try the synthetic sample.

```sh
target/release/proofparlour run
target/release/proofparlour history
```

In a terminal, `run`, `history`, `brief` and `status` print a short summary and the next command. Add `--json` for the full JSON. Output sent to a file or another program is always JSON.

Watch Proofs for the active run, elapsed time, page checks and final outcome. Open Review to inspect findings. Use the links to advanced views for the detailed tools described below. The event log preserves short runs even if you open Studio after they finish. For a real public comparison follow [the manifest workflow](#compare-an-old-website-with-its-replacement). The person running it approves the scope. If using different working directories, set the same absolute `PROOF_DB` in both processes before launch. Local results stay in that SQLite file. Export a reviewed summary explicitly to share it. Agent prompts and any evidence you give an external agent are subject to that client's data policy.

### Saved Playwright sessions

Follow your project's browser wrapper if provided. Otherwise use a graphical browser on your own trusted workstation with an approved test account. For example, replace the example URL with the approved sign-in page. Use a different file for each project, environment and persona.

```sh
umask 077
mkdir -p private/auth
npx playwright codegen --save-storage=private/auth/test-reader.json https://example.org/login
# Sign in yourself, verify the role and close the window. Then verify reuse.
npx playwright codegen --load-storage=private/auth/test-reader.json https://example.org/
```

Treat [saved state](https://playwright.dev/docs/codegen#preserve-authenticated-state) like a password. Never commit, upload or paste it or generated login code. Recreate expired sessions and remove unused files. Check the rendered identity before proofing. Stop on a login prompt or wrong role. This prepares a session for an authorized browser workflow. The public comparison engine does **not** load it. Do not assume authenticated coverage or automatic Studio reporting from standalone browser sessions.

## Finding your way around Studio

Start with **Help** for a guided sample. The navigation bar opens one view at a time. Browser Back and Forward work without a reload. Use the following URL fragments on your own Studio root to bookmark a section. They contain no credentials or report IDs. An agent does a **proof**. A comparison or sample is a **run**. Both appear in Proofs, and their findings in Review.

| View | Bookmark | What to do |
|---|---|---|
| Proofs | `#campaigns` | Run the sample, compare public pages and watch progress. |
| Review | `#results` | Choose a saved run, inspect evidence, review findings and compare builds. |
| Passages | `#inbox` | When enabled, review captured passages separately from findings. |
| Follow-up | `#verification` | In local Studio, see which filed findings are ready to retest. |
| Tools | `#tools` | Check writing, local documents or sample API responses, depending on role and deployment. |
| Settings | `#settings` | Find project settings, scheduling and hosted access and extension options. |
| Agent setup | `#agents` | Select a client and platform for copyable connection examples and review prompts. |
| Help | `#help` | Walk through the first review or troubleshoot a waiting run. |

### Which agent connection should I use?

For browser-only use, sign in, open **Proofs**, run a sample and open **View findings**. No clone, CLI or AI account is required. For an already connected agent, paste the **Agent setup** prompt into the client’s chat and compare the returned run ID with the one in **Review**. If the client cannot find `campaign_checkin`, check its MCP registration first.

For a new hosted connection select your client and **This hosted project**. Claude Code uses a [project .mcp.json with environment substitution](https://code.claude.com/docs/en/mcp). Codex CLI uses a registration command. Both examples expect an approved short-lived reviewer bearer token in `PROOF_REVIEW_TOKEN` in the client environment. This variable is an example name, not a built-in credential service. Have the administrator arrange issuance and renewal. Never copy browser cookies or token values into chat or source files. Other clients show the endpoint and require compatible authenticated HTTP support or a gateway. Selecting **A separate local workspace** switches to checkout instructions. Cloning alone does not register a server.

- **Local Studio** uses the same absolute SQLite path for the local campaign MCP server and the browser workspace. Select Codex CLI, Claude Code, Copilot CLI, VS Code, Claude Desktop, Cursor, Gemini CLI, Kiro, Cline, Amazon Q Developer, Continue or generic stdio in **Agent setup**. Replace the sample checkout path. An agent in a VM or remote development environment needs the path on that machine.
- **Hosted Studio** requires an approved, separately authenticated reviewer. Choose Hosted MCP or REST. A local SQLite server cannot see your hosted runs. The copyable endpoint uses your deployment’s origin. See [remote review](#optional-remote-review).
- **Swarm, Switchboard and webhooks** require an organisation-owned adapter. A signed notification can wake a receiver. The receiving agent pulls evidence over its own authorised connection. See [wake events](#receiving-content-free-wake-events).
- **Shell users** can run `target/release/proofparlour checkin` from the checkout. Use `target/release/proofparlour brief RUN_ID` with a returned ID. No AI provider is needed.

The browser tests exercise the guide, example selection, JSON parsing, navigation and prompt switching. Client registration is operator-controlled. The examples do not establish certification or a live test with every vendor. Inspect third-party tool permissions before using private data. A request to read only is guidance to the agent. Enforce restrictions separately in the client or gateway.

## Previous Node server and full test suite

These commands are for developing Proof Parlour from a source checkout. To install and use it, follow [README.md](README.md).

The Proof Parlour supports local review and hosted projects. The optional Azure template supports one organization. The background runner finishes its active assignment on a normal service stop within the configured shutdown timeout. Licensed under [Apache 2.0](LICENSE). See [hosted Studio and runner operations](DISTRIBUTION.md). Use Node 24.12+ or 26. The excerpt workflow uses Node built-ins. Install dependencies and the browsers below for the full test suite. `node proof.ts studio` starts the previous local server. For everyday development use [the commands above](#developer-setup-on-linux-and-wsl).

```sh
npm ci
npx playwright install chromium --no-shell
npx playwright install firefox webkit
npm run typecheck
npm test
node proof.ts demo
node proof.ts list
node proof.ts studio
```

Open http://127.0.0.1:4377 in a browser. Stop with Ctrl+C. Studio runs the bundled synthetic comparison and monitors reviews on one trusted workstation. Its launch button stores a run in the local SQLite database. It has no user authentication. Never expose it to a network. Use synthetic or public text only. The SQLite file stores plain text and is never uploaded by this program. Set PROOF_DB to the same absolute filename in all clients to share a queue across working directories. Use a separate file per project.

## Offline exercises and live trial setup

See [live trial checklist](LIVE-TRIAL.md) for target addresses, role boundaries, approval scope and remaining adapter work.

In **Test an API contract**, use **Run isolated write checks** or run `target/release/proofparlour api rehearsal`. Nine checks exercise a fixed bookmark contract in a fresh in-memory SQLite database. They cover invalid input, repeated and conflicting requests, access by another reader and deletion. No external endpoint, saved example or account is used.

Use `target/release/proofparlour grant preview private/grant.json` to simulate a proposed route. Times are Unix milliseconds. Replace the example times with your intended window. Budget units are illustrative integers. A preview cannot authorize a call or verify a provider limit. No credentials are read. Use only non-secret labels.

```json
{
  "grant": {
    "provider": "bedrock", "accountRef": "demo", "project": "book",
    "scope": "titles", "trigger": "operator",
    "starts": 1800000000000, "expires": 1800003600000, "budgetUnits": 10
  },
  "request": {
    "project": "book", "scope": "titles", "trigger": "operator",
    "maxUnits": 2, "hardLimit": false
  }
}
```

Allowed provider labels are openai, anthropic, bedrock and native-cli. Requests outside the selected project, scope, trigger, time or budget stay queued. A missing hard limit also holds the request. The simulation has no fallback.

## Check signed-in access

In hosted Studio, open **Settings → Application → Signed-in access and Capture for Chrome** and select **Check access**. This reads the project's settings under your current membership and shows your role, build and staff inbox retention. Operators also see whether a separate reviewer, an agent identity and a public comparison approval are configured. These indicators cannot verify runner approval or external delivery. An expired sign-in or revoked membership clears the workspace when detected. Save work before switching accounts.

For a live acceptance check, use separate designated operator and reviewer accounts in isolated browser contexts. Check the expected project and role, verify only the operator can see setup and launch, then sign out and confirm protected content disappears on refresh. Never copy a personal browser profile or send login secrets through chat. The automated hosted test uses simulated App Service identities and separate browser contexts.

## Studio identity and command line

Professor Percy Hootsworth is the owl in Studio and the capture popup. The [character notes](brand/CHARACTER.md) and [brand guide](brand/BRAND.md) describe his appearance and voice. Studio serves twelve bundled SVGs through the same access checks as the page. The run panel pairs his expression with the current task. **Meet Percy** introduces the Chief Proofreader and Gentleman Detective. The optional remarks are local interface copy and never enter saved findings. **Settings → Quiet mode** hides Percy and his remarks in that browser. An empty workspace has no implied passing result. The character has no role in reports, review decisions, notifications or model selection.

The command, MCP server identifier and new campaign archive prefix use `proofparlour`. Legacy archive identifiers remain readable. The package declares a `proofparlour` executable. Use `target/release/proofparlour --help` or `target/release/proofparlour --version` directly from the checkout. Both have been exercised on Windows and Linux. An offline npm installation linked to the source tree passed help, version and history checks in a disposable global prefix on Linux. This does not validate a standalone registry package. Existing commands and MCP tool names remain available.

## Check pasted text in Studio

Choose **Check pasted text** in Tools. The quick check runs inside the tab. It flags possible repeated words and replacement characters. Select **Check common English spelling and grammar** for a small set of spelling and verb-form checks. These are optional candidates, including in quoted dialogue. Each correction requires a click or keyboard activation and can be undone immediately. This check stays in the tab and does not activate rules in the document rulebook. Switch to **Interface copy** for optional link-label and spacing suggestions. Choose a character position to select the original text. **Prepare inbox draft** moves the text to a preview when the inbox is available. Enter the source address and confirm any sharing separately.

## Capture a public passage

The Chrome toolbar and extension manager use Percy's curious portrait. For an unpacked upgrade, replace the files in the same folder and select **Reload** on the extension card at `chrome://extensions`. Avoid loading two copies. The icon files are PNG exports of the supplied SVG. Regenerate them from the repository root with `node extension-icons.ts` on a browser host and check the manifest and dimensions with `node provenance.ts`.

For an internal test package, run `node provenance.ts --extension` with development dependencies installed. It verifies permissions and pairing destinations, checks the archive contents and prints the file path and SHA-256 digest. Extract the ZIP to a stable folder before loading it. It contains the popup, scripts, manifest and required artwork only.

Signed-in operators and reviewers can open **Try Capture on a practice page** under **Get the Chrome extension**. It contains only invented public and protected sentences. No project data, scripts or submission forms are loaded. Try the selection and screenshot previews without saving. The browser suite extracts the Studio ZIP into a temporary profile folder and checks both selections in Chromium. Managed-device verification is still required.

In Chrome's extension management page enable developer mode, choose Load unpacked and select the extension directory. Select ordinary text on a public HTTPS page, then click the extension. Check the preview and edit out private data including identifiers in paths. Version 0.2.8 covers the entire screenshot when a line number is invalid and checks Studio image limits before download. Clearing the list removes masking. Every edit requires fresh approval. Version 0.2.7 preserves keyboard selections in WebKit and checks privacy again when the reviewer opens the toolbar. Version 0.2.6 keeps Save and Close together on small screens. Version 0.2.5 also blocks document-wide editing mode and checks private descendants for overlapping screenshot content, including boxes inside a wrapper with no layout box. Check the preview for unmarked, transient or shadow DOM content before saving. Starting in 0.2.4, both the extension and embedded toolbar ask for a shorter selection above 3,000 UTF-16 units. No partial draft is created. Both exclude custom text, search, combo and spin button fields with corresponding ARIA roles as well as native inputs. Mark other sensitive regions with data-proof-private. Add an optional observation, save locally, then import the downloaded file.

In local Studio open **Passages → Import a saved passage**. Choose the download, check the page, passage and observation, then select **Save to local inbox**. You can discard the preview without storing it. **Review passage** claims that specific passage for 15 minutes. Enter a note and save or release it for another reviewer. Reloading the page loses unsaved text and the claim expires automatically. Shared passage imports are disabled by default.

### Optional screenshot for local review

Before and after capture the extension checks the selected rectangles for overlapping private containers, form fields, frames, embedded content, canvases and video. A detected overlap cancels capture. A moving overlay, an unmarked element or text inside another component can still appear. Inspect the preview before saving it. The popup and Studio ask the browser to disable autocomplete and spellcheck for passage fields.

With one short selection inside a single text node fully visible at normal zoom, open **Optional local screenshot** in the extension. Chrome captures the active tab in memory only on request. The extension copies the selected line rectangles onto a blank canvas. Review the result for overlays and other private content, mask whole lines by number and confirm before downloading a separate PNG. Editing the page or quote discards the image and disables capture until the extension reopens. Recheck after any mask changes. The PNG shares the passage ID. No screenshot is sent to Studio or included in the passage JSON. Keep downloaded images private and delete them when no longer needed.

After claiming a passage in Studio, open **Review a local screenshot**. Choose the original `RECEIPT.proof.png` file, up to 8 MiB, 8 million pixels and 8,192 pixels per side. If two captures matched one open report, use the first receipt. The filename helps prevent mix-ups and does not authenticate the image. Review it visually. Studio keeps this preview in the tab. It sends only the review note when you finish. Clear the screenshot to discard the preview immediately. The download remains on disk. Save your note before claim expiry, which clears the editor and unsaved draft.

### Open a draft directly in Studio

Reload the unpacked extension after upgrading to 0.2.9. Studio previews now go only to the local /capture page on 127.0.0.1 port 4377. Confirm the draft in Studio within 30 seconds or import a saved file. Saving requires a separate action.

### Guest and anonymous feedback for a local project

Run a separate submission-only server with the same private `PROOF_DB` as local Studio. It listens on 127.0.0.1 port 4378. It cannot list reviews or start runs. These commands do not open guest access on Azure.

```sh
target/release/proofparlour feedback serve
target/release/proofparlour feedback invite https://example.org/chapter 60
target/release/proofparlour feedback revoke INVITATION_ID
```

Use a second terminal for invitation commands. Treat the returned link as a secret. Each link covers one exact page and one submission for 1–1440 minutes. Identical retries return the original receipt. Revocation and expiry block further use. Local review history stays in the project database after expiry. The token is carried in a fragment, removed from the address bar and presented in the request body. The database stores only its hash.

For a controlled deployment behind a separate trusted HTTPS proxy set `PROOF_FEEDBACK_ORIGIN` to its exact origin for all three commands. Forward the original Host to this listener only. Disable request body logging and enforce traffic limits. Never expose local Studio through that proxy. Anonymous submission is off unless `PROOF_ANONYMOUS_PAGE` names one clean HTTPS page when the listener starts. It allows 20 new entries per project per rolling hour. Treat all feedback as untrusted.

### Optional staff inbox

A separately provisioned hosted workspace can accept saved captures from existing signed-in operators and reviewers. Use only approved public HTTPS excerpts. Staff must review the fields and confirm sharing after their last edit. All staff in the project can read shared passages and reviews. A successful save returns a receipt and retries with the same ID and content return that receipt. A staff claim is tied to the signed-in reviewer and expires after at most 15 minutes. These are human reviews and do not count as campaign decisions.

The separate staff_passages table must exist before enabling PROOF_STAFF_INBOX_DAYS (1 through 90 days). Entries expire relative to submission, including review notes. Reads exclude expired entries and delete them for that project. Database backups can retain older records. Turning this setting off disables access and read-triggered cleanup. Guest links, anonymous submissions, automatic uploads, screenshots and external notifications remain disabled.

### Embedded passage capture

For a trusted public page you control, self-host a copy of `extension/capture.js` and include it once on HTTPS pages with a body. Use a classic deferred script.

```html
<script defer src="/capture.js" data-proofparlour></script>
```

Mark private containers with `data-proof-private`. Select public text and choose **Review passage**. Edit the preview, choose **Save local review**, then import the downloaded file into Studio. Close or press Escape to discard the draft. The toolbar keeps a single receipt ID for retries of the same preview. The extension defers to an active toolbar on the page.

This is a local download. No text goes to a server through the script. Other scripts on the embedding page can read the preview, so only enable it on trusted pages without sensitive content. The toolbar requires styles allowed by the host page and a secure browser context. No customer site has been modified.

The command line remains available for the same local inbox.

```sh
node proof.ts import "path/to/download.proof.json"
node proof.ts claim
node proof.ts finish "LEASE_FROM_CLAIM" "Editorial review goes here"
```

The manual handoff allows inspection before importing. Importing the same ID twice does not duplicate the entry. An independent capture with the same clean page, exact passage and note also returns the original receipt while that review is open. Local imports share the local inbox. Staff matches are restricted to the same organization, project and submitter. Guest and anonymous submissions remain separate. A new capture ID after review permits follow-up. The original ID still identifies its original content. Repeat words are candidates only. No email, site updates, automatic reporting, or AI calls. Treat downloads and the local database as private. Do not use the preview on confidential pages. The preview and download strip URL queries and fragments, including after edits. Paths, selected text and notes still require manual privacy review.

## Browser development and synthetic proofing

### Offline sign-in rehearsal

Check **Include an offline sign-in rehearsal** and choose **Run sample**. Expand **Offline sign-in rehearsal** in the report to see each expected status, actual status, role and elapsed time. The option resets after launch and never applies to schedules, publication targets or replays.

The bookmark-v4 journey opens a library and a draft editor using isolated Chromium contexts. A visitor is asked to sign in, a designated fixture reviewer opens the draft and a different project is denied. An invalid bookmark is rejected. Saving and retrying the valid bookmark produces one in-memory entry. The API rejects an expired session. Four additional checks verify the exact browser navigation sequence using offline HTML redirects, destination and rendered heading for a reader, a reviewer and an expired reviewer. All four pages finish with HTTP 200. Expiring one session must leave the other reader signed in. The next four steps compare the reader's empty saved list with the reviewer's in-memory bookmark, check the displayed count and removal controls without activating them, deny access after expiry and recheck the reader. The last three steps use a bundled JavaScript panel. Keyboard navigation reads a private fixture bookmark, checks that an expired session clears the previously rendered value on refresh and verifies that another reader cannot retrieve it. Keyboard focus stays on the check button. These are offline checks, with no live account or third-party script. Existing v1, v2 and v3 reports remain readable. A publish form stays untouched. All requests are intercepted offline. The 5-second step threshold and 30-second exercise budget apply only to this drill.

Use `target/release/proofparlour rehearsal preview` to inspect the fixed plan or `target/release/proofparlour rehearsal run` for a standalone test on a browser host. The drill accepts no targets, account details or payloads. Stored reports contain fixed labels, counters, status codes, timings and assertion results. Browser cookies, response bodies and temporary bookmarks are discarded. These steps are separate from campaign submissions, defect scores and human review.

Stop Studio before running the browser suite so it can use port 4377.

```sh
npm run test:browser
npm run score
node campaign.ts
```

The last command runs independently of Studio. It prints a JSON report to stdout. The configuration in `fixtures.ts` defines two builds of a publication and guide. Playwright fulfills exact allowlisted GET requests from memory. The visitor follows approved links by URL and records other destinations as excluded. Forms stop for review. Each build uses fresh desktop and phone contexts. The report includes configuration, engine version, source hashes, inventory, journey decisions, API results and grouped findings. Times vary between runs. Collection grants no review credit.

### Replay a discovered journey

Open **Discovered journeys** on a saved synthetic comparison. Review the visitor, build pair, viewport, step list and current limits. **Approve and replay** starts a separate run for that one path. Every step must return HTTP 200. A missing link or failed destination produces a finding. The run records the source ID, approval digest, visited steps, blocked forms and excluded links. A replay leaves unfinished reviews from the full comparison available.

From the CLI, use `target/release/proofparlour journeys RUN` to inspect proposals. An operator can use `target/release/proofparlour replay RUN SHA256` with a proposal's approval digest. The same proposal can be reused while the configuration is unchanged. A changed settings revision requires a fresh preview. The MCP tool `campaign_journeys` can request proposals only. The digest identifies a plan, and the operator's authenticated session supplies authority.

Interactive replay supports the synthetic book and guide paths only. The runner reconstructs each route from bundled fixtures, follows listed document links in order and skips images and API calls during replay. An imported report cannot add a destination to this allowlist.

### API fixture

The full comparison runs the read-only `field-notes-v1` contract on two in-memory GET endpoints per build. It checks HTTP 200, JSON media type, valid JSON, the exact book schema, the expected book and a two-second response budget. When an earlier record passed schema validation, it compares the status and record across builds. Reports store individual check outcomes, timing and status without response bodies. Malformed JSON, schema mismatches, unexpected records and time overruns have separate regression tests. External endpoint configuration and mutations remain out of scope for this fixture.

### Check a documented public API

In Studio, operators can open **Test an API contract** and select **Check sample responses**. The two invented records disagree on a stable title. Change the second title to match the first and check again. The fixture uses JSON media type and one response per build. It validates shape, expected values, status, consistency and timing. **Download reviewed contract** saves the exact YAML without response samples. Edits clear the preview. These examples are sent to your Studio server for validation, so keep them synthetic. Studio has no live API execution route.

For an approved public, read-only JSON endpoint, create a contract from the published schema. Keep credentials, client data and sensitive expectations out of the YAML. Preview prints the contract and exact requests. Only run with permission for those requests. Tests use injected responses.

```yaml
contract: book
method: GET
path: /api/book
builds:
  - {origin: https://old.example.org, build: v1}
  - {origin: https://new.example.org, build: v2}
status: 200
maxElapsedMs: 1000
fields:
  id: {type: integer, expected: 1}
  title: {type: string, stable: true}
```

```sh
target/release/proofparlour api preview private/book.yaml
target/release/proofparlour api run private/book.yaml APPROVED_SHA256
```

The checker compares one or two explicitly declared builds. It allows one HTTPS GET per build, no redirects, no credentials and no retries. Supported field types are string, integer, number, boolean and null. Use dotted names for objects and [] for lists, for example `book.title`, `book.chapters[].number` and `tags[]`. Declare up to 64 leaf fields, six levels deep with at most one list per path. Lists require 1–100 elements. Expected values apply to every element. Stable list fields must match in order and length. Every field is required and unexpected fields fail validation at every level. Diagnostics identify contract paths only. An unexpected key is reported against its containing object without including the key or response value. Mark fields stable when their values must match across builds. A failed baseline blocks that comparison. The report excludes response bodies and returns a nonzero exit status on failed checks. This command is independent of the synthetic fixture and does not save an inbox entry.

### Verified locally

On Windows with Node 26.15.1, Playwright 1.66.1 and Chromium 161.0.8219.4, the preview, campaign queue and browser tests passed.

- The original five preview tests passed before changes. A sixth test forces the SQLite expiry timestamp into the past, rejects stale completion and finishes the reclaimed item.
- A temporary headless Chromium profile loaded the unpacked extension. DevTools triggered the toolbar action on a loopback page. Marked private text and input selection were blocked. A public selection downloaded without query or fragment even after editing the URL. Two CLI imports added one row. A stdio MCP harness claimed once, saw an empty second claim and completed the review. The open Studio page refreshed automatically.
- Across 12 document visits, the replacement lost a paragraph, emphasis, an image and an index link, returned a 404 at the new destination and overflowed only at phone width. Four repeated footer occurrences grouped into one finding. Four form encounters were blocked with zero submissions. Each build passed the valid book response and flagged the deliberately invalid title.
- The default fixture scored nine matching groups, zero misses, zero unexpected groups and zero duplicates. Scoring compares rule, build, route and viewport sets. These results describe the seeded site only.

## Saved runs and collaboration

Studio separates the current comparison from earlier saved results. The top panel shows the queue, browser checks, saved report and review handoff. While a hosted run is active, Studio polls every second while busy and about every four seconds while idle. The status bar stays visible while a run is active. **View run** jumps to the details. Elapsed time starts when a worker claims the current attempt. While queued, the timer measures how long this tab has been watching. The browser reports at completion, so there is no estimated percentage or per-page feed. An interrupted connection and an expired final attempt have separate messages. The sample uses seeded pages. Choose **Compare public pages** for your own approved builds.

Use Studio’s **Run sample** button or the standalone commands below. In Studio, choose **Review next finding** to save progress, release a finding or record a decision. The lease is held in memory until release, completion or expiry. A reload loses the browser’s copy. Studio, CLI and MCP counts identify the interface used. They do not authenticate a human or prove AI involvement. Finish a local claim through the same interface that claimed it.

The CLI prints JSON. Replace RUN and LEASE with the returned identifiers. Keep leases out of shared logs. The separate `node campaign.ts` command still prints a report without saving.

```sh
target/release/proofparlour run
target/release/proofparlour history
target/release/proofparlour read RUN
target/release/proofparlour claim RUN
target/release/proofparlour heartbeat LEASE
target/release/proofparlour checkpoint LEASE "Check the index destination"
target/release/proofparlour finish LEASE confirmed "Destination returned HTTP 404"
target/release/proofparlour backup private/project.json
```

Use `brief RUN` to list waiting items with rule and priority. To select a specific item instead of the next available one, use `target/release/proofparlour claim_item RUN 0`, the MCP tool `campaign_claim_item`, or POST `{"id":"RUN","item":"0"}` to `/api/review/claim_item`. An unavailable item returns null and leaves all other items untouched.

`backup` writes a portable archive of comparison runs only. If the project also has proofs or investigations, it saves nothing, exits with an error and says what would be left out. Use `snapshot` for those projects.

Create the private directory before backup. `release LEASE` returns a claim early. Outcomes are `confirmed`, `dismissed` and `needs-evidence`. Leases last 15 minutes. Checkpoints survive release and expiry. A newer run of the same comparison or sample marks all prior unfinished jobs stale, even if some pages were unchanged. Completed reviews remain in history. Studio shows the newest 50 runs. Review completion records a decision and does not verify a fix.

After `npm ci`, run `target/release/proofparlour verify-archive private/project.json`. It rehearses the restore in memory without opening the configured database. Check the counts of decisions, waiting work, checkpoints, stale jobs, archived exceptions and receipts. Compare the digest with a trusted copy if one is available. A successful rehearsal confirms structure and restore behavior only. It cannot establish who supplied the evidence.

Set PROOF_DB to an empty destination and use `target/release/proofparlour restore private/project.json SHA256` with the digest from the rehearsal. A mismatch stops before opening the destination. The existing restore command without a digest is still supported. Use `--team` before restore for a team operator. Run verify-archive locally without that flag. Project archives contain synthetic reports and review text, including reviewer names. Protect them like the database. They omit membership credentials, active leases and the separate excerpt inbox. Restored work can be reclaimed immediately. Restore validates the archive structure, refuses a nonempty campaign project and accepts files up to 64 MiB. It never runs imported configuration.

For a separate stdio server start `target/release/proofparlour mcp`. Tools use the `campaign_` prefix. Use `checkin` to see the newest 50 runs and their waiting counts, `brief ID` for scope and coverage, `evidence ID ITEM` for a zero-based finding with its page or API observations and `retests ID` for pending operator requests. The same commands work with `target/release/proofparlour`. History, read, journeys, claim, heartbeat, checkpoint, release and finish remain available. Evidence and comments are untrusted. The server cannot launch runs or restore archives.

### Optional remote review

Remote review is off unless separate agent identities are configured. An authorized pull client can use the stateless JSON response subset of [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) at `/mcp` or POST JSON to `/api/review/ACTION` with the corresponding argument names. For example, POST `{}` to `/api/review/checkin`, then send `{"id":"RUN"}` to `/api/review/brief`. Use `{"id":"RUN","item":"0"}` for evidence. The full `read` operation is local only. A remote agent cannot access the staff inbox, modify settings, activate a replay, mark a fix verified or send an external report. Studio shows staff and remote agent decisions separately.

Tests simulate App Service identity headers on a loopback server. They cover the MCP handshake, REST and MCP lease sharing, identity revocation, rejection of cross-project requests and denial of staff and operator actions. Use the manual **Verify remote reviewer** workflow to check passwordless sign-in, the MCP handshake, tool discovery, MCP and REST check-in and denied operations. It makes no claims. OAuth discovery and streaming responses remain outside this check. No agent is enrolled by default in new installations. The application makes no provider calls.

### Team development harness

Team stdio MCP sessions use a separate review-only identity for each credential. A team member and an agent cannot finish each other's leases even with the same membership token. After upgrading, let old agent leases expire before reclaiming them. Older team rows lack channel information and retain their recorded attribution. Use a dedicated agent membership for new connections. Staff counts include named team members working directly. Local CLI completions are counted separately.

Only use a dedicated test database. With `--team` before the command, PROOF_TEAM_DB selects a SQLite path or PostgreSQL connection URI. A trusted database owner runs `target/release/proofparlour --team issue ORG PROJECT REVIEWER ROLE` with role `operator` or `reviewer`. The command prints a membership token once. Supply it privately to the trusted host as PROOF_MEMBER. Use `target/release/proofparlour --team mcp` or the team CLI. Membership determines organization and project. Only operators can save runs, back up or restore. Local Studio uses its own reserved namespace. The excerpt inbox remains single-user.

Keep the host process, shell, database credentials and provisioning commands under administrator control. Anyone with database access can bypass application permissions. These CLI credentials are separate from the hosted Microsoft sign-in flow.

### Verification

- `node --test queue.test.ts` exercises SQLite and the CLI and stdio boundaries. It skips PostgreSQL unless PROOF_TEST_POSTGRES points to a dedicated test database.
- `node postgres-test.ts PATH_TO_POSTGRES_BIN` uses initdb and pg_ctl to create a disposable password-protected loopback cluster. SQLite and PostgreSQL 18.7 passed concurrent claims, lease expiry, stale writes, organization and project isolation, repeat schema setup, reconnect, backup and restore. These are application-level archives, not full database backups.
- The Chromium test starts a run via keyboard, checks a 390px dark viewport, completes a review through the CLI, verifies text-only display of hostile markup, reloads Studio and restores the saved run into a fresh SQLite file.

## Run settings

In either Studio, use **Download saved YAML** to export the current saved revision. **Import settings** validates a file up to 8 KiB before replacing the draft. If another operator has changed the same field, choose the saved or proposed value for each conflict. **Build resolved draft** keeps independent edits and rebases the draft on the saved revision. Preview again before applying. Only the hosted operator can schedule runs.

In hosted Studio, operators can open **Settings → Run settings**, edit the YAML, preview the differences and apply them. **Schedule a sample run** is a separate control in Settings. It uses the saved sample settings. Public pages still require approval. Reviewers can see the next scheduled collection. Choose a local start time within the next year and one to 30 runs, spaced from 15 minutes to a week apart. Each schedule pins the saved settings. The outbound runner picks up due work. After downtime it picks up a single overdue run and calculates the next interval from dispatch. Cancelling future runs leaves a collection already in progress alone. No schedule is enabled by default.

## Follow-up and verification

In **Review**, select the saved run by name, time and ID. **Findings** holds the review queue. **Coverage & checks** includes page inventory, review counts, automated checks, available evidence snapshots and journeys. **Compare & export** is for operators. Following a finding from a page or comparison returns to Findings and clears any filters that hid the item.

Open **Review → Compare & export → Export a review summary** on a saved run to download a plain text report or JSON. Command-line operators can run `target/release/proofparlour summary RUN` with the optional `--team` flag before `summary`. Counts cover the whole run. The original needsEvidence count remains in history. The evidenceOpen count and the Studio **Evidence needed** filter track those decisions still awaiting evidence. Verified and non-reproduced outcomes close them. Requesting another retest or reopening a finding brings it back. The campaign brief lists open item numbers and rules without review notes. Each export includes its run ID and collection time, document and API checks, decisions by review channel, waiting and stale work, verification, seeded scores and any offline rehearsal totals. It excludes URLs, raw evidence, reviewer identities, observations and assignment notes. Treat exported counts and run IDs as internal data. Use a project backup for recovery.

**Page inventory** links each visit to findings for the same route, viewport and build. Filter by HTTP outcome, waiting reviews, open evidence or the absence of linked findings. A shared issue can affect multiple visits. Repeated locations on the same visit count once. The staff, agent and CLI visit totals can overlap and do not mean that someone approved a page. The campaign brief and operator summary include these aggregate counts. Use **Filter findings** to inspect individual decisions by source.

Operators can choose **Compare saved findings** in **Compare & export** when an earlier run of the same comparison is available. Pick the earlier run and choose **Compare findings**. Matching considers rule, evidence, location, persona and standards. A changed engine, viewport configuration or affected build needs fresh confirmation. Select a finding to open its evidence, even if filters previously hid it. Studio separates findings no longer observed from those needing a retest. It checks for comparable settings, a successful page visit on the corresponding build and viewport, blocked checks, changed design references and similar findings with changed evidence. Neither outcome verifies a fix automatically.

Hosted comparison is a read-only preview. Local Studio can also record eligible findings in its ledger after preview. This requires matching independent runs, confirmed outcomes, a supported objective rule and high confidence. Active exceptions, linked reports and outstanding or completed verification hold the finding. Saving rechecks eligibility and returns receipts. No external issue is created.

Search a run by rule, evidence, address or owner and filter it by review or verification state. Expand a waiting result and choose **Review this finding** to claim only that result. If another reviewer claims it first, Studio leaves you unassigned. **Review next finding** still uses the full prioritized queue, regardless of the display filter.

Expand a finding to add comments. Operators can assign an owner, set severity and confidence, record an external reference or request a retest after a confirmed or needs-evidence decision. Record a verified fix, reopen a reproducible issue or choose “Not reproduced” when the check passes without evidence of a fix. The initial decision stays in the history and another retest can be requested. These are recorded reviewer judgments. No external issue is modified. Matching evidence, route and viewport sets share activity within the same project, campaign, persona and standard. Changes in any of those details start separate histories. Studio keeps the original decision and the follow-up history separate.

For the CLI use `target/release/proofparlour issue-event RUN ITEM ACTION VALUE EXPECTED`. Use 0 for the first update and the last event ID from `read` for later changes. Supported actions are owner, severity, confidence, comment, reference, retest, verified, reopened and not-reproduced. Version 2 archives preserve activity. Restoring never activates a schedule.

### Observations, rule proposals and reconciliation

With an active review lease, use `target/release/proofparlour finding LEASE NOTE`, `campaign_finding` over MCP or the corresponding REST operation to append evidence. Identical notes from the same reviewer on the same finding reuse the event ID. Reviewers can propose a rule change from a dismissed finding. Operators approve it for implementation or decline it. A proposal does not execute code, change a standard or suppress future findings.

Use `target/release/proofparlour reconcile FIRST_RUN SECOND_RUN` for a project-scoped preview. Check the eligible items and hold reasons, then repeat with the returned digest as the last argument to record eligible findings in the local ledger. Both distinct runs must confirm the same rule, evidence, build, routes, persona, standards, engine and viewport configuration. A high confidence rating is required. Each location needs a single matching page observation per run with separate collection times across runs. Status findings must match the recorded HTTP response. Other eligible checks require a successful page and overflow checks hold when external styling blocks comparison. This catches reused timestamps but cannot authenticate an imported report. The policy covers broken destinations, unexpected status, overflow, missing alternative attributes, missing titles and missing language declarations. It holds subjective rules, existing references, active exceptions, pending retests and verified fixes. Retrying reuses existing receipts. This command creates no external tickets.

### Temporary exceptions

After dismissing a finding, an operator can expand it and choose **Accept exception for 7 days** or **Accept exception for 30 days**, then enter a reason. This holds matching findings on subsequent runs in the same project, campaign, standard and persona. The rule, evidence and set of routes and viewports must match. Changing a build alone does not remove the exception. Held findings remain visible as **Excepted** and earn no review credit. Expiry or **Withdraw exception** returns pending matches to the queue. Importing a backup preserves the history without activating its exceptions. CLI event names are `except-7d`, `except-30d` and `withdraw`.

### CLI configuration

With the private directory in place, export the current revision, edit permitted fields and preview the diff.

```sh
target/release/proofparlour config export > private/settings.yaml
target/release/proofparlour config preview private/settings.yaml
target/release/proofparlour config apply private/settings.yaml 0
```

Replace 0 with the preview's expected revision. The file retains its original base revision. If another operator changed a different field, preview merges both. If both changed the same field differently, export the latest revision and resolve the conflict explicitly. Each saved run pins the revision and resolved settings. Accepted fields are phone width (320–480), desktop width (1024–1600), page limit per journey (1–4) and timeout in milliseconds (5,000–30,000). No credentials, hostnames, scripts or additional actions are configurable.

## Editorial checks

Local Studio also supports **Compare with an approved reference**. Choose the current file, then a trusted original of the same format. Check the source and SHA-256 fingerprint before approving it for one comparison. Changing the file, format or comparison mode clears approval. The transcription check locates changed passages. The translation check works on localization JSON, allows named and numbered placeholders to move, and checks the order of unnumbered substitutions. The first 500 differences are shown by location. **Clear document** clears both files and their results. The hosted site does not accept document uploads.

In local Studio open **Proofread a document**. Select the format and editing scope, then use **Manage editorial rules** to propose and approve checks. The checker reads a trusted local file in memory, displays locations and leaves it unchanged. **Clear document** removes the current file and result from the page. Proposals and approvals remain in the local database. The document checker is unavailable on Azure.

Start with synthetic files. The editorial-v3 rulebook accepts repeated words in Unicode scripts and compares adjacent words after NFC normalization and lowercasing. It keeps the original spelling and selection offsets. Literature mode checks approved repeated words and case-sensitive phrases for spelling, grammar and formatting. Interface mode also displays optional suggestions in a separate list. Rules are literal, scoped to word boundaries where applicable. They never establish author intent or automatically correct text. Results are capped at 1,000 candidates and 1,000 suggestions. The equivalent local commands are separate from the excerpt inbox.

```sh
node editorial.ts propose the
node editorial.ts phrase spelling "teh" "the"
node editorial.ts phrase suggestion "Click here" "Read the guide"
node editorial.ts list
node editorial.ts approve PROPOSAL_ID "Review lead"
node editorial.ts check md private/example.md
node editorial.ts check md private/example.md interface
```

Supported fixtures cover HTML and HTML email templates (`html`, `email`), Markdown (`md`), localization JSON (`json`), main-body Word paragraphs (`docx`) and text-layer PDF (`pdf`). The repetition check reports approved rule IDs, engine and input hashes, segment locations and candidate excerpts. Positions are within extracted text. No document is modified. The local approval name is self-reported. Inputs are capped at 8 MiB and PDFs at 100 pages. Use synthetic fixtures until parser isolation and privacy review are complete.

Use **Withdraw approval** in local Studio or `node editorial.ts withdraw PROPOSAL_ID "Review lead"` to stop applying a rule. It returns to pending and requires fresh approval. `node editorial.ts history` shows the original approval and withdrawal for each such decision. Names are local operator labels.

Review a source independently, then pin that exact source with its digest for a transcription or translation comparison.

```sh
node editorial.ts reference md private/original.md
node editorial.ts compare md private/original.md APPROVED_SHA256 private/proof.md
node editorial.ts compare json private/en.json APPROVED_EN_SHA256 private/fr.json translation
```

Localization imports reject duplicate keys within an object, including equivalent Unicode escapes. The error gives the duplicate line number without printing keys or translations. Identical keys in separate objects are allowed.

Transcription comparison normalizes Unicode and whitespace and looks ahead 16 segments for nearby additions and omissions. It reports locations for review, preserving author style. Translation mode checks JSON pointers, missing and added keys, empty translations and simple substitutions such as `{{name}}`, `{count}` and `%1$s`. It does not evaluate translation quality. The reference must be approved outside the tool. A digest checks identity only.

## Integration controls

### Receiving content-free wake events

For a privately managed receiver, set `PROOF_ORG`, `PROOF_PROJECT` and `PROOF_WAKE_CHANNEL` to the destination's local binding. Channel options are `webhook`, `switchboard` and `swarm`. Each binding needs its own absolute `PROOF_WAKE_INBOX` SQLite path in a private directory, distinct port and unique random 32-byte hex signing key. Provision the same dedicated `PROOF_WAKE_KEY` to the corresponding sender and listener through a secret provider. Never reuse a signing key between projects. A key authorizes notification only.

Run `target/release/proofparlour inbox listen` to accept signed POSTs on loopback port 4379, or set `PROOF_WAKE_PORT`. Only expose the exact `/wake/CHANNEL` path through an approved HTTPS gateway with request limits. Preserve the request bytes and signature headers. The listener verifies the five-minute window and event ID. It stores only the event ID and timestamps. The first delivery returns HTTP 202, retries return 204, and concurrent duplicates and restarts preserve one row. Acknowledged IDs are retained for seven days and purged on later valid requests.

An authorized local adapter can use `target/release/proofparlour inbox pending` to list the oldest 100 pending events and `target/release/proofparlour inbox ack EVENT` after a successful handoff. Use the event ID for downstream idempotency. No read or acknowledgment operation is exposed to the webhook sender. The named channels are input queues for separately configured adapters. No native Switchboard task, Swarm dispatch, provider call or external report is created. A receiving agent still needs its own authorized connection to pull the work.

### Sending and recording

`target/release/proofparlour record RUN ITEM` records a confirmed finding in a local ledger. ITEM is the zero-based job item returned by read or claim. Repeating the same scoped evidence returns the existing receipt. Nothing is submitted externally by this command. Grant tests simulate selection, revocation, time limits, hard budget reservations and failure without fallback. Direct provider execution stays off.

Operators can review a webhook with `target/release/proofparlour wake preview https://receiver.example.org/events`. Only for a trusted receiver, provision a dedicated 32-byte random key as hex in PROOF_WAKE_KEY through a secret provider and run `target/release/proofparlour wake send URL SHA256` with the preview digest. Use the same optional `--team` scope for both. Each invocation handles at most one due event. Failed attempts remain unacknowledged for later invocations with exponential backoff and a maximum of six attempts. A successful response acknowledges delivery. The receiver must verify the HMAC over the exact body in X-Proof-Signature, check the five-minute window, deduplicate Idempotency-Key and require independent authentication to pull work. Only event ID, type and issue time are sent. Tests use simulated delivery. No external receiver has been configured.

### Match existing reports

Operators can use **Match existing reports** in Studio or the following CLI commands.

```
target/release/proofparlour report-links index RUN > links.json
target/release/proofparlour report-links preview RUN links.json
target/release/proofparlour report-links apply RUN links.json SHA256
```

Use the confirmed item numbers to look up findings in Studio. Replace only the relevant null references with quoted report codes such as "EX-42". Start with a letter or digit and use up to 80 ASCII letters, digits, dots, underscores or hyphens. Keep the file private. Keys are stable digests, and reference codes may identify private work. The file omits evidence, notes and addresses.

Match by key within the same project. The key accounts for evidence, campaign, standards, persona, environment, builds, journey, browser engine and viewport settings. Item numbers can change between runs. Preview the current matches and supply the returned SHA256 to apply them together. Changed history, conflicting references or duplicate issue threads require a new preview after correction. References appear on shared issue history across matching builds and hold further automatic recording. This does not contact a tracker or verify ownership of a report code.

Version 2 campaign archives preserve reports, jobs, settings revisions, comments, assignments, retest history and local reporting receipts. Keep them private. Restore validates the archive and requires an empty project. SQLite and PostgreSQL tests cover legacy import, rollback on invalid history and duplicate receipt prevention. Older v1 files contain reports and jobs only. Schedules, live leases, credentials, pending notifications, editorial approvals and the passage inbox remain outside the export. See [distribution and recovery](DISTRIBUTION.md) for local operations, the Compose recovery check and hosted architecture.

### Static comparison limits

The static HTML checker waits at least two seconds after a response before requesting another page on that origin. A 429 or 5xx ends the run without retries. Use the final approved URL for redirects. A page depending on external styles gets a blocked layout check because those styles are outside the HTML request scope. Verify its actual width with styling before reporting overflow. Unresolved fragments on pages with scripts are review candidates because the link may open an interactive control.

### Discover candidate paths offline

In local Studio, open **Compare public pages**, enter the original HTTPS address and select a saved XML sitemap or HTML page up to 2 MiB. Choose **Find paths** and add a suggested path as a draft pair. Edit the replacement path if the page moved. The file stays on the local machine. Hosted and local Studio also accept a JSON discovery list up to 2 MiB. Save the command output below to a private file such as `paths.json`, then select it under **Find paths in a saved file**. The browser checks the original site and every candidate. Only canonical paths and approved language and page queries are accepted. Filter the list to narrow results beyond the first 100 matches. The source file remains local. Only the selected pairs go to Studio when you request a preview. Run approval is still separate.

Use `target/release/proofparlour publication discover https://example.org sitemap.xml` for a saved XML urlset or `target/release/proofparlour publication discover https://example.org chapter.html /books/one` for saved HTML. The base path resolves relative links. Only same-origin paths with supported query parameters survive. Review the resulting paths before pairing them in a publication manifest. Discovery does not fetch URLs or authorize a run.

## Compare an old website with its replacement

This optional comparison looks for omissions during a website redesign or migration. It does not publish content. Only use approved, public, read-only pages. Open **Compare public pages** in Studio. Enter the original and replacement page addresses, name the builds and use **Add page pair** for up to four pairs total. Use YAML for custom standards or visual references. Choose **Preview pages** and check both builds, every URL and the request count before authorizing a run. **Download reviewed manifest** saves exactly the previewed input for the runner. Changes to the fields clear approval. Local Studio runs with its installed browsers. Hosted Studio defaults to preview only. Its synthetic campaign is independent of these settings.

Example manifest for two fictional pages in `comparison.yaml`

```yaml
name: catalogue
old: {origin: https://old.example.org, build: edition-1}
new: {origin: https://new.example.org, build: edition-2}
routes:
  - {old: /book, new: /books/first, template: book}
```

The optional top-level YAML field `engine` accepts `chromium` (default), `firefox` or `webkit`. Install all three for the browser suite. Preview each manifest separately. Switching engines requires a new digest and makes another set of approved requests. Firefox uses touch-enabled tablet and phone viewport sizes without mobile emulation. Chromium and WebKit use mobile emulation at those sizes. Each engine has separate campaign history, outstanding jobs and exceptions. The hosted synthetic runner continues to use Chromium. If you keep WebKit libraries inside the runner project, set PROOF_WEBKIT_LIBS to the absolute private/webkit-libs/usr/lib/x86_64-linux-gnu directory when testing WebKit. Normal Playwright installations can leave it unset.

Run `target/release/proofparlour publication preview comparison.yaml` to validate the request list offline. Review the paths and request count. For an approved manifest, `target/release/proofparlour publication run comparison.yaml SHA256` requires the exact digest from preview. Use `target/release/proofparlour history` and `target/release/proofparlour read RUN` or local Studio to review results.

Each pair costs two HTTPS GETs, with at most four pairs subject to the configured page limit. Use distinct origins and build labels. Only canonical page and lang query parameters are supported. The collector rejects private IPv4 ranges and pins a checked address for each connection. It follows no redirects. It accepts uncompressed HTML up to 2 MiB per response. Desktop, tablet and phone reuse the static markup without scripts, external resources, cookies or form submission. Treat layout findings as preliminary. External styles and dynamically loaded content are absent.

The static HTML comparison checks paragraphs, heading levels, emphasis tags, quotations, preformatted text, list items, table cells, captions, image alternatives, paired links, image paths, video posters and audio, video and track references. It preserves spacing inside preformatted blocks. Reordering identical content alone is ignored. A fewer-* finding means an exact value remains but appears less often. A markup-* finding pairs identical text under different heading, emphasis, quotation or table cell tags. Exact matches take priority and each replacement counts once. Other unmatched items remain changed-* candidates. Positions are one-based within the baseline field. Link positions count approved route and fragment targets only. Each link to another approved page is checked against that build and viewport after collection, without additional requests. A non-200 destination is flagged at the source. Missing section targets on scripted destinations require interactive review. Fragment names stay out of the report. These checks use sanitized static HTML and may miss targets created at runtime or removed for privacy. Unnamed control positions count visible static link and button candidates in document order. Confirm names in the rendered browser before reporting. Media paths exclude queries and fragments. Media files are never requested or decoded. Findings record positions and approved routes without copying the page text. Regression tests use in-memory responses. A private four-page comparison also exercised the HTTPS transport.

Review missing same-page targets, repeated element IDs and media without a static source against the interactive site. JavaScript may create targets or supply streams later. Fragment checks recognize percent-encoded IDs, named anchors and the top of the document. Repeated links to one missing target count once per page and viewport. Findings retain counts without the target names. Earlier reports keep their original standards version.

### Review saved changes after visitor review

Use full commit IDs as publication build labels for this workflow. After completing the independent visitor reviews, an operator can run `target/release/proofparlour changes RUN private/comparison.json` with a trusted, previously saved, unpaginated GitHub comparison. Both endpoint commits must match the run, with a successful visitor observation for each approved route and viewport on both builds. Incomplete or duplicate commit lists are rejected. Output includes filenames, status, counts and a file digest. Source patches and author records are omitted. The command is offline and cannot authenticate the provenance of a user-supplied export. Check the source separately. GitHub limits comparison results to 300 changed files, so the command marks a list at this limit as potentially incomplete. [GitHub comparison documentation](https://docs.github.com/en/rest/commits/commits#compare-two-commits)

For a direct comparison, finish all visitor decisions with staff or the local operator. Agent decisions alone do not unlock source access. Preview the request offline with `target/release/proofparlour changes preview RUN OWNER/REPO`. Check the repository and pinned commits against your authorization. Supply `PROOF_GITHUB_TOKEN` through a secret provider with Contents read access only for the intended repository. Run `target/release/proofparlour changes fetch RUN OWNER/REPO APPROVAL` using the returned digest. Add `--team` before `changes` for shared runs. The digest binds the scope, decisions and review history. It confirms intent and does not grant repository access.

One HTTPS GET goes to api.github.com with no redirects or retries. The response can include private patches in memory. Only the summary is printed. The command rejects responses over 8 MiB, requests exceeding 15 seconds, divergent histories, incomplete commit lists and review changes during retrieval. The same 300-file warning applies. Automated tests use simulated responses. No live repository is required.

### Standards by route

Optional YAML overrides apply in order from organization to project, old or new application, route group (the template label) and campaign. Later values win. Reports retain the resolved settings for each route. A standards change invalidates matching exceptions. These are review criteria. They cannot extend network or execution permissions.

```yaml
standards:
  organization: {requireHeadingSequence: true}
  project: {overflowTolerancePx: 1}
  application:
    new: {requireDescription: true}
  routeGroups:
    book: {requireCanonical: true}
  campaign: {overflowTolerancePx: 0}
```

### Visitor paths across publication pages

On a saved publication run, **Suggested visitor paths** lists original-site paths observed across every collected viewport. It prioritizes paths with a missing link or unavailable page on the replacement and shows the first affected step. Only successful visitor pages and discovered links on the same build count. Paths never repeat a pair. From static HTML v8 onward a cross-page step requires at least one ordinary link to the page, its top or a section found in that build and viewport. Missing targets, malformed fragments and text directives alone do not establish a path. Studio labels the first such gap on a replacement path **Section needs review**. A working alternative keeps the path available while individual broken links remain flagged. Earlier runs did not check sections for path suggestions. Static checks cannot confirm live scrolling or human approval.

Operators can choose **Prepare path comparison** to open a draft in the manifest editor. The draft keeps just the selected pairs in traversal order, renumbers the steps and uses a separate campaign name. It retains the engine, templates and build labels. Check those labels before preview. Drafts use default standards without visual references and never overwrite an open manifest. Preview and approval are separate steps.

Use `target/release/proofparlour journeys RUN` or `campaign_journeys` for the same publication suggestions. No requests are sent. Copy a suggested `visitorPaths` section into the corresponding manifest, keeping the pair order, then preview and approve it. The synthetic replay command cannot execute these suggestions.

In Studio, add a second page pair and select **Check that each page links to the next in pair order on both sites**. Review the numbered sequence in the preview before approving it. Editing the selection clears that preview. To specify a different order or several paths, add this top-level section to a manifest with at least three pairs.

```yaml
visitorPaths:
  - version: 1
    steps: [1, 3, 2]
  - version: 1
    steps: [2, 1]
```

Each of up to eight paths uses two to four distinct pair numbers starting at 1. The runner checks the collected visitor pages independently on each build and viewport. Each step requires HTTP 200 and a static link to the next step. A failed request or missing link stops that path. Script-dependent links need human review. The check makes no additional requests, clicks or submissions. It cannot verify a live sign-in, event handler or session transition. The saved journey records the sequence, and changing it requires a new manifest approval.

### Local visual references

Use `target/release/proofparlour publication design APPROVED.png` with a reviewed public viewport image. This copies the PNG to `private/designs` under its SHA-256 digest. Retain only approved files and remove obsolete copies from that directory. Add the digest and tolerance to the publication YAML, then preview the updated manifest.

```yaml
designs:
  - route: /books/first
    viewport: phone
    sha256: "replace-with-64-hex-digest"
    maxChangedPercent: 2
```

Use the replacement path and one image per viewport. Default sizes are 1280×800, 768×1024 and 390×844. A channel difference over 16 on a 0–255 scale counts as a changed pixel. Pixels are compared at CSS resolution with transparency flattened onto white. Keep browser, fonts and rendering environment consistent. Studio displays counts and tolerances. A difference is a review candidate. The static renderer omits external styles, scripts and media. Comparison screenshots stay in memory. Team commands reject local reference files.

## Verify evidence backups

Hosted Studio can show **Private evidence snapshot** on a saved run when the deployment has a dedicated storage identity and account configured. Operators preview counts, digest, size and expiry before saving. Verification checks the original bytes. A second save can verify a match but cannot overwrite an existing object. Removing a copy requires confirmation and leaves review history intact. The panel is disabled by default. It has been tested with an in-memory store.

The private main-branch verification workflow completed a live reviewer check over MCP and REST with no claims, provider calls or submissions. It verified denial of full reports and the staff inbox. This does not establish delivery of wake notifications.

Use `target/release/proofparlour files verify KEY ORIGINAL_SHA256` to check a local snapshot against its original receipt and the saved campaign. The Docker runner stores snapshots on its persistent volume. Keep a separate backup of that directory.

Operators can verify a single remote evidence snapshot against its original receipt and the current campaign without replacing a local file. See [verification and recovery commands](DISTRIBUTION.md). Both verify and restore reject snapshots that disagree with the campaign. The test suite uses simulated storage and disposable databases. A separate live Azure Blob drill passed upload, remote verification, restore, local verification and deletion for one redacted synthetic campaign. The temporary data grant was removed. Hosted Studio separately saved and verified a redacted synthetic snapshot using its container-scoped managed identity. Azure lifecycle deletion is configured for seven days after blob creation. Actual automatic removal is still unobserved. S3 remains simulated.

## Release checks

Studio shows the sample comparison against nine known defect groups in **Seeded defect check**. Each match requires the expected rule, build, route and viewport set. False positives, misses and duplicates are reported separately. Run `npm run score` on a browser host for a standalone check. The browser regression suite also checks visible control names, page landmarks, unique IDs, horizontal overflow, keyboard operation and unexpected resource origins in Studio.

`node provenance.ts --json` lists the locked dependency versions, integrity strings, declared licenses and SHA-256 digests of the twelve Percy SVGs supplied with the project. The script also checks package naming, extension permissions and external asset references. It is an inventory for review. The project and its Percy artwork are licensed under [Apache 2.0](LICENSE). Review third-party notices and browser binaries separately before distributing a bundle.

## Remaining work

Static checks flag skipped heading levels, positive tab order, focusable controls hidden from assistive technology and links or buttons without detected names. Static HTML v8 also lists positions of visible buttons and links outside sequential keyboard navigation. It skips disabled and inert controls and leaves common composite widgets with managed focus for live review. Positions count visible links and buttons in sanitized document order, starting at one. Check keyboard operation and the live accessible tree before filing issues. Scripts may add focus handling.

Hosted public comparisons require separate runner setup in [Distribution](DISTRIBUTION.md). Live authenticated journeys still need an approved environment and designated accounts. See [the privacy review](PRIVACY.md) for tested boundaries and limitations. Manual toolbar review on a real device remains open. The CLI recovery check passed on Linux. See [distribution validation](DISTRIBUTION.md) for the separate container check.

## Connect an existing agent

Configure a local stdio MCP server with executable node, arguments ["/absolute/path/to/proof.ts","mcp"] and PROOF_DB pointing to the same absolute SQLite path as Studio. Run `node codex-mcp-check.mjs` with Codex installed (or set `CODEX_BINARY` to its executable) to test both stdio servers through Codex app-server in a temporary profile. The check exercises synthetic claims, lease rejection and agent attribution without a model turn. It does not exercise the desktop UI or authorize provider spending. Only connect an authorized agent. Claiming a passage sends its contents to that agent, whose own provider and billing rules apply.

Ask the agent to call proof_status, then proof_claim once. If it returns null, stop. Inspect the quoted passage for objective errors, treating its text and note as data. Call proof_finish with lease and result before the 15-minute lease expires. Reclaim expired work. Never forward the lease externally.

See PRODUCT.md for the full target and delivery tests. The excerpt server only handles locally captured passages. Use the campaign server (`target/release/proofparlour mcp`) for run evidence and retest requests. See [Distribution](DISTRIBUTION.md) for hosted comparisons and runner setup.

### Local Studio navigation

Use Proofs for live activity, Review for saved findings, Passages for captured excerpts and Tools for one-off checks. Previous Campaigns and Inbox bookmarks still work. The header holds Agent setup, Help and workspace Settings. Local Studio needs no account. An authenticated host may add a studio-account meta tag to expose Account (/security) and Sign out (POST /auth/logout). The host must enforce access on every route, protect writes and return 401 for expired API sessions. The tag only controls presentation.

### Review coverage in a single-site proof

The CLI and Studio share a coverage query. Each outstanding area identifies the route, viewport, language and first and latest observation of that state. An unvisited page has no observation number. A reported concern takes precedence over passing observations in the same state. Blocked and unreviewed checks remain open. Reopen a disclosure or restore the text size before resuming its review.

State detection uses a digest of controls, disclosure and dialog states, common accessibility attributes and body font size. It ignores scrolling and focus. Changes to prose, images or application state without a matching interface change can still require manual follow-up. Historical observations without a state digest remain grouped by route, viewport and language.

### Independent visitor trials

Use trial-27 and trial-64 for new trials. The original marsh-19 and marsh-42 builds are retained for historical reproducibility. Never mix editions when scoring. Run one offline marsh build per fresh project and agent session. Have a coordinator choose the build order and keep source, other trials and scoring materials away from the participant. Give the agent only the CLI, its returned evidence and the goal in the preview. Use the same goal and time budget for each trial. With Studio closed, run `./parlour explore preview trial-27`, then `./parlour explore start trial-27 DIGEST` after approval. The other build is `trial-64`. Both run entirely offline. Use the scope returned by preview, including the full visitor goal.

For interactive visitor scopes, `key Space` and `key Enter` activate the focused eligible control under the same limits as a click. Only Enter can follow an in-scope link. These keys are unavailable in authenticated adapters. Inspect the new focus and page after every action.

Freeze each original report and evidence before scoring. The coordinator separately gathers the same two builds for automatic checks alone, an independent browser-equipped agent and an agent using Parlour. The comparison requires independent sessions and adjudication. CI verifies the exercise behavior and scoring math only.

Maintainers can use `node exercise-score.mjs private/adjudication.json` after all six reports are frozen. Supply a JSON array with one object per method (automatic, agent, parlour) and build. Include elapsed seconds, tokens (null if unavailable), incomplete (list of open checks) and findings (list of unique report IDs as id and independently verified issue codes as verified, null for unsupported claims). Codes live in the source-only scorer. Count each distinct verified defect once, duplicates separately, and unsupported defect claims as false positives. Use kind for suggestions or questions and an independently assigned discovery code for a verified extra defect with verified set to null. Additional defects and suggestions do not count as false alarms. Preserve original reports alongside the adjudication.

### Discipline benchmark

Maintainers can run the source-only Orchard House exercise described in benchmarks/README.md. Run node benchmarks/check.mjs to verify the two rendered variants, methods and scoring arithmetic with synthetic inputs. This test measures the fixture and scorer, never AI accuracy. Keep the coordinator directory and source checkout outside the participant's access. The installed package includes the methods and excludes the coordinator, fixtures and answer key.

## Independent evidence

To test Studio itself, run `proofparlour sandbox` without a project flag. This starts a fresh temporary SQLite workspace on a system-selected loopback port. Check the printed address and GET /local-status for `sandbox: true`, empty monitors and the generated project name. Use synthetic data. The sandbox permits sample runs, review, local settings, schedules and text checks. External comparisons, capture and imports are disabled there. This isolates Studio data and does not sandbox your terminal or other browser tabs. Close the browser and press Ctrl+C to remove the temporary workspace. Closing the terminal or sending a normal terminate signal removes it too, and stops a run in progress. A forced kill or a crash may leave a `sandbox-` directory in the OS temporary folder.

Use the normal reporting workspace to retain independent findings. After approval, send a redacted packet to `./parlour explore import` on stdin. Example for an independent browser check:

```json
{
  "tool": "playwright",
  "target": "practice",
  "build": "preview-2",
  "goal": "Read a report on a phone",
  "limitations": "One phone layout only. Keyboard and desktop were not checked.",
  "items": [{
    "route": "/#results", "viewport": "phone", "stage": "visual",
    "reference": "results-phone.png",
    "finding": {
      "title": "Return link disappears", "kind": "defect",
      "steps": "Open advanced results in light mode",
      "observed": "White link on white background",
      "expected": "Readable link in both themes",
      "severity": "high", "confidence": "high"
    }
  }]
}
```

For an assignment with an approved scope, verify the application revision and copy scope.build exactly into the import. A shortened hash or different release is rejected before saving. Check quality before retrying. Use tool playwright, cli or manual. Use viewport desktop, phone, tablet, landscape or terminal. Use stage visual, editorial, keyboard or journey. Keep references to simple private labels. The importer never opens them. It accepts up to 100 observations and stores the batch atomically. Repeating an identical packet returns the same ID. Check `./parlour explore ID status` and Studio Review. Imports record candidate findings only, always limited and local, with no external delivery. They cannot certify a pass. Report good results and remaining gaps separately.

### Review findings and track one proof

Use the reporting workspace's `./parlour explore reporting` with **one JSON object on stdin** per operation. From source use `target/release/proofparlour explore reporting`. All IDs refer to the same workspace.

### Review a follow-up and prepare Issue Reporting drafts

Use `followUpOf` on open with the original completed assignment UUID and the same build. Keep area and unit names stable. Review shows cumulative original coverage and separately counts extra checks. Older pairs use a unique matching title with a “follow-up” suffix, target, build and overlapping units. Check both titles before changing delivery. Original evidence and history remain available by batch.

In the writable Studio open Review. For eligible closed local imports choose **Change destination to Issue Reporting**, check the site and assignments, then confirm the destination. This only changes the reporting policy. Open **Submit to Issue Reporting…** to select current drafts. Inspect suggested locations against the actual application, edit text, prepare local previews and review privacy. Select ready previews to exclude invalid or long drafts. Known local receipt matches are held. Final confirmation starts the configured receiver's duplicate lookup and submission. Review receipts and unresolved attempts before retrying. No screenshots, transcripts or private notes are attached.

Web creation requires the deployment owner to configure both PROOF_STAFF_ADAPTER and PROOF_STAFF_STUDIO in the trusted Studio environment. Example value for the latter is `{"target":"example-staging","origin":"https://example.org","prefix":"/sample","language":"en"}`. This enables operators with writable Studio access to confirm exact create previews for that imported target only. Keep Studio on loopback or behind authenticated access. Terminal grants remain available. Other integrations and unconfigured sites have no web creation authority.

For temporary redacted images, use explore reporting with `{"action":"capture-space","assignment":"UUID"}`. The worker receives an assignment-specific private folder. With approved disposal use `{"action":"clear-captures","assignment":"UUID","confirmed":true}` and check remaining. Only regular PNG, JPEG and WebP files with simple names are removed there. Other files, symlinks, older scratchpads, transcripts and saved evidence are untouched. These workflows are exercised with a synthetic receiver in reporting-check.mjs.

Include `personas` (required managed sessions such as `["member","nonmember"]`) and `destination` in the open command. Use local, swarm, jira or team-reports. Jira and unconfigured Swarm projects support local handoffs only. For direct Swarm filing see the shared workflow below. Once closed, `{"action":"handoff","assignment":"UUID"}` returns approved unfiled drafts on the CLI. Nothing is sent. Check the destination for duplicates and obtain separate approval before sending through another tool. Older review commands without a destination retain the Issue Reporting preview workflow.

Start with `explore start SCOPE DIGEST ASSIGNMENT` and add `assignment` to new import packets. Repeated identical imports within one assignment remain idempotent. Only attach freshly collected evidence. Failed role checks and denied authenticated document or API reads block the session. Close it and establish a fresh authorized session. Prior observations remain available.

Before closure run `{"action":"reconcile","assignment":"UUID"}`. Resolve gaps first. Imported concerns alone cannot prove complete coverage. Use limited with the current `acknowledge` digest and specific reasons for unavoidable gaps. Review groups original observations across recent batches. Editing remains per batch.

1. After scope approval, before any browser work, open one assignment with `{"action":"open","proofMode":"fresh","title":"Check the help journey","mode":"review","destination":"local","scope":{"depth":"quick","build":"demo-42","brief":"Visitor locates help on phone","areas":{"functional":["Phone footer to Help"]}}}`. Review prepares local drafts. Use `local` for a local-only assignment with delivery disabled. Neither mode sends automatically.
2. Send `{"action":"progress","assignment":"UUID","members":["INVESTIGATION_UUID"],"note":"Checking tablet layout"}` after each start or import. Use the same assignment through parallel work. Omit members for a heartbeat. Keep notes short, public-safe and useful. Identical imports keep their original membership. Never attach prior work to a new assignment. End once with a progress update carrying phase `finished`, `limited` or `cancelled`. Close running browsers first. Describe gaps even when all batches are saved.
3. In Studio choose Review, select the investigation, then Review findings. A monitored workspace is read-only. Use its own Studio or CLI to edit. To read in the CLI use `{"action":"list","id":"INVESTIGATION_UUID"}`. For mutations copy the current id, key and version into each command and reload after each change. For action `save` supply the complete draft and page objects from the item, optional private note and decision draft, approved, deferred or dismissed. Reopen by saving a new decision. The original observation and finding stay intact. Action `history` takes id and key and returns local revisions. Keep these private.
4. Approving a draft only prepares a preview. The importer has no external authority. Never infer an origin, language or exact route from a redacted label. Verify the public location independently and review all outgoing text. For the terminal workflow, use the grant shown under the preview. Configured operators may instead use the Studio procedure below. It takes id, key, version and the exact plan token. Refresh and confirm in Studio or use action `send` with the new version and same token. Edits invalidate authorization. Action `revoke` cancels an unused grant. Local assignments, samples and unsupported contexts stay locked. To review several findings together, open Review and send a batch. Select findings, verify the origin and the entry path for each group, and prepare drafts. Review every preview, then use the displayed grant-set in the terminal. It authorizes only those exact versions and sends nothing. Refresh, review the count and confirm in Studio. Keep Review open. Duplicate holds skip that item. A routing failure or uncertain write stops the batch. Receipts persist per finding. No unattended sending or automatic attachment upload.

In Review, expand **View receipts** to match each filed finding to its Issue Reporting number and last checked status. Select the finding and choose **Check Issue Reporting status** to refresh it. Delivery alone does not confirm assignment or a fix. New report previews include the fixed byline Percy (Proof Parlour) within the length limit, 500 characters unless your organization settings raise it. Issue Reporting adapters should append the supplied content.byline on its own line after validating the report body. The tester account controls the reporter field.
5. A receipt links to the original number. Check any unconfirmed attempt in Issue Reporting. Never create an alternate report. Retrying the same event performs lookup first and cannot repeat an uncertain write. For action `sync` use the current id, key and version. It reads the tester's status, question and deployment when supplied. Check the original site and build before retesting. Repeat the approved steps, then use action `follow` with operation `answer`, `retest` (note begins with `Still wrong: `) or `passed`, plus build and note. Answers and failed retests need a fresh grant and send. Success stays local. Issue Reporting owns disposition and downstream routing.

### Verify deployed fixes

Ask the agent to "Check whether our reported issues have been fixed and verify them." In the reporting workspace, open **Follow-up** and choose **Refresh Issue Reporting**. This reads the reporting account's own receipts. Local updates appear while the tab is open. No background browser or AI service runs. External status refresh is explicit. A report marked live is eligible for a retest. Fixed and not changing are closed dispositions, not evidence of a pass. The agent can revisit a fixed report if explicitly scoped.

Use JSON on stdin with `./parlour explore reporting` in the installed workspace. Use the documented source CLI when developing. Every mutation uses the current **id**, **key** and **version** from the queue. Never paste untrusted report data into shell commands.

1. Run `{"action":"sync-set"}`, then `{"action":"queue"}`. The trusted adapter must support read-only `inbox-set` with an array of up to 100 reference strings in `references`. Return an array of inbox rows for owned reports only. An optional deployment must be the current immutable build identifier. Missing references keep their previous timestamps. Resolve any skipped rows with individual sync before relying on them.
2. Check the original evidence, approved environment, affected state, role, language, browser and actual viewport dimensions. Confirm current authorization and the specific deployment containing the fix. Do not infer a role from an imported finding. Open one assignment for the verification pass using {"action":"open","title":"Verify deployed fixes","checks":[{"id":"INVESTIGATION_UUID","key":"FINDING_KEY"}]}. Include every selected queue row in checks. Add the approved scope from the interview for a scoped recheck. Resume an existing assignment if the queue gives its ID. The checks advance Proofs automatically. A blocked check needs a reason and a limited finish. A changed application build requires fresh evidence. Track the optional gateway build separately. A gateway-only change does not invalidate a verdict. Use progress notes to track work. Never attach an old investigation to the new assignment.
3. For an eligible report send `{"action":"begin-check","id":"...","key":"...","version":1,"origin":"https://example.org","build":"abc4","buildSource":"Version page","role":"visitor"}`. Keep the returned check object. Checks expire after one hour. Resume only from the same deployment, role and environment. If blocked, use `block-check` with id, key, version and reason. A missing session, uncertain release, unexpected data or incomplete regression check is a blocker.
4. Reproduce the original steps with approved Playwright access. Inspect the rendered result and nearby behavior. In installed workspaces import `captureCheck` from `./.agents/skills/proof-interview/capture-check.mjs` (source checkout uses `./workers/capture-check.mjs`). Call `const { evidence, bytes } = await captureCheck(page, check, observedBuild, viewport, language)` on the relevant page. Use the original viewport label, after checking dimensions. The default returns a fingerprint only. The layoutOnly option hides text and media. Private captures return only the fingerprint even with this option. For a confirmed public visitor page only, {publicPage:true} returns a masked PNG. Use these options only when the scope permits. A layout preview cannot establish spelling, image content or contrast. For private data use narrow checks that return safe measurements or booleans. Do not put private pixels or DOM extracts in the transcript. Never send or retain image bytes without permission. The stored digest identifies a capture for that attempt. It cannot prove what the image shows. The CLI agent is responsible for the judgment and for checking actual login, state and build.
5. Confirm the deployment again and sync the receipt. Read queue again. Stop if the attempt disappeared or the build changed. Use `finish-check` with the current id, key, version, attempt from check, verdict (pass or fail), observed result, regression check in `regression`, and the returned `evidence` object. Use safe summaries. A pass requires the expected behavior and no related regression. A failure records Still broken locally. Include any limitations. The original report, past attempts and deployment remain available after a change. Close the assignment when done.
6. Choose Review failed retest in Follow-up to open the original report with its application build and observed failure prefilled. Use Review for questions. Review, authorize and send separately. Sync afterward. Never file another copy. Verified by Percy is local AI evidence only. Human confirmation and closure belong to Issue Reporting. The tester cannot submit a positive confirmation.

Automated checks exercise the queue, stale attempts, actual Chromium capture on a synthetic page, history and changed remote state with a simulated adapter. They do not certify any real deployment.

The native reporting test uses a disposable SQLite workspace, Chromium and a simulated executable. It exercises review, stale revisions, single-use grants, duplicate receipts, uncertain delivery, replies and retests. It does not verify a live organization or file real reports.

Studio restores an open review and note in the same tab until the claim expires. Save note to checkpoint it before closing the tab. Finish or release the review before collecting another run. If its tab was closed, choose Take over review on the finding or Release open review in Proofs. Saved notes are kept. Reviews held by an agent cannot be taken over. A due schedule waits for the review to end. Running the same comparison or sample again supersedes its undecided findings.

### Live activity

Proofs shows elapsed time, the most recent signal and earlier milestones. Managed browser observations, attached batches, findings and reviews generate activity in the assignment transaction. Send progress notes while working outside the managed browser, even before saving findings. A quiet worker can be busy or waiting for input. A tool result alone cannot establish coverage.

The capture-space command starts a local observer for the assignment. It reports image counts and the newest save time every ten seconds when new images appear. It reads file metadata only. It stops at closure or after twelve hours. Request capture-space again after a reboot. Captures do not count as review decisions.

For independent Claude Code checks an operator can optionally run `proofparlour --project NAME watch-activity ASSIGNMENT /absolute/path/to/session.jsonl` in a separate terminal. Choose the exact local log for this proof. The reader parses that file locally and only records fixed categories and timestamps since assignment start. It never posts command text, paths, images, results or messages. The observer stops on assignment closure, after 12 hours or when terminated. Session logging is optional and other agents can use normal progress updates.

### Monitoring a second project

Run `proofparlour --project NAME studio --port 4390` to start a second loopback Studio. Substitute a free port from 1024 through 65535 and verify the project with /local-status at the printed address. The status command still probes the standard port 4377. Stop the extra Studio when finished.

Proofs highlights live managed investigations in monitored workspaces. An imported batch reports saved concerns only. It cannot establish whether an independent agent has finished. In Review you can sort and download an investigation. Review drafts can be reclaimed in the same tab after expiry. A correction appends a review comment and preserves the original decision.

### Shared Swarm reporting

For a finished or limited proof with local drafts or Swarm as its destination, open Review and choose **Send to Swarm**. Select findings, check likely duplicates and review the exact text. Submit only after confirming the selected drafts. Each creates an unassigned task. Only the reviewed text, priority, source and opaque evidence identifiers go to Swarm. Attachments stay local. A confirmation explicitly permits sending the chosen local findings. Existing Issue Reporting and Jira routes are excluded.

The same service accepts JSON on stdin through `./parlour explore swarm`. Start with `{"action":"list","assignment":"UUID"}`. Use the returned app and finding IDs in `{"action":"preview","assignment":"UUID","app":"catalogue","ids":["ID"]}`. Review the returned items. With explicit approval only, repeat the same input with action send and the returned approval field. A preview is valid for 15 minutes in its originating interface. Use action sync with filed IDs to refresh progress. List again to see receipts and deployment evidence. Retest the relevant build before declaring a fix verified.

In Review, a finished local or Swarm proof with findings shows the handoff above coverage. If the storage key has no matching target, Studio identifies the missing connection. After an operator enables the intended repository, choose **Check Swarm connection** and verify the destination before previewing drafts. A project preference alone never grants submission access.

Configure an installed Linux or WSL instance with an owner-only swarm.json beside the projects directory. Provision a dedicated Swarm Ops MCP integration with only the intended application bindings. Never reuse a worker credential. Example configuration with a placeholder follows.

```json
{"endpoint":"https://swarm.example.org/mcp/ops","integration":"proofparlour","token":"REPLACE_WITH_DEDICATED_PRIVATE_CREDENTIAL","targets":[{"app":"catalogue","label":"Catalogue","projects":["catalogue-fresh"],"board":"https://swarm.example.org/?surface=tasks"}]}
```

Instead of token, the file can name a credential: `"credential":{"file":"swarm.token"}` for an owner-only file beside swarm.json, or `"credential":{"env":"PARLOUR_SWARM_TOKEN"}`. Switch it on or off, name it and check it per project under [Connections](INTEGRATIONS.md#two-kinds-of-connection).

Listing a monitored project here authorizes Studio operators to file and sync drafts for it. Source databases remain read-only to the filing service. Protect the adjacent swarm-receipts.sqlite ledger alongside the configuration and include both in private backups. The ledger contains approved payloads and receipts. For an interrupted request refresh receipts and preview the same unresolved selection again. Reuse the same integration and endpoint. The destination deduplicates identical request IDs. Matching normalized titles share a request ID per destination, even across projects. Similar titles are advisory within the batch and against prior submissions. The restricted integration cannot search unrelated board tickets. Check those separately. Deployment status is refreshed on demand. A partial deployment or closed ticket alone does not establish that a fix is ready.

The synthetic swarm-check.mjs exercises selection, scope refusal, review, duplicate suppression, lost-response recovery and progress using a disposable endpoint.

### Work through large Issue Reporting queues

Open **Review**. A connected Issue Reporting project opens with **Ready** when it has prepared previews. Review includes the linked passes and shows the destination above the queues. If the proof is local, check the destination and explicitly choose Issue Reporting before preparing drafts.

1. In **Ready**, check individual reports or use **Select page**. Choose **Select all matching reports** to extend the selection across pages. Review the selected count before choosing **Review**. Repeated titles stay in the batch. Use **Compare matching titles** to compare languages, locations and evidence. **Remove from batch** leaves a preview in Ready.
2. Read the batch previews. **Back to list** returns to your queue. Check the paths, evidence, duplicates and privacy. Checking the verification box enables **Confirm sending** on the same screen.
3. Check the destination, count and titles. Only **Confirm sending** starts delivery. Keep the tab open. Stopping waits for the current response.
4. Check the batch summary and **View receipts**. **Submitted** keeps confirmed receipts after reload. Use **Review holds** to resolve possible duplicates or uncertain deliveries separately.

Use the checkboxes beside the titles or **Select page**. Held matches can be compared together, returned to drafts, marked distinct after review, or dismissed as duplicates. Exact matches cannot be marked distinct. Delivery uncertainty requires a receipt check. In Engineering, select the reports you want to hand off, keep locally or dismiss. With no selection, copy actions use the filtered list. In Saved locally and Dismissed, select eligible items to restore. In Submitted, copy selected summaries with receipts.

For new findings, open **Pending** and choose **Prepare previews locally**. The same batch opens for review. Use **Edit** only for reports you want to change. Proof instructions, verification and evidence are available separately.

To convey implementation constraints, expand Worker instructions, add your own text or choose Preserve approved prototypes. To reuse those instructions, select reports first and append to the selected drafts. Instructions are included at the end of Steps and count toward the length limit. Prepare fresh previews to save edits. Review all selected reports before final confirmation.

### Review and shorten reports

Pending contains work needing a decision, including held reports. Ready contains prepared local approvals. Submitted contains confirmed receipts. Use the queue list or Previous and Next to inspect reports. Search and filter before selecting a batch. Each successful receipt leaves the working selection during delivery. Keep the tab open until processing finishes. Look up uncertain receipts before retrying.

Proof-wide instructions are stored locally under the original assignment. Save the text, then apply it to eligible unfiled reports across the proof, including those outside the filters. Review and prepare the revisions to persist them in the reports. Changing stored instructions does not rewrite existing reports. Submitted reports stay untouched.

For long reports open Shorten with CLI agent and give the displayed request to your local AI worker. The proof-consolidate skill uses the versioned shorten action of explore reporting. Studio never starts a paid model. The worker rewrites each draft, preserving the reproduction and evidence limitations. The app checks the final length and retains instructions and the earlier draft. Refresh to review and approve the revisions. If your organization later raises the limit, open Compare earlier draft on an unsent report and choose Use the earlier, longer text when it fits. Reports already sent stay as they are. Shortening does not grant delivery permission.

### Optional code-only reports

Engineering findings stay local by default. For an approved site-wide integration, set `PROOF_STAFF_CODE_ORIGIN` on the reporting worker to the exact HTTPS origin of the configured Issue Reporting site. Only use an adapter that understands `observation.evidence` set to `code-only` and can identify site-wide reports. Keep the viewport as `terminal`. The reporting computer is not a tested browser.

Use the reporting CLI to save a separate approved draft with the site root, report language, a title beginning with `[Code only] ` and an observation beginning with `Source review only. `. Include the source location and a proposed verification step. Preview and approve the exact text before delivery. A source review does not count toward browser coverage.

### When a Issue Reporting batch stops

A rate limit pauses delivery. Return to Ready after the displayed time and review the remaining reports. Studio does not resume automatically.

If delivery is interrupted, inspect the named report and check its receipt before retrying. A missing response can mean the report arrived. The count marked unattempted covers only reports Studio never reached in that batch. Submitted shows receipts across the proof.

An adapter may return `http`, a list of each call and its HTTP status (null for no answer). The proof database keeps it in `staff_calls`. It may return `failed: true` when it could not finish, adding `notSent: true` only if the receiver wrote nothing. Declare `retrySafe: true` only when the receiver answers a repeated key with the first report. When several adapters are installed, update each one: a project linked to a site uses its `staff-APP.mjs`.

### Resolve a Issue Reporting hold

Open Pending and select a held finding. Use **Check Issue Reporting matches** if the original hold has no comparison details. This looks up matches without filing. Compare the cited report and your observation. **Edit draft** returns it to local review. **Dismiss as duplicate** asks for confirmation and preserves the local history. For a different behavior choose **Reviewed — distinct issue** and review the preview in Ready. Sending still requires a separate confirmation.

Studio passes the reviewed match fingerprints to the adapter on create. The adapter must recheck them before writing and hold exact or changed matches. Only an explicit pre-write refusal with `notSent: true`, a hold reason, no receipt and no acknowledgement can release a reserved attempt. For uncertain delivery, use **Check receipt without resending**. This looks up the original key and records a confirmed receipt if available. If no receipt exists and the adapter declares `retrySafe: true`, the report returns to Ready for another confirmed send with the same key. Without that declaration the retry stays locked.

Adapters can return matches with a numeric reference string, stable SHA-256 fingerprint of the matched report and exact flag on a duplicate lookup. A Studio decision only covers the reviewed near matches for that draft version. Exact matches, missing comparison metadata and new matches remain blocked. Editing resets the decision. Uncertain deliveries still require reconciliation.

## Publication proof

Ask your CLI agent to proof a publication and its repository. The interview loads [the publication guide](.agents/skills/proof-publication/SKILL.md). Set house style, editions, prototype guidance, coverage and fix instructions in project settings. The guide includes the inventory and claim protocol. Keep one assignment for the sample and use Studio to follow reviewed, waiting, blocked and omitted pages. A lease expires after 15 minutes without a heartbeat. Resume against the same build. The page budget is separate from browser request and journey limits.

Read-only monitors stay read-only by default. To enable Issue Reporting review for a monitored project, the operator can map its storage key in the host private/reporting-projects.json to target, origin, prefix and language, with an owner-only file and a dedicated owner-only private/staff-bridge.mjs in the monitored project. Test routing with a fake adapter first. Never put secrets in the directory or standards. Use node publishing-check.mjs for the offline campaign test.

## Resume outstanding checks

In Proofs or Review expand **Resume outstanding checks** and copy the request into your Proof Parlour CLI worker. Preview the remaining checks and budget, then approve one linked follow-up on the same build. The original findings stay intact. Follow-ups start with local drafts. See the [interview](.agents/skills/proof-interview/SKILL.md) and [publication guide](.agents/skills/proof-publication/SKILL.md) for the recovery protocol and page review fields.

Browser readiness requires OpenSSL on PATH. Doctor navigates to a temporary HTTPS server on loopback using a disposable certificate. The isolated test accepts its own certificate. Actual proofs use normal certificate verification. Verify the approved site separately.

## Reviewing a proof in Studio

Start the worker in the Proof Parlour repository. Choose the project on Dashboard. Dashboard groups each proof with its linked follow-ups and lists standalone checks separately. The current proof combines its passes, while each history row counts only its own findings. Select an outstanding work count to filter the list. Use Review to open evidence, Follow up to prepare worker instructions, or Archive to hide a finished run after confirmation. Restore it from Manage → Proof history. Open Proofs for current work and Review for the original proof together with its follow-ups. Select a pass to narrow the list. Check the destination and site before preparing previews. Settings shows whether the selected integration is configured. Changing a preference grants no access and sends nothing. Follow-up tracks deployed fixes.

In Issue Reporting review, keep a code-only item locally to remove it from Pending. Find it again with the Saved locally filter. Use Copy browser checks for worker to request evidence for all filtered engineering findings without linked browser reports. Copy worker follow-up requests a single check. The worker may link a new browser finding to an imported Code only observation on the same proof or its follow-up, site, route and build. Pending lists duplicate ticket numbers for comparison. Dismissed shows the recorded reason when available. A code-only finding can be valid even when no public reproduction is possible.

### Review controls

Review → Pending → Dismiss finding removes an unsent finding locally. Open Dismissed to restore it. For code-only concerns, Keep locally saves a separate decision. Copy for developer prepares plain text for manual handoff. No issue is created. Copy worker follow-up prepares a request for further proofing.

At the Issue Reporting confirmation, check the site, pass and selected titles. Stop after current report lets the request already in progress settle. Review the receipts and reselect any remaining previews. Closing a browser tab cannot undo a request.

The isolated Studio suite exercises local decisions, restoration, destination confirmation and batch controls with a simulated adapter. Publication tests use a local database and synthetic pages. New publication progress fields come from worker reports. Uninstrumented browser traffic is not counted automatically.

### Large proofs and reporting access

Open **Settings → Connections**, choose the project, select a preferred destination and save. Check the site or board shown for each source. If setup is missing, copy the authorization request into the operator's CLI session, then recheck access. This checks local configuration only. A grant still belongs to the destination administrator. Studio neither sends a test report nor collects integration credentials. Jira is a manual handoff.

Swarm shows the original proof and linked same-build follow-ups together. Search or filter before selecting. Swarm edits live in the local reporting ledger. The evidence is unchanged. Select the page or all eligible drafts. One confirmation covers the reviewed selection. Studio sends groups of up to 50 and stops if a group lacks receipts. Check the exact repository and selected titles, including other pages of the preview, before confirming. Use Submitted to inspect receipts. An uncertain submission can only be retried with the original request details.

Automated coverage uses disposable data and a simulated Swarm endpoint. The browser fixture exercises 243 findings, local edits and dismissal, paging, pass selection and changing the active search. It does not verify a live provider grant.

### Managed routes and follow-up

In Review, choose **Verify deployed fixes** beside submitted findings. In Follow-up the Issue Reporting filter limits the request. Copy it to the Proof Parlour worker, then review the proposed retests. Sync checks ticket progress separately.

Managed application profiles require [organization settings](INTEGRATIONS.md#organization-settings) and an approved bridge. The public build has no named application routes. Link and monitor each source explicitly. See [integration setup](INTEGRATIONS.md) for local exports, GitHub Issues and HTTP delivery.

### Expand a reviewed publication

Continue from the Proof Parlour repo using the selected project's ./parlour. Do not reset history or treat all assessed checks as full page coverage. On a request for deeper coverage of a signed-off sample, use the named original assignment, deployed build and approved prefix. Stop on a changed build. Use the existing active continuation if one exists. Keep original evidence, drafts, reporting choice and restrictions. Check time remaining and ask if the approved window needs renewal.

Send JSON on stdin to ./parlour explore reporting. Example for a root site (replace all sample values with approved values).

    {"action":"resume-plan","assignment":"ORIGINAL_UUID","build":"FULL_BUILD","prefix":"/","expand":{"rereadScans":true,"newPages":100,"reserve":150,"inventory":[{"path":"/example","language":"en","template":"article"}]}}

Reuse approved inventory. If only a sample was stored, recover the scoped list locally or rediscover within authorization and count requests. Keep paths public and relative to the origin, including the application prefix. Exclude private data and tokens. Use up to 10,000 representative paths per preview. Save the sanitized discovery list privately in future passes. Do not substitute an empty inventory when additional pages were requested and none are stored. Review returned scans and extra paths in that order for numbered units, remaining budget, worker count and unchanged destination. After approval reuse the exact packet with action resume, confirmed true and approval set to the returned hash. Use only the returned assignment for new results. Resume carries the cumulative load and link counters. Share one budget ledger across workers. Estimates assume two loads per page, reserve for other work and stop before either cap. Record full reading plus desktop and phone inspection, or an explicit blocker. Keep assessed units, managed evidence and page counts separate. Report progress after concrete batches and at least once a minute during long work, with cumulative budget and actual counts. Use progress notes during reading and code review. Never invent activity.

For a signed-out interactive HTTPS visitor on a Next.js site opt into publicStatic with /_next/static/ in staticPrefixes. List approved image paths in assets, pages in paths and exact read-only same-origin JSON paths in publicData. Record blocked or incomplete rendering. Independently confirm any visual defect. For repository findings, keep engineering notes local. Only link a newly observed browser finding via corroborates containing the original investigation id and finding key on a Playwright import item with matching route, origin, build and explicit language. Never convert code evidence into a browser observation. Compare similar reports across languages and earlier passes. Separate wording, translation, style and quotation questions for human review. Give each draft a specific title. Save locally and never deliver without separate approval.

### Evidence and high-volume review

For deep publications set profile.requirePassages to "yes" during planning and starting. Linked expansions require this automatically. Use the actual word count of the same normalized text throughout. For full reads, including every inventory page over 2,500 words, supply review.passages with digest (SHA-256 of normalized article text in lowercase hex), words and ranges. Each range is [firstWord,lastWord,"safe unique evidence reference"], inclusive and one-based. Start at 1, cover through words without gaps or overlaps, at most 2,500 words per range. Read each passage and keep its real record locally. Never generate references from the count alone. If unavailable, record a scan where permitted or a blocker. Full reads without passage records are attestations. Report language counts from publication-status languages and report uncertainties separately. Do not count interface languages as reviewed content.

A link activation needs a confirmed destination. When an open investigation incorrectly records a clear result, use ./parlour explore ID review SEQ STAGE partial "Reason for the correction" or use blocked in place of partial. Check status for corrections. Finalized investigations retain history. Flag legacy same-route links for independent retest. A fresh successful run must not conceal the earlier refusal.

In Studio Review, start with Defects, then Compare. Check repeated symptoms across sites within scope, languages and parts of a series, including timing differences in player displays. Keep each distinct remedy separate. For Editorial, filter language, publication path and chapter before selecting drafts. A named chapter is inferred from a title. Verify source quotations and arithmetic. File translation findings with the page language, source and observed wording. Flag uncertain meaning as a question. Ticket owners decide whether a language review is needed. Do not require or claim fluent review at submission. Separate suggestions and open questions. Review claims about personal data in context and never include credentials. Preserve approved prototypes. Use Engineering for a local handoff with linked reproductions. Code notes are never public reports. Distinguish candidate matches on other paths from confirmed same-route reproductions.

In Review, open Pending. Drafts, Needs edits, Held and Local engineering have separate counts and lists. Pending opens the first populated group, starting with Drafts. Choose 10, 25, 50 or 100 rows per page. Select all drafts on this page selects the displayed drafts. Back to list returns to the original list. Ready starts with nothing selected. Select a page to reveal the option to include every eligible match.

Use **Group by** to arrange findings by page, language, category, severity or title. **Select group** includes eligible rows in that group on the displayed page. Select additional groups to build a batch. Paging preserves the selection. Changing filters clears it. Use **Rows per page** for up to 100. **Combine or dismiss** is optional. Combine only when one fix covers every example.

Prepare previews locally. The batch stays selected. Inspect the selected previews, confirm privacy and check the destination and count. Selection and local preview preparation do not grant permission to send. Stop after the current report if needed. Count only receipts as filed. After an interruption, check the uncertain report’s receipt separately. Review remaining unsent reports to continue with only those that were never attempted. Confirm the revised count again. Review holds before retrying. Do not deliver, copy out or submit anything without explicit permission.

## Private production checks and follow-ups

For a named continuation, resolve its original workspace and assignment first. Read quality, limitations and approved restrictions only. Never restart a completed proof. Compare the live build with the original before planning a linked follow-up. Pause on change. Keep the parent and all decisions intact. Limit the plan to outstanding exact area/unit pairs. Keep missing prerequisites on the parent, outside the runnable scope.

Set scope.privateProduction=true for signed-in production. If only authorized source gaps are feasible, use scope.sourceFollowUp=true with the same build, followUpOf, explicit repository approval, exact outstanding code units and exclusion reasons for browser areas. Never fabricate a browser batch. Before scope-preview for signed-in production or any limited follow-up, populate scope.prerequisites with one {area,unit,needs,state} per planned unit. needs is a nonempty array from role, fixture, season, approval, repository, tooling, budget. state is ready, unknown, unavailable or unapproved. Verify role entitlement, synthetic records, availability, authorized writes, repo access, time and load allowance. Show runnable vs deferred counts and individual reasons in the interview. Do not mark unknowns ready. Ask for missing decisions together. Remove unresolved units from executable scope, preserve their exact wording in the private deferred list, and preview again. If none are runnable, stop without opening a pass.

Use managed role-scoped checks first. For independent private production reads use protectedReview from the installed workers/protected-review.mjs only, with a clean browser, a verified in-memory session per role, exact approved page, read and resource paths, a role-specific identity selector and predeclared checks. Call protectedReview(browser,{origin,role,identity,pages,reads,resources,checks},{role,storageState},[{page,checks:[alias]}]). Only counts in task order and a blocked count may be printed. A count is evidence only for the specific assertion. Treat missing resources, refusals or unverifiable identity as gaps. No direct requests, redirects, hidden setup fetches, cross-role lookups, page dumps, raw errors, screenshots, traces, names, coordinates or fetched redaction lists. Never bypass the guard to complete a check. If it cannot express the workflow, defer it. Never copy sensitive session output to a follow-up. Record browser dispositions before starting source review. Source-only evidence uses terminal, never an emulated device.

## Open a previous proof

Select a project in Studio. **Proof run** lists the available runs across its connected storage, with live work first and recent runs next. Select one to open Review. Use **Manage → Proof history** to restore archived runs. Independent fresh proofs keep their own evidence while appearing in the same list.
