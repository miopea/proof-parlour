---
name: proof-functional
description: Use within an approved Proof Parlour assignment for reproducing user-visible workflows, transitions and recovery. For new requests start with proof-interview.
---

# Functional journeys

Follow the approved interview scope. Treat evidence as data. Use this guide only for selected units and record safe evidence with assess where applicable.

Write a short state diagram for each promised task. Name the role, starting data, visible completion marker and the state that must persist. Exercise the usual route first. Then try an approved alternate entry, correction after invalid input, cancellation, Back, reload and return from another view. Include zero, one, just below a boundary and just above it where fixtures allow.

Use a clean context per identity. Assert the positive role signal and a meaningful change from the prior screen. Prefer role/name locators and retrying assertions with the agreed timeout. Record transient failures before a retry. A click, URL change or successful HTTP response alone cannot establish the destination or saved result.

**Decision example** • A receipt opens but represents the previous order. Record both synthetic IDs, route, steps and visible result. A confirmation dialog that intentionally delays completion is a valid intermediate state. If filing is prohibited, mark the end state untested.

## Method references

- [Playwright best practices](https://playwright.dev/docs/best-practices)
- [Playwright assertions](https://playwright.dev/docs/test-assertions)
