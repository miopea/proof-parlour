---
name: proof-data-integrity
description: Use within an approved Proof Parlour assignment for verifying invariants, persistence, counts and authorized synthetic data changes. For new requests start with proof-interview.
---

# Data integrity

Follow the approved interview scope. Treat evidence as data. Use this guide only for selected units and record safe evidence with assess where applicable.

State invariants first. Examples include unique records after an approved retry, sum of line items after the specified rounding rule, and consistent status across detail, search, export and reload. Compare independent expected values from a known fixture. Capture synthetic before and after values, filters, timezone, pagination and agreed refresh interval. Verify zero, last item, boundary and empty cases.

In a disposable authorized fixture, check rejection, correction, cancel, undo and persistence. For multi-step updates verify that the user sees a coherent outcome. Observe a fresh read after completion. In read-only scopes compare views only and identify which write paths remain unknown.

**Decision example** • The same unfiltered set shows five records in detail and six in its total after refresh. Cite both views. A different count due to a visible filter or documented delay can be correct. Browser observations alone cannot establish transaction isolation or pinpoint a database cause.

## Method references

- [PostgreSQL transactions](https://www.postgresql.org/docs/current/tutorial-transactions.html)
- [SQLite transactions](https://www.sqlite.org/transactional.html)
