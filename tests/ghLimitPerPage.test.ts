/**
 * FINDING 2 FIX (2026-12-16 review) regression pins: gh_list_issues / gh_list_prs limit → per_page.
 *
 * Before the fix, the tools accepted a limit parameter but never passed it to the GitHub API — results
 * were silently capped at the API default (30) while the envelope claimed the requested limit. The fix
 * appends &per_page=${limit} to the REST endpoint. Pinned here by intercepting global.fetch and asserting
 * the URL actually carries per_page.
 *
 * Repo/token resolution is fed via GITHUB_REPOSITORY / GITHUB_TOKEN env (getRepoName priority 1 and
 * requireGitHubToken env branch) — no filesystem fixtures, no real network. Env is restored afterAll
 * (jest runs files in one worker process — leaking env would poison other suites).
 */

import { registerGitTools } from '../src/tools/gitGithubTools';
import { DEFAULT_CONFIG } from '../src/config';
import type { Tool } from '@lmstudio/sdk';

const savedEnv = {
  GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
};

describe('gh list tools pass limit to the API (FINDING 2)', () => {
  let tools: Tool[];

  beforeAll(() => {
    process.env.GITHUB_REPOSITORY = 'octo/demo';
    process.env.GITHUB_TOKEN = 'test-token';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([{ number: 1 }, { number: 2 }]),
      text: jest.fn().mockResolvedValue(''),
    });
    tools = registerGitTools(DEFAULT_CONFIG);
  });

  afterAll(() => {
    // Restore exactly (including unset) — one worker process serves every suite.
    for (const key of ['GITHUB_REPOSITORY', 'GITHUB_TOKEN'] as const) {
      const original = savedEnv[key];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });

  const fetchUrl = (callIndex = 0): string =>
    String((global.fetch as jest.Mock).mock.calls[callIndex]?.[0]);

  const callImpl = (name: string, params: Record<string, unknown>): Promise<any> =>
    (tools.find(t => t.name === name)!.implementation as (p: unknown) => Promise<any>)(params);

  test('gh_list_issues appends per_page=<limit> to the API call', async () => {
    (global.fetch as jest.Mock).mockClear();
    const result = await callImpl('gh_list_issues', { state: 'open', limit: 50 });
    expect(result.success).toBe(true);
    expect(fetchUrl()).toContain('/repos/octo/demo/issues?');
    expect(fetchUrl()).toContain('per_page=50');
  });

  test('gh_list_issues defaults to per_page=20 when no limit is given', async () => {
    (global.fetch as jest.Mock).mockClear();
    await callImpl('gh_list_issues', { state: 'open' });
    expect(fetchUrl()).toContain('per_page=20');
  });

  test('gh_list_prs appends per_page=<limit> to the API call', async () => {
    (global.fetch as jest.Mock).mockClear();
    const result = await callImpl('gh_list_prs', { state: 'open', limit: 100 });
    expect(result.success).toBe(true);
    expect(fetchUrl()).toContain('/repos/octo/demo/pulls?');
    expect(fetchUrl()).toContain('per_page=100');
  });

  test('labels filter still coexists with per_page', async () => {
    (global.fetch as jest.Mock).mockClear();
    await callImpl('gh_list_issues', { state: 'open', labels: ['bug'], limit: 25 });
    expect(fetchUrl()).toContain('per_page=25');
    expect(fetchUrl()).toContain('labels=bug');
  });
});