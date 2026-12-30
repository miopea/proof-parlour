# Local runtime boundaries

The installed executable and source build both use Rust to open the selected SQLite project. The CLI, Axum server and MCP server share the same campaign and review operations. Local Studio reads the latest events on connection and resumes with the last sequence number. A run owns a renewable database lease. Only a current, uncancelled owner can atomically save the report, jobs and final event. After an interrupted process the next status check or scheduler pass reclaims expired work.

The native service starts collect.mjs for a single campaign. One JSON request on stdin produces line-delimited progress records and a final validated report on stdout. The worker reuses the Playwright scenarios and scope validation from the hosted runner. It receives no saved browser profile as part of the request. Never put credentials into a publication manifest.

adapter.mjs handles individual requests for the advanced tools. These include parsing documents, YAML and captures, publication previews, journey proposals, API checks, detailed legacy reports, editorial rules, reconciliation and triage. The CLI also delegates specialist commands such as archive interchange, feedback and hosted operations to proofparlour.ts. Keep both package allowlists and cross-version tests in sync when changing these interfaces.

The local server starts neither the hosted queue worker nor an external agent. Local reports remain in the selected project. Operators must explicitly approve any export or external action.
