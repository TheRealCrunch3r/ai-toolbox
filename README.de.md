<div align="center">
<a href="README.md">English</a> · <b>Deutsch</b> · <a href="README.es.md">Español</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a><br/>
<h1>AI Toolbox — All-in-One autonomes KI-Agenten- & Tool-Plugin für lokale LLMs in LM Studio</h1><hr/>
<b>124 Tools. Ein Plugin. Keine Cloud nötig.</b> Das vollständigste LM-Studio-Hub-Plugin — macht jedes lokale Modell zu einem fähigen, selbstverwaltenden AI-Agenten mit **Skills** (globale Anweisungspacks) und **Subagents** (Aufgaben-Delegation).<br/>Selbstverwaltender Kontext hält Marathon-Sessions am Leben · ein Plugin, kein Glue-Code, standardmäßig vollständig offline.
<br/><a href="#"><img src="https://img.shields.io/badge/version-v1.9.36-2f80ed?style=plastic" alt="version v1.9.36"/></a> <a href="#die-waffenkammer-124-tools-über-alle-familien-alles-zum-umschalten"><img src="https://img.shields.io/badge/tools-124%20ready--made-7c3aed?style=plastic" alt="tools 124 ready-made"/></a> <a href="#schnellstart-2-minuten"><img src="https://img.shields.io/badge/tests-132%20suites%20%C2%B7%201938%20green-3fb950?style=plastic" alt="tests 132 Suiten · 1938 green"/></a> <a href="#"><img src="https://img.shields.io/badge/LM%20Studio-Hub%20plugin-e84393?style=plastic" alt="LM Studio Hub plugin"/></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/TheRealCrunch3r/ai-toolbox?style=plastic" alt="license MIT (live-verified from LICENSE)"/></a> <a href="#"><img src="https://img.shields.io/badge/runtime-Node%20%E2%89%A5%2020-83cd29?style=plastic&logo=node.js" alt="runtime Node ≥ 20"/></a><br/>
<b>Docs:</b> <a href="DOCUMENTATION.md">Documentation</a> · <a href="QUICK_START.md">Quick Start</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="TOOLS_REFERENCE.md">Tool Reference</a> · <a href="CHANGELOG_v5.md">Changelog</a><br/>
<a href="CONTRIBUTING.md">Contributing</a> · <a href="SECURITY.md">Security</a><br/>
<br>
<b>🚀 Einfache Installation:</b> <a href="https://lmstudio.ai/crunch3r/ai-toolbox">AI Toolbox aus dem LM Studio Hub</a> <br> OR </br>
<code>Installation: den <b>dist/</b>-Ordner in LM Studio kopieren → unter Plugins aktivieren (Node.js 20+)</code>
<br>
</div>


**KI-Agenten-Toolkit für LM Studio** — 124 lokale LLM-Tools: Dateibearbeitung, Codebase-Suche, RAG, Browser-Automatisierung, Git & GitHub, Skills, Subagents.

**124 Tools. Ein Plugin. Keine Cloud nötig.** Das vollständigste Plugin im LM Studio Hub — verwandelt jedes lokale Modell in einen fähigen, selbstverwaltenden KI-Agenten mit sicherer Dateibearbeitung, hang-sicherer Codebase-Suche, Hintergrund-Builds, headloser Browser-Automatisierung, Git- & GitHub-Workflows, OCR, Chart-Erstellung und semantischem RAG, **Skills** (globale Anweisungspacks), **Subagents** (Aufgaben-Delegation); **selbstverwaltender Kontext** hält Marathon-Sitzungen am Leben. Ein Plugin, null Klebcode, standardmäßig vollständig offline.

> `v1.9.36` · `124 fertige Tools` · `1938 Tests grün (132 Suiten)` · `5 Lokalisationen` · `MIT` · `Node 20+`

<div align="center"><table><tr><td style="border-left:4px solid #2ea043; padding:8px 16px;"><b>🆕 Neu in v1.9.36: Phantom-Delta-Fix + Klartext-Lesen</b><br/>Der Kontext-Footer und die Budget-Guards projizieren jetzt durch eine gemeinsame zipper-effektive Fusionsregel — ein verworfenes überdimensioniertes Tool-Ergebnis kann Footer- und Budget-Zahlen nicht mehr aufblähen (Phantom-Delta-Inflation), der Solo-Modus bleibt byte-identisch. Dazu liest `read_document` jetzt 27 Klartext-Formate (.txt, .md, .json, Code- &amp; Konfigurationsdateien) aus Anhängen oder Festplatte — durch einen strengen UTF-8-Decoder mit fail-loud Binärierkennung. Kanon: 132 Suiten / 1938 Tests.</td></tr></table></div>

<div align="center"><table><tr><td style="border-left:4px solid #a371f7; padding:8px 16px;"><b>🧩 Neu in v1.9.29: Skills</b><br/>Globale <code>SKILL.md</code>-Anweisungspacks — kompakter Katalog pro Turn injiziert, volle Anweisungen auf Abruf (<code>list_skills</code> · <code>load_skill</code> · <code>manage_skills</code>). 19 Starter-Packs eingebunden. Per-Turn <code>🧩 Skill verwendet:</code>-Indikator.</td></tr></table></div>

> ⚠️ **Übersetzung** — Deutsche Fassung von [README.md](README.md). Englisch ist die maßgebliche Version (canonical); bei Abweichungen gilt README.md. Diese Datei bei Änderungen am Original mit synchronisieren.

<div align="center"><table><tr><td style="border-left:4px solid #d1242f; padding:8px 16px;"><b>⚠️ LM Studio unterstützt KEINE automatischen Updates.</b><br/>Bei Problemen zuerst manuell aktualisieren: aktuelle Version entfernen und vom Plugin-Website neu herunterladen. Beachten Sie, dass LM Studio selbst bei veralteter Version einen „bereits installiert"-Hinweis anzeigen kann.</td></tr></table></div>

## Inhalt

[Warum AI Toolbox (im Vergleich zu anderen Plugins)] · [Direktvergleich] · [Funktionen im Überblick] · [Schnellstart (2 Minuten)] · [Konfiguration & Tool-Umschalter — volle Kontrolle, null Code] · [Sicherheitslage — gebaut wie es wichtig ist] · [Architektur für Neugierige] · [Waffenkammer: 124 Tools] · [Release-Highlights — vollständiger Verlauf → CHANGELOG_v5.md — aktiv; v1–v4 in docs/history/]

*Verzeichnisliste ohne Ankerlinks; die Sektionstitel entsprechen den Überschriften weiter unten.*

---

## Warum AI Toolbox (im Vergleich zu anderen LM Studio-Plugins)

*Neu befragt am 21.12.2026 über indexierte LM Studio-Hub-Seiten (Capability-Suchen + Seiten der nächsten Konkurrenten). Die Hub-Browse-UI ist login-geschützt und es gibt keine öffentliche Katalog-API, daher werden die Zählungen der August-2026-Umfrage (~115 / ~40 / 9) **nicht** übernommen. Bei den Konkurrenten werden Forks von AI Toolbox und von Beledarians Tools nicht mitgezählt; sie werden genannt, wo sie relevant sind.*
**Legende:** 🥇 kein unabhängiger (nicht-forkender) Konkurrent in dieser Prüfung gefunden · ⭐ selten unter unabhängigen Plugins · 🛡️ herausragende Sicherheits-Engineering

### 🌟 Headline-Features — Kein Konkurrent hat beide

**Skills** (v1.9.29) — Globale `SKILL.md`-Anweisungspacks mit progressiver Preisgabe. Kompakter Katalog pro Turn injiziert, volle Anweisungen auf Abruf. 19 Starter-Packs eingebunden (Dokumentation, Debugging, Planung, Security-Review, Testing…). Per-Turn `🧩 Skill verwendet:`-Indikator zeigt welches Skill gefeuert hat. Toggle: `skills` (default ON).

**Subagents** (v1.9.30) — `delegate_task` shippt eine selbstständige Teilaufgabe an einen isolierten Child-Run mit eigener eingeschränkter Tool-Allowlist (standardmäßig schreibgeschützt, Writes gegated durch `allow_writes`). Parallele Ausführung bis zu 8 gleichzeitig, konfigurierbare Timeouts (10s–10min), Iterations-Caps (1–50). Anleitung: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

*Kein unabhängiges Plugin in der Hub-Prüfung bietet sowohl Skills als auch Subagent-Delegation. AI Toolbox ist das einzige Plugin mit beidem.*

| Fähigkeit | Was es für Sie tut | Stellung im Feld |
|---|---|---|
| 🧠 **Selbstverwaltender Kontext** (`AutoTracker` + `ContextGuard`) | Token-Schwellen feuern *mitten in der Tool-Kette* (75 % / 90 %), fassen das Gespräch automatisch zusammen und komprimieren es vor dem Overflow — lange Agenten-Sitzungen funktionieren weiter statt zu sterben. Projekt-Keyword-Erkennung in der Prompt-Pipeline. | ⭐ Dedizierte Kontext-Kompressoren existieren inzwischen (z. B. `rootmonster/context-compressor`: schwellengetrieben, mitten in der Aufgabe) — dieses ist in dasselbe Plugin wie der Memory-Tracker eingebaut und feuert mitten in der Tool-Kette |
| 🧩 **Skills** (`list_skills` · `load_skill` · `manage_skills`) | Globale `SKILL.md`-Anweisungspacks — kompakter Katalog pro Turn injiziert, volle Anweisungen auf Abruf. 19 Starter-Packs eingebunden (Dokumentation, Debugging, Planung, Security-Review, Testing…). Per-Turn `🧩 Skill verwendet:`-Indikator. | ⭐ Kein unabhängiges Skills-Plugin in der Hub-Prüfung gefunden |
| 🤖 **Subagents** (`delegate_task`) | Übertrage eine selbstständige Teilaufgabe an einen isolierten Child-Run mit eigener eingeschränkter Tool-Allowlist (standardmäßig schreibgeschützt, Writes durch `allow_writes` gegated). Parallele Ausführung bis zu 8 gleichzeitig, konfigurierbare Timeouts (10s–10min), Iterations-Caps (1–50). Anleitung: `SUBAGENTS.md`. | ⭐ Kein unabhängiges Subagent-Delegations-Plugin in der Hub-Prüfung gefunden |
| 🌐 **Projektübergreifender Speicher** (`switch_context`, Projekt-Registry) | Rufen Sie ab, was *ein anderes* registriertes Projekt letzte Woche entschieden hat. Recency×Frequency-Scoring, TTL-Pflege, wechseln erst nach Bestätigung (Step 0.7). | ⭐ **In keinem unabhängigen geprüften Plugin vorhanden** |
| 🏷️ **Konfidenz-getaggte Ergebnisse + cluster-bewusste Tool-Auswahl** (`confidenceTypes`, `toolPriority`) | Jedes automatisch erfasste Faktum wird EXTRACTED vs INFERRED vs AMBIGUOUS gelabelt — so trennen Sie, was der Agent *weiß*, von dem, was er ratet; und wenn 124 Tools um einen Zug konkurrieren, hält cluster-bewusste Priorität die richtigen unter Grammatik-Limits in Reichweite. | ⭐ Numerische Konfidenz gibt es anderswo (z. B. die `persistent-memory`-Linie) — das kategoriale EXTRACTED/INFERRED/AMBIGUOUS-Tagging plus cluster-bewusste Auswahl wurde in unabhängigen Listings nicht gefunden |
| 🧬 **AST-basiertes Refactoring** (`refactor_code`) | Rename / move-function / extract-function / Dead-Import-Cleanup — syntaksichere AST-Transformationen mit **automatischem Rollback bei Fehlschlag**, kein Regex-Text-Hacking. | ⭐ Kein unabhängiges AST-Refactoring-Plugin gefunden — jedes AST-Ergebnis war ein Fork von AI Toolbox oder von Beledarians Tools (z. B. `puppytucker/lm-studio-toolbox` `rename_symbol`) |
| 🔍 **Suche, die nicht hängen kann** (`ripgrep`, `find_replace_all`) | Natives ripgrep in einem isolierten Worker außerhalb des Host-Threads mit 3-s-Wallclock-Überwachungszeit; Rust-Dialekt-Regexps demoten automatisch zu Fixstrings und verraten das via `pattern_mode`; Dry-Run-Multifilen-Ersetzung. | 🛡️ Worker-isoliert + Watchdog — kein unabhängiger Konkurrent mit vergleichbarer Hang-Sicherung gefunden |
| 💾 **Sichere Dateibearbeitung** (`replace_text_in_file`, `line_operations`) | `.bak`-Backup bei jeder Bearbeitung, muster-verankerte Einfügungen, Zeilen-Fingerprint-Verifikation, MD5-Integritätscheck nach dem Schreiben. Jede Datei in einem Aufruf wiederherstellen (`restore_from_bak`). | 🛡️ **3-Schicht-Gewährleistung** gegen Korruption durch veraltete Zeilennummern — das `.bak`-System wurde nur auf AI-Toolbox-Listings gefunden |
| ⏸️ **Nicht-blockierende Hintergrundbefehle** (`run_background_command` + monitor/cancel) | Lange Builds & Jobs starten, weiter chatten, Status jederzeit prüfen, bei Bedarf abbrechen. Kein Docker erforderlich. | ⭐ Hintergrund-Ausführung ist nicht mehr exotisch — Beledarians Tools bieten `execute_command (Background)` nativ; dieses stellt ein eigenes Start-/Monitor-/Cancel-Trio bereit |
| 🌍 **Echte Browser-Automatisierung** (Puppeteer-Suite) | Headloser Chromium mit persistenten Sitzungen und UI-Interaktion — kein Einmal-„Seite-holen"-Aufruf. | Standard inzwischen — Beledarians Tools bieten ebenfalls persistente Puppeteer-Sitzungen (`browser_session_open` / `control` / `close`) |
| 📊 **Lokales semantisches RAG, jedes Format** (`rag_index_pdf/docx/xlsx`, `rag_query_vector`, `rag_web_content`) | Indizieren Sie PDFs, Word-Dokumente und Tabellen für Vektorsuche — plus abfrage-relevante Web-Extraktion. Nichts verlässt Ihren Rechner. | 🛡️ Eigenständige lokale RAG-Plugins existieren (`altra/rag` deckt PDF / DOCX / XLSX + HTML / PPTX / EPUB ab) — der Unterschied hier ist begrenztes Chunking: **kein OOM durch Gift-Länge-Dokumente** (gegen ein 1690-Seiten-PDF verifiziert) |
| 🧪 **Führt Ihre Test-Suite für Sie aus** (`run_tests`) | Jest, pytest oder Go test — Runner explizit wählen, mit Timeout-Schutz, Ergebnisse zurück im Chat. | ⭐ Generische Test-Runner existieren (z. B. `run_test_command` in einem Beledarian-Fork); ein dedizierter, erstklassiger Jest/pytest/Go-Runner wurde in unabhängigen Listings nicht gefunden |
| 📈 **Datensichtbarwerdung als Tool-Aufruf** (`generate_chart`) | Balken / Linie / Kreis / Donut / Streuung / Radar → Bilddatei, mit HTML-Fallback, wenn der Renderer nicht verfügbar ist. | 🥇 Kein unabhängiges Data-Viz-Plugin gefunden — jeder Chart-Treffer war ein AI-Toolbox-Fork |
| 🗺️ **Strukturierte Planung mit Live-Fortschritt** (`create_plan`, `get_plan`, `update_plan_step`) | Mehrstufige Pläne, verfolgt durch eine echte Zustandsmaschine (pending → in_progress → done, blocked-retry) mit Abschlussmetriken. | ⭐ Planungs-Primitiven existieren inzwischen anderswo (z. B. `vibe-lm`) — unter Toolboxes geprüft weiterhin selten |

---

## Direktvergleich vs Beledarians LM Studio Tools

Der nächstliegende direkte Wettbewerber im Hub: gleiche Aufgabe (Tools für lokale LLMs), sehr unterschiedlicher Aufbau. Ehrliche Bilanz — wo wir gewinnen, wo es unentschieden steht und wo sie gewinnen:

| Bereich | AI Toolbox | Beledarians Tools | Urteil |
|---|---|---|---|
| **AST-Level-Refactoring** | ✅ Rename, Funktionsverschiebung, Extrahieren, Dead-Import-Cleanup — syntaksicher, Auto-Rollback | ⚠️ Nur Forks (z. B. `puppytucker/lm-studio-toolbox` `rename_symbol`) | 🟢 **Sieg** |
| **Dokument-RAG** | ✅ Lokaler Vektorindex über PDF / DOCX / XLSX, Seitenebenen-Provenienz | ⚠️ `rag_local_files` deckt Workspace-Dateien ab, keine Dokument-Ingestion | 🟢 **Sieg** |
| **Bilder & Data-Viz** | ✅ OCR, Bild-Metadaten + Vergleich, Chart-Erstellung | ❌ Kein unabhängiges Data-Viz-Plugin gefunden | 🟢 **Sieg** |
| **Sichere Schreibvorgänge** | ✅ `.bak` bei jeder Bearbeitung, Rollback bei Fehlschlag | ⚠️ Kein `.bak`-Guardrail in ihren Listings gefunden | 🟢 **Sieg** |
| **Tool-Breite** | ✅ 124 Tools, gestützt durch 1938 bestandene Tests in 132 Suiten | ⚠️ ~30 Tools in seiner aktuellen README-Tool-Liste | 🟢 **Sieg** in Breite — eine kleinere Oberfläche kann aber besser zu Ihnen passen |
| **Hintergrundbefehle** | ✅ Dediziertes Start-/Monitor-/Cancel-Trio — dauerhafter Zustand, überlebt Neustarts | ⚠️ `execute_command (Background)` — In-Memory-Map (~1,3 KB Quellcode), keine Persistenz, Zustand stirbt mit dem Prozess | 🟢 **Sieg** — Lifecycle-Evidenz: unserer persistiert, ihres ist One-Shot-UX |
| **Browser-Automatisierung** | ✅ Persistente Puppeteer-Sessions | ✅ Persistente Puppeteer-Sessions (`browser_session_open` / `control` / `close`) | 🟡 **Unentschieden** |
| **Workspace-File-RAG** | ✅ `rag_index_workspace` — semantisches Indexieren des gesamten Workspace-Baums: .gitignore-bewusster Walk, breiter Standard-Dateisatz, permanenter Index, keine Fake-Scores | ⚠️ `rag_local_files` — semantisch, aber pro Query neu eingebettet (kein permanenter Index); der Degradations-Fallback liefert einen Fake-Score `score: 1` | 🟢 **Sieg** — permanenter Index + Gitignore-Bewusstsein — tiefer |
| **Skills** | ✅ Globale `SKILL.md`-Packs, progressive Preisgabe, 19 Starter, Per-Turn-Indikator — und Subagents können sie über `delegate_task` nutzen (`list_skills`/`load_skill` im Read-only-Standard) | ❌ Kein Skills-System im gesamten Quellcode (0 Erwähnungen repo-weit) | 🟢 **Sieg** |
| **Subagent-Delegation** | ✅ `delegate_task` — isolierte Child-Runs, nativer Tool-Loop, parallel (≤8), Allowlists pro Tool — Child nutzt Skills standardmäßig (`list_skills`/`load_skill`) — Iterations- & Timeout-Caps | ⚠️ `consult_secondary_agent` vorhanden (Profile, Auto-Save, Reviewer-Loop) — aber sequenziell, textbasiert geparste Tool-Calls, grobe Kategorie-Toggles, hartcodierter Cap von 8 Iterationen, kein Request-Timeout, und kein Skills-System, das es nutzen könnte | 🟢 **Sieg** — tieferes Engineering |
| **Selbstverwaltender Kontext** | ✅ Mid-Chain-Auto-Summary bei 75 % / 90 % — Sessions überstehen Overflow | ⚠️ Kein Mid-Chain-Kontext-Guard in ihren Auflistungen gefunden | 🟢 **Sieg** |
| **Projektübergreifender Speicher** | ✅ Projekte registrieren / suchen / wechseln + Ein-Call-Session-Restore | ⚠️ Kein projektübergreifendes Speichersystem in ihren Auflistungen gefunden | 🟢 **Sieg** |

Wählen Sie AI Toolbox für Breite und Tiefe; wählen Sie ihres, wenn Sie ein kleineres, fokussierteres Set wollen.

Unsere frühere i18n-Lücke ist geschlossen: **wir liefern jetzt 5 Lokalisationen** (en · de · es · zh-CN · zh-TW), jeweils ein vollständiger Übersetzungssatz — und Anti-Stub-Tests bewachen die Suite, damit Alias-/Fallback-Sprachen nie stillschweigend regressieren. Wir sagen Ihnen das lieber, als zu behaupten, es gäbe sie nicht.

---

## Sehen Sie es arbeiten — Ein Zug, zehn Tools

> **Sie:** *„Refaktorisches `auth.ts` — extrahiere die Token-Refresh-Logik in ein eigenes Modul, verschiebe den Helper daneben, führe unsere Test-Suite aus und öffne einen PR, wenn er grün ist."*
>
> → `refactor_code` (AST-Extraktion + Funktionsverschiebung, Auto-Rollback bereit) → `run_tests` (**Jest**, explizit gewählt: alles ✅) → `gh_create_pr` — **ein Zug. Null Copy-Paste. Zero Hand-Holding.**

---

## Funktionen im Überblick

### Skills & Subagents (v1.9.29 / v1.9.30)

**Skills** — globale `SKILL.md`-Anweisungspacks mit progressiver Preisgabe: kompakter Katalog pro Turn injiziert, volle Anweisungen auf Abruf geladen. 19 Starter-Packs eingebunden (Dokumentation, Debugging, Planung, Security-Review, Testing…). Per-Turn `🧩 Skill verwendet:`-Indikator zeigt welches Skill gefeuert hat. Toggle: `skills` (default ON).

**Subagents** — `delegate_task` shippt eine selbstständige Teilaufgabe an einen isolierten Child-Run mit eigener eingeschränkter Tool-Allowlist (standardmäßig schreibgeschützt, Writes gegated durch `allow_writes`). Parallele Ausführung bis zu 8 gleichzeitig, konfigurierbare Timeouts (10s–10min), Iterations-Caps (1–50). Anleitung: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

### Sichere Dateibearbeitung & Suche
In-place-Ersetzung · zeilenverankerte Einfügungen · Chunked-Reads auf riesigen Dateien · Diffs · Verzeichnisbäume — und **jeder Schreibvorgang wird zuerst gesichert** (`.bak`, Wiederherstellung in einem Aufruf). Projektweite Suche, die physisch nicht hängen kann (`ripgrep`: worker-isolierte native Scan mit 3-s-Wallclock-Überwachung, standardmäßig ausgeblüdete Verzeichnisse wie `node_modules`) plus Dry-Run-Multifilen-Ersetzung.

### Syntaxrespektvolles Code-Refactoring
AST-gesteuerte Renames, Funktionsverschiebungen & Extraktionen mit Auto-Rollback — der Agent refaktoriert wie ein Entwickler, nicht wie `sed`.

### Lange Jobs ohne den Faden zu verlieren
Startet Builds und Watcher im **Hintergrund**, bleibt beim Chatten, pollt oder bricht auf Anforderung ab. JS/Python für schnelle Logik (Text-Blockliste — keine Sicherheits-Sandbox); volle Shell (Pipes, Redirects, Env-Variablen) wenn nötig — aber *standardmäßig aus*. Ihre Test-Suite führt sich selbst: explizit gewählter Runner (Jest, pytest oder Go test), mit Timeout-Schutz, Ergebnisse zurück im Chat.

### Web-Recherche & Browser-Automatisierung
Multi-Engine-Suche mit automatischem Fallback · saubere SeitenText-Extraktion · ein **echter headloser Browser** mit persistenten Sitzungen (kein Einmal-Scraper) · HTTP-Client für jeden GET/POST-JSON-Aufruf — SSRF-geschützt.

### Git & GitHub Workflows, ohne Hände
Lokal: status, diff, add, commit, log, checkout, **stash**, **blame**. Remote: Issues, PRs, Kommentare, Diffs, Push — über die `gh` CLI, der Sie schon vertrauen.

### Daten, die es wirklich lesen kann
PDFs, Word-Dokumente & Tabellen → **lokale semantische Vektorsuche** (nichts verlässt Ihren Rechner). OCR auf Screenshots und Desktop-Aufnahmen; Bild-Metadaten & Vergleich. Read-only-SQLite mit injektionssicheren parametrisierten Queries. Ihr Agent *sieht* wörtlich Bildschirme.

### Speicher, der das Chat-Fenster überlebt
Entscheidungen, Muster und Konfigurationen persistieren pro Projekt — **und quer zu Projekten**: typ-spezifisch, TTL-geschnitten, mit Recency×Frequency-Scoring abgerufen, wechseln erst nach Bestätigung (`switch_context`). ContextGuard hält Marathon-Sitzungen am Leben: auto-Zusammenfassung bei 75 %, Kompression bei 90 % — mitten in der Kette.

### Ausgabe, die Sie sehen können
Charts aus Rohdaten gerendert zu Bilddateien (Balken/Linie/Kreis/Donut/Streuung/Radar). Live HTML/CSS/JS-Komponenten generiert und im Browser vorgeführt, mit Daten extrahiert zurück in den Chat.

---

## Schnellstart (2 Minuten)

**Voraussetzungen:** LM Studio (aktuellste Version) · Node.js 20+ · *optional:* `gh` CLI für GitHub-Remote-Betrieb → https://cli.github.com/

1. **Installieren** — Ordner ablegen, Plugin in den LM Studio-Einstellungen aktivieren
2. **Umschalter** — die gewünschten Tool-Kategorien einschalten (Execution & Browser sind aus Designgründen deaktiviert)
3. *(Optional)* `gh auth login` einmal im Terminal, um GitHub-Remote-Tools freizuschalten
4. **Chatten** — Ihr Agent hat jetzt **124 Tools** in Reichweite, genau so gated wie konfiguriert

```bash
# Developing instead of using?
npm install && npm run build   # ESM + CJS via tsup
npm test                        # full suite: 132 Suiten / 1938 tests green (v1.9.36)
```

---

## Konfiguration & Tool-Umschalter — Volle Kontrolle, null Code

| Steuerung | Was sie tut |
|---|---|
| 🎛️ **Feingranuliertes Gating** | Jede Tool-Familie schaltet sich unabhängig in der LM-Studio-Einstellungs-UI |
| 👑 **God Mode** | Ein Schalter aktiviert alles (nur für Power-User — Execution ist aus einem Grund standardmäßig deaktiviert) |
| 🔁 **ContextGuard** | Token-Schwellen + Zusammenfassungsmodell setzen; beobachten Sie, wie Auto-Kompression lange Sitzungen am Leben erhält |
| 🧮 **Auto-Tracking** | Hintergrund-Tracking von Entscheidungen & Task-Abschlüssen mit Konfidenz-getaggten Ergebnissen |

---

## Sicherheitslage — gebaut, als wäre es wichtig

- 🛡️ Jedes dateimodifizierende Tool schreibt zuerst eine `.bak` — Wiederherstellung ist ein Aufruf (`restore_from_bak`)
- 🛡️ `ripgrep` / `find_replace_all`: worker-isoliertes Scanning (der Host-Thread kann nicht klemmen), 3-s-Wallclock-Überwachung, automatische Demotion des Rust-Dialekts offengelegt via `pattern_mode` + Hinweis
- 🛡️ RAG & Web-Pfade: begrenzte Reads (250K–500K Zeichen-Budgets), 30-s-Abbrüche pro Fetch-Versuch, Chunking-Schleifen, die *terminieren* — kein Plugin-Host-OOM durch Gift-Dokumente
- 🛡️ JS/Python-Ausführung (Text-Blockliste — keine Sicherheits-Sandbox); volle Shell verfügbar, aber **standardmäßig aus**
- Vollständiges Threat-Modell & Disclosure-Prozess → [SECURITY.md](SECURITY.md)

---

## Architektur unter der Haube (für Neugierige)

Declarative Tool-Registry mit closure-basierter Dependency Injection · volle Asynchronität + crash-resiliente atomare Schreibvorgänge (`atomicWrite`-Utility, Rollback bei Fehlschlag) · dynamische Kontextfenster-Erkennung über native SDK-APIs · Konfidenz-getaggte Ergebnisse (`EXTRACTED | INFERRED | AMBIGUOUS`) · cluster-bewusste Tool-Priorität für Grammatiklimit-Pflege.

Tiefenblick → [ARCHITECTURE.md](ARCHITECTURE.md) · Entwickler-Guide in dieser Datei unten

---

## Die Waffenkammer: 124 Tools über alle Familien, alles zum Umschalten

Ein Plugin ersetzt eine ganze Regalwand. Hier ist jede Familie, was sie abdeckt und ihr Standardzustand:

| Familie | Anzahl | Was es Ihrem Agenten gibt | Default |
|---|---|---|---|
| 📁 **Dateisystem** | 25 | Lesen/Schreiben/Bearbeiten/Suchen — pfadvalidiert, gesichert, Chunked-Reads auf riesigen Dateien, Diffs, Projektbäume, worker-isolierte `ripgrep`-Suche (3-s-Überwachung) + strukturiertes Inhalts-Scanning (`pattern_scan`) + Zeilenoperationen mit Fingerprint-Guards (`line_operations`, eingefaltet 23.09 Q6) + byte-exaktes Unified-/Binary-Patching (`apply_patch`, 07.11) | ✅ |
| 🧬 **Refactoring & Recode-Engine** | `refactor_code` + Regeln | AST-Rename · move-function · extract · Dead-Import-Cleanup — plus eine anpassbare Regel-Engine (Dead-Code-Hinweise, Typinferenz, Async-Modernizer) mit Dry-Run-Diffs | ✅ |
| 🔍 **Textverarbeitung** | 3 | Regex-Transformationen (`sed`-Klasse), strukturierte Extraktion (`awk`-Klasse), sofortige Markdown-Tabellen (Zeilenoperationen nach Dateisystem verschoben, 23.09 Q6) | ✅ |
| 📋 **Aufgabenplanung** | 4 | Ziel- + Schritt-Pläne durch eine echte Zustandsmaschine mit Live-Abschlussmetriken — blockierte Schritte retry sauber · bestätigungsgated `remove_plan` + Auto-Removed bei natürlicher Vollendung (05.10) | ✅ |
| ⚡ **Execution** | 6 | JS & Python mit Text-Blockliste (eval/require/child_process-Muster blockiert; keine Sicherheits-Sandbox) · volle Shell & natives Terminal (opt-in) · **führt die Test-Suite Ihres Projekts aus** (expliziter Runner: `jest` / `pytest` / `go-test`, Timeout-Schutz) | gemischt |
| 🧠 **Kontext & Speicher** | 23 | Auto-Zusammenfassung, typisierter Speicher mit TTL-Pflege & Heuristik-Recall, Ereignis-Tracking — **plus projektübergreifend**: Projekte registrieren/suchen/wechseln, Session-Index-Browser + Ein-Aufruf-read-only-Resume-Bootstrap (`restore_session_context`, 25.09) | ✅ |
| 📊 **Vektor-RAG** | 8 | Semantische Suche über Ihre Codebase *und* PDFs · Word-Dokumente · Tabellen · Arbeitsbereichsbäume (`.gitignore`-bewusst, `rag_index_workspace` 22.12) + abfrage-relevante Web-Extraktion — lokal, begrenzt, OOM-sicher | ✅ |
| 💾 **Backup & Restore** | 5 | Vollverzeichnis-ZIP-Snapshots (`create_backup`/`restore_backup`), Auflistung, Cleanup — plus das per-Bearbeitung `.bak`-System unter allem | ✅ |
| 📈 **Datensichtbarwerdung** | 1 | `generate_chart`: Balken / Linie / Kreis / Donut / Streuung / Radar → Bilddatei mit HTML-Fallback · Geschwister am selben Umschalter: `markdown_preview`, `get_repeat_tool_advice` (DOC-PIN) | ✅ |
| 🖼️ **Bildverarbeitung** | 4 | OCR (`image_to_text`) · Metadaten-Inspektion (`describe_image`) · Desktop-Aufnahme (`screenshot_desktop`) · perzeptive Ähnlichkeitsvergleich (`compare_images`) | ✅ |
| 📄 **Dokumenten-Parsing** | 1 | PDF / DOCX / TXT direkt in den Chat, binärsicher | ✅ |
| 🌐 **Web-Recherche** | 3 | Multi-Engine-Suche mit Fallback · saubere SeitenText-Extraktion | ✅ |
| 🌍 **Browser-Automatisierung** | 5 | Echter headloser Chromium: Seiten öffnen, persistente Sitzungen, UI-Interaktion, HTML vorschauen | ✗ opt-in |
| 🐙 **Git & GitHub** | 15 | Voller lokaler git inkl. **stash & blame** · Issues/PRs/Kommentare/Diffs/Push über Ihre `gh` CLI | ✗ opt-in |
| ⏳ **Hintergrundbefehle** | 3 | Lange Jobs ausführen ohne den Chat zu blockieren — stdout/stderr überwachen, jederzeit abbrechen. Kein Docker erforderlich. | ✗ opt-in |
| 📡 **HTTP-Client** | 3 | Requests jeder Methode mit Retry/Timeout, JSON GET/POST-Helfer — SSRF-geschützt | ✗ opt-in |
| 🎨 **UI-Generierung** | 3 | Live HTML/CSS/JS-Komponenten im Browser bauen & vorschauen · Daten wieder extrahieren (standardmäßig AN seit 10.10, Owner-Entscheidung) | ✅ |
| 🗃️ **Datenbank** | 1 | Read-only-SQLite mit injektionssicheren parametrisierten Queries | ✗ opt-in |
| 🧩 **Skills** | 3 | Globale `SKILL.md`-Anweisungs-Packs — kompakter Katalog pro Turn im System-Prompt, vollständige Anweisungen auf Abruf (`list_skills` · `load_skill` · `manage_skills` mit Bestätigungspflicht) · Anleitung: [SKILLS.md](SKILLS.md) | ✅ |
| 🤖 **Subagents** | 1 | `delegate_task` — delegiert eine in sich geschlossene Teilaufgabe an einen isolierten Child-Run mit eigener eingeschränkter Tool-Allowlist (standardmäßig nur lesend, keine Rekursion, ehrliche Meldungen zu Abschneidung/Timeout) | ✗ opt-in (`subagentsEnabled`, standardmäßig AUS) |
| 🔄 **Plattform-Dienstprogramme** | 4 | Update-Prüfung (`get_update_info` · `dismiss_update_reminder`, gesteuert durch `updateCheckEnabled`) · Repeat-Tool-Wächter (`get_repeat_tool_advice`) · Markdown-Vorschau (`markdown_preview`) | ✅ |

> *Zahlen sind code-verifiziert (Source-of-Truth-Audit, Sept. 2026); die ausgesetzte Tool-Anzahl ist immer umschalterabhängig.*

> *Per-Tool-Parameter, Defaults und Beispiele → [TOOLS_REFERENCE.md](TOOLS_REFERENCE.md) (gegen Quellcode auditiert). Walkthroughs: [DOCUMENTATION.md](DOCUMENTATION.md) · [QUICK_START.md](QUICK_START.md)*

---

## Release-Highlights (voller Verlauf → CHANGELOG_v5.md — aktiv; v1–v4 in docs/history/)

| Version | Schlagzeile |
|---|---|
| **v1.9.36** | 30.12.2026 · Phantom-Delta-Fix + Klartext-Lesen — ctx_footer und Budget-Guards projizieren jetzt durch eine gemeinsame `fuseProjection`-Regel (frischer Relay ⇒ gemessene Used-Tokens, Payload über Schwellenwert mit Preis 0; Solo-Modus byte-identisch), gepinnt durch eine neue Regressionssuite; `read_document` liest jetzt 27 Klartext-Formate durch einen strengen UTF-8-Decoder (2 MB-Decode-Limit, fail-loud Binär-/UTF-8-Erkennung) · Kanon neu gestempelt 132 Suiten / 1938 Tests |
| **v1.9.35** | 29.12.2026 · Web-Suche-Härtung — UA-Pool nach dem 00:56-Re-Probe von 28 auf 23 verkleinert (5 challenge-geprüfte Fingerprints entfernt), neue `ddg-lite`-Stufe zwischen `ddg-fetch` und `google`, Relevanzfilter skaliert die Overlap-Schwelle mit der Query-Länge, `ddg-lite`-Parser verbraucht `pending` nach dem Push; Body-Read-Timeout für Web-Fetches mit Socket-Freigabe bei Retry · +305 Regressionstests · 131 Suiten / 1914 Tests GREEN |
| **v1.9.34** | 28.12.2026 · Relay-Review-Fixes — Frische/Clock-Skew jetzt in `isRelayEffective` erzwungen, `countTokens`-Fallback an bewaffneten Turn gebunden, Pre-Flight-Rundung wie `compressHistory`, frischer schema-einbezogener Relay steigt mitten in der Loop über die vertrauenswürdige Bruttozahl · +8 Regressionstests · Kanon **131 Suiten / 1896 Tests** · 124 Tools |
| **v1.9.33** | 27.12.2026 · Turn-Scoped ctx-Zipper-Relay — Footer fusioniert eine frische Turn-Start-Relay-Messung (Raw-History-Scope, Modellfenster und Frische geprüft; Solo-Modus byte-identisch), Loop-Deltas additiv · bündelt `f78ef14`/`41d02fb` `ctx_footer`-Relay-Fusion (`pickFooterBaseTokens`) · +2 Suiten / +11 Tests · Kanon **131 Suiten / 1878 Tests** · 124 Tools |
| **v1.9.32** | 24.12.2026 · Checkpoint-Falschdringlichkeit-Fix + Subagent-Stall-Fixes + gebündelte Skill-Packs — Ablehnungs-Unterdrückung-Wasserzeichen + Eröffnungsturn-Checkpoint-Gate; ALS-befreite Budget-Guards, `timeout_ms` pro Aufruf (1 s–600 s), Zero-Tools-Guard, Concurrency-Ceiling-Wake; Skill-Packs `release` + `file-encoding` (16→18) · +15 Regressionstests |
| **v1.9.31** | 23.12.2026 · Workspace-RAG-Indexierung + Plugin-Interop-Härtung — `rag_index_workspace` erscheint als Tool #124 (`src/tools/vectorRagTools.ts`): gitignore-bewusste semantische Indexierung des Workspace-Baums, Ceilings pro Aufruf, Dedupe beim Re-Indexieren · beinhaltet die Plugin-Interop-Fixrunde: summaryModel-Reseed (compressHistory-Zweig erreichbar), Bereinigung auf dem Lesepfad + LSEP-Strip auf Memory-Fakten, save_memory-Disk-Preload-Guard, 30-s-GitHub-API-Timeout · Kanon **128 Suiten / 1842 Tests** · 124 Tools |
| **v1.9.30** | 22.12.2026 · Subagent-Delegation — `delegate_task` erscheint als Tool #123 (`src/tools/subagentTools.ts` + `src/utils/subagentRuntime.ts`; `subagentsEnabled`-Schalter, standardmäßig AUS; Leitfaden: `SUBAGENTS.md`) · folded in the 22.12 pile: SSRF-Validator (CODE_REVIEW #2b) · surrogate-sichere ripgrep-Kürzung · Subagent-Runtime-Fixes + Regressionstests · vollständige Dokumentationssync · Kanon **127 Suiten / 1828 Tests** · 123 Tools |
| **v1.9.29** | 21.12.2026 · Skills-Feature — 3 neue Tools (`list_skills` · `load_skill` · `manage_skills`) + `🧩 Skill used:`-Anzeige pro Turn · 16 Starter-SKILL.md-Packs + SKILLS.md-Anleitung · `skills`-Schalter standardmäßig AN · Kanon **125 Suiten / 1776 Tests** · 123 Tools |
| **v1.9.28** | 17.12.2026 · Code-Review-Fix-Runde — 18 High + ~60 Medium + ~35 Low-Befunde behoben · validatePath-Eindämmung · SSRF-Redirect-Prüfung · Injektionshärtung · tote Tools wiederbelebt (Hintergrundbefehle, SQLite-Abfrage, git blame) · bereichsorientiertes Refactoring · Kanon 97/1407 → **122 Suiten / 1739 Tests**  |
| **v1.9.27** | 13.12.2026 · 🛡️ Sicherheits-Sweep (Audit Option A) · Arc-C-Chokepoint-Fix · Attachment-Cast-Blindness-Sweep — bündelt den Stapel seit v1.9.26 (explizites Git-Staging, dHash-Vergleich, Token-Fallback-Kette, ctx-zipper-Deferral inkl. FIX-B-Gate) — Kanon 122 Suiten / 1739 Tests  |
| **v1.9.26** | 🗜️ AB-v2-Kompressionsschicht entfernt — Laufzeit-Komprimierung übernimmt ctx-zipper · 10-MB-Caps für Child-Streams (02.12) · ARC-C: modellgenerierte Sitzungszusammenfassungen an allen drei Auto-Checkpoint-Triggerpunkten · Kanon 86 Suiten / 1314 Tests · Manifest-Rev 1 |
| **v1.9.25** | ⚙️ win32-Spawn-Fix für `run_powershell` — cmd-vermittelter Start via `useShell=true` (direkter Electron→pwsh-Spawn tötete native Enkelprozesse) · pwsh 7.x bevorzugt mit 5.1-Fallback (`resolveShellExe()`) · Docs neu gestempelt |
| **v1.9.24** | 💰 Budget-Guard Kontext-Limit-Schutz — M1 Pre-Read-Advisory (`read_file` / `read_document`: selbstbeschreibendes Budget-Advisory statt vollem Dump, wenn die projektive Nutzung 80 % überschreiten würde), M2 budget-aware Spill-Cap (Spill-Kante 92 %, Sicherheitsmarge 8 %), M3 Versicherungs-Auto-Persist der Session-Memory bei 85 % — Master-Switch standardmäßig AN, explizites AUS stellt das byte-identische Altverhalten wieder her; alle fünf Einstellungszeilen in allen Locales lokalisiert · 🧪 NEUE Suite `tests/budgetGuard.test.ts` (+1 Suite / +18 Tests → Canon **83 Suiten / 1234 Tests**, gepinnte Dichten 1.307–1.670 c/tok; abgelöst 07.11 durch den apply_patch-SHIP — Canon jetzt **84 Suiten / 1262 Tests** · 116 Tools) |
| **v1.9.23** | 🧠 `memory_recall` Read-only-Tool — ID-first Index/Fetch über Context-Einträge, Memory-Facts & Sessions-Index (self-describing Misses; hermetische Byte-Identity-Suite) · 📚 alle Docs auf Live-Canon *82 Suiten / 1216 Tests* re-stamped + MD-Reparatur-Sweep |
| **v1.9.22** | 🏷️ Versions-Verlagerungs-Release, das den CTX-EST-A schließt — Provenienz des Shared-Density-Schätzers per Live-Probe auf qwen3.8-27b-ud festgelegt (Band 1.307–1.670 Zeichen/Token, `BIAS`/`FLOOR`-Werte unverändert; nur Kommentar-Delta in `tokenStatsManager.ts`) · 📚 vollständige Docs-Sync auf den Canon **80 Suiten / 1193 Tests** über alle Live-Oberflächen · 🔒 updateChecker-Suite gehärtet — Versions-Literal-Pins baseline-unabhängig (`offsetLocalVersion()`), künftige Verlagerungen brauchen keine Test-Änderungen |
| **v1.9.21** | 📡 Update-Check-Arc-Familie — Desktop-Toast ↔ In-Chat-Ankündigung pro Version wechselseitig exklusiv (SPEC A XOR; Hosts ohne system.notify fallen immer auf Chat zurück) · 🧾 DEFECT #2 — `update-check.json` wird nur noch geschrieben, wenn sich der Inhalt ändert · 🏷️ HUB-.VERSION-Quellenwechsel — der Produktiv-Update-Check liest die publizierte LM-Studio-Hub-`.VERSION`-Datei statt GitHub `releases/latest`; strenge Shape-1 / rauschtolerante Shape-2-Parsung, schlimmster Fall warn+skip · 🧩 +2 Tools mit Locale-Parität in allen 5 Sets (utilities) · Versionsverlagerung v1.9.20 → **v1.9.21** — Canon **76 Suiten / 1109 Tests**, Zero-Drift |
| **v1.9.20** | 📦 Versions-Verlagerungs-Release — der rev-3x-Stapel seit der letzten GitHub-Publikation wird in einer Verlagerung zusammengeführt: Session-Memory-Arcs A/B/C Close-out (TTL-Lebenszyklus + Supersede-on-Close-Out + Index-Dedupe / Artefakt-Strip), präemptive Mid-Loop-Kompression bei fixen 95 % mit nutzer-sichtbarer Schwellen-Benachrichtigung, Tier-2-Zwangs-Save während des Tool-Loops, messender Token-Schätzer (`AGENTIC_CHARS_PER_TOKEN` 3.2 → benutzer-editierbar 3.6) · 🔍 FIX-35c hang-fester ReDoS-Gate + pattern_scan WALK-ABORT (28.09, archiviert in CHANGELOG_v3) · 🧾 ARC-RESTORE — One-Shot-`verification_checkpoint`-Lebenszyklus im Context-Store + Restore-Seiten-Härtung (Age-Labels pro Eintrag, Top-N-Substanz-Limit, additives `context_stale_fraction`) · Canon **74 Suiten / 1064 Tests** |
| **v1.9.19** | 📦 Nie veröffentlichtes Label — package.json sprang 06.10 bereits von v1.9.18 → v1.9.20 (Rev-Lock-Auflösung); das `version`-Feld des Manifests blieb bei v1.9.19 bis zur Versions-Verlagerung vom 15.10, die den angesammelten Stapel für die Hub-Publikation erkennbar machte — unter diesem Label wurde kein Code ausgeliefert; siehe v1.9.20 oben |
| **v1.9.18** | 🔒 Suite D shared-file lost-write fix — pro-Pfad-In-Prozess-Sperre auf die snap→rename-Kritiksektion (neues `sharedFileLock.ts`, in beide Writer eingewickelt) · 🧾 EOL-FIX v4 — byte-exakter Zeilenende-Roundtrip für `replace_text_in_file` auf gemischten/CRLF-Dateien + Pre-Edit eol/bom-Sichtbarkeit via `get_file_metadata` · 🧯 PIPELINE HYGIENE D 25.09 — vereinte Outcome-Taxonomie + finalizeContent-Invariante, pro-Zug-toolsProvider-Guard-Reset |
| **v1.9.17** | 💾 Tool Gating Profile — persistente Tool-Umschalter · 🔍 ripgrep TOOL SWAP + vereinte Projekt-Registry + Worker-Pool-Flattern-Fix (letzte GitHub-Publikation 15.09) — alle rev-31-Arbeiten (DE-STRAngle, AutoTracker F1+F2, cluster-bewusste Tool-Reihenfolge, CWD-Zustandsverlagerung, SPEC-C) in v1.9.18 ausgeliefert |
| **v1.9.16** | 🔍 `web_search` Zero-Ergebnis-Fallback-Fix — toter/leerer Engine stoppt die Kette nicht mehr (blockierter `ddg-api` übersprungen → `ddg-fetch` lieferte Ergebnisse) |
| **v1.9.15** | ⚡ B' ripgrep phase-1 Prefilter für `pattern_scan` (byte-identische JS-Fallback-Garantie) · `ripgrep` zu Laufzeitabhängigkeit befördert, behebt stillen Fast-Pfad-Verlust bei Hub-Installationen — live auf der Benutzermaschine verifiziert |
| **v1.9.14** | 🧠 `get_memory` lokale-Datei-Parsing-Guard — schlüssellose Auto-Kontext-Aufzeichnungen unterbrechen Reads nicht mehr (Hotfix) |
| **v1.9.13** | 🔍 ripgrep-getragener Regex-Motor für `grep_files` (in-Prozess-WASM-Prefilter, transparenter Fallback behält jeden Hang-Guard; Tool im 14.09 TOOL SWAP entfernt → eigenständige native `ripgrep`) · `executedTool` Bodenwahrheits-Stempel auf allen Tool-Ergebnissen · Tier-1 Dead-Code-Entfernung (~90 KB) |
| **v1.9.12** | 🆕 `pattern_scan` rekursive Inhalts-Suche (unsichere Regexps demoten automatisch zu literal; 256-KB/10k-Zeilen-Hartlimits) · puppeteer `connected` Eigenschaftslese-Fix · Dead-Datei-Entfernung — volle MD-Docs-Synchronisierung |
| **v1.9.10** | 🔧 OOM-Härtungs-Suite: begrenzte Web/RAG-Reads, Chunking Fixpunkt-Termination, `rag_web_content` Deduplizierung — Plugin-Host-Heap ist jetzt unter Gift-Payloads sicher |
| **v1.9.9** | ⏱️ Deadline-begrenztes `grep_files` (Teilergebnisse + `aborted`-Flag) · AutoTracker Token-Deltas feuern Schwellen *innerhalb* langer Tool-Ketten · live `chat used ≈ N tok` DELTA-Log |
| **v1.9.8** | 🔒 Explizite Projektregistrierung nur · Hang-Prävention (`max_depth`, Zeilenlimits) · Step-0.7 Keyword-Erkennung + lazy Registry-Sync tötet die „project not found“-Schleife |
| **v1.9.7** | 💾 Crash-resiliente atomare Schreibvorgänge überall — randomisierte Tempdateinamen, Rollback bei Fehlschlag, null blockierende I/O |
| **v1.9.5–6** | 🧠 Graphify-inspirierte Intelligenz: Konfidenz-getaggte Ergebnisse, Hub-Ausschluss-Clustering, cluster-bewusste Tool-Priorität · `shell:true`-Deprecation eliminiert |
| **v1.8.x** | 🛡️ 3-Schicht Zeilenbearbeitungs-Gewährleistung · SDK v1.x Tokenzählgenauigkeit (stimmt mit der Seitenleiste innerhalb von 0,3 %) · deklarativer Registry-Refactoring (~80 Zeilen if/else → 20-Einträge-Registry) |

---

## Kernabhängigkeiten

`@lmstudio/sdk` ^2.1.0 · `puppeteer` ^24 · `isomorphic-git` ^1.38 · `sharp` ^0.35.3 · `tesseract.js` ^7 · `pdf-parse` / `mammoth` / `xlsx` (Dokumenten-Pipeline) · `ripgrep` ^0.3.1 (WASM-Regex-Motor, lazy geladen) · `@dqbd/tiktoken` (ContextGuard) · `zod` (Laufzeitvalidierung)

---

## Lizenz

**MIT** — frei zu verwenden, zu modifizieren, auszuliefern. Siehe [LICENSE](LICENSE).

---

*AI Toolbox ist ein All-in-One-LM-Studio-Plugin und KI-Agenten-Toolkit für lokale LLMs: sichere Datei-Tools, hang-sichere Codebase-Suche, Hintergrund-Builds, headlose Browser-Automatisierung, Git & GitHub Workflows, OCR, Datensichtbarwerdung, lokales semantisches RAG über PDF/DOCX/XLSX, projektübergreifender Speicher, selbstverwaltende Kontextfenster — 124 fertige Tool-Aufrufe, die Ihr Modell mit null Klebcode verwenden kann.*
