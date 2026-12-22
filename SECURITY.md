# Security Guidelines

Comprehensive documentation of security features, threat models, and responsible disclosure for the AI Toolbox plugin.

---

## 📋 Table of Contents

- [Security Architecture](#security-architecture)
- [Threat Model](#threat-model)
- [Security Controls](#security-controls)
- [Input Validation](#input-validation)
- [Secure Defaults](#secure-defaults)
- [Dependency Security](#dependency-security)
- [Incident Response](#incident-response)

---

## 🏗️ Security Architecture

The AI Toolbox plugin implements a multi-layered security approach:

```
User Input → Validation Layer → Sanitization → Execution → Output
              (Zod schemas)    (Path/SQL/cmd)  (Gated)     (Truncated)
                    │                │             │           │
                    ▼                ▼             ▼           ▼
            Type & Format    Path Traversal   Category    Content Size
            Validation       Prevention       Enforcement Limits
```

### Layer 1: Input Validation (Zod Schemas)

All user inputs are validated using Zod schemas before processing:

| Parameter | Validation | Purpose |
|-----------|------------|---------|
| `file_name` | `z.string()` + path validation | Prevent empty/malformed paths |
| `max_length` | `z.number().min(1).max(50000)` | Enforce character limits |
| `pattern` (ripgrep / pattern_scan) | Rust-regex parse — invalid patterns auto-retry once as fixed strings; JS regexes pass the safety check, unsafe ones are demoted to literal | Prevent ReDoS attacks |
| `command` | Sanitization (`sanitizeCommand()`) | Block dangerous shell commands |

### Layer 2: Path Validation

All file paths pass through `validatePath()` in `src/security.ts`. The containment check shown below was previously *intended* behavior only; it is now **IMPLEMENTED** (16.12 review fix round) and mirrors the real code:

```typescript
function validatePath(userPath: string, basePath: string): boolean {
  // Empty check
  if (!userPath || !basePath) return false;

  // Fast string pre-filter (pinned behavior): reject ../ traversal and UNC paths
  const normalizedPath = userPath.replace(/\\/g, '/');
  if (normalizedPath.startsWith('../') || normalizedPath === '..' || normalizedPath.includes('/../')) return false;
  if (userPath.startsWith('\\\\') || userPath.startsWith('//')) return false;

  // CONTAINMENT (16.12 fix): resolve against basePath and require the result to land inside
  // basePath itself or one of getAllAllowedBases() = plugin root + current working directory.
  const resolved = path.resolve(basePath, userPath); // throws on malformed input → rejected
  const boundaries = [basePath, ...getAllowedBases()];
  return boundaries.some((base) => isWithinBase(resolved, base)); // case-insensitive on Windows
}
```

**DECISION (16.12 review, MEDIUM finding — `basePath` never read):** the old body ignored `basePath`, so ANY absolute path passed the gate for the ~20 fs tools calling `validatePath(path, basePath)`. Containment is now enforced, and it is evaluated against the **current working directory** (`getAllowedBases()` re-resolves `getWorkingDir()` on every call) — so `change_directory` moves the boundary with it: absolute paths inside the current wd (or the plugin root) stay allowed, absolute paths outside are rejected. `basePath` is honored as a boundary too (every production caller passes `getWorkingDir()`; test fixtures pass explicit bases). The `../`/UNC string checks stay as a fast pre-filter; the resolve step additionally catches shapes the string scan misses (e.g. `"a/../../b"`, drive-absolute escapes).

**Threats Mitigated:**
- Directory traversal (`../`, `..\\`)
- UNC path attacks (`\\\\server\\share`)
- Path normalization bypasses (string pre-checks + resolve-based containment)
- Absolute paths outside allowed bases → rejected
- Symlink abuse (indirectly via base path enforcement)

### Layer 3: Command Sanitization

Shell commands undergo multi-layer sanitization in `sanitizeCommand()`:

```typescript
function sanitizeCommand(command: string): { safe: boolean; reason?: string } {
  // Layer 1: Dangerous pattern blocking
  if (command.includes('rm -rf') || command.includes('sudo')) return { safe: false, reason: 'Dangerous command' };
  
  // Layer 2: Category enforcement
  const categories = classifyCommand(command);
  if (!isCategoryEnabled(categories)) return { safe: false, reason: 'Category disabled' };
  
  return { safe: true };
}
```

**Threats Mitigated:**
- Command injection (`;`, `&&`, `||`)
- Pipe abuse (limit to 2 pipes)
- Environment variable tampering
- Dangerous patterns (`rm -rf`, `sudo`, etc.)

### Layer 4: Category Enforcement

Tools are gated by configuration categories in `src/config.ts`:

| Category | Default State | Purpose |
|----------|--------------|---------|
| `fileSystem` | Enabled | File read/write/search operations |
| `webSearch` | Enabled | Web research tools |
| `browserAutomation` | Disabled | Prevent unauthorized browser control |
| `gitOperations` | Disabled | Require explicit opt-in for Git access |
| `executionJavaScript` | Disabled | Prevent arbitrary code execution |
| `executionPython` | Disabled | Prevent arbitrary code execution |
| `executionShell` | Disabled | Prevent shell command injection |

**God Mode Bypass:** Setting `godMode: true` enables ALL tool categories regardless of individual toggle settings. Use with extreme caution.

---

## 🎯 Threat Model

### Asset Inventory

| Asset | Sensitivity | Protection Level |
|-------|-------------|-----------------|
| User files in working directory | High | Path validation, atomic writes |
| Plugin configuration | Medium | Zod schema validation |
| Session state (JSON/msgpack) | Medium | Atomic file writes, size limits |
| Network requests | Low-Medium | SSRF protection, protocol whitelisting |

### Attack Vectors

#### 1. Directory Traversal
**Risk:** High  
**Mitigation:** `validatePath()` with base path enforcement  
**Test Case:** `file_name=../../../etc/passwd` → Should be rejected

#### 2. Command Injection
**Risk:** Critical  
**Mitigation:** `sanitizeCommand()` blocks dangerous patterns, category enforcement  
**Test Case:** `command="; rm -rf /"` → Should be blocked with reason "Dangerous command"

#### 3. ReDoS (Regex Denial of Service)
**Risk:** Medium  
**Mitigation:** Multi-layer defense against catastrophic backtracking:

1. **`isSafeRegex()` — Nested repetition detection**: Precise pattern analysis detecting genuinely dangerous structures. Patterns longer than 500 chars are rejected outright (ceiling in `isSafeRegex`). Current checks:
   - Nested repetition (`(.+)+`, `(a*)*`) — exponential backtracking risk (detected by the FIX-35c linear scans, 28.09). **16.12 fix**: group-prefix markers (`(?:`, `(?=`, `(?!`, `(?<`) are no longer false-positived as quantifiers — the `?` in them is a group prefix, not a quantifier, so ordinary `(?:…)+` patterns are no longer silently literal-demoted; real nested quantifiers like `(a+)+` and `(?:[a-z]+)+` remain rejected. Unbounded brace repeats `{n,}` now get the same star/plus treatment (both inside a group body and after a quantified group, e.g. `(a+){1,}` ≡ `(a+)+`, and in the adjacent-token run: `\d+\s*\d{1,}` is rejected); bounded `{n}` / `{n,m}` stay literal-safe per D2 (30.08 — `(a*){50}` must not be flagged).
   - Alternating groups with quantifiers (`((a|b)+)+`) — catastrophic backtracking; alternation inside a repeated group (`(a|b)+`) is rejected and demoted to literal. Safe patterns like `[a-z]+`, `^import\s+` and bounded repeats (`(a*){50}`, D2 30.08) are accepted.
   - Adjacent quantified top-level tokens (`\d+\s*\d*`, `[0-9]*[0-9]`) — exponential decomposition class from the 28.09 incident, caught by the second linear scan.
   - Hang-proof by construction: every check in the gate is linear-time (FIX-35c, 28.09) — the pre-fix clause-1 meta-regex catastrophically backtracked on ordinary patterns containing one lone unescaped `(`, blocking the event loop so no wall cap or demotion could react (28.09 18:22 + 19:15 lockups; repro pinned in `tests/security.test.ts`)

2. **`hasTopLevelAlternation()` — Top-level alternation detection** (v1.9.3; **SUPERSEDED — no longer in the codebase, verified zero hits under `src/` 28.–29.09**: superseded by the gate+demotion model — patterns failing `isSafeRegex()` are demoted to literal before any disk I/O): Character-by-character scanner tracking parenthesis depth to detect unescaped `\|` at depth 0. Patterns like `'validateImageFile\(|\.resolvedPath!|await validateImageFile'` that contain shared substrings across branches are now caught.

3. **Split-Regex Processing** (v1.9.3; **SUPERSEDED — no longer in the codebase, verified 28.–29.09**: the split mechanism was retired when `pattern_scan` moved to clean-room demote-before-I/O): When top-level alternation is detected, the pattern is split on `\|` into individual `RegExp[]`, each compiled and tested independently per line with early-exit on first match. This eliminates cross-branch backtracking entirely since each branch runs in isolation within V8's NFA engine.

4. **Literal fallback**: Patterns that fail all safety checks are converted to literal string matching (not silently dropped).

5. **Quantifier count check** (v1.9.8): `isSafeRegex()` counts total quantifiers (`+`, `*`, `?`) in the pattern — returns `false` if more than 5 quantifiers detected, preventing patterns like `(a+)(b+)(c+)(d+)(e+)(f+)` that could cause exponential backtracking.

6. **Consecutive quantified character class detection** (v1.9.8): Detects patterns with multiple consecutive quantified character classes (e.g., `[[^]]+]+[+*]`) that can trigger catastrophic backtracking in V8's NFA engine, even when nested repetition is absent.

7. **Code-signature heuristic** (REV-24 refinement, v1.9.10): Patterns pairing an unescaped `*`, `+` or `?` with C++-style signature indicators (`::`, `->`) are treated as code searches and auto-escaped to literal. Since REV-24 (28.08), a **bare `&` no longer triggers this** — it is not a JS regex metacharacter (zero backtracking risk); prose alternations like `"Backup & Restore|Git & GitHub"` stay in regex mode. Genuine code signatures containing `&` are still caught when paired with an unescaped quantifier char; forced-literal responses now carry an explanatory hint string.

8. **Hard time limits** (v1.9.9; constants as written SUPERSEDED — `GREP_SCAN_DEADLINE_MS`/`PER_REGEX_TIMEOUT_MS` no longer exist under `src/`, verified 28.–29.09): current bounds — `pattern_scan` runs under one shared wall-clock guard (`PATTERN_SCAN_MAX_RUN_MS = 3_000`) checked at every file AND directory boundary (WALK-ABORT 28.09); the standalone `ripgrep` tool under a 3 s engine watchdog (`GREP_FILES_MAX_RUN_MS = 3000`). Legacy wording: `GREP_SCAN_DEADLINE_MS = 15000` caps the total scan — overrun returns partial results with an explicit `aborted: true` flag; a per-regex budget of 500 ms (`PER_REGEX_TIMEOUT_MS`) abandons runaway candidates and continues. These gates bound wall time but cannot preempt synchronous JS mid-evaluation — see layer 9.

9. **Worker-isolated evaluation** (FIX-HANG-5, 29.–30.08): patterns the stricter `patternNeedsWorkerIsolation()` triage gate cannot cheaply PROVE safe are evaluated for the whole file inside an isolated `node:worker_threads` Worker — hard-killed via `worker.terminate()` after 2 s (`WORKER_KILL_MS = 2000`) if catastrophic backtracking is suspected; a killed file lands in `skipped_files` (reason "likely ReDoS-prone pattern") and the scan continues. Proven-safe patterns keep the inline fast path with zero overhead. This layer existed because no cooperative timer can preempt synchronous `RegExp.test()` on the main thread — only another thread could. **SUPERSEDED for `pattern_scan` (DE-STRAngle 16.–17.09):** per-file worker dispatch retired; the catastrophic-backtracking class is now excluded at the source — only `isSafeRegex`-gated patterns reach inline host-thread eval, everything else is demoted to literal BEFORE any disk I/O.

> **Native engine path (ripgrep TOOL SWAP, 14.09):** the standalone `ripgrep` tool performs file walk AND matching inside ONE worker-isolated native ripgrep process — no JS regex evaluation at all, so catastrophic backtracking is structurally absent on that path; a 3 s wall-clock watchdog terminates wedged workers (`GREP_FILES_MAX_RUN_MS = 3000`). For `pattern_scan` the equivalent guarantee is now structural: unsafe/invalid regexes are demoted to literal before any disk I/O (`demoted_to_literal`), and the scan runs under one shared wall-clock guard (3 s deadline + host signal) checked at every file AND directory boundary (WALK-ABORT 28.09) — partial results carry `aborted: true`.
**Transparency:** the standalone `ripgrep` tool reports a `pattern_mode` value (`regex`, or `fixed-strings` when an invalid Rust pattern auto-retried as fixed strings, with an explanatory hint); `pattern_scan` returns a `demoted_to_literal` flag whenever its safety check forces literal matching. Mode changes are never silent.  
**Test Case:** `pattern="((a+)+)b"` → Treated as literal string; `pattern="(a|b)+"` → Accepted as valid regex; `pattern="validateImageFile\(|\.resolvedPath!|await validateImageFile"` → Split into 3 separate regexes tested independently

#### 4. SSRF (Server-Side Request Forgery)
**Risk:** High  
**Mitigation:** URL protocol validation (`http`/`https` only), private IP / metadata / link-local blocking with hostname normalization, and manual redirect-following with per-hop re-validation (≤5 hops)  
**Test Case:** `url="file:///etc/passwd"` → Should be rejected with "Protocol not allowed"; `url="http://169.254.169.254/"` → blocked (cloud metadata); a public host redirecting to `http://127.0.0.1` → blocked at the hop

#### 5. Large File Denial of Service
**Risk:** Medium  
**Mitigation:** Size limits on file operations (10MB for save_file, 50KB for web fetch)  
**Test Case:** `save_file(content="<1GB string>")` → Should be rejected with size limit error

#### 6. Token Explosion via unbounded search output (`ripgrep` / `pattern_scan`)
**Risk:** High  
**Mitigation:** per-tool output bounding — no unbounded result stream can reach the model:
- `ripgrep` (standalone native search): **no result limits** by owner directive — long scans settle at the 3 s wall-clock watchdog (`GREP_FILES_MAX_RUN_MS = 3000`) with `aborted: true` + partial results; matched lines shaped to ~150 chars + ellipsis
- `pattern_scan`: four-layer caps — per-file size gate 256 KB, line-cap gate 10,000 lines (oversize/over-line files land in `skipped[]`, never scanned), per-file match cap 50, global cap 200 (`stats.truncated = true` when hit); matched lines truncated at 300 chars by default

**Test Case:** `ripgrep(pattern=".")` over a large tree → settles at the 3 s watchdog with partial results + abort hint; `pattern_scan(maxTotalMatches=1)` → capped by its global limit with `stats.truncated = true`

---

## 🛡️ Security Controls

### 1. Input Validation

All user inputs are validated using Zod schemas before processing:

```typescript
// Example from fileSystemTools.ts
parameters: {
  file_name: z.string().describe('The name of the file to read'),
  max_length: z.number().int().min(1).max(50000).optional().default(5000),
}

// Example from executionTools.ts
parameters: {
  javascript: z.string(), // Dangerous pattern detection applied in implementation
  timeout_seconds: z.number().min(0.1).max(60).optional().default(5),
}
```

**Validation Rules Applied:**
- Type checking (string, number, boolean)
- Range validation (min/max values)
- Pattern matching (Rust-regex parse with one fixed-string retry for ripgrep; JS regex safety check with literal demotion for pattern_scan)
- Length limits (character counts for content parameters)

### 2. Path Validation

All file paths pass through `validatePath()` before any filesystem operation:

```typescript
// In security.ts (16.12 fix: containment enforced, not just intended)
export function validatePath(userPath: string, basePath: string): boolean {
  if (!userPath || !basePath) return false;

  // Fast string pre-filter: ../ traversal and UNC rejection
  const normalizedPath = userPath.replace(/\\/g, '/');
  if (normalizedPath.startsWith('../') || normalizedPath === '..' || normalizedPath.includes('/../')) return false;
  if (userPath.startsWith('\\\\') || userPath.startsWith('//')) return false;

  // CONTAINMENT: resolve against basePath, require landing inside basePath
  // or one of getAllAllowedBases() (plugin root + current working dir)
  let resolved: string;
  try { resolved = path.resolve(basePath, userPath); } catch { return false; }
  const boundaries = [basePath, ...getAllowedBases()];
  return boundaries.some((base) => isWithinBase(resolved, base));
}

// Helper to check if path is within allowed boundaries (case-insensitive on Windows)
function isWithinBase(candidate: string, base: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const c = norm(path.resolve(candidate));
  const b = norm(path.resolve(base));
  if (c === b) return true;
  return c.startsWith(b + path.sep) || c.startsWith(b + '/');
}
```

**Edge Cases Handled:**
- Empty paths → Rejected
- UNC paths (`\\server\share`) → Rejected
- Relative paths with `..` traversal → Rejected by string pre-check AND caught by resolve-based containment
- Absolute paths outside allowed bases → Rejected (true since the 16.12 containment fix)

### 3. Command Sanitization

Shell commands undergo multi-layer sanitization:

```typescript
// In security.ts
export function sanitizeCommand(command: string): { safe: boolean; reason?: string } {
  // Layer 1: Dangerous pattern blocking
  const dangerousPatterns = [
    /rm\s+-rf/i,           // Mass deletion
    /sudo\s+/i,            // Privilege escalation
    /;\s*exit\b/i,         // Session termination
    /\$\(/i,               // Command substitution
    /`[^`]+`/i,            // Backtick command execution
  ];
  
  for (const pattern of dangerousPatterns) {
    if (pattern.test(command)) return { safe: false, reason: 'Dangerous command detected' };
  }
  
  // Layer 2: Pipe and semicolon limits
  const pipeCount = (command.match(/\|/g) || []).length;
  if (pipeCount > 2) return { safe: false, reason: 'Too many pipes' };
  
  const semiCount = (command.match(/;/g) || []).length;
  if (semiCount > 1) return { safe: false, reason: 'Too many semicolons' };
  
  // Layer 3: Category enforcement (checked in toolsProvider.ts)
  return { safe: true };
}
```

### 4. Code Execution Guard (JavaScript/Python) — Source-Text Blocklist, NOT a Sandbox

> **Honesty note (16.12 review fix):** `run_javascript` and `run_python` are gated by a **source-text blocklist**, not a security sandbox. The check rejects common dangerous literals before spawning the interpreter, but it is trivially bypassable: string-concatenated module names (e.g. building `"child_proc" + "ess"`), dynamic requires, and unrestricted `fs`/`open()` access all remain possible. Tool descriptions no longer claim "sandbox" or "isolated VM" — they state the blocklist and its limits explicitly. Only run code you have reviewed; treat generated snippets as untrusted.

Execution tools block dangerous patterns in the source text before running code:

**JavaScript blocklist (`executionTools.ts`):**
```typescript
const dangerousPatterns = [
  /\beval\s*\(/i,               // Code injection
  /\bexec\s*\(/i,               // Code execution
  /Function\s*\(/i,             // Function constructor (eval alternative)
  /String\.fromCharCode\s*\(/i, // fromCharCode bypass
  /__proto__/i,                 // Prototype pollution
  /require\.resolve/i,          // Module resolution abuse
  /\bchild_process\b/i,         // Process spawning
  /os\.system/i,                // OS command execution
  /os\.popen/i,                 // OS pipe execution
  /\bnet\./i,                   // Raw network access
  /\bhttp\s*[.(]/i,             // HTTP requests
  /\bdns\./i,                   // DNS resolution
];

for (const pattern of dangerousPatterns) {
  if (pattern.test(code)) return { success: false, error: `Dangerous code detected` };
}
```

**Python blocklist (`executionTools.ts`):**
```typescript
const dangerousPatterns = [
  /\bimport\s+os\b/i,
  /\bfrom\s+os\s+import\b/i,
  /\bimport\s+subprocess\b/i,
  /\bfrom\s+subprocess\s+import\b/i,
  /\bimport\s+shutil\b/i,
  /__import__\s*\(/i,
  /\beval\s*\(/i,
  /\bexec\s*\(/i,
  /os\.system/i,
  /os\.popen/i,
];

for (const pattern of dangerousPatterns) {
  if (pattern.test(code)) return { success: false, error: `Dangerous Python import detected` };
}
```

**Residual risk (by design, documented):** the blocklist scans the source text only. `importlib.import_module("os")`, `[].constructor.constructor(...)`, or plain `fs.readFileSync` calls are not caught. Real isolation would require a VM/worker jail or OS-level sandboxing, which this plugin does not provide.

### 5. SQL Injection Prevention (query_database)

`query_database` enforces read-only behavior **four ways** (16.12 review fix round, FINDING 5/6):

1. **SQL-level guard, twice**: `validateSQLQuery()` in `src/security.ts` (still exported and called by the tool) accepts only statements starting with `SELECT` or `PRAGMA`, rejects dangerous keywords (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `CREATE`, `REPLACE`, `TRUNCATE`, `GRANT`, `REVOKE`) and any semicolons; `assertReadOnlyStatement()` in `src/tools/databaseTools.ts` then re-checks locally (load-bearing even if `validateSQLQuery` is mocked): single statement only — **no semicolons at all** (trailing `;` included) — and only `SELECT` or read-only `PRAGMA`; PRAGMA statements that assign values (`= value` / `TO value`) and known mutating PRAGMAs (`writable_schema`, `journal_mode`, `optimize`, `mmap_size`, `memory_size`, `cache_size`, `temp_store`, `busy_timeout`) are rejected.
2. **Connection-level**: `DatabaseSync` is opened with `{ readOnly: true }` (verified live on Node v26.13.0 — writes throw "attempt to write a readonly database"; older runtimes may ignore the option, so the SQL guard above is the load-bearing layer and this is defense-in-depth).
3. **Path-level**: `resolveDbPath()` requires `db_path` to be `:memory:` (default) or to resolve **inside the current working directory** — no opening arbitrary DB files elsewhere on the machine.
4. **Result cap**: rows are capped at `MAX_RESULT_ROWS = 1000` (row-at-a-time `iterate()` where available, `all()+slice` fallback); the envelope reports `rowLimit` and `truncated` when the cap is hit.

```typescript
// In security.ts (still exported; databaseTools.ts layers assertReadOnlyStatement on top)
export function validateSQLQuery(query: string): { valid: boolean; reason?: string } {
  const trimmed = query.trim().toUpperCase();
  if (!trimmed.startsWith('SELECT') && !trimmed.startsWith('PRAGMA')) {
    return { valid: false, reason: 'Only SELECT and PRAGMA queries are allowed' };
  }
  const dangerousSQLKeywords = [/\bDROP\b/i, /\bDELETE\b/i, /\bUPDATE\b/i, /\bINSERT\b/i,
    /\bALTER\b/i, /\bCREATE\b/i, /\bREPLACE\b/i, /\bTRUNCATE\b/i, /\bGRANT\b/i, /\bREVOKE\b/i];
  for (const keyword of dangerousSQLKeywords) {
    if (keyword.test(trimmed)) return { valid: false, reason: `Dangerous SQL operation detected: ${keyword.source}` };
  }
  if ((trimmed.match(/;/g) || []).length > 0) return { valid: false, reason: 'Multiple SQL statements detected' };
  return { valid: true };
}
```

### 6. SSRF Protection (HTTP Client)

URL validation prevents access to internal/private resources, and redirects are followed **manually** so no hop can escape the guard (16.12 review fix round, Finding 2):

```typescript
// In httpClientTools.ts — also reused by browserAutomationTools.ts for every page.goto / browser_open_page URL
function normalizeHostname(raw: string): string {
  let h = raw.toLowerCase().trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1); // IPv6 literal brackets
  while (h.endsWith('.')) h = h.slice(0, -1);                    // trailing dots ("localhost.")
  return h;
}

function validateUrl(url: string): { valid: boolean; error?: string } {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { valid: false, error: `Only HTTP/HTTPS protocols are allowed` };
  }
  const hostname = normalizeHostname(parsed.hostname); // trailing dots + [::1] brackets normalized first
  const blockedPatterns = [
    /^127\./,           // localhost
    /^10\./,            // 10.0.0.0/8
    /^172\.1[6-9]\./, /^172\.2[0-9]\./, /^172\.3[0-1]\./, // 172.16.0.0/12
    /^192\.168\./,      // 192.168.0.0/16
    /^0\.0\.0\.0$/,     // 0.0.0.0
    /^localhost$/,      // localhost hostname (trailing-dot form normalized above)
    /^169\.254\./,      // link-local — includes cloud metadata 169.254.169.254
    /^::1$/,            // IPv6 loopback (bracket form normalized above)
    /^fe80:/,           // IPv6 link-local
  ];
  if (blockedPatterns.some(pattern => pattern.test(hostname))) {
    return { valid: false, error: `Access to ${parsed.hostname} is blocked for security reasons` };
  }
  return { valid: true };
}

// Manual redirect-follow: fetch's default redirect:'follow' would let any public server
// 302 to http://127.0.0.1 (e.g. LM Studio's own API) — the old guard was defeated by that hop.
const MAX_REDIRECT_HOPS = 5;

async function fetchWithSsrfGuards(url: string, init: RequestInit): Promise<Response> {
  let currentUrl = url; let currentInit = init;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const response = await fetch(currentUrl, { ...currentInit, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response; // redirect without Location — hand back as-is
      const nextUrl = new URL(location, currentUrl).toString();
      const validation = validateUrl(nextUrl);            // re-validate EVERY hop
      if (!validation.valid) throw new Error(`Redirect blocked: ${validation.error}`);
      currentUrl = nextUrl;
      if (response.status === 303) currentInit = { ...currentInit, method: 'GET', body: undefined }; // 303 → GET, no body
      continue;
    }
    const validation = validateUrl(currentUrl);           // validate the FINAL URL before the body is read
    if (!validation.valid) throw new Error(validation.error);
    return response;
  }
  throw new Error(`Too many redirects (limit ${MAX_REDIRECT_HOPS})`);
}
```

Response bodies are also read under a bounded budget (`MAX_HTTP_BODY_CHARS = 500_000`) during transfer, so an oversized payload cannot OOM the process.

---

## 🔐 Secure Defaults

### Tool Gating Defaults

All dangerous tool categories are **disabled by default**:

| Category | Default State | Rationale |
|----------|--------------|-----------|
| `browserAutomation` | `false` | Prevent unauthorized browser control |
| `gitOperations` | `false` | Require explicit opt-in for Git access |
| `databaseQueries` | `false` | Prevent accidental database modifications |
| `executionJavaScript` | `false` | Prevent arbitrary code execution |
| `executionPython` | `false` | Prevent arbitrary code execution |
| `executionShell` | `false` | Prevent shell command injection |
| `subagentsEnabled` | `false` | Delegated child runs stay off until explicitly enabled — child gets a read-only-by-default tool allowlist, no recursion |

### Size Limits Defaults

Conservative defaults prevent resource exhaustion:

| Operation | Default Limit | Rationale |
|-----------|--------------|-----------|
| File read (`max_length`) | 5,000 chars | Balance between utility and memory usage |
| File write (`save_file`) | 10 MB | Prevent disk exhaustion |
| Web fetch (`fetch_web_content`) | 50 KB | Prevent OOM from large pages |
| ripgrep wall-clock bound | 3 s watchdog, then abort + partial results (no result limits) | Prevent runaway scans / token explosion |
| matched-line shaping | ~150 chars + ellipsis (ripgrep engine default); 300 chars default `matchLineLength` (pattern_scan) | Balance readability and token economy |
| `create_backup` (16.12) | 100 MiB per file + 512 MiB total uncompressed (`BACKUP_SIZE_LIMITS`); zipping is async (fflate `zipAsync`) so compression cannot block the event loop | Hard bound instead of full-buffer unbounded zip |
| `query_database` (16.12) | 1,000-row result cap (`MAX_RESULT_ROWS`); envelope reports `rowLimit`/`truncated` | No full-table buffering into the response |
| `rag_index_files` (16.12) | Per-call ceilings: 500 files / 10,000 chunks (`MAX_INDEX_FILES_PER_CALL` / `MAX_INDEX_CHUNKS_PER_CALL`); re-index dedupes by file path (previous entries replaced, not duplicated) | Bound scan-work per call; reported via truncation flags, never silent |
| `pattern_scan` (16.12) | 16 MB hard ceiling on caller-supplied `maxFileSizeBytes` (`MAX_SCAN_FILE_SIZE_BYTES`); clamping reported via `clampedParams`, serialized as `clamped_params` in the tool envelope | Caller-defeatable ceilings closed; never silently applied |
| Regex patterns via `isSafeRegex()` (16.12) | 500-char pattern ceiling — longer patterns rejected | Bounds the linear safety scan |

---

## 📦 Dependency Security

### Vulnerability Management

All dependencies are regularly audited for known vulnerabilities:

```bash
# Check for outdated packages with security issues
npm audit

# Update vulnerable dependencies
npm update
```

### Recent Security Fixes

| Date | Package | Issue | Fix Applied |
|------|---------|-------|-------------|
| 2026-05-31 | `glob` v10.3.10 → v13.0.6 | CVE-2025-64756 (command injection) | Upgraded to patched version via overrides |
| 2026-05-31 | `uuid` v8.x → v11.0.4 | Math.random weakness deprecation | Upgraded to cryptographically secure implementation |

### Overrides in package.json

```json
{
  "overrides": {
    "glob": "^13.0.6",
    "uuid": "^11.0.4"
  }
}
```

---

## 🚨 Incident Response

### Reporting Security Issues

If you discover a security vulnerability:

1. **Do NOT** create a public issue or pull request
2. Contact the maintainers privately via GitHub issues with `[SECURITY]` in title
3. Provide detailed reproduction steps and impact assessment
4. Allow reasonable time for fix before public disclosure

### Response Timeline

| Stage | Target Timeframe |
|-------|-----------------|
| Acknowledge receipt | 24 hours |
| Assess severity | 48 hours |
| Develop fix | 7 days (critical), 30 days (medium) |
| Release patch | Within SLA timeframe |

### Security Audit Checklist

For each new feature or tool:

- [ ] Input validation using Zod schemas
- [ ] Path traversal prevention via `validatePath()`
- [ ] Command sanitization for shell operations
- [ ] Category gating enabled in config
- [ ] Size limits enforced on all parameters
- [ ] Documentation includes security warnings where applicable
- [ ] Tests cover edge cases and attack vectors

---

## 📝 Notes

This security documentation is based on the actual implementation in `src/security.ts` and individual tool modules. All security controls are actively enforced at runtime, not just documented.

For questions about security features or to report vulnerabilities, please contact the maintainers through secure channels.
