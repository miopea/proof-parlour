# Distribution and recovery

## Local Node

Local snapshots default to private/evidence. Set PROOF_EVIDENCE_DIR to a dedicated private directory to keep them alongside a durable database. Docker uses /data/evidence on the campaign volume. Back up this directory separately from the campaign archive. After restoring the campaign, run `node proofparlour.ts files verify KEY ORIGINAL_SHA256` with the original save receipt and the same project. This checks a local file without requesting remote storage or displaying evidence. The distribution drill saves evidence before backup and verifies it against the restored database in another process or container.

To check recoverability without changing a snapshot, use `node proofparlour.ts files preview KEY verify URL ORIGINAL_SHA256`. Review the unsigned single-object URL and original receipt digest. Supply a short-lived GET URL through PROOF_OBJECT_URL and run `node proofparlour.ts files transfer KEY verify URL APPROVAL ORIGINAL_SHA256`. Use the same project and optional --team flag throughout. This logs a check, reads one remote object and compares the redacted evidence with the saved campaign, even if a local copy exists. It cannot replace or create the local snapshot. A restore needs its own approval.

To recover a missing evidence snapshot after restoring its campaign, use the original key and SHA-256 from the save receipt. Run `files preview KEY restore URL ORIGINAL_SHA256` and check the unsigned single-object URL and digest. Supply a short-lived GET URL via PROOF_OBJECT_URL and run `files transfer KEY restore URL APPROVAL ORIGINAL_SHA256`. Prefix both commands with `node proofparlour.ts` and the same optional `--team` flag. Restore checks project, run, size, schema, expiry and original bytes. It cannot overwrite a local file. Keep the original receipt separately from the object.

Use `node proofparlour.ts verify-archive FILE` for an isolated rehearsal before restoring to an empty project. Protect the archive like a database backup. The optional final argument to `restore FILE SHA256` binds the operation to the bytes you checked. The disposable PostgreSQL test round-trips three runs through SQLite and back, including two settings revisions, a checkpoint, stale work, review events and receipt reuse. Leases are excluded and the checkpoint can be claimed again.

Run `npm run typecheck` and `npm test` for the local suite. Run `npm run test:postgres` separately on a workstation with disposable PostgreSQL tooling. Run browser checks on a machine with the Playwright browsers installed. Use `npm run test:browser` for Chromium, Firefox and WebKit and `npm run score` to compare the synthetic findings against the nine expected groups. A perfect fixture score measures only those seeded cases.

Use Node 24.12+ or 26. Run `npm ci` and `npx playwright install chromium --no-shell`. Set PROOF_DB to an absolute SQLite path in a private directory. Use `node work.ts run` to save the synthetic comparison. Restart the CLI and use `node work.ts history` and `node work.ts read RUN` to inspect it. Run `node proof.ts studio` only on a trusted local workstation. See README for the separate excerpt workflow.

## Source preview

The public candidate is a source export. Build in a clean directory and use the locked dependency versions. See THIRD-PARTY.md for the dependency inventory. Review licenses for runtime dependencies, browser engines, artwork and fonts before distributing binaries. Build with path remapping and inspect the resulting files. Keep private deployment profiles in a separate checkout. Never attach a managed build to a public release.

## Docker Compose preview

Run `node distribution-check.mjs` on a browser host to exercise a fresh database, nine seeded findings, exclusive claim, completion, backup, restore and receipt reuse. This passed on a Linux machine with only the runner source files selected by .dockerignore and installed dependencies.

On a Linux Docker host run `node distribution-check.mjs --compose`, or manually dispatch **Validate offline distribution** on main. It uses its own temporary project, checks the volume, network, unprivileged user and installed browser executables, then verifies review and receipt recovery in separate containers with a synthetic record. It removes its own volume on exit. The check never starts a browser or connects to production. Browser execution is verified separately. A previous Compose check passed on Linux. It recovered one synthetic review with zero duplicate receipts. The seeded Node benchmark found all nine groups with no misses, false positives or duplicates.

The default entry point runs the campaign CLI. No Studio port is exposed. The build downloads packages, Chromium, Firefox and WebKit. The running container has no network and uses a named SQLite volume.

```sh
docker compose build runner
docker compose run --rm runner run
docker compose run --rm runner history
docker compose run --rm runner read RUN
docker compose run --rm runner backup /data/recovery.json
```

Each invocation creates a new process. Compare the run ID across invocations, then check that a completed item remains reviewed. Use a unique filename for each backup. A backup in the same volume does not protect against loss of the volume. Copy it to private durable storage before removing the volume. The examples use bundled synthetic fixtures. The optional publication CLI requires a separately approved manifest. Do not mount credentials, repository roots or user browser profiles.

## Hosted Studio on Linux Azure App Service

The Proof Parlour uses proofparlour for the web app, database, schema, project and runner directory. The restricted database role is proofparlour_app. Studio runs as a separate Node 24 web app on the existing Linux App Service plan. Start with `node hosted.ts`. The local CLI monitor `node proof.ts studio` stays on loopback. Never expose it to the internet. A Git remote, custom container and an inbound SSH tunnel are unnecessary.

The hosted deployment is for one organization. Enable App Service Authentication with a single-tenant Microsoft issuer, require HTTPS and sign-in, and exclude only /worker and /api/ready. Studio relies on identity headers from App Service and must never be exposed directly. Set PROOF_ORG to the tenant ID and PROOF_ORIGIN to the HTTPS origin without a trailing slash. PROOF_OPERATORS and PROOF_REVIEWERS are comma-separated Entra object IDs. Operators may launch comparisons. Both roles can read and review findings. The local inbox never syncs to Azure. For the optional staff inbox, apply passageMigration from passages.ts and grant SELECT, INSERT, UPDATE and DELETE on staff_passages to the application role. Set PROOF_STAFF_INBOX_DAYS only after approving the retention window. Verify interactive sign-in after authentication changes. Renew the registration credential before its one-year expiry.

Use a dedicated PostgreSQL database and schema. Run migrate from database.ts under the schema owner. Set the application role's search path to the project schema. The runtime needs schema usage, sequence usage, SELECT on campaign_settings, and read/write access to requests, jobs, runs and wakes. Keep the database administration login out of the app and runner. Store the restricted PROOF_DATABASE_URL only in protected settings with sslmode=verify-full. Reports and review notes stay in PostgreSQL. No image or document uploads are enabled.

The Verify source and distribution workflow checks the optional hosted package without deploying. Main also tests the native installation. No Azure sign-in or deployment runs on push.

### Additional projects under one trusted identity provider

The default configuration serves one organization and one project. Keep App Service Authentication restricted to the configured Microsoft directory. An administrator can supply PROOF_ADDITIONAL_PROJECTS as a JSON array of extra membership mappings. Each object has org, project, operators, reviewers and runnerHash. Optional fields are agents, inboxDays and publicationHash. Use independent runner credentials and unique principal IDs across mappings. Startup rejects ambiguous assignments. Tenant and project scope are selected from authenticated membership or a verified runner token. Request fields and headers cannot select an organization. All projects use the same database connection and identity provider. No extra mapping has been provisioned on Azure.

### Optional hosted evidence

Studio storage stays off when PROOF_BLOB_ACCOUNT is unset. To enable it, an Azure administrator must authorize a system-assigned App Service identity, give it Blob data access only on the dedicated private evidence container, and configure deletion for block blobs under the evidence/proofparlour/ prefix after seven days. Use a dedicated account without shared keys or anonymous access. Keep longer-lived CLI archives in a different container. Set PROOF_BLOB_ACCOUNT to the approved account name only. The implementation uses the App Service identity endpoint and Azure public cloud Blob host, with no caller-supplied URL or key. This feature applies to the primary project only.

The app limits access to seven days from the campaign start. Storage lifecycle processing is separate and may run later, measured from upload. Check soft-delete settings independently. Application logs record operation, result, hashed scope and run ID. Operator deletion verifies bytes and requires the matching Azure ETag. Clearing the setting disables the panel. Remove the dedicated role when decommissioning.

### Optional hosted public comparison

Leave PROOF_PUBLICATION_SHA256 unset to keep public comparisons in preview mode. For a single approved comparison, preview the YAML in Studio, inspect the destinations independently and place that exact UTF-8 manifest with LF line endings in the runner’s private directory. Set PROOF_PUBLICATION_FILE to its absolute path on the runner. Set PROOF_PUBLICATION_SHA256 to the approved digest on both hosts. Use a single runner with persistent storage. Never add credentials, private paths or design files. Confirm the run as an operator in Studio. The runner compares the assignment with its own copy and creates a digest-specific .used file beside it before issuing any GET. A failure consumes the permission. Keep the marker to prevent repeated requests. Remove the approval configuration when finished. Changing a target requires a fresh approval. App Service validates the returned inventory, digest, build, engine and scope. The worker never receives PostgreSQL credentials.

### Dedicated review identities

Leave PROOF_AGENTS unset to disable remote agent access. Only after explicit authorization, list dedicated Entra principal IDs separated by commas. Keep these separate from operators and reviewers. The service depends on [App Service identity headers](https://learn.microsoft.com/en-us/azure/app-service/configure-authentication-user-identities) injected after authentication. Never bypass App Service authentication on /mcp or /api/review. The app checks the authenticated ID against the agent list on every request and expects a bearer request without cookies. Authentication and token validation belong to the single-tenant App Service layer. No token is stored by the application.

The client must supply its own approved access token for this application. MCP requests use POST with application/json and accept application/json and text/event-stream. The server returns JSON, accepts notifications with HTTP 202 and does not offer an event stream. Remove the principal from the allowlist to revoke access. Existing leases expire normally.

### Remote reviewer verification

The remote-review.example.yml template is inactive. To use it on a separate deployment, set the approved PROOF_ORIGIN and configure the dedicated reviewer identity and audience first.

### Microsoft sign-in checks

Check the actual OAuth request from `/.auth/login/aad`. When App Service requests `code id_token`, the Entra web registration must enable ID tokens under **Implicit grant and hybrid flows**. Leave implicit access tokens disabled. Match the HTTPS callback at `/.auth/login/aad/callback` exactly. A redirect to Microsoft only verifies the first step. Use a fresh session from the site root and confirm that the operator can open campaign history after sign-in. Never replay a callback or log authorization codes.

## Browser runner

Before deploying scheduling and triage, run the schema migration as the dedicated database owner. The hosted role needs SELECT and INSERT on campaign_settings and issue_events, usage of the issue_events sequence and SELECT, INSERT, UPDATE and DELETE on schedules. The runner receives numerical settings and, for approved replays, a source run ID, fixture indices, step count and digest. It receives no database credentials.

For an optional hosted runner use Node 24 and the matching Playwright Chromium. Set PROOF_ORIGIN in ~/.config/proofparlour/hosted.env and configure the runner key separately before installing proofparlour-runner.service. The service file expects the checkout at ~/proof-parlour with a private/tmp folder. Edit both paths if yours differs. Local Studio does not need this service.

The runner polls outbound over HTTPS every ten seconds and backs off on errors. It runs the bundled comparison or an approved subset of its document links. Update the runner with the same commit as Studio before accepting replays. No provider or agent is launched. A project has one pending collection at a time. If the worker disconnects, a two-minute lease expires and the task can be claimed again, with a maximum of three attempts. Collection restarts from the beginning. Stale and duplicate completions are rejected. Review leases separately last fifteen minutes.

Use `systemctl --user status proofparlour-runner.service` and `journalctl --user -u proofparlour-runner.service` on the runner. Run `node worker.ts --once` with PROOF_ORIGIN and PROOF_KEY_FILE set only when testing a single pull. During a normal stop or restart the background worker stops polling and finishes any outstanding pull, browser work and receipt delivery. The supplied systemd unit sends the stop signal to the main process first and allows up to 180 seconds before forced termination. A forced stop or failed delivery can still consume a publication approval. Check the recorded run before authorizing another comparison. The host should keep the user service running after logout. Browser execution does not depend on an open local desktop session.

## Private evidence snapshots

Use `node proofparlour.ts files save RUN 7` to create a seven-day snapshot under private/evidence. For team data include `--team` before `files`. The operator role is required. Days range from 1 through 90. Snapshots contain the run ID, scoped hashes, content digests, HTTP status values, location counts and API outcomes. No raw paths, page text, user comments, access credentials or screenshots are copied. Hashes can still identify predictable values. Keep the directory private.

Run `node proofparlour.ts files retention` for a read-only inventory in expiration order. Include `--team` before `files` for a team project. Output contains local keys, expiration times in Unix milliseconds, expiry flags and keys that could not be validated. It omits evidence and run details. Purge skips invalid entries and continues with other expired snapshots. It exits nonzero if any keys were invalid or removal failed. Inspect those entries separately. Neither command changes remote storage.

Use `files read KEY`, `files delete KEY` and `files purge` to inspect, remove or clean expired snapshots. Expired reads remove the file and fail. Run purge regularly for each project. A project-local activity log records attempted actions. These operations do not delete campaign history.

For optional remote storage, resolve the required object path with `files key KEY`. Use a dedicated private Azure Blob container or S3-compatible bucket with public access disabled. Configure provider-side retention separately. Local expiry does not remove remote copies. Preview with `files preview KEY upload URL` using an unsigned HTTPS URL ending in the exact path. Obtain a short-lived single-object write URL from the approved secret provider. Supply it only through PROOF_OBJECT_URL. Run `files transfer KEY upload URL APPROVAL` with the unsigned URL and preview digest. Transfers reject redirects and request create-only writes. Use `delete` instead of `upload` for a separately approved remote removal. No listing or account credentials are required. The automated suite uses simulated transports. A live private Azure Blob test used an isolated synthetic campaign and separate, short-lived, object-scoped user delegation URLs for create, read and delete. Upload, verification, recovery and deletion passed. The test used a temporary container-only role removed after cleanup. Private snapshots are still opt-in. No automatic transfer of project content or ongoing access is implied.

## Verification and remaining work

The hosted recovery test starts a new HTTP server over the same database while a collection lease is active. The lease remains exclusive after recreation. The original worker can complete it exactly once. After a second restart, history still contains the report and a repeated completion is rejected. Additional checks reject missing or duplicated fixture pages even when the submitted coverage count matches the incomplete inventory.

The remote suite ran the extension workflow, PDF extraction, seeded comparison and network restriction tests on Linux. The hosted test exercises scoped permissions, request origin checks, exclusive claims and rejection of changed configuration. The Azure deployment returned a sign-in redirect to browser requests and denied anonymous runner requests. A one-shot worker and then the background user service each independently completed an Azure-backed run. Each collected 12 documents and four API responses and produced nine grouped findings with zero submissions.

The signed-in operator could see both saved runs and the latest findings. Pending work includes automated rotation, full database disaster recovery, provider-managed retention, live object storage exercises and live-target authorization. See the separate Compose check above for the limits of container coverage.
