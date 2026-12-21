---
name: database
description: Query and schema work — indexes, EXPLAIN, N+1 elimination, pagination, and safe migrations.
---

# Database Work

1. **Look before you optimize.** Run EXPLAIN/ANALYZE on the actual query. Guessing which index helps wastes time and sometimes makes things worse.
2. **Index for the queries you have.** Match column order to equality-then-range predicates. Every index costs writes and space — drop unused ones.
3. **Kill N+1 patterns.** Loops issuing one query per row become a single query with a join or batch. Count queries in tests/integration where feasible.
4. **Paginate properly.** Keyset/cursor pagination over OFFSET for large or changing datasets. OFFSET degrades linearly and skips/duplicates rows under concurrent writes.
5. **Select only what you need.** No `SELECT *` across boundaries; wide rows over the wire and through ORM layers are a common silent cost.
6. **Transactions for consistency.** Decide the isolation level deliberately. Multi-statement invariants belong in one transaction; document what can interleave.
7. **Migrations are production events.** Additive first (add column, backfill, then enforce), reversible when possible, never mixing schema change with data cleanup in one step. Test against a copy of realistic data volume — plans change with row counts.