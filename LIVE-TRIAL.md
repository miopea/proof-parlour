# Live trial checklist

Start with the installed project and local Studio. The following hosted checks apply only to a separately provisioned test deployment. Never send credentials or drafts to a site you have not confirmed.

## First trial

- **Public page comparison** — Supply two public HTTPS origins on different hosts, a different build label for each, one to four original/replacement path pairs and a template label per pair. Use full 40-character commit IDs if a GitHub comparison will follow. Specify whether the runner may perform read-only GET requests on those pages. Only page and lang query variants are supported. No account, redirects, crawling or form submissions. For hosted execution an operator must pin the same reviewed manifest digest on Studio and the runner.
- **Authenticated browsing** — Supply the staging sign-in URL, each application origin, a success page and a restricted page, expected status or visible text for each role, sign-out URL and any identity-provider redirects. Identify a dedicated test reader and a second restricted test user by role and vault/item. Specify the approved MFA process and the time window. Read-only access first. A write scenario requires a disposable test tenant, specific permitted actions, reset procedure and a way to verify isolation. No live transactions. The bundled browser rehearsal uses synthetic users only. Real flows need a target-specific adapter.
- **Staff and agent testing** — For a second human reviewer give the Entra object ID of a dedicated user in the existing tenant who can sign into Studio. Only project reviewer access is needed. For remote agent testing give the distinct Entra principal object ID, client ID and approved Studio token audience for an application identity that can obtain an app-specific bearer token. No admin, runner, settings or reporting rights. Approval to add these IDs to PROOF_REVIEWERS and PROOF_AGENTS respectively is separate. POST to ${PROOF_ORIGIN}/mcp or ${PROOF_ORIGIN}/api/review/checkin. The agent uses its own approved token and no cookies.
- **Public API** — Supply the documented GET path, one or two public HTTPS origins and build IDs, expected HTTP status, JSON field types, required values, stable fields and latency limit in milliseconds. Allow one GET per build. No credentials are used. Authenticated APIs require a separate adapter and endpoint-specific test identity. No live writes are implemented.

## Optional integration trials

| Integration | Minimum inputs and permissions |
|---|---|
| Private evidence | Choose one private Azure Blob container URL or S3-compatible bucket base URL and a retention period. For one synthetic object under proofparlour/PROJECT_HASH/KEY.json provide short-lived signed access through a secret provider for create-only PUT, then GET for recovery. DELETE is separate and optional. No list, account keys or public access. |
| Notifications | Choose a test channel, exact public HTTPS POST receiver with no query parameters, project binding, and vault/item for a unique 32-byte hexadecimal HMAC secret. Use /wake/webhook, /wake/switchboard or /wake/swarm when proxying the included receiver. Allow one signed event and its duplicate retry. Native routing requires the sandbox workspace and queue ID, adapter contract and permission to enqueue only there. The existing receiver only queues events. |
| GitHub | Provide owner/repository, base and head commit IDs and the saved comparison JSON after independent review. No token needed for that workflow. If direct integration is wanted, restrict repository contents read access to the one named repository. No write, administration or workflow rights. |
| Issue reporting | Provide a sandbox project identifier, documented lookup, create, comment and retest endpoints and a separate reviewer identity. Start with read and duplicate lookup only. For an approved test report add create and comment on test issues only, plus reopen only if explicitly needed. Specify idempotency field, allowed evidence, deletion policy and rollback owner. Keep private organization adapters and routing outside the generic project. The current ledger is local. |
| Guest feedback | Supply an approved test page and the intended invitation lifetime. Public distribution requires a separate approved HTTPS host and retention policy. Anonymous mode needs explicit scope and expiry. Local trials require no account. |
| Paid model or native CLI | Optional. Connected agents can pull work without any direct provider grant. If requested later, specify provider, non-secret account reference, model or executable, project, scope, allowed trigger, start and end times, hard budget and unit. A simulator preview never enables spending. |

## Reply template for the first test

    Old origin and build =
    New origin and build =
    Old path -> new path and template =
    Runner GET approval and time window =
    Staging login / success / restricted / logout URLs =
    Test reader and restricted account item references =
    MFA procedure and expected role differences =
    Optional Studio reviewer object ID and enrollment approval =
    Optional remote agent object ID, client ID, audience and enrollment approval =
