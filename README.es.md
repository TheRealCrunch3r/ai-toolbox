<div align="center">
<a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <b>Español</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a><br/>
<h1>AI Toolbox — Plugin todo-en-uno de agentes y herramientas de IA autónomos para LLMs locales en LM Studio</h1><hr/>
<b>124 herramientas. Un plugin. Sin nube.</b> El plugin más completo del Hub de LM Studio — convierte cualquier modelo local en un agente de IA capaz y autosuficiente con **Skills** (packs de instrucciones globales) y **Subagentes** (delegación de tareas).<br/>Contexto autogestionado mantiene vivas las sesiones maratón · un solo plugin, sin pegamento, completamente offline por defecto.
<br/><a href="#"><img src="https://img.shields.io/badge/version-v1.9.36-2f80ed?style=plastic" alt="version v1.9.36"/></a> <a href="#el-arsenal-124-herramientas-en-todas-las-familias-todas-para-conmutar"><img src="https://img.shields.io/badge/tools-124%20ready--made-7c3aed?style=plastic" alt="tools 124 ready-made"/></a> <a href="#inicio-rápido-2-minutos"><img src="https://img.shields.io/badge/tests-132%20suites%20%C2%B7%201938%20green-3fb950?style=plastic" alt="tests 132 suites · 1938 green"/></a> <a href="#"><img src="https://img.shields.io/badge/LM%20Studio-Hub%20plugin-e84393?style=plastic" alt="LM Studio Hub plugin"/></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/TheRealCrunch3r/ai-toolbox?style=plastic" alt="license MIT (live-verified from LICENSE)"/></a> <a href="#"><img src="https://img.shields.io/badge/runtime-Node%20%E2%89%A5%2020-83cd29?style=plastic&logo=node.js" alt="runtime Node ≥ 20"/></a><br/>
<b>Docs:</b> <a href="DOCUMENTATION.md">Documentation</a> · <a href="QUICK_START.md">Quick Start</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="TOOLS_REFERENCE.md">Tool Reference</a> · <a href="CHANGELOG_v5.md">Changelog</a><br/>
<a href="CONTRIBUTING.md">Contributing</a> · <a href="SECURITY.md">Security</a><br/>
<br>
<b>🚀 Instalación fácil:</b> <a href="https://lmstudio.ai/crunch3r/ai-toolbox">Consigue AI Toolbox desde el Hub de LM Studio</a> <br> OR </br>
<code>Instalación: copia la carpeta <b>dist/</b> en LM Studio → actívalo bajo Plugins (Node.js 20+)</code>
<br>
</div>


**Kit de herramientas de agentes IA para LM Studio** — 124 herramientas para LLMs locales: edición de archivos, búsqueda en la codebase, RAG, automatización del navegador, Git & GitHub, Skills, Subagentes.

**124 herramientas. Un plugin. Sin nube.** El plugin más completo del Hub de LM Studio — convierte cualquier modelo local en un agente IA capaz y auto-gestionado con edición segura de archivos, búsqueda a prueba de cuelgues, builds en segundo plano, automatización de navegador headless, flujos de Git & GitHub, OCR, gráficos y RAG semántico, **Skills** (packs de instrucciones globales), **Subagentes** (delegación de tareas); el **contexto auto-gestionado** mantiene vivas las sesiones maraton. Un plugin, cero código pegajoso, totalmente offline por defecto.

> `v1.9.36` · `124 herramientas listas` · `1938 tests en verde (132 suites)` · `5 localizaciones` · `MIT` · `Node 20+`

<div align="center"><table><tr><td style="border-left:4px solid #2ea043; padding:8px 16px;"><b>🆕 Nuevo en v1.9.36: corrección phantom-delta + lectura de texto plano</b><br/>El uso de contexto se proyecta ahora mediante una única regla de fusión zipper-efectiva compartida — un resultado de herramienta descartado y sobredimensionado ya no puede inflar el pie de página ni los guards de presupuesto (el incidente phantom-delta), mientras el modo solo permanece byte-idéntico. Además, `read_document` ahora lee 27 formatos de texto plano (.txt, .md, .json, código y configuración) desde adjuntos o disco mediante un decodificador UTF-8 estricto con detección binaria fail-loud. Canon: 132 suites / 1938 tests.</td></tr></table></div>

<div align="center"><table><tr><td style="border-left:4px solid #a371f7; padding:8px 16px;"><b>🧩 Nuevo en v1.9.29: Skills</b><br/>Packs de instrucciones globales <code>SKILL.md</code> — catálogo compacto inyectado por turno, instrucciones completas bajo demanda (<code>list_skills</code> · <code>load_skill</code> · <code>manage_skills</code>). 19 packs iniciales incluidos. Indicador por turno <code>🧩 Skill usado:</code>.</td></tr></table></div>

> ⚠️ **Traducción** — Versión española de [README.md](README.md). El inglés es la versión canónica; en caso de divergencia prevalece README.md. Mantener esta archivo sincronizado cuando el original cambie.

<div align="center"><table><tr><td style="border-left:4px solid #d1242f; padding:8px 16px;"><b>⚠️ LM Studio NO admite actualizaciones automáticas.</b><br/>Si encuentras problemas, actualiza primero manualmente: elimina la versión actual y vuelve a descargarla desde el sitio del plugin. Ten en cuenta que LM Studio puede mostrar un tooltip de «ya instalado» aunque tu versión esté desactualizada.</td></tr></table></div>

## Contenido

[Por qué AI Toolbox (vs otros plugins)] · [Comparación directa] · [Resumen de funciones] · [Inicio rápido (2 minutos)] · [Configuración y conmutadores de herramientas — control total, cero código] · [Postura de seguridad — construido como si importara] · [Arquitectura para los curiosos] · [Arsenal: 124 herramientas] · [Destacados por release — historial completo → CHANGELOG_v5.md — activo; v1–v4 en docs/history/]

*Lista de secciones sin enlaces ancla; los títulos corresponden a las cabeceras más abajo.*

---

## Por qué AI Toolbox (vs otros plugins de LM Studio)

*Reencuestado el 21.12.2026 desde páginas indexadas del Hub de LM Studio (búsquedas por capacidad + páginas de los rivales más cercanos). La vista de exploración del Hub requiere inicio de sesión y no hay una API pública de catálogo, por lo que los conteos del sondeo de agosto 2026 (~115 / ~40 / 9) **no** se repiten. Los rivales excluyen forks de AI Toolbox y de las herramientas de Beledarian; los forks se nombran donde importan.*
**Leyenda:** 🥇 ningún rival independiente (no fork) encontrado en esta revisión · ⭐ raro entre plugins independientes revisados · 🛡️ ingeniería de seguridad destacada

### 🌟 Funciones destacadas — Ningún rival tiene ambas

**Skills** (v1.9.29) — Packs de instrucciones globales `SKILL.md` con divulgación progresiva. Catálogo compacto inyectado por turno, instrucciones completas bajo demanda. 19 packs iniciales incluidos (documentación, debugging, planificación, security-review, testing…). Indicador por turno `🧩 Skill usado:` muestra qué skill se activó. Toggle: `skills` (default ON).

**Subagentes** (v1.9.30) — `delegate_task` envía una subtarea autocontenida a una ejecución hija aislada con su propia lista de herramientas restringida (solo lectura por defecto, writes gating por `allow_writes`). Ejecución paralela hasta 8 simultáneas, timeouts configurables (10s–10min), caps de iteraciones (1–50). Guía: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

*Ningún plugin independiente en la revisión del Hub ofrece tanto Skills como delegación a subagentes. AI Toolbox es el único plugin con ambos.*

| Capacidad | Qué hace por ti | Posición en el campo |
|---|---|---|
| 🧠 **Contexto auto-gestionado** (`AutoTracker` + `ContextGuard`) | Los umbrales de tokens se disparan *a mitad de la cadena de herramientas* (75 % / 90 %), resumir y comprimir automáticamente la conversación antes del desborde — las sesiones largas del agente siguen funcionando en vez de morir. Detección de palabras clave del proyecto en el pipeline de prompts. | ⭐ Ya existen compresores de contexto dedicados (p. ej. `rootmonster/context-compressor`: por umbral, a mitad de la tarea) — este está integrado en el mismo plugin que el rastreador de memoria y dispara a mitad de la cadena de herramientas |
| 🧩 **Skills** (`list_skills` · `load_skill` · `manage_skills`) | Packs de instrucciones globales `SKILL.md` — catálogo compacto inyectado por turno, instrucciones completas bajo demanda. 19 packs iniciales incluidos (documentación, debugging, planificación, security-review, testing…). Indicador por turno `🧩 Skill usado:`. | ⭐ Ningún plugin de Skills independiente encontrado en la revisión del Hub |
| 🤖 **Subagents** (`delegate_task`) | Delega una subtarea autocontenida a una ejecución hija aislada con su propia lista de herramientas restringida (solo lectura por defecto, writes gating por `allow_writes`). Ejecución paralela hasta 8 simultáneas, timeouts configurables (10s–10min), caps de iteraciones (1–50). Guía: `SUBAGENTS.md`. | ⭐ Ningún plugin de delegación a subagentes independiente encontrado en la revisión del Hub |
| 🌐 **Memoria entre proyectos** (`switch_context`, registro de proyectos) | Recuerda lo que *otro* proyecto registrado decidió la semana pasada. Puntuación recencia×frecuencia, poda TTL, conmutación previa confirmación (Step 0.7). | ⭐ **Ausente en todos los plugins independientes revisados** |
| 🏷️ **Resultados etiquetados por confianza + selección de herramientas consciente de clusters** (`confidenceTypes`, `toolPriority`) | Cada hecho auto-seguido se etiqueta EXTRACTED vs INFERRED vs AMBIGUOUS — así separas lo que el agente *sabe* de lo que está adivinando; y cuando 124 herramientas compiten por un turno, la prioridad consciente de clusters mantiene a las correctas al alcance bajo los límites gramaticales. | ⭐ La confianza numérica existe en otros sitios (p. ej. la línea `persistent-memory`) — el etiquetado categórico EXTRACTED/INFERRED/AMBIGUOUS con selección consciente de clusters no se encontró en listados independientes |
| 🧬 **Refactorización basada en AST** (`refactor_code`) | Rename / mover-función / extraer-función / limpieza de imports muertos — transformaciones AST seguras sintácticamente con **rollback automático ante fallo**, no hackeo textual con regex. | ⭐ No se encontró ningún plugin de refactorización AST independiente — todo resultado AST fue un fork de AI Toolbox o de las herramientas de Beledarian (p. ej. `puppytucker/lm-studio-toolbox` `rename_symbol`) |
| 🔍 **Búsqueda que no puede colgarse** (`ripgrep`, `find_replace_all`) | ripgrep nativo en un worker aislado fuera de la hilo del host con watchdog de 3 s en tiempo real; regexes del dialecto Rust degradadas automáticamente a cadenas fijas y anunciado vía `pattern_mode`; reemplazo multi-archivo en modo prueba. | 🛡️ Worker aislado + watchdog — ningún rival independiente con una protección anti-colapso equivalente |
| 💾 **Edición segura de archivos** (`replace_text_in_file`, `line_operations`) | Backup `.bak` en cada edición, inserciones ancladas a patrón, verificación por huella digital de líneas, comprobación MD5 de integridad tras la escritura. Restaurar cualquier archivo en una llamada (`restore_from_bak`). | 🛡️ **3 capas de salvaguardas** contra corrupción por números de línea obsoletos — el sistema `.bak` solo se encontró en listados de AI Toolbox |
| ⏸️ **Comandos en segundo plano no bloqueantes** (`run_background_command` + monitor/cancel) | Lanza builds y trabajos largos, sigue chateando, consulta el estado cuando quieras, cancela si hace falta. Sin Docker necesario. | ⭐ La ejecución en segundo plano ya no es exótica — las herramientas de Beledarian ofrecen `execute_command (Background)` nativo; esta expone un trío dedicado de iniciar / monitorizar / cancelar |
| 🌍 **Automatización real de navegador** (suite Puppeteer) | Chromium headless con sesiones persistentes e interacción de UI — no una llamada única de «obtener página». | Ya es estándar — las herramientas de Beledarian también ofrecen sesiones persistentes de Puppeteer (`browser_session_open` / `control` / `close`) |
| 📊 **RAG semántico local, cualquier formato** (`rag_index_pdf/docx/xlsx`, `rag_query_vector`, `rag_web_content`) | Indexa PDFs, documentos Word y hojas de cálculo para búsqueda vectorial — más extracción web relevante a la consulta. Nada sale de tu máquina. | 🛡️ Existen plugins RAG locales independientes (`altra/rag` cubre PDF / DOCX / XLSX + HTML / PPTX / EPUB) — aquí el diferenciador es el chunking acotado: **sin OOM con documentos de longitud tóxica** (verificado contra un PDF de 1690 páginas) |
| 🧪 **Ejecuta tu suite de tests por ti** (`run_tests`) | Jest, pytest o Go test — elige el runner explícitamente, con protección de timeout, resultados de vuelta en el chat. | ⭐ Existen runners genéricos (p. ej. `run_test_command` en un fork de Beledarian); un runner Jest/pytest/Go de primera clase no se encontró en listados independientes |
| 📈 **Visualización de datos como llamada de herramienta** (`generate_chart`) | Barras / líneas / circular / dona / dispersión / radar → archivo de imagen, con fallback HTML cuando el renderizador no está disponible. | 🥇 No se encontró ningún plugin de data-viz independiente — cada acierto de gráficos fue un fork de AI Toolbox |
| 🗺️ **Planificación estructurada con progreso en vivo** (`create_plan`, `get_plan`, `update_plan_step`) | Planes multi-paso seguidos a través de una máquina de estados real (pending → in_progress → done, reintentar bloqueado) con métricas de finalización. | ⭐ Las primitivas de planificación ya existen en otros sitios (p. ej. `vibe-lm`) — siguen siendo raras entre toolboxes revisadas |

---

## Comparación directa vs las herramientas LM Studio de Beledarian

El competidor directo más cercano en el Hub: mismo oficio (herramientas para LLMs locales), construcción muy distinta. Balance honesto — dónde ganamos, dónde empatamos y dónde ganan ellos:

| Área | AI Toolbox | Herramientas de Beledarian | Veredicto |
|---|---|---|---|
| **Refactorización a nivel AST** | ✅ Renombrar, mover funciones, extraer, limpiar imports muertos — seguro sintácticamente, rollback automático | ⚠️ Solo forks (p. ej. `puppytucker/lm-studio-toolbox` `rename_symbol`) | 🟢 **Victoria** |
| **RAG de documentos** | ✅ Índice vectorial local sobre PDF / DOCX / XLSX, procedencia por página | ⚠️ `rag_local_files` cubre archivos del workspace, no ingestión de documentos | 🟢 **Victoria** |
| **Imagen y data-viz** | ✅ OCR, metadatos + comparación de imágenes, generación de gráficos | ❌ Ningún plugin de data-viz independiente encontrado | 🟢 **Victoria** |
| **Escrituras seguras** | ✅ `.bak` en cada edición, rollback ante fallo | ⚠️ Ningún guardrail `.bak` encontrado en sus listados | 🟢 **Victoria** |
| **Amplitud de herramientas** | ✅ 124 herramientas, respaldadas por 1938 tests superados en 132 suites | ⚠️ ~30 herramientas en su lista actual de la README | 🟢 **Victoria** en amplitud — pero una superficie más pequeña puede convenirte más |
| **Comandos en segundo plano** | ✅ Trío dedicado de inicio / monitorización / cancelación — estado duradero, sobrevive reinicios | ⚠️ `execute_command (Background)` — Map en memoria (~1,3 KB de código), sin persistencia, el estado muere con el proceso | 🟢 **Victoria** — evidencia de ciclo de vida: el nuestro persiste, el suyo es UX de un solo uso |
| **Automatización del navegador** | ✅ Sesiones persistentes de Puppeteer | ✅ Sesiones persistentes de Puppeteer (`browser_session_open` / `control` / `close`) | 🟡 **Empate** |
| **RAG de archivos del workspace** | ✅ `rag_index_workspace` — indexación semántica de todo el árbol del workspace: recorrido consciente de `.gitignore`, conjunto amplio de archivos por defecto, índice persistente, sin puntuaciones falsas | ⚠️ `rag_local_files` — semántico, pero re-incrusta por consulta (sin índice persistente) y su fallback degradado devuelve una puntuación falsa `score: 1` | 🟢 **Victoria** — índice persistente + conciencia de gitignore — más profundo |
| **Skills** | ✅ Packs globales `SKILL.md`, divulgación progresiva, 19 inicios, indicador por turno — y los subagentes pueden usarlos vía `delegate_task` (`list_skills`/`load_skill` en el predeterminado de solo lectura) | ❌ No hay sistema de Skills en todo su código fuente (0 menciones en el repo) | 🟢 **Victoria** |
| **Delegación a subagentes** | ✅ `delegate_task` — ejecuciones hijas aisladas, bucle nativo de herramientas, paralelas (≤8), listas por herramienta — el hijo usa Skills de forma predeterminada (`list_skills`/`load_skill`) — límites de iteración y tiempo | ⚠️ `consult_secondary_agent` existe (perfiles, autoguardado, bucle revisor) — pero secuencial, llamadas parseadas de texto, interruptores de categoría groseros, límite codificado de 8 iteraciones, sin tiempo de espera, y no existe sistema de Skills que pueda usar | 🟢 **Victoria** — ingeniería más profunda |
| **Contexto auto-gestionado** | ✅ Auto-resumen a mitad de cadena al 75 % / 90 % — las sesiones sobreviven el desborde | ⚠️ No se encontró un guard de contexto a mitad de cadena en sus listados | 🟢 **Victoria** |
| **Memoria entre proyectos** | ✅ Registrar / buscar / cambiar proyectos + restauración de sesión en una llamada | ⚠️ No se encontró un sistema de memoria entre proyectos en sus listados | 🟢 **Victoria** |

Elige AI Toolbox por amplitud y profundidad; elige la suya si quieres un conjunto más pequeño y enfocado.

Nuestra brecha de i18n anterior está cerrada: **ahora publicamos 5 localizaciones** (en · de · es · zh-CN · zh-TW), cada una un conjunto de traducción completo — y tests anti-stub custodian la suite para que los idiomas alias/fallback nunca regredan en silencio. Preferimos decírtelo a fingir que no existe.

---

## Míralo trabajar — Un turno, diez herramientas

> **Tú:** *«Refactoriza `auth.ts` — extrae la lógica de refresco del token a su propio módulo, mueve el helper junto a ella, ejecuta nuestra suite de tests y abre un PR si está en verde.»*
>
> → `refactor_code` (extracción AST + mover función, rollback automático armado) → `run_tests` (**Jest**, seleccionado explícitamente: todo ✅) → `gh_create_pr` — **un turno. Cero copy-paste. Sin tutoreo.**

---

## Resumen de funciones

### Skills & Subagentes (v1.9.29 / v1.9.30)

**Skills** — packs de instrucciones globales `SKILL.md` con divulgación progresiva: catálogo compacto inyectado por turno, instrucciones completas cargadas bajo demanda. 19 packs iniciales incluidos (documentación, debugging, planificación, security-review, testing…). Indicador por turno `🧩 Skill usado:` muestra qué skill se activó. Toggle: `skills` (default ON).

**Subagentes** — `delegate_task` envía una subtarea autocontenida a una ejecución hija aislada con su propia lista de herramientas restringida (solo lectura por defecto, writes gating por `allow_writes`). Ejecución paralela hasta 8 simultáneas, timeouts configurables (10s–10min), caps de iteraciones (1–50). Guía: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

### Edición y búsqueda de archivos seguras
Reemplazo in-place · inserciones ancladas por línea · lecturas por chunks en archivos enormes · diffs · árboles de directorio — y **cada escritura se respalda primero** (`.bak`, restauración en una llamada). Búsqueda en todo el proyecto que físicamente no puede colgarse (`ripgrep`: escaneo nativo aislado en worker con watchdog de 3 s, directorios podados por defecto como `node_modules`) más reemplazo multi-archivo en modo prueba.

### Refactorización de código respetuosa con la sintaxis
Renombrados, mudanzas y extracciones de funciones dirigidas por AST con rollback automático — el agente refatora como un desarrollador, no como `sed`.

### Tareas largas sin perder el hilo
Lanza builds y watchers en **segundo plano**, sigue chateando, hace polling o cancela bajo demanda. JS/Python para lógica rápida (lista de bloqueo de texto — no es una sandbox de seguridad); shell completo (pipes, redirecciones, variables de entorno) cuando haga falta — pero *desactivado por defecto*. Tu suite de tests se ejecuta sola: runner elegido explícitamente (Jest, pytest o Go test), con protección de timeout, resultados de vuelta en el chat.

### Investigación web y automatización del navegador
Búsqueda multi-motor con fallback automático · extracción limpia de texto de página · un **navegador headless real** con sesiones persistentes (no un raspador de una vez) · cliente HTTP para cualquier llamada JSON GET/POST — con salvaguarda SSRF.

### Flujos de Git & GitHub, sin manos
Local: status, diff, add, commit, log, checkout, **stash**, **blame**. Remoto: issues, PRs, comentarios, diffs, push — a través del CLI `gh` en el que ya confías.

### Datos que de verdad puede leer
PDFs, documentos Word y hojas de cálculo → **búsqueda vectorial semántica local** (nada sale de tu máquina). OCR en capturas de pantalla y tomas de escritorio; metadatos y comparación de imágenes. SQLite solo lectura con consultas parametrizadas a prueba de inyección. Tu agente *ve* pantallas literalmente.

### Memoria que sobrevive a la ventana del chat
Decisiones, patrones y configuraciones persisten por proyecto — **y entre proyectos**: alcance tipado, poda TTL, recuerdo puntuado por recencia×frecuencia, conmutación previa confirmación (`switch_context`). ContextGuard mantiene vivas las sesiones maraton: resumen automático al 75 %, compresión al 90 % — a mitad de la cadena.

### Salida que puedes ver
Gráficos renderizados a archivos de imagen desde datos crudos (barras/líneas/circular/dona/dispersión/radar). Componentes HTML/CSS/JS en vivo generados y previsualizados en el navegador, con los datos extraídos de vuelta al chat.

---

## Inicio rápido (2 minutos)

**Prerequisitos:** LM Studio (última versión) · Node.js 20+ · *opcional:* CLI `gh` para operaciones remotas de GitHub → https://cli.github.com/

1. **Instala** — suelta la carpeta y habilita el plugin en la configuración de LM Studio
2. **Conmuta** — activa las categorías de herramientas que quieras (Execution & Browser empiezan desactivadas por diseño)
3. *(Opcional)* `gh auth login` una vez en un terminal para desbloquear las herramientas remotas de GitHub
4. **Chatea** — tu agente ahora tiene a mano **124 herramientas**, gateadas exactamente como configuraste

```bash
# Developing instead of using?
npm install && npm run build   # ESM + CJS via tsup
npm test                        # full suite: 132 suites / 1938 tests green (v1.9.36)
```

---

## Configuración y conmutadores de herramientas — Control total, cero código

| Control | Qué hace |
|---|---|
| 🎛️ **Gateado granular** | Cada familia de herramientas se conmuta independientemente en la UI de configuración de LM Studio |
| 👑 **Modo Dios** | Un interruptor lo habilita todo (solo para usuarios expertos — Execution está desactivado por defecto con motivo) |
| 🔁 **ContextGuard** | Fija umbrales de tokens + modelo de resumido; observa cómo la auto-compresión mantiene vivas las sesiones largas |
| 🧮 **Auto-seguimiento** | Seguimiento en segundo plano de decisiones y finalización de tareas con resultados etiquetados por confianza |

---

## Postura de seguridad — construido como si importara

- 🛡️ Cada herramienta que modifica archivos escribe primero un `.bak` — la restauración es una llamada (`restore_from_bak`)
- 🛡️ `ripgrep` / `find_replace_all`: escaneo aislado en worker (la hilo del host no puede atascarse), watchdog de 3 s, degradación automática del dialecto Rust divulgada vía `pattern_mode` + pista
- 🛡️ Rutas RAG y web: lecturas acotadas (presupuestos de 250K–500K caracteres), abortos de 30 s por intento de fetch, bucles de chunking que *terminan* — sin OOM del host del plugin por documentos tóxicos
- 🛡️ Ejecución JS/Python (lista de bloqueo de texto — no es una sandbox de seguridad); shell completo disponible pero **desactivado por defecto**
- Modelo de amenazas y proceso de divulgación completos → [SECURITY.md](SECURITY.md)

---

## Arquitectura bajo el capó (para los curiosos)

Registro declarativo de herramientas con inyección de dependencias basada en closures · asíncrono completo + escrituras atómicas resistentes a crash (utilidad `atomicWrite`, rollback ante fallo) · detección dinámica del contexto vía APIs nativas del SDK · resultados etiquetados por confianza (`EXTRACTED | INFERRED | AMBIGUOUS`) · prioridad de herramientas consciente de clusters para poda por límite gramatical.

Profundización → [ARCHITECTURE.md](ARCHITECTURE.md) · Guía de desarrollo en este archivo más abajo

---

## El arsenal: 124 herramientas en todas las familias, todas para conmutar

Un plugin reemplaza a una estantería entera. Aquí va cada familia, qué cubre y su estado por defecto:

| Familia | Cuenta | Qué da a tu agente | Defecto |
|---|---|---|---|
| 📁 **Sistema de archivos** | 25 | Leer/escribir/editar/buscar — rutas validadas, respaldos, lecturas por chunks en archivos enormes, diffs, árboles del proyecto, búsqueda `ripgrep` aislada en worker (watchdog de 3 s) + escaneo estructurado de contenido (`pattern_scan`) + cirugía de líneas con guards de huella digital (`line_operations`, incorporado 23.09 Q6) + parches unified/binary byte-exactos (`apply_patch`, 07.11) | ✅ |
| 🧬 **Refactorización y motor Recode** | `refactor_code` + reglas | Rename AST · mover-función · extraer · limpieza de imports muertos — más un motor de reglas enchufable (pistas de código muerto, inferencia de tipos, modernizador asíncrono) con diffs en modo prueba | ✅ |
| 🔍 **Procesamiento de texto** | 3 | Transformaciones regex (clase `sed`), extracción estructurada (clase `awk`), tablas Markdown instantáneas (cirugía de líneas movida a Sistema de archivos, 23.09 Q6) | ✅ |
| 📋 **Planificación de tareas** | 4 | Planes objetivo + pasos a través de una máquina de estados real con métricas de finalización en vivo — los pasos bloqueados reintentan limpiamente · `remove_plan` gateado por confirmación + auto-eliminación al finalizar naturalmente (05.10) | ✅ |
| ⚡ **Ejecución** | 6 | JS y Python con lista de bloqueo de texto (patrones eval/require/child_process bloqueados; no es una sandbox de seguridad) · shell completo y terminal nativo (opt-in) · **ejecuta la suite de tests de tu proyecto** (runner explícito: `jest` / `pytest` / `go-test`, con protección de timeout) | mixto |
| 🧠 **Contexto y memoria** | 23 | Auto-resumen, memoria tipada con poda TTL y recuerdo heurístico, seguimiento de eventos — **más entre proyectos**: registrar/buscar/conmutar entre proyectos, explorador del índice de sesiones + arranque de reanudación solo lectura en una llamada (`restore_session_context`, 25.09) | ✅ |
| 📊 **RAG vectorial** | 8 | Búsqueda semántica sobre tu codebase *y* PDFs · documentos Word · hojas de cálculo · árboles del workspace (consciente de `.gitignore`, `rag_index_workspace` 22.12) + extracción web relevante a la consulta — local, acotado, a prueba de OOM | ✅ |
| 💾 **Respaldo y restauración** | 5 | Snapshots ZIP de directorio completo (`create_backup`/`restore_backup`), listado, limpieza — más el sistema `.bak` por edición bajo todo | ✅ |
| 📈 **Visualización de datos** | 1 | `generate_chart`: barras / líneas / circular / dona / dispersión / radar → archivo de imagen con fallback HTML · hermanas en el mismo conmutador: `markdown_preview`, `get_repeat_tool_advice` (DOC-PIN) | ✅ |
| 🖼️ **Procesamiento de imagen** | 4 | OCR (`image_to_text`) · inspección de metadatos (`describe_image`) · captura de escritorio (`screenshot_desktop`) · comparación de similitud perceptual (`compare_images`) | ✅ |
| 📄 **Análisis de documentos** | 1 | PDF / DOCX / TXT directo a la conversación, seguro con binarios | ✅ |
| 🌐 **Investigación web** | 3 | Búsqueda multi-motor con fallback · extracción limpia de texto de página | ✅ |
| 🌍 **Automatización del navegador** | 5 | Chromium headless real: abrir páginas, sesiones persistentes, interacción de UI, previsualizar HTML | ✗ opt-in |
| 🐙 **Git & GitHub** | 15 | Git local completo incl. **stash y blame** · issues/PRs/comentarios/diffs/push vía tu CLI `gh` | ✗ opt-in |
| ⏳ **Comandos en segundo plano** | 3 | Ejecuta trabajos largos sin bloquear el chat — monitorea stdout/stderr, cancela cuando quieras. Sin Docker necesario. | ✗ opt-in |
| 📡 **Cliente HTTP** | 3 | Peticiones de cualquier método con reintento/timeout, ayudas GET/POST JSON — con salvaguarda SSRF | ✗ opt-in |
| 🎨 **Generación de UI** | 3 | Construye y previsualiza componentes HTML/CSS/JS en vivo en el navegador · extrae los datos de vuelta (ON por defecto desde el 10.10, decisión del propietario) | ✅ |
| 🗃️ **Base de datos** | 1 | SQLite solo lectura con consultas parametrizadas a prueba de inyección | ✗ opt-in |
| 🧩 **Skills** | 3 | Packs de instrucciones globales `SKILL.md` — catálogo compacto inyectado por turno en el prompt de sistema, instrucciones completas a demanda (`list_skills` · `load_skill` · `manage_skills` con confirmación) · guía: [SKILLS.md](SKILLS.md) | ✅ |
| 🤖 **Subagents** | 1 | `delegate_task` — delega una subtarea autocontenida a una ejecución hija aislada con su propia lista restringida de herramientas (solo lectura por defecto, sin recursión, informe honesto de truncado/timeout) | ✗ opt-in (`subagentsEnabled`, desactivado por defecto) |
| 🔄 **Utilidades de plataforma** | 4 | Comprobación de actualizaciones (`get_update_info` · `dismiss_update_reminder`, controlada por `updateCheckEnabled`) · guard de herramientas repetidas (`get_repeat_tool_advice`) · vista previa Markdown (`markdown_preview`) | ✅ |

> *Las cuentas están verificadas por código (auditoría source-of-truth, sept. 2026); la cantidad de herramientas expuestas depende siempre del gateado.*

> *Parámetros, valores por defecto y ejemplos por herramienta → [TOOLS_REFERENCE.md](TOOLS_REFERENCE.md) (auditado contra el código fuente). Recorridos: [DOCUMENTATION.md](DOCUMENTATION.md) · [QUICK_START.md](QUICK_START.md)*

---

## Destacados por release (historial completo → CHANGELOG_v5.md — activo; v1–v4 en docs/history/)

| Versión | Titular |
|---|---|
| **v1.9.36** | 30.12.2026 · Corrección phantom-delta + lectura de texto plano — ctx_footer y los guards de presupuesto se proyectan ahora mediante una única regla `fuseProjection` compartida (relay fresco ⇒ tokens usados medidos, payload sobre el umbral con precio 0; modo solo byte-idéntico), fijado por una nueva suite de regresión; `read_document` se amplía a 27 formatos de texto plano mediante un decodificador UTF-8 estricto (límite de decodificación 2 MB, detección binaria/UTF-8 inválido fail-loud) · canon re-estampado 132 suites / 1938 tests |
| **v1.9.35** | 29.12.2026 · Endurecimiento de la búsqueda web — pool de UA reducido de 28 a 23 tras el re-sondeo de las 00:56 (5 fingerprints desafiados eliminados), nuevo nivel `ddg-lite` entre `ddg-fetch` y `google`, el filtro de relevancia escala la barra de solapamiento con la longitud de la consulta, el parser `ddg-lite` consume `pending` tras el push; timeout de lectura del cuerpo para descargas web con liberación del socket al reintentar · +305 tests de regresión · 131 suites / 1914 tests GREEN |
| **v1.9.34** | 28.12.2026 · Correcciones de la revisión del relay — frescura/sesgo de reloj aplicados dentro de `isRelayEffective`, fallback de `countTokens` condicionado a un turno armado, redondeo del pre-vuelo unificado con `compressHistory`, relay fresco con esquema incluido supera al conteo bruto confiado en media ejecución · +8 tests de regresión · canon **131 suites / 1896 tests** · 124 herramientas |
| **v1.9.33** | 27.12.2026 · Relay de ctx-Zipper por turno — el pie fusiona una medición relay fresca de inicio de turno (ámbito de historial, ventana del modelo y frescura verificados; modo en solitario byte-idéntico), deltas dentro del bucle aditivos · incluye la fusión `ctx_footer` (`pickFooterBaseTokens`) de `f78ef14`/`41d02fb` · +2 suites / +11 tests · canon **131 suites / 1878 tests** · 124 tools |
| **v1.9.32** | 24.12.2026 · Fix de falsa urgencia del checkpoint + fixes de stall de subagentes + packs de skills incluidos — marca de agua de supresión tras rechazo + gate de checkpoint del turno inicial; guards de presupuesto exentos de ALS, `timeout_ms` por llamada (1 s–600 s), guard de cero herramientas, wake con techo de concurrencia; packs `release` + `file-encoding` (16→18) · +15 tests de regresión |
| **v1.9.31** | 23.12.2026 · Indexado RAG del workspace + endurecimiento de interop — `rag_index_workspace` se estrena como herramienta #124 (`src/tools/vectorRagTools.ts`): indexado semántico del árbol del workspace consciente de .gitignore, topes por llamada, dedupe al re-indexar · incorpora la ronda de correcciones de interop: reseed de summaryModel (rama compressHistory alcanzable), saneado en rutas de lectura + strip LSEP en hechos de memoria, guarda de precarga en disco de save_memory, timeout de 30 s en la API de GitHub · canon **128 suites / 1842 tests** · 124 tools |
| **v1.9.30** | 22.12.2026 · Delegación de tareas a subagentes — `delegate_task` se estrena como herramienta #123 (`src/tools/subagentTools.ts` + `src/utils/subagentRuntime.ts`; interruptor `subagentsEnabled`, desactivado de forma predeterminada; guía: `SUBAGENTS.md`) · integra el montón del 22.12: validador SSRF (CODE_REVIEW #2b) · truncado ripgrep seguro para surrogate · correcciones del runtime de subagentes + tests de regresión · sincronización completa de la documentación · canon **128 suites / 1842 tests** · 123 tools |
| **v1.9.29** | 21.12.2026 · Función Skills — 3 herramientas nuevas (`list_skills` · `load_skill` · `manage_skills`) + indicador `🧩 Skill used:` por turno · 16 packs iniciales SKILL.md + guía SKILLS.md · interruptor `skills` activado por defecto · canon **125 suites / 1776 tests** · 124 herramientas |
| **v1.9.28** | 17.12.2026 · Ronda de correcciones de la revisión de código — 18 High + ~60 Medium + ~35 Low resueltos · contención validatePath · revalidación SSRF en redirects · endurecimiento contra inyección · herramientas muertas revividas (comandos en segundo plano, consulta SQLite, git blame) · refactorizado consciente del ámbito · canon 97/1407 → **122 suites / 1739 tests**  |
| **v1.9.27** | 13.12.2026 · 🛡️ Barrido de seguridad (opción A del audit) · corrección del punto de estrangulamiento Arc-C · barrido ciego de adjunciones — agrupa el depósito posterior a v1.9.26 (staging explícito de git, comparación dHash, cadena de respaldo de token, diferimiento ctx-zipper incl. puerta FIX-B) — canon 122 suites / 1739 tests  |
| **v1.9.26** | 🗜️ Capa de compresión AB-v2 eliminada — ctx-zipper gestiona la compresión en tiempo de ejecución · límites de 10 MB para child streams (02.12) · ARC-C: resúmenes de sesión generados por el modelo en los tres puntos de activación del auto-checkpoint · canon 86 suites / 1314 tests · manifiesto rev 1 |
| **v1.9.25** | ⚙️ Fix de spawn win32 para `run_powershell` — arranque mediado por cmd vía `useShell=true` (el spawn directo Electron→pwsh mataba a los procesos nietos nativos) · pwsh 7.x preferido con fallback 5.1 (`resolveShellExe()`) · docs re-sellados |
| **v1.9.24** | 💰 Protección de límite de contexto Budget-Guard ENTREGADA Y PUBLICADA — M1 puerta de aviso pre-lectura (`read_file` / `read_document`: aviso de presupuesto auto-descrito en vez del volcado completo cuando el uso proyectado cruzaría el 80 %), M2 tope de spill consciente del presupuesto (borde 92 %, margen de seguridad 8 %), M3 auto-persistencia de seguro de la memoria de sesión al 85 % — interruptor maestro ON por defecto, desactivarlo explícitamente restaura el comportamiento legacy idéntico byte a byte; las cinco filas de ajustes localizadas en todos los locales · 🧪 NUEVA suite `tests/budgetGuard.test.ts` (+1 suite / +18 tests → canon **83 suites / 1234 tests**, densidades fijas 1.307–1.670 c/tok; superado 07.11 por el ship de apply_patch — canon ahora **84 suites / 1262 tests** · 116 herramientas) |
| **v1.9.23** | 🧠 herramienta de solo lectura `memory_recall` — index/fetch ID-first sobre entradas de contexto, hechos de memoria e índice de sesiones (fallos auto-descritos; suite hermetic con identidad byte a byte) · 📚 toda la documentación re-estampada al canon en vivo *82 suites / 1216 tests* + barrido de reparación MD de raíz final |
| **v1.9.22** | 🏷️ Lanzamiento de cambio de versión que cierra el arco CTX-EST A — procedencia del estimador de densidad compartida asentada por sonda en vivo sobre qwen3.8-27b-ud (banda 1.307–1.670 caracteres/token, valores `BIAS`/`FLOOR` sin cambios; solo delta de comentarios en `tokenStatsManager.ts`) · 📚 sincronización completa de docs al canon **80 suites / 1193 tests** en todas las superficies live · 🔒 suite updateChecker endurecida — los pins literales quedaron independientes del baseline (`offsetLocalVersion()`), futuros cambios no requieren editar tests |
| **v1.9.21** | 📡 Familia de arcos update-check — toast de escritorio ↔ anuncio en chat mutuamente exclusivos por versión (SPEC A XOR; los hosts sin system.notify siempre caen a chat) · 🧾 DEFECT #2 — `update-check.json` ya no se reescribe salvo cambio de contenido · 🏷️ Cambio de fuente HUB .VERSION — la comprobación de actualización de producción lee el archivo `.VERSION` publicado del hub en lugar de GitHub `releases/latest`; parseo estricto shape-1 / tolerante al ruido shape-2, peor caso warn+skip · 🧩 +2 herramientas con paridad de locales en los 5 sets (utilities) · cambio de versión v1.9.20 → **v1.9.21** — canon **76 suites / 1109 tests**, cero deriva |
| **v1.9.20** | 📦 Lanzamiento de versión — el montón rev-3x desde la última publicación en GitHub se une en un solo movimiento: cierre de los arcos A/B/C de memoria de sesión (ciclo de vida TTL + reemplazo al cerrar + deduplicación de índice / limpieza de artefactos), compresión preventiva a mitad de bucle al 95 % fijo con aviso visible del umbral, guardado forzado tier-2 durante el bucle de herramientas, estimador de tokens medido (`AGENTIC_CHARS_PER_TOKEN` 3.2 → editable por el usuario 3.6) · 🔍 FIX-35c gate ReDoS a prueba de cuelgues + pattern_scan WALK-ABORT (28.09, archivado en CHANGELOG_v3) · 🧾 ARC-RESTORE — ciclo de vida one-shot `verification_checkpoint` en el store de contexto + endurecimiento del lado restore (etiquedas de antigüedad por entrada, límite top-N sustantivo, `context_stale_fraction` aditivo) · canon **74 suites / 1064 tests** |
| **v1.9.19** | 📦 Etiqueta sin publicar — package.json saltó de v1.9.18 → v1.9.20 ya el 06.10 (liberación del bloqueo de rev); el campo `version` del manifest siguió en v1.9.19 hasta el cambio de versión del 15.10, que hizo detectable el montón acumulado para la publicación Hub — no se publicó código bajo esta etiqueta; ver v1.9.20 arriba |
| **v1.9.18** | 🔒 Suite D corrección de escritura perdida en archivo compartido — bloqueo in-proceso por ruta sobre la sección crítica snap→renombrar (nuevo `sharedFileLock.ts`, conectado a ambos escritores) · 🧾 EOL-FIX v4 — ida y vuelta exacta a nivel de bytes para finales de línea en `replace_text_in_file` sobre archivos mixtos/CRLF + visibilidad pre-edición eol/bom vía informe de `get_file_metadata` · 🧯 PIPELINE HYGIENE D 25.09 — taxonomía unificada de resultados + invariante finalizeContent, reset por turno del guard de toolsProvider |
| **v1.9.17** | 💾 Perfil de gateado de herramientas — conmutadores persistentes · 🔍 TOOL SWAP de ripgrep + registro unificado de proyectos + corrección del vaivén del pool de workers (última publicación en GitHub el 15.09) — todo el trabajo rev-31 (DE-STRAngle, AutoTracker F1+F2, orden de herramientas consciente de clusters, reubicación del estado CWD, SPEC-C) publicado en v1.9.18 |
| **v1.9.16** | 🔍 Corrección del fallback de resultados nulos en `web_search` — un motor muerto/vacío ya no detiene la cadena (`ddg-api` bloqueado saltado → `ddg-fetch` devolvió resultados) |
| **v1.9.15** | ⚡ B' prefiltro fase-1 de ripgrep para `pattern_scan` (garantía de fallback JS idéntico byte a byte) · `ripgrep` promovido a dependencia de tiempo de ejecución, corrigiendo la pérdida silenciosa del camino rápido en instalaciones del Hub — verificado en vivo en la máquina del usuario |
| **v1.9.14** | 🧠 Guard de análisis de archivo local en `get_memory` — los registros auto-contexto sin clave ya no abortan lecturas (hotfix) |
| **v1.9.13** | 🔍 Motor regex respaldado por ripgrep para `grep_files` (prefiltro WASM in-proceso, el fallback transparente mantiene cada guard contra cuelgues; herramienta eliminada en el TOOL SWAP del 14.09 → `ripgrep` nativa independiente) · sello de verdad terreno `executedTool` en todos los resultados de herramientas · eliminación de código muerto Tier-1 (~90 KB) |
| **v1.9.12** | 🆕 Búsqueda recursiva de contenido `pattern_scan` (regex inseguro degradado automáticamente a literal; límites duros 256 KB / 10k líneas) · corrección de lectura de propiedad `connected` de puppeteer · eliminación de archivos muertos — sincronización completa de docs MD |
| **v1.9.10** | 🔧 Suite de endurecimiento contra OOM: lecturas web/RAG acotadas, terminación en punto fijo del chunking, desduplicado de `rag_web_content` — el heap del host del plugin ahora es seguro bajo cargas tóxicas |
| **v1.9.9** | ⏱️ `grep_files` limitado por plazo (resultados parciales + bandera `aborted`) · los deltas de tokens de AutoTracker disparan umbrales *dentro* de cadenas largas de herramientas · log DELTA en vivo `chat used ≈ N tok` |
| **v1.9.8** | 🔒 Solo registro explícito de proyectos · prevención de cuelgues (`max_depth`, límites de líneas) · detección de palabras clave Step-0.7 + sincronización perezosa del registro elimina el bucle «project not found» |
| **v1.9.7** | 💾 Escrituras atómicas resistentes a crash en todas partes — nombres temporales aleatorizados, rollback ante fallo, cero E/S bloqueante |
| **v1.9.5–6** | 🧠 Inteligencia inspirada en Graphify: resultados etiquetados por confianza, clustering con exclusión de hub, prioridad de herramientas consciente de clusters · deprecación `shell:true` eliminada |
| **v1.8.x** | 🛡️ 3 capas de salvaguardas para edición por líneas · exactitud de conteo de tokens SDK v1.x (coincide con la barra lateral dentro de <0,3 %) · refactor del registro declarativo (~80 líneas if/else → registro de 20 entradas) |

---

## Dependencias principales

`@lmstudio/sdk` ^2.1.0 · `puppeteer` ^24 · `isomorphic-git` ^1.38 · `sharp` ^0.35.3 · `tesseract.js` ^7 · `pdf-parse` / `mammoth` / `xlsx` (pipeline de documentos) · `ripgrep` ^0.3.1 (motor regex WASM, carga perezosa) · `@dqbd/tiktoken` (ContextGuard) · `zod` (validación en tiempo de ejecución)

---

## Licencia

**MIT** — libre de usar, modificar y distribuir. Ver [LICENSE](LICENSE).

---

*AI Toolbox es un plugin todo-en-uno para LM Studio y kit de herramientas de agentes IA para LLMs locales: herramientas de archivo seguras, búsqueda a prueba de cuelgues, builds en segundo plano, automatización de navegador headless, flujos de Git & GitHub, OCR, visualización de datos, RAG semántico local sobre PDF/DOCX/XLSX, memoria entre proyectos, ventanas de contexto auto-gestionadas — 124 llamadas de herramienta listas que tu modelo puede usar con cero código pegajoso.*
