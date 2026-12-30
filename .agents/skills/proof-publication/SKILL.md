---
name: proof-publication
description: Plan and run a sampled publication proof with independent reader, editorial, media and cross-page reviews.
---

# Publication proof

### Evidence and high-volume review

For deep publications set profile.requirePassages to "yes" during planning and starting. Linked expansions require this automatically. Use the actual word count of the same normalized text throughout. For full reads, including every inventory page over 2,500 words, supply review.passages with digest (SHA-256 of normalized article text in lowercase hex), words and ranges. Each range is [firstWord,lastWord,"safe unique evidence reference"], inclusive and one-based. Start at 1, cover through words without gaps or overlaps, at most 2,500 words per range. Read each passage and keep its real record locally. Never generate references from the count alone. If unavailable, record a scan where permitted or a blocker. Full reads without passage records are attestations. Report language counts from publication-status languages and report uncertainties separately. Do not count interface languages as reviewed content.

A link activation needs a confirmed destination. When an open investigation incorrectly records a clear result, use ./parlour explore ID review SEQ STAGE partial "Reason for the correction" or use blocked in place of partial. Check status for corrections. Finalized investigations retain history. Flag legacy same-route links for independent retest. A fresh successful run must not conceal the earlier refusal.

In Studio Review, start with Defects, then Compare. Check repeated symptoms across sites within scope, languages and parts of a series, including timing differences in player displays. Keep each distinct remedy separate. For Editorial, filter language, publication path and chapter before selecting drafts. A named chapter is inferred from a title. Verify source quotations and arithmetic. File translation findings with the page language, source and observed wording. Flag uncertain meaning as a question. Ticket owners decide whether a language review is needed. Do not require or claim fluent review at submission. Separate suggestions and open questions. Review claims about personal data in context and never include credentials. Preserve approved prototypes. Use Engineering for a local handoff with linked reproductions. Code notes are never public reports. Distinguish candidate matches on other paths from confirmed same-route reproductions.

Review batches of 10, 25, 50 or 100. Inspect exact previews, confirm privacy and check the destination and count. Selection and local preview preparation do not grant permission to send. Stop after the current report if needed. Count only receipts as filed. Review holds before retrying. Do not deliver, copy out or submit anything without explicit permission.

### Expand a reviewed publication

Continue from the Proof Parlour repo using the selected project's ./parlour. Do not reset history or treat all assessed checks as full page coverage. On a request for deeper coverage of a signed-off sample, use the named original assignment, deployed build and approved prefix. Stop on a changed build. Use the existing active continuation if one exists. Keep original evidence, drafts, reporting choice and restrictions. Check time remaining and ask if the approved window needs renewal.

Send JSON on stdin to ./parlour explore reporting. Example for a root site (replace all sample values with approved values).

    {"action":"resume-plan","assignment":"ORIGINAL_UUID","build":"FULL_BUILD","prefix":"/","expand":{"rereadScans":true,"newPages":100,"reserve":150,"inventory":[{"path":"/example","language":"en","template":"article"}]}}

Reuse approved inventory. If only a sample was stored, recover the scoped list locally or rediscover within authorization and count requests. Keep paths public and relative to the origin, including the application prefix. Exclude private data and tokens. Use up to 10,000 representative paths per preview. Save the sanitized discovery list privately in future passes. Do not substitute an empty inventory when additional pages were requested and none are stored. Review returned scans and extra paths in that order for numbered units, remaining budget, worker count and unchanged destination. After approval reuse the exact packet with action resume, confirmed true and approval set to the returned hash. Use only the returned assignment for new results. Resume carries the cumulative load and link counters. Share one budget ledger across workers. Estimates assume two loads per page, reserve for other work and stop before either cap. Record full reading plus desktop and phone inspection, or an explicit blocker. Keep assessed units, managed evidence and page counts separate. Report progress after concrete batches and at least once a minute during long work, with cumulative budget and actual counts. Use progress notes during reading and code review. Never invent activity.

For a signed-out interactive HTTPS visitor on a Next.js site opt into publicStatic with /_next/static/ in staticPrefixes. List approved image paths in assets, pages in paths and exact read-only same-origin JSON paths in publicData. Record blocked or incomplete rendering. Independently confirm any visual defect. For repository findings, keep engineering notes local. Only link a newly observed browser finding via corroborates containing the original investigation id and finding key on a Playwright import item with matching route, origin, build and explicit language. Never convert code evidence into a browser observation. Compare similar reports across languages and earlier passes. Separate wording, translation, style and quotation questions for human review. Give each draft a specific title. Save locally and never deliver without separate approval.

Use proof-interview first. This is a companion to the selected disciplines. Resolve the application and environment, then read its standing instructions and standards. Ask only for missing decisions that change scope. Distinguish editorial rules from preferences. Ask which languages, editions, date range, media and downloads matter, which prototypes are authoritative, and whether the operator wants a comparison or a single build. Agree a discovery budget before fetching any indexes. Keep discovery within authorized read-only public paths. No credentials, reader data or query tokens in inventory.

## Inventory and agreement

Send one JSON object per call on stdin to ./parlour explore reporting. Work from an approved sitemap, links, archive and public search results. Parse saved markup with {"action":"publication-discover","origin":"https://example.org","source":"<html>...</html>","basePath":"/issue/story"}. Omit basePath for an index. Collect page objects, deduplicate by path and review inferred sections, language and templates. Add explicit paths for unlinked material. Treat missing inbound links as leads only. Inventory changes can reflect dynamic markup. In fresh mode never use previous.

Preview {"action":"publication-plan","site":{"origin":"https://example.org","build":"release-1"},"prefix":"/issue","pages":[{"path":"/issue/story","template":"story","language":"en"}],"budget":1,"include":["/issue/story"],"profile":{"edition":"English"}}. Agree the reading and image review depth. Set profile.fullArticles and profile.bothViews to the string yes for mandatory full article reading and visual inspection at both sizes, respectively. Include the imported target slug as profile.target for imported evidence. Show the operator sample, omissions, groups, estimated time and request limits across all workers. Budget is pages, not network requests. Pin the approved plan by resending the identical fields with action publication-start, assignment (active proof UUID) and approval (preview digest). Keep one assignment for all batches. Respect the interview's separate quality plan and checks.

## Reader and publication passes

- Structure and archive. Follow a cover through contents, article, related story, next issue and back. Check ordering, paging, dates, missing anchors and history restoration.
- Editorial. Read complete representative stories. Compare headline promises with body, deck, byline, captions, dates, punctuation, names and terminology. Cite short before/after excerpts and the applicable house rule. Keep opinions separate.
- References. Verify numbered citations, quotations, verse ranges and footnotes against the approved edition. Record uncertainty if the edition is unavailable. Never infer doctrine or silently modernize quotations.
- Art direction. Inspect actual rendered images at both breakpoints. Compare crop, legibility, subject, caption, alternative text and reading order against approved prototypes. Preserve prototype intent in worker instructions.
- Reading comfort. Read long passages at enlarged text and narrow widths. Assess line length, contrast, sticky elements, drop caps, pull quotes, tables, interruptions and return position.
- Media. Exercise play, pause, keyboard, seeking, captions, transcript and player recovery within permission. Check captions against the spoken sample. Record duration actually reviewed. Mark unavailable playback explicitly.
- Search and navigation. Try exact title, partial title, punctuation, missing result and return to a filtered list. Verify result relevance, snippets, pagination and query persistence.
- International editions. Compare paired routes, language switching, fallback, accented names, dates, wrapping and locale metadata. Include uncertain meaning in the ticket for the assignee to assess.
- Migration. Compare approved old/new pairs for missing paragraphs, emphasis, image placement, references, redirects, PDF links and preserved bookmarks. Never infer parity from similar titles.
- Metadata. Compare visible titles, canonical links, share cards, structured dates, authors and indexing intent. Check staging policy separately. Use https://www.w3.org/WAI/WCAG22/quickref/ for accessibility checks.

## Execution and reconciliation

For each call below include assignment. Claim with publication-claim, worker, current build and size (default 5). Maintain one global request budget and rate limit, default to one worker. Use the returned profile. Attach normal investigations to this assignment. Recheck deployed build each batch. Send publication-heartbeat with lease and build before 15 minutes, or publication-release to return unused work. Use publication-control with state paused or active and original build. On drift stop and re-scope. Never mix revisions.

During each batch, include a cumulative milestone in the progress note in this exact format, replacing the example numbers with actual counts for this assignment only. Coverage [articles=4, desktop=8, phone=3]. Count distinct articles read in full and distinct sampled pages visually inspected per viewport. Never count screenshots alone. Repeat the complete totals with each update. Record page reviews as soon as each page is ready and assess finished scope units after each batch so Studio can show verified progress before the final reconciliation.

Record every selected page, including clean pages, while its lease is active. Example input to explore reporting

    {"action":"publication-record","assignment":"UUID","lease":"UUID","build":"release-1","path":"/issue/story","outcome":"clear","note":"Read copy and checked two layouts","review":{"source":"browser","language":"en","reference":"reader batch 3 page 2","reading":"full","desktop":"inspected","phone":"inspected"}}

Use concern for a verified concern or blocked with the precise limitation. Source is browser or saved-evidence. Use redacted evidence references. Supply evidence (investigation UUID) and seq for a matching observation when available. Use explicit language on new explore import items. Earlier linked observations require a current review and matching target, route, language and build. An approved prefix can map application-relative paths. Never fabricate a finding for a clean page. Record reading as full, scan or none. Each viewport is inspected, captured or none. Capturing pixels or scanning text alone cannot complete a review. Never infer these judgments from a file count. If required depth is unmet, finish that work or record blocked and return via publication-retry with path. Compare observations using optional observations such as [{"topic":"English issue date","value":"June"}]. Use publication-status with filter pending and offset in steps of 50 after interruption. Inspect publication-consistency leads against screenshots, resolve variations and record publication-signoff with note before reconciliation. Report sampled-out pages separately. Review code only after independent browser findings are frozen and only at the approved revision.

Group shared template defects by verified cause, retain affected routes and separate exceptions. Compare human findings only after freezing the independent result, on the same revision and scope. Match by behavior, have a reviewer adjudicate uncertain pairs, report missed issues, novel confirmed issues and false positives separately. Keep drafts local until explicitly approved.

For local calibration after closure use publication-score with assignment, site, sameSample true, human (unique in-scope reference IDs) and reviews (finding key, verdict match with reference, novel, false-positive or uncertain). Supply only adjudicated mappings. Unjudged and uncertain results make metrics provisional. Do not infer misses on different samples.

## Publication progress and capacity

Use publication-discover assetOrigins as a list for review only. Discovery does not authorize new hosts. Include loadEstimate in the interview, then add journey steps, retries, browser repeats and rechecks. Agree separate browser loads and HTTP link allowances. A null page limit requires explicit uncapped approval. Report cumulative counts and current work after each batch and at least once a minute during independent work. Use ./parlour explore reporting with action progress, assignment and note. Supply coverage such as {"articles":4,"desktop":6,"phone":2} only for actual reading and visual inspection, plus budget such as {"loads":18,"limit":100,"links":6,"estimate":90}. Estimate means remaining browser loads. Keep counts across retries. Ask before any extension and record decision extend inside budget only after approval. Pause at the limit. Report unverified paths and remaining work separately.

For approved public same-site link checks, use ./parlour explore link-preview with JSON stdin containing site (origin and build), prefix, unique paths from the approved inventory, remaining HTTP allowance and delayMs. Confirm that the exact preview fits the approved scope. Only then repeat with link-check adding approval equal to the returned digest. Count each attempted HEAD against that allowance even on failure. Stop on access errors, rate limits or outages. Do not follow redirects, infer defects from unsupported HEAD, or give browser or editorial credit for reachability.

### Independent allowances and handoff

When link checks are approved, include linkLimit alongside links in the progress budget, for example {"loads":18,"limit":100,"links":6,"linkLimit":30,"estimate":90}. Preserve cumulative counts from the current proof when resuming, unless the operator approves a separate budget. Subtract attempted checks before the next link-preview. Report a forecast only when you can estimate the remaining journeys. Check the remaining allowance before each batch. Pause only the affected work when its allowance is exhausted and name the additional work needed. Never treat an absent allowance as permission.

Direct the operator to Review for outstanding decisions. Code evidence can be kept locally, copied for developer review, dismissed or restored. No external handoff is implicit. A stopped Issue Reporting submission needs renewed selection and confirmation. Never resume it automatically.

### Keep independent browser activity visible

Use a dedicated Playwright context for each assignment. In the installed workspace get the JSON result of ./parlour explore reporting with {"action":"capture-space","assignment":"UUID"} on stdin before launching independent browser work. In the local Playwright script assign that result to space and attach once before the first navigation.

```js
const { monitorBrowser } = await import(space.activityModule)
const activity = monitorBrowser(context, space.dir)
```

The helper observes successful document navigation. After a real interaction or visual inspection call activity.record('interaction') or activity.record('inspection'). Close with activity.close() in finally. Do not pass content, URLs, selectors, paths or names as event labels. Use only the installed module returned by the trusted local CLI. If the helper is unavailable, report the gap and continue with manual milestones. Continue writing progress after each batch and while reviewing offline. Activity alone never earns review credit. Never manufacture evidence or send idle heartbeats.
