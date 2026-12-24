/**
 * SUBAGENTS-ARC (22.12) — hermetic suite for the subagent runtime (utils/subagentRuntime.ts) and the
 * delegate_task tool factory (tools/subagentTools.ts). Same conventions as updateReminderTools.test.ts: NO network,
 * NO real client — every run goes through __setSubagentTestOverrides()'s act-stub seam (G3 precedent); the stub is
 * cleared in afterAll so no other suite inherits it. The pool is injected via setLastBuiltToolSet() and reset to
 * [] in every beforeEach. jest.config.cjs carries the per-file '../utils/subagentRuntime.js' + './utils/subagentRuntime.js'
 * mapper entries this suite + the toolsProvider wiring need (RC#4 class, G9 per-file rule).
 */
import type { Tool } from '@lmstudio/sdk';

import {
  SUBAGENT_READONLY_TOOLS,
  SUBAGENT_WRITE_TOOLS,
  SUBAGENT_FORBIDDEN_TOOLS,
  isForbiddenSubagentTool,
  computeEffectiveAllowlist,
  buildSubagentToolSubset,
  runSubagent,
  setSubagentClient,
  setSubagentMaxConcurrent,
  __getSubagentActiveCount,
  __setSubagentTestOverrides,
  isRunningInSubagent, // BUG #2 FIX (22.12) regression test
} from '../src/utils/subagentRuntime.js';
import {
  registerSubagentTools,
  setLastBuiltToolSet,
  __getSubagentToolPoolSize,
} from '../src/tools/subagentTools.js';
import { TokenStatsManager } from '../src/tokenStatsManager.js'; // BUG #2 FIX (22.12) regression test
// Review fix 1 (24.12) regression test: the M1/M2 decision core, exercised inside a subagent ALS context.
import { evaluatePreCallCost, evaluateBudgetSpill } from '../src/budgetGuard.js';
import type { PluginConfig } from '../src/config.js';

// ── Shared helpers ────────────────────────────────────────────────────────────────────────────────────────────

const fakeTool = (name: string): Tool => ({ name, description: `stub ${name}` }) as unknown as Tool;

/** The act-stub seam types opts as `unknown` (structural handle mirror); every stub narrows it once here. */
const asOpts = (opts?: unknown): Record<string, any> => (opts ?? {}) as Record<string, any>;

/** Structural stand-in for the SDK's non-exported GuardToolCallController — records what the guard did. */
interface GuardDecision { name: string; allowed: boolean; reason?: string }
const guardControllerFor = (name: string, decisions: GuardDecision[]) => ({
  toolCallRequest: { name },
  allow: () => { decisions.push({ name, allowed: true }); },
  deny: (reason?: string) => { decisions.push({ name, allowed: false, reason }); },
});

const testConfig = (over: Partial<PluginConfig> = {}): PluginConfig => ({
  subagentsEnabled: true,
  subagentsModel: '',
  subagentsMaxIterations: 10,
  subagentsTimeoutMs: 120000,
  subagentsMaxConcurrent: 2,
  ...over,
} as unknown as PluginConfig);

const baseRunParams = (over: Partial<Parameters<typeof runSubagent>[0]> = {}) => ({
  task: 'summarize the repo',
  candidateTools: [fakeTool('read_file'), fakeTool('ripgrep'), fakeTool('delegate_task')],
  ...over,
});

beforeEach(() => {
  __setSubagentTestOverrides(); // hermetic default: every test installs its OWN stub deliberately (undefined clears)
  setSubagentClient(null);
  setSubagentMaxConcurrent(2);
  setLastBuiltToolSet([]);
});
afterAll(() => {
  __setSubagentTestOverrides();
  setSubagentClient(null);
  setLastBuiltToolSet([]);
});

// ── §6 security model: allowlist computation + forbidden set ──────────────────────────────────────────────────

describe('computeEffectiveAllowlist', () => {
  test('no explicit list → read-only subset only (write tools NEVER join without the flag)', () => {
    expect(computeEffectiveAllowlist({ allowWrites: false }).allow).toEqual(new Set(SUBAGENT_READONLY_TOOLS));
    expect(computeEffectiveAllowlist({ allowWrites: true }).allow).toEqual(
      new Set([...SUBAGENT_READONLY_TOOLS, ...SUBAGENT_WRITE_TOOLS]),
    );
    expect(computeEffectiveAllowlist({ allowWrites: false }).stripped).toEqual([]);
  });

  test('explicit list wins, but forbidden names are stripped (recursion lockout cannot be widened)', () => {
    const { allow, stripped } = computeEffectiveAllowlist({
      allowWrites: false,
      requestedTools: ['read_file', 'delegate_task', 'run_powershell', 'delete_file', 'clear_cache'],
    });
    expect(allow.has('read_file')).toBe(true);
    for (const bad of ['delegate_task', 'run_powershell', 'delete_file', 'clear_cache']) {
      expect(allow.has(bad)).toBe(false);
      expect(stripped).toContain(bad);
    }
  });

  test('explicit list is NOT a bypass: write + unclassified names need allowWrites:true, else stripped + reported', () => {
    const readOnly = SUBAGENT_READONLY_TOOLS[0];
    const writeName = [...SUBAGENT_WRITE_TOOLS][0];
    const unclassified = 'apply_patch'; // mutating tool that exists in the pool but is in no category list
    const requested = [readOnly, writeName, unclassified];

    const locked = computeEffectiveAllowlist({ allowWrites: false, requestedTools: requested });
    expect(locked.allow.has(readOnly)).toBe(true);
    expect(locked.allow.has(writeName)).toBe(false);
    expect(locked.allow.has(unclassified)).toBe(false); // unclassified counts as potentially mutating
    expect(locked.stripped).toEqual(expect.arrayContaining([writeName, unclassified]));

    const open = computeEffectiveAllowlist({ allowWrites: true, requestedTools: requested });
    expect(open.allow.has(writeName)).toBe(true);
    expect(open.allow.has(unclassified)).toBe(true);
    expect(open.stripped).toEqual([]);
  });
});

describe('isForbiddenSubagentTool', () => {
  test('explicit set + destructive prefix families are denied; ordinary read tools pass', () => {
    for (const name of SUBAGENT_FORBIDDEN_TOOLS) expect(isForbiddenSubagentTool(name)).toBe(true);
    expect(isForbiddenSubagentTool('delete_backup')).toBe(true); // prefix family
    expect(isForbiddenSubagentTool('clear_history')).toBe(true);
    expect(isForbiddenSubagentTool('read_file')).toBe(false);
    expect(isForbiddenSubagentTool('ripgrep')).toBe(false);
  });
});

describe('buildSubagentToolSubset', () => {
  test('filters the candidate pool by the allowlist AND re-checks the forbidden set (defense in depth)', () => {
    const pool = [fakeTool('read_file'), fakeTool('save_file'), fakeTool('delegate_task'), fakeTool('git_commit')];
    const subset = buildSubagentToolSubset(pool, computeEffectiveAllowlist({ allowWrites: true }).allow);
    expect(subset.map(t => t.name)).toEqual(['read_file', 'save_file', 'git_commit']);
  });
});

// ── runSubagent: guard, capture, counts (§2/§9) ───────────────────────────────────────────────────────────────

describe('runSubagent — act() loop integration (stubbed)', () => {
  test('happy path: last onPredictionCompleted content is the result; rounds counted; chat = system+user', async () => {
    const seen: { chat: unknown[]; toolNames: string[] } = { chat: [], toolNames: [] };
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (chat: unknown, tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          seen.chat = chat as unknown[];
          seen.toolNames = tools.map(t => t.name);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'intermediate' });
          o.onRoundStart?.(1);
          o.onPredictionCompleted?.({ roundIndex: 1, content: 'final answer' });
          return { rounds: 2, totalExecutionTimeSeconds: 1.5 };
        },
      }),
    });

    const run = await runSubagent(baseRunParams());
    expect(run.result).toBe('final answer'); // LAST prediction wins, not the first
    expect(run.iterations).toBe(2);
    expect(run.elapsedSeconds).toBe(1.5);
    expect(run.truncated).toBeUndefined();
    expect(run.note).toBeUndefined();
    // chat isolation: exactly system + user; child gets ONLY the allowlisted subset (default read-only here)
    expect((seen.chat as Array<{ role: string }>).map(m => m.role)).toEqual(['system', 'user']);
    expect(seen.toolNames).toEqual(['read_file', 'ripgrep']); // delegate_task never reaches the child (stripped)
  });

  test('guard: allowlisted → allow; off-allowlist and forbidden → deny with an explicit reason', async () => {
    const decisions: GuardDecision[] = [];
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          o.guardToolCall?.(0, 1, guardControllerFor('read_file', decisions));
          o.guardToolCall?.(0, 2, guardControllerFor('run_powershell', decisions)); // forbidden
          o.guardToolCall?.(0, 3, guardControllerFor('save_file', decisions)); // not in default read-only allowlist
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'done' });
          return { rounds: 1, totalExecutionTimeSeconds: 0.1 };
        },
      }),
    });

    const run = await runSubagent(baseRunParams());
    expect(decisions.map(d => d.name)).toEqual(['read_file', 'run_powershell', 'save_file']);
    expect(decisions[0].allowed).toBe(true);
    expect(decisions[1].allowed).toBe(false);
    expect(decisions[2].allowed).toBe(false);
    // §9 honest reporting: denials are counted AND surfaced in the note — never swallowed
    expect(run.toolCalls).toBe(1);
    expect(run.deniedToolCalls).toBe(2);
    expect(run.note).toContain('denied by the allowlist');
    expect(run.note).toContain('run_powershell');
  });

  test('handleInvalidToolRequest counts parse failures and answers honestly (§9 trainedForToolUse)', async () => {
    const replies: unknown[] = [];
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          replies.push(await o.handleInvalidToolRequest?.(new Error('parse boom'), undefined));
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'ok' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams());
    expect(run.invalidToolCalls).toBe(1);
    expect(run.note).toContain('failed to parse');
    expect(String(replies[0])).toContain('trained for tool use'); // the model gets told, honestly
  });

  test('round cap: maxPredictionRounds is passed and a cap WITHOUT a final answer marks the run truncated', async () => {
    let seenCap: number | undefined;
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          seenCap = o.maxPredictionRounds;
          for (let r = 0; r < 3; r++) o.onRoundStart?.(r);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'r0' }); // intermediate only — the last
          o.onPredictionCompleted?.({ roundIndex: 1, content: 'r1' }); // round produced NO completed content
          return { rounds: 3, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams({ maxIterations: 3 }));
    expect(seenCap).toBe(3);
    expect(run.truncated).toBe(true);
    expect(run.note).toContain('iteration cap');
  });

  test('clean finish exactly on the final allowed round is NOT flagged truncated (no false positive)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          for (let r = 0; r < 3; r++) {
            o.onRoundStart?.(r);
            o.onPredictionCompleted?.({ roundIndex: r, content: r === 2 ? 'final answer' : `r${r}` });
          }
          return { rounds: 3, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams({ maxIterations: 3 }));
    expect(run.iterations).toBe(3);
    expect(run.result).toBe('final answer');
    expect(run.truncated).toBeUndefined(); // iterations == cap but a completed answer exists → NOT partial
    expect(run.note).toBeUndefined();
  });

  test('cap reached ON a tool-call round is truncated — the calls never got an execution round (§9)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          for (let r = 0; r < 3; r++) {
            o.onRoundStart?.(r);
            if (r < 2) {
              o.onPredictionCompleted?.({ roundIndex: r, content: `r${r}` });
            } else {
              // The final allowed round requests a tool call — no text answer follows. Regression pin for the
              // 22.12 false negative: this used to report truncated:false and ship a mid-loop fragment.
              o.guardToolCall?.(2, 9, guardControllerFor('read_file', []));
              o.onPredictionCompleted?.({ roundIndex: 2, content: 'calling read_file' });
            }
          }
          return { rounds: 3, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams({ maxIterations: 3 }));
    expect(run.iterations).toBe(3);
    expect(run.truncated).toBe(true); // was a silent false-negative before the fix
    expect(run.note).toContain('iteration cap');
  });

  test('host reasoning marker is stripped from the captured result (§9 hygiene)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'answer  more' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams());
    expect(run.result).not.toContain('LM_STUDIO_INTERNAL');
    expect(run.result).toContain('answer');
    expect(run.result).toContain('more');
  });

  test('stripped-tool note separates hard-forbidden from write-gated reasons (§9)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'done' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams({
      allowWrites: false,
      requestedTools: ['read_file', [...SUBAGENT_WRITE_TOOLS][0], 'delegate_task'],
    }));
    expect(run.note).toContain('hard-forbidden'); // delegate_task — lockout, never grantable
    expect(run.note).toContain('require allow_writes=true'); // save_file — grantable with the flag
    expect(run.note).toContain('delegate_task');
    expect(run.note).toContain([...SUBAGENT_WRITE_TOOLS][0]);
  });

  test('stripped requested tools are reported in the note (explicit list cannot bypass allow_writes)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'done' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams({
      allowWrites: false,
      requestedTools: ['read_file', [...SUBAGENT_WRITE_TOOLS][0], 'delegate_task'],
    }));
    expect(run.note).toContain('not granted');
    expect(run.note).toContain([...SUBAGENT_WRITE_TOOLS][0]);
    expect(run.note).toContain('delegate_task');
    expect(run.note).not.toContain('granted (read_file'); // the read-only name WAS granted
  });

  test('content delivered as an array of text parts is captured (never silently dropped)', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          const o = asOpts(opts);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: [{ text: 'hello ' }, { text: 'world' }] });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const run = await runSubagent(baseRunParams());
    expect(run.result).toBe('hello world');
  });

  test('timeout: abort fires, act() rejects with the signal — the run still reports the partial capture', async () => {
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: (_chat: unknown, _tools: Tool[], opts?: unknown) =>
          new Promise((_resolve, reject) => {
            const o = asOpts(opts);
            const signal = o.signal as AbortSignal;
            o.onRoundStart?.(0);
            o.onPredictionCompleted?.({ roundIndex: 0, content: 'partial' });
            signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      }),
    });
    const run = await runSubagent(baseRunParams({ timeoutMs: 30 }));
    expect(run.timedOut).toBe(true);
    expect(run.truncated).toBe(true);
    expect(run.result).toBe('partial'); // what exists is still reported — a partial answer beats silence
    expect(run.note).toContain('timeout');
    expect(run.elapsedSeconds).toBeGreaterThan(0); // wall-clock fallback: a timed-out run must not report 0s
  });

  test('concurrency semaphore: max 1 active run — the second caller waits for the first', async () => {
    setSubagentMaxConcurrent(1);
    let releaseFirst: () => void = () => {};
    const firstStarted = new Promise<void>(resolve => { releaseFirst = resolve; });
    let factoryCalls = 0;
    __setSubagentTestOverrides({
      modelFactory: async () => {
        factoryCalls++;
        return {
          act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
            const o = asOpts(opts);
            if (factoryCalls === 1) await firstStarted;
            o.onRoundStart?.(0);
            o.onPredictionCompleted?.({ roundIndex: 0, content: 'x' });
            return { rounds: 1, totalExecutionTimeSeconds: 0 };
          },
        };
      },
    });
    const p1 = runSubagent(baseRunParams());
    await new Promise(r => setTimeout(r, 10));
    const p2 = runSubagent(baseRunParams());
    await new Promise(r => setTimeout(r, 10));
    expect(factoryCalls).toBe(1); // the second run has NOT even resolved its model handle yet
    expect(__getSubagentActiveCount()).toBe(1);
    releaseFirst();
    await Promise.all([p1, p2]);
    expect(factoryCalls).toBe(2);
    expect(__getSubagentActiveCount()).toBe(0); // slot released cleanly
  });

  // Review fix 2 (24.12): the zero-tools invariant must hold POST-FILTER — the raw-pool check in subagentTools.ts
  // cannot see an allowlist that matches nothing in the pool.
  test('Review fix 2: empty allowlist∩pool subset → honest error result BEFORE slot/model (no silent zero-tools run)', async () => {
    let factoryCalls = 0;
    __setSubagentTestOverrides({
      modelFactory: async () => { factoryCalls++; return { act: async () => ({ rounds: 0, totalExecutionTimeSeconds: 0 }) }; },
    });
    // Case 1: explicit read-only name absent from a write-only pool (requestedTools route).
    const run1 = await runSubagent(baseRunParams({ candidateTools: [fakeTool('save_file')], requestedTools: ['read_file'] }));
    expect(run1.result).toBeNull();
    expect(run1.error).toMatch(/zero tools/);
    expect(run1.iterations).toBe(0);
    // Case 2: default read-only allowlist vs a write-only pool (omitted-tools route).
    const run2 = await runSubagent(baseRunParams({ candidateTools: [fakeTool('save_file')] }));
    expect(run2.error).toMatch(/zero tools/);
    expect(factoryCalls).toBe(0);               // the model handle was never resolved
    expect(__getSubagentActiveCount()).toBe(0); // no concurrency slot was consumed
  });

  // Review fix 4 (24.12): a ceiling lowered mid-run must stop slot hand-off until a release drops _active below it.
  test('Review fix 4: lowering the ceiling mid-run stops hand-off; the next release below the new ceiling wakes one waiter', async () => {
    setSubagentMaxConcurrent(2);
    const entered: string[] = [];
    const gates: Record<string, () => void> = {};
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (chat: unknown, _tools: Tool[], opts?: unknown) => {
          const text = JSON.stringify(chat);
          const task = text.includes('task-A') ? 'A' : text.includes('task-B') ? 'B' : text.includes('task-C') ? 'C' : '?';
          entered.push(task);
          // Gate per task: the run holds its slot until the test releases it.
          await new Promise<void>(resolve => { gates[`task-${task}`] = resolve; });
          const o = asOpts(opts);
          o.onRoundStart?.(0);
          o.onPredictionCompleted?.({ roundIndex: 0, content: `done-${task}` });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    const pA = runSubagent(baseRunParams({ task: 'task-A' }));
    const pB = runSubagent(baseRunParams({ task: 'task-B' }));
    await new Promise(r => setTimeout(r, 20)); // A + B hold both slots; C would queue
    const pC = runSubagent(baseRunParams({ task: 'task-C' }));
    await new Promise(r => setTimeout(r, 20));
    expect(entered).toEqual(['A', 'B']);
    expect(__getSubagentActiveCount()).toBe(2);

    setSubagentMaxConcurrent(1); // lower below the running count — no forced kill
    await new Promise(r => setTimeout(r, 20));
    expect(entered).toEqual(['A', 'B']); // C still queued: the lower took effect for future hand-offs

    gates['task-A'](); // release A: _active 2→1; 1 < 1 is false → C must NOT wake
    await pA;
    await new Promise(r => setTimeout(r, 20));
    expect(entered).toEqual(['A', 'B']);
    expect(__getSubagentActiveCount()).toBe(1);

    gates['task-B'](); // release B: _active 1→0 < 1 → C wakes and takes the freed slot
    await pB;
    await new Promise(r => setTimeout(r, 20));
    expect(entered).toContain('C');

    gates['task-C']();
    const runs = await Promise.all([pA, pB, pC]);
    expect(runs.map(r => r.result)).toEqual(['done-A', 'done-B', 'done-C']);
    expect(__getSubagentActiveCount()).toBe(0);
  });

  test('no client and no test override → honest "unavailable" error RESULT (§9 envelope, never a raw throw)', async () => {
    const run = await runSubagent(baseRunParams());
    expect(run.result).toBeNull();
    expect(run.error).toMatch(/client/i);
    expect(run.iterations).toBe(0);
    expect(run.toolCalls).toBe(0);
  });

  test('model key resolution: explicit key wins; empty model = current chat model; "__current__" sentinel = same; bad key → error result', async () => {
    const keys: (string | undefined)[] = [];
    __setSubagentTestOverrides({
      modelFactory: async (key) => {
        keys.push(key);
        if (key === 'bad/key') throw new Error('model not found: bad/key');
        return {
          act: async (_c: unknown, _t: Tool[], opts?: unknown) => {
            const o = asOpts(opts);
            o.onRoundStart?.(0);
            o.onPredictionCompleted?.({ roundIndex: 0, content: 'ok' });
            return { rounds: 1, totalExecutionTimeSeconds: 0 };
          },
        };
      },
    });
    await runSubagent(baseRunParams({ model: 'qwen/coder' }));
    await runSubagent(baseRunParams()); // model omitted → undefined key = current chat model
    // REGRESSION (BUG_REPORT 22.12): the UI dropdown sentinel must never reach the factory as a literal key.
    await runSubagent(baseRunParams({ model: '__current__' }));
    expect(keys).toEqual(['qwen/coder', undefined, undefined]);
    // §9: resolution failures come back as an honest error result, not as a reject.
    const bad = await runSubagent(baseRunParams({ model: 'bad/key' }));
    expect(bad.error).toMatch(/bad\/key/);
    expect(bad.result).toBeNull();
  });
});

// ── delegate_task tool factory (thin honest envelope) ─────────────────────────────────────────────────────────

describe('registerSubagentTools — delegate_task envelope', () => {
  type Impl = { implementation?: (p: Record<string, unknown>) => Promise<unknown> };

  test('registers exactly one tool named delegate_task', () => {
    const tools = registerSubagentTools(testConfig());
    expect(tools.map(t => t.name)).toEqual(['delegate_task']);
  });

  test('empty pool → honest unavailable envelope, NEVER a fake success', async () => {
    const [tool] = registerSubagentTools(testConfig()) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'anything' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(String(out.error)).toContain('tool provider has not published');
    expect(__getSubagentToolPoolSize()).toBe(0);
  });

  // Review fix 2 (24.12): pool non-empty is not enough — the allowlist∩pool intersection can still be empty.
  test('Review fix 2: allowlist with no pool intersection → honest error envelope (never a zero-tools child run)', async () => {
    setLastBuiltToolSet([fakeTool('save_file')]); // write-only pool; the default allowlist is read-only
    let factoryCalls = 0;
    __setSubagentTestOverrides({ modelFactory: async () => { factoryCalls++; throw new Error('must never resolve'); } });
    const [tool] = registerSubagentTools(testConfig()) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'x' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(String(out.error)).toContain('zero tools');
    expect(factoryCalls).toBe(0);
  });

  // Review fix 3 (24.12): per-call timeout_ms override; omission falls back to the config default.
  test('Review fix 3: per-call timeout_ms overrides the config default; omission uses it', async () => {
    setLastBuiltToolSet([fakeTool('read_file')]);
    const hangingAct = (_chat: unknown, _tools: Tool[], opts?: unknown) =>
      new Promise((_resolve, reject) => {
        const o = asOpts(opts);
        const signal = o.signal as AbortSignal;
        o.onRoundStart?.(0);
        o.onPredictionCompleted?.({ roundIndex: 0, content: 'partial' });
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    __setSubagentTestOverrides({ modelFactory: async () => ({ act: hangingAct }) });
    // Per-call wins: config default 120000 could never fire in the test window — the explicit 1000ms must.
    const [tool] = registerSubagentTools(testConfig()) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'x', timeout_ms: 1000 })) as Record<string, unknown>;
    expect(out.success).toBe(true);
    const data = out.data as Record<string, unknown>;
    expect(data.timed_out).toBe(true);
    expect(String(data.note)).toContain('1000ms');
    // Omission → config default (1000ms here): same mechanism, config-sourced number.
    const [tool2] = registerSubagentTools(testConfig({ subagentsTimeoutMs: 1000 })) as unknown as Impl[];
    const out2 = (await tool2.implementation!({ task: 'y' })) as Record<string, unknown>;
    expect(String((out2.data as Record<string, unknown>).note)).toContain('1000ms');
  });

  test('happy path: success envelope with snake_case data; config default model flows through', async () => {
    setLastBuiltToolSet([fakeTool('read_file'), fakeTool('delegate_task')]); // delegate_task in pool → stripped anyway
    let seenModel: string | undefined = 'NOT-CALLED';
    __setSubagentTestOverrides({
      modelFactory: async (key) => {
        seenModel = key;
        return {
          act: async (_chat: unknown, tools: Tool[], opts?: unknown) => {
            const o = asOpts(opts);
            expect(tools.map(t => t.name)).toEqual(['read_file']); // recursion lockout strips delegate_task
            o.onRoundStart?.(0);
            o.onPredictionCompleted?.({ roundIndex: 0, content: 'child answer' });
            return { rounds: 1, totalExecutionTimeSeconds: 0.25 };
          },
        };
      },
    });
    const [tool] = registerSubagentTools(testConfig({ subagentsModel: 'cfg/default-model' })) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'do the thing' })) as Record<string, unknown>;
    expect(out.success).toBe(true);
    const data = out.data as Record<string, unknown>;
    expect(data.result).toBe('child answer');
    expect(data.tool_calls).toBe(0);
    expect(data.elapsed_seconds).toBe(0.25);
    expect(data.timed_out).toBe(false);
    expect(data.truncated).toBe(false);
    expect(seenModel).toBe('cfg/default-model'); // config default flows through when the caller names no model
  });

  test('caller model overrides the config default; runtime failure → honest error envelope', async () => {
    setLastBuiltToolSet([fakeTool('read_file')]);
    let seenModel = 'NOT-CALLED';
    __setSubagentTestOverrides({
      modelFactory: async (key) => {
        seenModel = key;
        throw new Error('host exploded');
      },
    });
    const [tool] = registerSubagentTools(testConfig({ subagentsModel: 'cfg/default-model' })) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'x', model: 'explicit/model' })) as Record<string, unknown>;
    expect(seenModel).toBe('explicit/model');
    expect(out.success).toBe(false);
    expect(String(out.error)).toContain('host exploded'); // §9: failures surface, never as a fake empty answer
  });

  // REGRESSION (BUG_REPORT 22.12, HIGH): the settings UI persists subagentsModel = '__current__' (sentinel).
  // Before the fix the literal flowed into llm.model('__current__') → SDK throw "Cannot find a model with path".
  test("config default '__current__' (UI sentinel) → resolved to current chat model, not passed as literal", async () => {
    setLastBuiltToolSet([fakeTool('read_file')]);
    let seenModel: string | undefined = 'NOT-CALLED';
    __setSubagentTestOverrides({
      modelFactory: async (key) => {
        seenModel = key;
        return {
          act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
            const o = asOpts(opts);
            o.onRoundStart?.(0);
            o.onPredictionCompleted?.({ roundIndex: 0, content: 'sentinel ok' });
            return { rounds: 1, totalExecutionTimeSeconds: 0 };
          },
        };
      },
    });
    const [tool] = registerSubagentTools(testConfig({ subagentsModel: '__current__' })) as unknown as Impl[];
    const out = (await tool.implementation!({ task: 'no model arg' })) as Record<string, unknown>;
    expect(out.success).toBe(true);
    expect(seenModel).toBeUndefined(); // sentinel normalized → no-arg (current chat model) path
  });
});// ── BUG #2 regression (22.12): subagent execution-context isolation (phantom-token fix) ──────────────────────────

describe('BUG #2 — subagent execution-context isolation (ALS)', () => {
  test('Test A+B: ALS propagates through nested awaits inside act(); guarded booking leaves midLoopDelta unchanged', async () => {
    expect(isRunningInSubagent()).toBe(false); // outside any subagent run

    let insideFlag: boolean | undefined;
    let deltaInside = -1;

    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: unknown, opts?: unknown) => {
          const o = asOpts(opts);
          await Promise.resolve(); // nested await — proves ALS survives the await chain (the key assumption)
          await new Promise((resolve) => setTimeout(resolve, 0));
          insideFlag = isRunningInSubagent();

          // Test B: the wrapper's guarded booking decision, hermetically — under subagent context the record
          // is skipped, so the MAIN turn's delta stays untouched by child payloads.
          TokenStatsManager.resetMidLoopDelta();
          if (!isRunningInSubagent()) TokenStatsManager.recordToolResult('phantom_tool', 'x'.repeat(500));
          deltaInside = TokenStatsManager.getMidLoopDeltaChars();

          o.onPredictionCompleted?.({ roundIndex: 0, content: 'context ok' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });

    await runSubagent(baseRunParams());

    expect(insideFlag).toBe(true); // ALS context visible inside the act chain, after awaits
    expect(isRunningInSubagent()).toBe(false); // context gone after the run resolves
    expect(deltaInside).toBe(0); // guarded: child payload never booked into the main delta

    // Control: an UNGUARDED record does move the delta — so deltaInside === 0 is meaningful.
    TokenStatsManager.resetMidLoopDelta();
    TokenStatsManager.recordToolResult('control_tool', 'y'.repeat(500));
    expect(TokenStatsManager.getMidLoopDeltaChars()).toBeGreaterThan(0);
    TokenStatsManager.resetMidLoopDelta();
  });

  // Review fix 1 (24.12): the M1/M2 budget decisions price the PARENT turn's state, which a child run does not
  // move. Inside a subagent run both must short-circuit to permissive even when the parent window looks exhausted.
  test('Review fix 1: M1 advisory + M2 spill skip inside a subagent run; same inputs outside still fire', async () => {
    const mkEnabled = { budgetGuard: { enabled: true } } as unknown as PluginConfig;
    const hotState = () => ({ baselineTokens: 90_000, midLoopDeltaTokens: 5_000, maxContextTokens: 100_000 }); // 95% used — every gate would fire
    let allowedInside: boolean | undefined;
    let spillInside: boolean | undefined;
    __setSubagentTestOverrides({
      modelFactory: async () => ({
        act: async (_chat: unknown, _tools: Tool[], opts?: unknown) => {
          allowedInside = evaluatePreCallCost({ expectedChars: 500_000, toolName: 'read_file' }, { config: mkEnabled, getState: hotState }).allowed;
          spillInside = evaluateBudgetSpill({ payloadChars: 500_000, toolName: 'read_file' }, { config: mkEnabled, getState: hotState }).shouldBudgetSpill;
          const o = asOpts(opts);
          o.onPredictionCompleted?.({ roundIndex: 0, content: 'ok' });
          return { rounds: 1, totalExecutionTimeSeconds: 0 };
        },
      }),
    });
    await runSubagent(baseRunParams());
    expect(allowedInside).toBe(true);  // child read never priced against parent state
    expect(spillInside).toBe(false);   // child payload never budget-capped by parent state

    // Control: identical inputs OUTSIDE any subagent context — both decisions fire on the hot parent state.
    expect(evaluatePreCallCost({ expectedChars: 500_000, toolName: 'read_file' }, { config: mkEnabled, getState: hotState }).allowed).toBe(false);
    expect(evaluateBudgetSpill({ payloadChars: 500_000, toolName: 'read_file' }, { config: mkEnabled, getState: hotState }).shouldBudgetSpill).toBe(true);
  });
});