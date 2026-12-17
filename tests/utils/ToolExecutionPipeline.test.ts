import { ToolExecutionPipeline, deny, abstain } from '../../src/utils/ToolExecutionPipeline';

describe('ToolExecutionPipeline', () => {
  it('should execute success and finalize content', async () => {
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute('test', {a:1}, async () => ({value:42}));
    expect(res.success).toBe(true);
    expect(res.kind).toBe('success');
  });

  it('should normalize legacy success shape', async () => {
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute('legacy', {}, async () => ({ success: true, data: 'ok' }));
    expect(res.success).toBe(true);
    expect(res.kind).toBe('success');
  });

  it('should normalize legacy error shape', async () => {
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute('legacyErr', {}, async () => ({ success: false, error: 'boom' }));
    expect(res.success).toBe(false);
    expect(res.kind).toBe('error');
  });

  it('should catch thrown errors', async () => {
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute('thrower', {}, async () => { throw new Error('oops'); });
    expect(res.success).toBe(false);
    expect(res.kind).toBe('error');
    expect(res.error).toContain('oops');
  });

  it('should enforce monotonic guard abstain on repeat', async () => {
    const pipe = new ToolExecutionPipeline({ enableMonotonicGuard: true });
    const args = {x:1};
    await pipe.execute('dup', args, async () => 'first');
    const res = await pipe.execute('dup', args, async () => 'second');
    expect(res.success).toBe(false);
    expect(res.kind).toBe('abstain');
    expect(res.error).toContain('Monotonic guard');
  });

  it('should allow same tool with different args', async () => {
    const pipe = new ToolExecutionPipeline();
    const r1 = await pipe.execute('t', {a:1}, async () => 'a');
    const r2 = await pipe.execute('t', {a:2}, async () => 'b');
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
  });

  it('should reset guard', async () => {
    const pipe = new ToolExecutionPipeline();
    await pipe.execute('t', {}, async () => 'x');
    pipe.resetGuard();
    const res = await pipe.execute('t', {}, async () => 'y');
    expect(res.success).toBe(true);
  });

  it('deny helper returns correct shape', () => {
    const d = deny('policy');
    expect(d.kind).toBe('deny');
    expect(d.reason).toBe('policy');
  });

  it('abstain helper returns correct shape', () => {
    const a = abstain('no capability');
    expect(a.kind).toBe('abstain');
  });
});

  it('should invoke custom finalizer and keep success', async () => {
    const pipe = new ToolExecutionPipeline();
    const finalizer = jest.fn((raw, outcome) => ({ content: 'custom' }));
    const res = await pipe.execute('fin', {}, async () => 'data', finalizer);
    expect(finalizer).toHaveBeenCalled();
    expect(res.success).toBe(true);
  });

  it('should return deny kind via direct wrap simulation', () => {
    // Verify deny helper integrates with outcome taxonomy
    const d = deny('policy violation');
    expect(d.kind).toBe('deny');
    expect(d.reason).toBe('policy violation');
  });

// ==================== Review fixes 16.12.2026 (findings 6 & 7) ====================

describe('ToolExecutionPipeline — legacy envelope normalization (finding 6)', () => {
  it('keeps the raw payload for plain { success, message, ... } envelopes (no data key)', async () => {
    const pipe = new ToolExecutionPipeline();
    const payload = { success: true, message: 'done', backups: ['a.bak'] };
    const res = await pipe.execute('plainEnvelope', {}, async () => payload);

    expect(res.success).toBe(true);
    expect(res.kind).toBe('success');
    // Payload must be preserved intact, NOT destroyed into undefined via legacy.data
    expect(res.data).toEqual(payload);
    // Default finalizer must produce non-empty content (old bug: undefined → empty)
    expect(typeof res.content).toBe('string');
    expect(res.content!.length).toBeGreaterThan(0);
    expect(res.content).toContain('done');
  });

  it('does not turn { success: false, message } into "Unknown error"', async () => {
    const pipe = new ToolExecutionPipeline();
    const payload = { success: false, message: 'disk full' };
    const res = await pipe.execute('plainFailEnvelope', {}, async () => payload);

    // No 'error' key → NOT treated as a legacy error envelope → payload preserved
    expect(res.kind).toBe('success');
    expect(res.data).toEqual(payload);
    expect(res.error).toBeUndefined();
    expect(res.content).toContain('disk full');
  });

  it('still normalizes true legacy envelopes with data/error keys', async () => {
    const pipe = new ToolExecutionPipeline();
    const ok = await pipe.execute('legacyOk', {}, async () => ({ success: true, data: 'payload-value' }));
    expect(ok.kind).toBe('success');
    expect(ok.data).toBe('payload-value');

    const pipe2 = new ToolExecutionPipeline();
    const err = await pipe2.execute('legacyErr', {}, async () => ({ success: false, error: 'boom' }));
    expect(err.kind).toBe('error');
    expect(err.error).toContain('boom');
  });
});

describe('ToolExecutionPipeline — finalizeContent invariant (finding 7)', () => {
  it('carries registered per-tool finalizer content into the result', async () => {
    const pipe = new ToolExecutionPipeline();
    pipe.registerFinalizer('summarizer', (raw) => ({
      content: `SUMMARY:${String(raw)}`,
      metadata: { finalizedBy: 'summarizer' },
    }));
    const res = await pipe.execute('summarizer', {}, async () => 'hello');

    expect(res.success).toBe(true);
    expect(res.content).toBe('SUMMARY:hello');
    expect(res.metadata).toEqual({ finalizedBy: 'summarizer' });
  });

  it('carries per-call finalizer content and metadata into the result', async () => {
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute(
      'withFinalizer', {}, async () => ({ v: 1 }),
      (raw, outcome) => ({ content: `kind=${outcome.kind}`, metadata: { seen: 'yes' } })
    );
    expect(res.content).toBe('kind=success');
    expect(res.metadata).toEqual({ seen: 'yes' });
  });

  it('falls back to defaultFinalizer when the finalizer throws (result not lost)', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
    const pipe = new ToolExecutionPipeline();
    const res = await pipe.execute(
      'throwingFinalizer', {}, async () => 'good-result',
      () => { throw new Error('finalizer exploded'); }
    );

    // The tool already succeeded — a broken finalizer must not reject/lose it
    expect(res.success).toBe(true);
    expect(res.kind).toBe('success');
    expect(res.data).toBe('good-result');
    expect(res.content).toBe('good-result'); // default finalizer output
    expect(res.metadata).toEqual({ outcome: 'success' });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('falling back to defaultFinalizer')
    );

    warnSpy.mockRestore();
  });

  it('abstain results also carry finalized content', async () => {
    const pipe = new ToolExecutionPipeline({ enableMonotonicGuard: true });
    await pipe.execute('dupT', { a: 1 }, async () => 'first');
    const res = await pipe.execute('dupT', { a: 1 }, async () => 'second');
    expect(res.kind).toBe('abstain');
    expect(typeof res.content).toBe('string');
    expect(res.content).toContain('Tool abstained');
  });
});
