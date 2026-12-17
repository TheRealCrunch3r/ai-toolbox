/**
 * Tests for src/lmStudioApi.ts — review 16.12.2026 findings 1 & 2:
 *  - Finding 1: API-server probe must verify LM Studio identity before accepting a
 *    localhost base URL (fetchTokenCount POSTs the FULL conversation to it).
 *  - Finding 2: non-finite token fields must be rejected, never added to session
 *    totals (NaN poisoning would be permanent).
 */

type FakeResponseInit = {
  ok?: boolean;
  status?: number;
  body?: unknown;
  contentType?: string | null;
  jsonThrows?: boolean;
};

function makeFetchMock(routes: Array<{ urlPattern: RegExp; method?: string; response: FakeResponseInit }>) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const fn = jest.fn(async (url: string | URL, init?: RequestInit) => {
    const urlString = String(url);
    const method = init?.method ?? 'GET';
    calls.push({ url: urlString, method, body: init?.body });
    for (const route of routes) {
      if (route.urlPattern.test(urlString) && (!route.method || route.method === method)) {
        const r = route.response;
        const status = r.status ?? (r.ok === false ? 500 : 200);
        const ok = r.ok ?? true;
        return {
          ok,
          status,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === 'content-type' ? (r.contentType === null ? null : r.contentType ?? 'application/json') : null,
          },
          json: () => {
            if (r.jsonThrows) return Promise.reject(new Error('not json'));
            return Promise.resolve(r.body);
          },
          text: () => Promise.resolve(typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
        };
      }
    }
    // Default: connection refused
    throw new Error(`ECONNREFUSED ${urlString}`);
  });
  return { fn, calls };
}

/** Load a FRESH module instance per test — module-level apiBaseUrl/sessionState are module-scoped. */
function loadFreshApi(): any {
  let mod: any;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('../src/lmStudioApi');
  });
  return mod;
}

let consoleSpy: { log: jest.SpyInstance; warn: jest.SpyInstance; error: jest.SpyInstance };

beforeEach(() => {
  consoleSpy = {
    log: jest.spyOn(console, 'log').mockImplementation(),
    warn: jest.spyOn(console, 'warn').mockImplementation(),
    error: jest.spyOn(console, 'error').mockImplementation(),
  };
});

afterEach(() => {
  consoleSpy.log.mockRestore();
  consoleSpy.warn.mockRestore();
  consoleSpy.error.mockRestore();
  jest.restoreAllMocks();
});

describe('detectApiServer — probe identity check (finding 1)', () => {
  test('rejects a localhost service returning 200 with a non-LM-Studio JSON shape', async () => {
    const { fn } = makeFetchMock([
      { urlPattern: /\/v1\/models$/, response: { body: { message: 'hello from some other service' } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const baseUrl = await api.detectApiServer();

    expect(baseUrl).toBeNull();
    expect(api.isApiAvailableFlag()).toBe(false);
  });

  test('rejects non-JSON 200 responses (HTML pages, empty bodies)', async () => {
    const { fn } = makeFetchMock([
      { urlPattern: /:1234\/v1\/models$/, response: { contentType: 'text/html', body: '<html>dev server</html>' } },
      { urlPattern: /:8080\/v1\/models$/, response: { jsonThrows: true } },
      { urlPattern: /:3000\/v1\/models$/, response: { body: 'plain text' } },
      { urlPattern: /:5000\/v1\/models$/, response: { body: 'plain text' } },
      { urlPattern: /:8000\/v1\/models$/, response: { body: 'plain text' } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    expect(await api.detectApiServer()).toBeNull();
  });

  test('rejects a data array when the object marker says it is not a model list', async () => {
    const { fn } = makeFetchMock([
      { urlPattern: /\/v1\/models$/, response: { body: { object: 'config', data: [{ anything: 1 }] } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    expect(await api.detectApiServer()).toBeNull();
  });

  test('accepts the LM Studio list shape { object: "list", data: [...] }', async () => {
    const { fn } = makeFetchMock([
      { urlPattern: /:1234\/v1\/models$/, response: { body: { object: 'list', data: [{ id: 'llama-3', object: 'model' }] } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const baseUrl = await api.detectApiServer();

    expect(baseUrl).toBe('http://localhost:1234');
    expect(api.isApiAvailableFlag()).toBe(true);
  });

  test('accepts the models-array shape and skips non-identity ports', async () => {
    const { fn } = makeFetchMock([
      { urlPattern: /:1234\/v1\/models$/, response: { body: { message: 'not lm studio' } } },
      { urlPattern: /:8080\/v1\/models$/, response: { body: { models: [{ name: 'lmstudio-model' }] } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const baseUrl = await api.detectApiServer();

    expect(baseUrl).toBe('http://localhost:8080');
  });

  test('fetchTokenCount NEVER POSTs the conversation to an unverified service', async () => {
    // Any service answering 200 on /v1/models must not receive chat payloads.
    const { fn, calls } = makeFetchMock([
      { urlPattern: /\/v1\/models$/, response: { body: { hello: 'world' } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'SECRET conversation content' }]);

    expect(result).toBeNull();
    const postCalls = calls.filter(c => c.method === 'POST');
    expect(postCalls.length).toBe(0); // no chat POST to any localhost service
    const bodyStrings = calls.map(c => String(c.body ?? ''));
    expect(bodyStrings.some(b => b.includes('SECRET conversation content'))).toBe(false);
  });
});

describe('fetchTokenCount — NaN guards on session totals (finding 2)', () => {
  const modelsRoute = { urlPattern: /\/v1\/models$/, response: { body: { object: 'list', data: [{ id: 'm' }] } } };

  test('native stats with missing numeric fields → rejected, session total stays finite', async () => {
    const { fn } = makeFetchMock([
      modelsRoute,
      // stats object exists but input_tokens / total_output_tokens are missing
      { urlPattern: /\/api\/v1\/chat$/, response: { body: { model_instance_id: 'm', output: [], stats: {} } } },
      // fallback also fails so we get a clean null
      { urlPattern: /\/v1\/chat\/completions$/, response: { ok: false, status: 500, body: { error: 'no' } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'hi' }]);

    expect(result).toBeNull();
    const total = api.getSessionTotalTokens();
    expect(Number.isFinite(total)).toBe(true); // old code: NaN forever
    expect(total).toBe(0);
  });

  test('native stats with non-numeric fields → rejected', async () => {
    const { fn } = makeFetchMock([
      modelsRoute,
      { urlPattern: /\/api\/v1\/chat$/, response: { body: { model_instance_id: 'm', output: [], stats: { input_tokens: 'twelve', total_output_tokens: null } } } },
      { urlPattern: /\/v1\/chat\/completions$/, response: { ok: false, status: 500, body: { error: 'no' } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'hi' }]);

    expect(result).toBeNull();
    expect(api.getSessionTotalTokens()).toBe(0);
  });

  test('OpenAI-compat usage without total_tokens → rejected, session total stays finite', async () => {
    const { fn } = makeFetchMock([
      modelsRoute,
      // native endpoint fails (404) so the fallback path runs
      { urlPattern: /\/api\/v1\/chat$/, response: { ok: false, status: 404, body: { error: 'not found' } } },
      // usage present but total_tokens missing
      { urlPattern: /\/v1\/chat\/completions$/, response: { body: { id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'hi' }]);

    expect(result).toBeNull();
    expect(Number.isFinite(api.getSessionTotalTokens())).toBe(true);
    expect(api.getSessionTotalTokens()).toBe(0);
  });

  test('valid native response produces finite totals and updates session state', async () => {
    const { fn } = makeFetchMock([
      modelsRoute,
      { urlPattern: /\/api\/v1\/chat$/, response: { body: { model_instance_id: 'm', output: [], stats: { input_tokens: 100, total_output_tokens: 25, reasoning_output_tokens: 3 } } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'hi' }]);

    expect(result).not.toBeNull();
    expect(result.totalTokens).toBe(125);
    expect(api.getSessionTotalTokens()).toBe(125);
    expect(Number.isFinite(api.getSessionTotalTokens())).toBe(true);
  });

  test('valid OpenAI-compat fallback response produces finite totals', async () => {
    const { fn } = makeFetchMock([
      modelsRoute,
      { urlPattern: /\/api\/v1\/chat$/, response: { ok: false, status: 404, body: { error: 'not found' } } },
      { urlPattern: /\/v1\/chat\/completions$/, response: { body: { id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 } } } },
    ]);
    global.fetch = fn as any;

    const api = loadFreshApi();
    const result = await api.fetchTokenCount([{ role: 'user', content: 'hi' }]);

    expect(result).not.toBeNull();
    expect(result.totalTokens).toBe(52);
    expect(api.getSessionTotalTokens()).toBe(52);
  });
});