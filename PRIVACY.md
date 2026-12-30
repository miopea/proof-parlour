# Capture and review privacy

This engineering review covers Capture 0.2.7, the embedded toolbar, the guest feedback page and Studio. Tests use synthetic content. This is an internal test release. Public distribution and a real-device review are pending.

## What crosses each boundary

| Action | Data and lifetime | Operator check |
|---|---|---|
| Open Capture | The extension requests activeTab and scripting. It reads a selection and the page origin and path on activation. It drops query and fragment. | Never select private material. Names, IDs and secrets can still occur in paths and text. |
| Use the toolbar | The host site runs the script and can read its open shadow DOM. Saving creates a local JSON file. The extension stands down when the toolbar is present. | Embed only on trusted pages. Avoid third-party session recording on the form. |
| Preview a screenshot | Chrome provides a full visible-tab bitmap in memory. The popup copies only selected line rectangles onto a white canvas. The user can mask lines, confirm and save a separate PNG. | Inspect every pixel. Unmarked content, animations, shadow trees and browser rendering changes can escape overlap checks. Discard an uncertain preview. |
| Save locally | JSON contains an ID, address, passage and observation. Files and downloaded PNGs outlive the session. Local SQLite imports have independent retention. | Use a private directory. Check sync and backup settings. Delete downloads separately after review. |
| Pair with Studio | The worker holds one draft for the new tab in memory for up to 30 seconds. Reading it consumes it. Only the expected top-level Studio origin and path can request it. No screenshot is paired. | Trust the local process on port 4377 before pairing. Version 0.2.9 removes the hosted preview destination. Review the project before confirming. |
| Inspect a local PNG | The reviewer explicitly chooses a file matching the claimed passage receipt. The browser decodes the PNG into a canvas. The service never receives the image. The preview clears on discard, release, completion, observed expiry, a hosted inbox connection failure or page exit. | A filename is not proof of origin. Use only a trusted redacted image. Save notes before claim expiry. Remove the original download separately. |
| Confirm staff sharing | Authorized project members can read the imported passage, observation and review result. The database also records identities and time. Edits clear confirmation. Expired rows stop appearing and are purged on inbox access. | Check the configured retention window in Studio. Database backups can persist longer. |
| Submit guest feedback | A fragment supplies the invitation, which the page removes from the address bar. The same-origin service receives it in POST bodies. Submission requires confirmation and rejects redirects. | Treat the original link as a secret. Exclude request bodies from logging. The guest service cannot read the staff queue. |
| Share an index | A report index contains stable project and evidence digests, positions and optional reference codes. These can be correlated across exports. | Keep files internal. Verify the mapping before applying. |

## Evidence and limits

Run `node --test test.ts capture.test.ts` for simulated popup and worker boundaries, including expired, closed, replayed, wrong-tab, wrong-frame and wrong-origin handoffs. Run `npm test` for project access, retention and hosted downloads. Run `npm run test:browser` on the browser host for unpacked Chromium activation, private overlays, image confirmation, toolbar suppression, inbox import, guest redirects and sign-out. History restoration uses simulated page lifecycle events. An actual browser cache hit is not guaranteed.

Studio disables browser spellcheck for review drafts. Expiry clears form controls and removes the workspace. A cached hosted page reloads on return. This does not erase clipboard history, browser-managed data, existing downloads or database records. A connected agent receives evidence when granted access. Check its separate provider and retention policy.

## Browser inspection

A synthetic page in Chromium was reviewed at 800 × 750 in light mode and 320 × 600 in dark mode. At the smaller size Capture 0.2.5 required scrolling to reach Save and Close. The compact 0.2.6 layout kept both visible with the observation focused. Escape restored focus to Review passage and cleared the observation. Firefox passed both sizes too. In WebKit, Tab cleared the page selection. Version 0.2.7 preserves a live DOM range during this transition until focus leaves the button, a pointer action occurs or the preview opens. The toolbar rechecks private regions on activation. Both sizes passed the WebKit keyboard and focus checks. These are emulated sizes. Device keyboards, enterprise extensions and browser chrome still need a real-device check.

Capture 0.2.8 covers the whole preview while a line number is invalid. An empty list explicitly displays the unmasked selection. Changes reset approval. The image mask does not redact the passage in the JSON file. Review the text separately. The extension limits downloads to Studio's 8 MiB, 8 million pixel and 8192 pixel per side limits.

## Optional hosted evidence

An operator can explicitly save a redacted snapshot if Azure storage has been enabled. It includes pseudonymous scope, a run ID, times, statuses, counts and hashes. Hashes can still allow matching or guessing known material. No URLs, passage text, notes, credentials or images belong in the snapshot. The entry expires for application use seven days after collection. Provider lifecycle and soft-delete periods are separate. This is not a campaign or database backup.

## Before broader distribution

On a managed test device, load the verified ZIP in a clean profile. Review Chrome's permission prompt and toolbar icon at normal and enlarged scale. Use only an invented passage, verify keyboard focus and Escape, inspect the cropped image at device zoom, and confirm that closing the popup leaves no draft on reopen. Verify sign-out and Back with the actual identity provider. Review browser sync, enterprise logging and retention with the deployment owner before handling sensitive material.

## Disposable browser fixtures

Only approve synthetic mode for a verified isolated loopback app with invented content. It exposes ordinary rendered text, images and controls to the reviewing agent. Mark private regions with data-private or data-proof-private. Never place real secrets or personal information in the fixture. Masks alone cannot guarantee redaction. The Playwright helper returns synthetic pixels or text to the local script and stores a digest, browser, workflow, time and evidence reference in project SQLite. Keep assessment notes free of secrets. Direct scripts control their own network and retention. Real signed-in views retain the default masking policy.
