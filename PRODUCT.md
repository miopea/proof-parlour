# The Proof Parlour · Product charter

## Public core and organization deployments

A first-time user can run the fictional sample and review findings without an account. The core owns interview, evidence, coverage, review, exports and receipts. Organizations supply application routes, account aliases, environment policy and bridges separately. An organization installs one settings file for its own sites. Everyone runs the same build. If that file goes missing or changes, reports for those sites cannot be sent anywhere until it is installed again.

Local review supports Markdown and versioned JSON. Operators may bind approved local proofs to GitHub Issues or an HTTPS ticket receiver. Use one provider per workspace. Bind each preview to the selected reports, revisions, configuration and project. Code-only findings must remain labeled as unverified in a browser.

Show the selection, destination, next action and receipt outcome together. Never silently replay an uncertain delivery. Existing managed integrations retain their duplicate checking, progress sync and verification workflows. The roadmap includes provider status sync, direct Jira and Linear filing and a broader connector SDK. Release checks include an isolated build, synthetic review, connector failure tests, attribution review, and a test of the organization settings.

## Platforms

A first-time user installs a signed package with one command, without developer tools. Packages carry their own runtime. Updates keep projects and can be undone.

| Milestone | Status |
| --- | --- |
| Ubuntu 24.04 on x86-64 and ARM64 | Packages in testing. Building from source works today on x86-64 |
| Ubuntu under WSL 2 | Uses the same packages. This is the first route for Windows. Not yet tested |
| Native Windows installer | Later |
| macOS on Apple Silicon | Later |

## Local-first operation

The normal installation belongs to one user. A coding agent interviews the operator, writes a private scope and presents the planned checks for approval. The operator can run the same CLI directly. Playwright executes on that machine and on-demand Studio monitors local progress and saved SQLite reports. Sharing a report requires explicit export or an approved single-destination reporting policy. A remote development machine can host this same installation. Browser credentials stay on the selected machine. Keep a separate source checkout for development and synthetic tests. Hosted projects and their shared execution queue are optional.

The local implementation uses a Rust command and Axum server, bundled SQLite, React Studio and on-demand Playwright workers. Ship a prebuilt user install and a separate source build. Preserve compatibility with local reports and review tools across upgrades. Keep hosted deployment optional and independent of local proofs.

## Interview modes

Resolve the mode before any historical discovery. Fresh proof uses empty isolated storage linked to the same application, with comparison deferred until the independent report is complete. Regression proof uses known issues and original receipts to verify deployed behavior. Opportunity pass plans current visitor goals at the selected depth, revisits representative prior journeys and adds new changes and neglected states. Only an explicit request limits discovery to gaps. Separate repeats from new concerns. Propose WCAG 2.2 AA for accessibility unless the operator or current project policy specifies otherwise. Historical scope supplies context, never automatic approval. Store this choice separately from the delivery policy and label it in Studio. Leave unlabeled historical work intact.

Track planned paths across requested viewports, including visits still missing. Require evidence of the expected outcome for named workflows. Separate browser activity, reviewed checks, concerns and unavailable coverage. Offer a local comparison of finished proofs on request. Treat matching titles as leads and require positive verification before declaring a fix.

## Live assignment progress

Show the time since start and last activity alongside operator-safe milestones before the first batch arrives. Keep tool activity separate from coverage, findings and identity checks. Track managed evidence automatically. Independent workers publish milestone notes. A locally selected session can supplement those notes with fixed activity categories and timestamps only.

## Assignment integrity

Record required roles and the delivery destination at scope approval. Failed authentication or authorization blocks that session even if stale controls remain visible. Never infer success from a public fallback page. Reject complete assignments with missing roles, incomplete reviews or unresolved access failures. Validate rejected batches without committing, recover within scope and explicitly reconcile remaining gaps. Show one assignment across evidence batches. Discover only approved sibling projects.

## Agent-led single-site proofing

The primary workflow starts in an installed project with a terminal agent. Accept one site, one build and a visitor goal. A baseline is optional. Ask for a previous build only when a comparison is requested. The operator approves scope in the conversation. Studio shows progress and reports and can stay closed throughout. Direct provider calls, desktop integration and a separate orchestrator are optional.

The agent directs a persistent Playwright session within the agreed limits. It chooses the next safe action, reads rendered content, examines images at useful resolution and checks the effect of interactions against the visitor's goal. It can investigate pages without automated flags. Give it the current viewport, accessible controls, full text in addressable sections, image crops and an action history. Keep sensitive state local and exclude private regions before showing evidence to an agent. Apply the execution authority below.

Track coverage by route, meaningful state, persona, language, build and viewport. Keep automated observations separate from actual agent review of text, visuals, keyboard behavior and journeys. Record evidence references, concise outcomes and remaining gaps. A screenshot alone proves collection only. An unavailable vision tool, an unread section or an interrupted agent leaves the relevant work incomplete. Resume without repeating side effects. Separate reproducible defects, suggestions and decisions that require an approved editorial or business rule.

### Evidence, monitoring and completion

Report the browser lifecycle and proof conclusion separately. Count clear, reviewed concerns, blocked, explicitly excluded and untouched checks per route, state, language and viewport. Passing one interaction cannot dismiss a concern on another path. Preserve linked before and after observations with the original proof. Record a reason for exclusions and omissions. Final outcomes are complete, limited, incomplete or awaiting follow-up.

Support short action batches that stop on failure, atomic review batches, rendered measurements, comparisons and concise agent updates. An explicitly configured Studio may monitor named sibling projects read-only without changing their active browser or delivery policy. Keep private screenshots and credentials in the owning project.

### Single-site acceptance exercise

Use fictional content and a hidden answer key. Give the agent the same brief on a faulty build and a clean control separately, with no comparison site, defect list or access to fixture source. Include at least one issue on a page with zero automatic flags. Measure unique verified defects found, misses, false positives on controls, duplicates, incomplete work, time and model usage. Compare automated checks alone, a browser-equipped agent alone and the same agent using Parlour. Preserve independent findings before revealing the key. Independently verify unexpected defects, including on controls, and distinguish them from unsupported claims, suggestions, questions, duplicates and classification mistakes. Version corrected fixtures separately.

| Visitor goal | Evidence required |
|---|---|
| Continue reading after enlarging the type | Identify the passage before the change and locate it afterward. A stable scroll offset alone proves nothing. |
| Inspect a picture on a landscape phone | Examine image and caption together, check the enlarged detail, reach the close control and verify focus returns. Include a valid long caption. |
| Follow a descriptive link | Compare the promised action with the destination and selected section even when the server returns success. |
| Read an article and its illustration | Catch a meaning-changing typo and a plausible but mismatched image. Preserve intentional quoted language. |
| Switch languages and navigate by keyboard | Check focus, menu visibility, translated labels and actual destination language. Distinguish a clearly labelled fallback. |

These are acceptance requirements. A static comparison or an excerpt review alone cannot satisfy them.

## Who drives the investigation

Install a workspace with instructions for Claude Code, Codex and other terminal agents. A Swarm worker can open that workspace like any other agent. No Swarm account, repository clone, Studio, desktop MCP client or separate model key is required to conduct a local proof. The active agent conducts the interview, plans, chooses observations, explores, reads, reasons, reproduces and reports. The CLI enforces scope and returns evidence. Rust owns the project, CLI, SQLite and monitor. Package the Playwright worker, locked dependencies, browser defaults and a launch diagnostic. Keep saved sign-ins separate. Desktop MCP and hosted adapters are secondary access paths.

### Interview-led scope and disciplines

Use two independent choices. History mode determines whether the agent can consult earlier results. Depth determines the proposed disciplines. The operator describes the goal and the interview translates that into an explicit plan. Quick targets a particular outcome. Standard proposes functional journeys, visual design and usability, editorial judgment, cross-page consistency, accessibility and performance. Deep adds defensive security review, privacy, data integrity, public metadata and repository review where appropriate. Default to Standard. Only ask for unresolved choices and explain exclusions. The interview establishes actual scope, including role, environment, devices, side effects, references, budgets, evidence policy and delivery. Approval never authorizes extra agents, provider charges or submission.

Pin the application build separately from gateway and repository revisions. A discipline contains concrete, countable units with observable goals. Review visitor tasks first. Then examine rendered screens as a designer and read the whole agreed copy as an editor. Compare patterns across screens, including error and recovery states. Preserve deliberate voice and house style. Collect local loading, responsiveness, stability and resource samples, separating unavailable measurements from zero. Check expected role behavior, handling of private data, consistency of stored information and indexing intent. Work within approved routines and fixtures. Neither telemetry nor a clean scan establishes quality.

Review implementation only with explicit read-only scope and only after the independent browser assessments. Record the revision and module boundaries. Distinguish browser observations from engineering hypotheses and consider correctness, test gaps, maintainability, data access, failure handling and resource use. Keep source material private. Repository presence alone grants no access. The CLI agent performs reasoning. Proof Parlour records evidence and validates progress without silently launching a model or editing the target.

Studio displays planned, reviewed, partial, blocked and remaining work, exclusions, positive conclusions and linked findings. Show local evidence references and timings by discipline. Count concerns as reviewed, preserve gaps and never add duplicated cross-discipline findings to the proof total. Require a reason and acknowledgment for limited completion. Preserve legacy reports without inventing review coverage. Consolidate findings into the existing destination-specific review, delivery and verification process.

Maintain reusable, editable proofing methods covering discovery, visitor goals, editorial and factual checks against approved references, images and captions, responsive layout, accessibility, functionality, language, consistency, migration, exploratory testing, verification and reporting. Let the agent investigate new questions and propose new scope. Allow a different session to resume from concise observations and outstanding assignments. Use the browser for actual viewing, including detail crops, viewport captures, control names and keyboard focus. Track reading position and check return paths and repeated actions. Separate the scripted and exploratory passes. A fresh agent should be able to pick up an assignment without receiving a previous agent's private reasoning.

Studio is primarily a readout. Show current goal, build, route, viewport, last action, pending reviews, blocked work, findings and handoff receipts. Percy describes observable activity and the next outstanding step. Do not require web approval for a CLI proof. Keep older comparison, scheduling and review capabilities available separately.

### Professional methods and evaluation

The interview selects relevant methods and records the approved reference editions. Keep the eleven disciplines independently loadable by the driving agent. Each method defines how to gather evidence, test plausible alternative explanations and judge impact, with a valid counterexample and links to the underlying guidance. Preserve the method identifier and content digest at scope approval. A planned method or returned guide alone earns no coverage. Keep organization-specific material outside the generic distribution. Report sample limitations, missing roles and changes of standard separately.

Use the functional, design, editorial, consistency, accessibility, performance, security, privacy, data integrity, search and code methods alongside the consolidation and deployed-fix verification procedures. Respect project policy over generic heuristics. Avoid conformance or legal claims from sample results. Code review is read-only and last. Specialist instructions do not authorize another model, a network request or an external handoff.

The Orchard House exercise complements the single-site acceptance exercise. Pair a synthetic build containing one known issue per discipline with a matched control. Hide build allocation and expectations from participants. Freeze browser findings before releasing the separate code sample. Evaluate each build independently with equal briefs, devices, budgets and evidence rules. Report misses, duplicate claims, unsupported claims including control flags, additional verified discoveries, severity agreement, recommendation quality, incomplete checks, elapsed time and available token usage. Compare repeat runs for consistency. Keep fixture tests separate from independent agent performance. Revalidate after material changes to methods or models.

## Verification after deployment

Track each receipt in Verification. Keep the receiving system's disposition separate from AI verification. A live report is ready to check only within approved scope. The agent must restore the original environment, identity and viewport, check the deployed build, repeat the steps, inspect fresh browser evidence and check nearby behavior. Record the attempted build, evidence fingerprint, observation, regression result and any blocker. Attach each selected receipt to the verification assignment and track its progress independently of investigation batches. Never finish with an unexplained gap. Preserve earlier outcomes when the application deployment or remote status changes. Track gateway builds separately. Correct evidence with an appended revision that preserves the original. Protect personal data before it reaches any transcript. A failed retest follows the original report with explicit authorization. Never claim a human pass or close a report as an agent. A future shared AI verification signal requires a dedicated non-closing integration and separate policy.

## Assignment and finding lifecycle

One approved proof has one explicit assignment across browser sessions and independent batches. Studio shows agent updates even between imports. Only an explicit final update closes the assignment. Preserve original evidence separately from editable review drafts. Share decisions, history, exact preview authorization, receipts and retests between the terminal and Studio. Default to preparing drafts for review. Local-only assignments block delivery. Require separate terminal approval for every external write. Never derive a submission target from imported evidence.

## Reporting authority

Every project sets Issue Reporting and Task Management separately: on or off, provider and display name. Local-only projects store results privately until explicit export. Provide a generic adapter contract for approved external issue systems, including a private adapter, GitHub Issues, Jira, Azure DevOps or an organization-owned REST integration. Only the selected provider of a kind can deliver a finding, after its own confirmation. No fallback submission or hidden webhook. Switched off means no contact at all, while receipts stay readable. Stable provider IDs, not display names, identify saved records. An upgrade without saved choices behaves as before. Keep external credentials in the adapter environment. A local finding, export or attempted send is never a receipt.

A managed deployment can require one reporting system for a domain. Never substitute another destination.

A finding contains the visitor goal, precise location, expected and observed behavior, reproduction steps, build, language, viewport, browser, persona, private evidence references, suggested severity, confidence and uncertainty. Keep attachments private unless specifically approved. Automatic submission requires an approved policy and a reproducible objective defect. Permit explicitly authorized questions without claiming a defect. On a follow-up, retrieve the original evidence, investigate within scope and answer on the original record. On a new build verify independently, identify persistent failures and send the result back to that record. Preserve history. Default to zero external sends.

Acceptance requires a synthetic receiver, duplicate and ambiguous delivery checks, unavailable-adapter behavior, follow-up and retest on one reference, and no direct downstream task. Live operation requires a verified private adapter and its approved account. Keep organization-specific evidence and human reports out of generic fixtures. Evaluate historical reports against the relevant builds, excluding test records and duplicate reports. Classify intentional and unresolved differences separately.

## Product experience

An operator can use a local CLI alone, connect an existing agent through MCP or deploy Studio for shared setup, scheduling, human review and monitoring. Studio can launch deterministic campaigns without an agent. Show collection, automated checks, human review, AI review and verification separately. Display waiting, blocked, excluded and stale work explicitly. Never count a visit as an approval.

Professor Percy Hootsworth is the Chief Proofreader and Gentleman Detective. See brand/CHARACTER.md. Favor warm ivory, readable plum ink and lilac highlights. Use a mascot for empty and completion states, keep review controls quiet. Include keyboard navigation, visible focus, reduced motion and light/dark modes.

## Shared contracts

- Organization owns users, roles, projects and runner permissions. Project groups applications, environments, repository mappings, personas, standards, reference sets and retention rules. Tenant identity comes from authenticated membership. Constrain storage keys, queue access, events, exports and database queries to that tenant. Test cross-organization denial on every interface.
- Version configurations in YAML and the database. Import validates and previews changes. Export excludes secrets and sessions. Sync with an expected revision and three-way diff. Conflicts require explicit resolution. Snapshot resolved standards from organization through project, application, route group and campaign.
- Campaign defines allowed origins, paths, content classes, environments, permitted actions, concurrency, time, evidence retention and submission limits. A run pins build IDs per application. Inventory rows include normalized route, language, persona, viewport, template, content hash and time. Preserve meaningful query variations while stripping sensitive values.
- Jobs carry stage, input references, priority, lease, expiry, attempt count and completion record. Claim atomically. Renew, release or expire abandoned claims. Reject stale writes. Resume from saved evidence, reviewed items and outstanding tasks. Database-backed queue with SQLite for local use and PostgreSQL for concurrent team operation. Test both migration paths, backup, restore and portable campaign exports.
- Use local files, S3-compatible or Azure Blob storage. Redact sensitive fields before persistence. Scope access, log changes, support expiry and deletion. Runners pair outbound over HTTPS with restricted project and environment permissions. Keep credentials in local secret providers, including 1Password. Only issue browser sessions for designated test accounts.

## Execution authority

A work request does not authorize model expenditure. Default to a connected agent that pulls work. Native CLI launching and direct providers such as OpenAI, Anthropic and Bedrock require separate explicit grants naming the provider, account reference, project, scope, allowed execution triggers, duration and applicable budget. Display the effective route before activation. No automatic fallback. Credential discovery never grants authority. If an authorization expires or a required hard limit cannot be enforced, queue work and explain the block. External clients control their own billing. Never handle their subscription credentials.

Expose CLI, local stdio MCP, authenticated remote MCP and REST over shared services. Support check-in, brief, claim, heartbeat, checkpoint, evidence retrieval, findings, completion and retest. Sign content-free wake notifications for generic webhooks, Switchboard and Swarm. Deduplicate delivery, retry with backoff and require an authorized pull. No hidden inference in notifications, search, screenshot classification or summaries.

## Human and agent workflows

1. Discover approved sites through routes, sitemaps and links. Compare legacy and replacement publications for lost text, links, images and formatting. Group shared templates, preserve exceptions and invalidate impacted work after build changes. Read authorized GitHub changes after independent visitor review.
2. Capture rendered pages with Playwright on emulated phones, tablets and desktop across engines. Compare designs and approved baselines, review focus, accessibility, layout, metadata, links, media and normal error states. Represent cross-app journeys as versioned steps with assertions, personas and side-effect classifications.
3. Prioritize exploratory testing. Agree once on the environment, roles, workflows, evidence and outbound boundaries. Let the CLI agent drive Playwright throughout that scope, including approved state changes on isolated synthetic fixtures. Default production to read-only and simulate external integrations unless explicitly included. Distinguish untested, partial, blocked, verified and independently verified checks. Link independent evidence to the same authenticated observation and build. Never clear a concern or authentication failure by substitution. A click or form submission with uncertain effects stops for review. Require verified isolation for mutations. Never make real financial transactions. Record discoveries as reusable scenarios after review.
4. Support authorized functional API tests using documented contracts, test fixtures and expected outcomes. Validate schemas, status, response consistency and timing. Use isolated fixtures for mutations. No arbitrary endpoint probing.
5. Normalize HTML, PDFs, Word, Markdown, email templates and localization resources into segments with source locations. Preserve deliberate author style in published literature. Flag objective grammar, spelling, formatting or transcription defects only. Allow fuller interface editing. Separate suggestions from verified errors. Reference checks require approved sources.
6. Support signed-in staff, expiring guest invitations, explicitly enabled anonymous feedback and agent reviewers. Extension flow uses click-to-activate access, project pairing, preview and optional redacted screenshots with explicit confirmation. Send to a scoped endpoint and return a receipt. Provide embedded toolbar for audiences unable to install an extension. Never double-submit via both channels.
7. Cluster issues by evidence and scope, reconcile against existing reports, allow comments and assignment, and record severity, confidence, owner, external reference and verification history. Automatically submit only reproducible objective findings under policy. Hold subjective changes. Store accepted exceptions by scope and expiry. Rejections can propose new rules but human approval is mandatory.
8. Preserve destination policies across upgrades. Confirm receipts against the original provider.

## Delivery acceptance

| Increment | Demonstration required |
|---|---|
| Agent-led proof | Run the single-site exercise through the installed CLI with Studio closed. Reopen Studio, resume work and verify that missing reviews stay visible. |
| Reporting | Exercise the single-destination reporting contract, reconciliation, questions and retests. |
| Local preview | Capture a public excerpt, validate import, claim through MCP, finish locally and see the monitor update. Test extension in an actual browser. |
| Browser engine | Seeded multi-app site includes duplicate footer, dropped paragraph, mobile overflow, broken destination and a form that must never submit. Show coverage and failures on two builds. |
| Collaboration | Two reviewers cannot claim one item. A disconnected worker loses its lease. Stale results fail. A second organization cannot read evidence. Verify SQLite and PostgreSQL. |
| Integrations | No inference with ambient keys. Revoked grants stop new calls. Repeated events and reports produce one destination item. Simulate provider failure with no fallback. |
| Editorial and API | Assert fixture locations and expected defects across every input type, plus valid and invalid contract responses. Demonstrate rule approval and regression. |
| Distribution | Document local Node, Docker Compose and Linux Azure App Service with external PostgreSQL, Blob and separate runners. Demonstrate recovery from recycle. |
| Release | Run proofing checks on Studio itself, compare against seeded ground truth, track false positives, misses and duplicate rate. Verify keyboard operation and privacy. Review license, naming and provenance before publishing. |

CI/CD deployment gates and physical device pairing remain deferred. See GUIDE.md for current implementation and verification.

### Shared Swarm filing

Use one reviewed batch workflow and receipt ledger across CLI and Studio. Allow explicitly configured operators to select local findings after a proof without altering original evidence. Preview exact text, disclose duplicate checks and require confirmation. Create unassigned Swarm drafts only. Keep stable request IDs for retries, show ticket links and distinguish task closure from partial and whole deployments. Surface whole deployments for independent retesting. Keep Issue Reporting destinations separate.

## Follow-up review and controlled delivery

A closed proof can have same-build follow-ups. Count each original discipline and unit once using the latest assessment, and show extra checks separately. Consolidate revised drafts while preserving raw observations, dismissal history and receipt identity. Ask about eventual destination separately from local review. A configured operator can explicitly move eligible completed local imports to Issue Reporting. Require exact previews, privacy review and separate send confirmation. Hold likely duplicates and preserve uncertain delivery states. Keep real identities out of tool output. Isolate disposable captures by assignment, verify approved disposal and disclose remaining files.

## Large report queues

Separate Pending, Ready and Submitted. Preserve originals and show current drafts, operator decisions, receipt progress and specific blockers. Keep proof-level instructions in the local workspace. Include instructions in outgoing reports only after review. The CLI agent may shorten an over-limit draft on request. Preserve its prior text and require fresh human approval. Never auto-submit, silently truncate or infer successful delivery from a local decision.


## Application directory and proof ownership

An optional workspace groups application projects. Every project has a durable ID, editable label, aliases, repository identifiers, host and path mappings, environments, authentication profile name, preferred destination and standing instructions. Moving or renaming a project preserves all evidence, original assignment identifiers, delivery keys and verification receipts. Archives are reversible visibility changes. Keep active work visible.

Resolve the mode before discovery. Resolve the project before selecting proof storage. Fresh uses isolated storage linked beneath the application without revealing past findings. Opportunity uses current goals and authorized history. Regression reopens the source owning the original receipt. Ask about missing and conflicting mappings. Favor the longest matching path segment on shared domains. Registration never authorizes monitoring, authentication, external submission or changes to an integration.

## Publication campaigns

The CLI agent owns sampling, judgment and review across the eleven disciplines. A project can carry editorial, reference, design, coverage and handoff standards. One approved site and build per campaign, with a durable inventory, sampled and omitted paths, expiring claims, pause and resume, evidence-linked decisions and cross-page signoff. Blocked and omitted pages never count as clear. Studio shows progress by assignment and supports reviewed grouping of drafts. External reporting requires an explicitly configured destination and separate approval. A fresh first use may use an empty, provisioned project after a blind readiness check. A rerun needs new storage. Compare with human reviews only after independent results are frozen and build and scope match.

## Starting a proof

One Proof Parlour CLI worker serves multiple applications. The operator names a site in the Proof Parlour repository. The interview resolves the application and environment, confirms storage and monitoring, and obtains permission for any source review. Changing applications does not require a new worker. Package-only installations can start in a managed workspace.

## Recovery and evidence

Studio offers a CLI handoff for unresolved checks. The worker retries within authorized limits, retains prior findings and records concrete reasons for residual gaps. One linked follow-up on the original build reuses the approved sample. Separate full reading from scanning, image inspection from capture, and page decisions from finding totals. A clean page can have evidence without a defect. Browser readiness includes an HTTPS navigation check.

## Studio review and publication reporting

Dashboard groups proof history by original proof. Proofs shows live work. Review combines related passes with explicit pass counts and separate local decisions, approvals and confirmed receipts. Follow-up tracks fixes. Preserve earlier links, reporting history and project boundaries. Clearly distinguish the preferred destination, configured access and the destination of the current proof. A preference never authorizes delivery. Keep code-only evidence recoverable locally with a worker follow-up action.

The CLI worker checks Issue Reporting length before handoff and rewrites oversized unapproved drafts with the original instructions intact. Measure the exact outgoing text including attribution against the tool's limit, 500 characters unless the organization settings raise it. Shorten only what exceeds the limit. Retain earlier wording. When a faithful rewrite is impossible, explain why it remains held. Never automatically approve or send.

Estimate browser work separately from HTTP reachability checks. Record inspected views, articles read and cumulative loads as milestones. Warn at 85 percent or when remaining work exceeds capacity. Only the operator can extend scope. Asset discovery grants no network permission. A reachable link or a screenshot alone earns no review credit.

## Review decisions and delivery controls

The review queue is a local record of decisions. A reviewer can dismiss an individual unsent finding from its detail pane without selecting it for submission. Dismissed findings retain their evidence and history. Restoring a dismissed draft returns it for review without reviving earlier approval. Code-only findings support a separate Keep locally decision, a developer handoff copied to the clipboard and a worker request for reproduction. Preserve the earlier local decisions of existing installations. Show the counts and reversible actions directly in Review. An attempt with unknown delivery must be reconciled before a new disposition is allowed.

Issue Reporting confirmation shows the destination site, selected pass, count and exact titles. Swarm confirmation names the repository and explains that the operator is creating development drafts. An operator can stop a Issue Reporting batch after its in-flight request. Keep confirmed receipts, separate any uncertain attempts and leave untouched previews ready. Resuming requires a new selection and confirmation. Switching queues clears any old filter that could hide the selected work.

Show active publication allowances alongside page coverage. Report browser loads and link checks independently, preserve both across milestones, and distinguish a forecast from an actual count. Maintain cumulative counts within each assignment. Carry approved totals and prior usage into a continuation unless new allowances were agreed. Warn at 85 percent of either allowance or when estimated browser work exceeds remaining capacity. Reject decreasing counts, over-limit updates and unconfirmed increases. The CLI worker must pause affected work before exceeding scope. Independent browser tools are responsible for reporting their usage.

## Review at publication scale

One review follows the original assignment and explicitly linked continuations of the same build. Preserve the source assignment for every draft and receipt. Show the combined total, counts per pass and the selected scope. Separate recorded findings from the number eligible to file. A selected evidence batch must not narrow the delivery queue silently. Changes of project preference never transfer existing submissions. Keep a project with a conflicting destination visibly flagged.

Issue Reporting opens directly on prepared previews when available. Show the destination, the current page and a primary next action before coverage, categorization or verification tools. Keep drafts, held reports and submitted receipts accessible independently. Reviewing a batch shows its exact previews. A separate destination and count confirmation starts delivery. Show a focused outcome with receipts, holds and unsent or uncertain items before continuing. Never infer success from selecting or preparing a batch.

Issue Reporting defaults to a scannable batch list. Keep search, filters, grouping and batch size visible. Review the eligible page by default or check individual rows and groups to narrow it. Grouping never merges reports. Open the editor on demand. Keep the batch together through local preparation, preview and explicit confirmation. Load at most four evidence batches at once. Swarm has searchable queues for pending, held, submitted and dismissed work. Use bounded pages, show selected counts and require a separate preview for every group of at most 100 distinct Swarm drafts. Clear approval when a draft or selection changes. Preserve the recorded source text and retain local draft decisions across reloads. Prior attempts, including uncertain outcomes, stay locked to their original request. Reuse receipts for duplicates. Search and page large original evidence sets separately from delivery.

Saving a destination opens a per-source setup check. Name the configured site or board. When local setup is missing, provide a scoped authorization request and a way to repeat the check without entering credentials in Studio. The operator controls grants. Never infer remote authorization from a preference or local configuration. A failed monitor poll retains loaded review state and retries. Separate process connectivity, the last observed browser activity and the last reviewed check. No idle timer constitutes proof activity.

## Verification handoff and managed reporting

Verify deployed fixes prepares a request for the Proof Parlour CLI worker from filed receipts in Review or the filtered Issue Reporting Follow-up queue. Preparing the request starts no browser, sends no message and changes no ticket. The worker checks the deployment, previews scope and preserves per-receipt evidence. A deployed build alone cannot pass a retest.

The operator can bind Issue Reporting to a stable application ID. Only explicitly monitored linked proofs inherit that route. Each app has its own binding. The operator reviews drafts before delivery. Missing routes, wrong paths and unknown receipts must stay visible and must never fall back to another application.

### Browser evidence and privacy

Start browser checks in managed sessions linked to the proof. Doctor tests rendering, local HTTPS and H.264 decoding independently. Reconciliation lists engines observed during managed actions separately from imported batches. Protected sessions outside approved disposable fixtures withhold page text, control labels and images. Independent tools must minimize output before it reaches the terminal. See [Managed sessions and private output](GUIDE.md#managed-sessions-and-private-output).

## Publication depth and reporting

A completed assessment accounts for agreed review units. Managed browser gaps, scans, full reads and viewport inspections remain independently visible. A linked continuation may revisit scans and add a language and template balanced sample on the same build. Preview the additional work, reserve and cumulative costs before approval. Preserve history, draft decisions and original evidence. Show genuine browser activity separately from milestones and assessment counts.

Public managed sessions may opt into bounded Next.js resources and named same-origin reads. Unsupported rendering requires independent confirmation. Studio groups Issue Reporting drafts into defects, comparisons, human review and engineering work. Similarity is advisory and uses local evidence. Bulk draft selection targets clear defects. Provide contextual titles, local developer handoff and traceable browser corroboration. Approval and external delivery remain separate.

## Large publication review

Report reviewed languages from recorded pages. Distinguish documented passage ranges from worker attestations. Contiguous ranges with distinct references establish declared coverage, but cannot certify comprehension. A refused link cannot pass. Retain an audit trail for downgrades before finalization and surface uncertain historical navigation separately.

Keep technical defects, editorial corrections, translation, comparisons, other human review and engineering visible across linked proofs. Group by language, publication path and chapter. Compare timing differences across editions. Keep original evidence when combining. Show related browser reports alongside engineering notes without exposing source details to Issue Reporting. An engineering note does not count as a held submission.

The list exposes page and row selection for local decisions, handoffs, duplicate comparisons, restoration and receipt summaries. Selection never authorizes delivery. Preview verification and final submission share one screen. Studio limits each send to 100 previews, defaults to 50 rows per page and requires explicit confirmation. Translation findings follow the same submission flow as other reports. Preserve the page language and evidence. Ticket owners decide whether a language specialist is needed. Proof Parlour never certifies language review. Recheck privacy on the exact preview. Preserve receipt-based progress, stop after current and protection against uncertain retries. Public prose containing a word ending in bearer must not be treated as an authorization header.

Private production reviews require explicit prerequisites per unit. Keep deferred work visible without inflating runnable coverage. Restrict independent private browser reads to approved role paths and aggregate observations. Make mismatched reporting destinations visible in Review. Connecting a proof never approves or sends a report.
