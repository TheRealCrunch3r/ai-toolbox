---
name: performance
description: Measure before optimizing — profile to find the real hotspot, fix it, then prove the improvement with numbers.
---

# Performance

1. **Never optimize blind.** Get a measurement first: profile, benchmark, or at minimum a timed run. "It feels slow" is a hypothesis, not a finding.
2. **Find the real hotspot.** Usually it is not where you guessed. Optimize what the profiler names, nothing else — premature tweaks elsewhere are pure risk.
3. **Fix the algorithm before the micro-optimization.** O(n²) → O(n log n) beats any constant-factor trick. Only reach for micro-tuning once the complexity is right.
4. **Keep a baseline.** Record the before-numbers (same machine, same input, repeated runs, note variance). An improvement you cannot compare is an anecdote.
5. **Verify after.** Re-run the same measurement. Report before/after numbers and the conditions they were taken under.
6. **Do not regress correctness or clarity for speed.** A fast wrong answer is a bug; an unreadable 5% win is usually not worth it. State the trade-off explicitly when taking one.
7. **Watch for hidden costs.** Caching that grows unbounded, logs in hot loops, synchronous I/O in async paths, re-parsing in loops — check these before blaming the algorithm.