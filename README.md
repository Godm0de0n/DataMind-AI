# DataMind AI

**DataMind AI** is a full-stack, AI-powered data analytics, SQL workbench, and database intelligence platform powered by Google Gemini and an in-memory analytical SQL engine (`sql.js` / SQLite WASM).

Upload one or more datasets (**CSV, TSV, Parquet, JSON, NDJSON, XML, XLSX, XLS**), and DataMind AI automatically profiles every column, scores data quality, discovers cross-table relationships, builds interactive dashboards, generates a visual ER diagram, converts natural language into executable read-only SQL, and answers data questions strictly grounded in real SQL query results.

---

## Table of Contents

1. [Core Principles & Session-Only Privacy](#core-principles--session-only-privacy)
2. [How the Site Works (Architecture & Data Flow)](#how-the-site-works-architecture--data-flow)
3. [Global Navigation & Workspace Controls](#global-navigation--workspace-controls)
4. [Complete Guide to All 10 Pages](#complete-guide-to-all-10-pages)
5. [Core Backend Engine & AI Functions](#core-backend-engine--ai-functions)
6. [REST API Reference](#rest-api-reference)
7. [Security & Governance Guardrails](#security--governance-guardrails)
8. [Tech Stack & Project Structure](#tech-stack--project-structure)
9. [Getting Started, Testing & Production Build](#getting-started-testing--production-build)

---

## Core Principles & Session-Only Privacy

- **Strictly Ephemeral, Session-Limited Storage**: Workspaces, uploaded datasets, chat messages, saved queries, and metadata edits live **exclusively in server memory** scoped to your active page session (`X-Session-Id`). Nothing is written to disk or `localStorage`.
- **Automatic Teardown When a Session Ends**: Reloading the page, closing the browser tab, navigating away (`pagehide` via `navigator.sendBeacon`), or clicking **Clear Session** immediately destroys the session on the server—wiping all workspaces, uploaded datasets, and in-memory SQLite WASM databases. Idle sessions are also automatically evicted by an in-memory TTL/LRU sweep.
- **Preloaded Sample Dataset with One-Click Removal**: Every fresh session starts with an interconnected **Retail Commerce Demo** sample workspace (`customers`, `products`, `orders`, `payments`) so you can immediately explore every feature. You can delete all sample datasets at once in a single click from **Overview**, **My Datasets**, or **Settings** to start clean with your own data.
- **Grounded AI (Zero Hallucinated Data)**: Gemini never invents numbers. Every AI Data Chat answer follows a controlled 3-step backend pipeline: **Plan SQL → Execute Read-Only SQL on Real Data → Synthesize Answer from Actual Results**. Only compact schema metadata, statistical profiles, and aggregated query outputs are sent to Gemini—never raw bulk datasets.

---

## How the Site Works (Architecture & Data Flow)

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        React + TypeScript SPA (Vite)                       │
│  In-memory session ID (X-Session-Id) · pagehide sendBeacon teardown        │
│  10 Pages: Overview · Datasets · Chat · SQL · Relationships · ERD ·        │
│            Insights · Quality · Review & Refine · Settings                 │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ REST API (/api/*) + Multipart Uploads
                                ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                     Express Backend Server (server.ts)                     │
│                                                                            │
│  ┌─────────────────────────┐       ┌────────────────────────────────────┐  │
│  │   SessionStoreManager   │──────▶│   Per-Session WorkspaceStore       │  │
│  │  • Isolated by session  │       │  • Ephemeral workspaces & rows     │  │
│  │  • 60m idle TTL + LRU   │       │  • In-memory SQLite WASM (sql.js)  │  │
│  │  • Instant destroy()    │       │  • Zero disk persistence           │  │
│  └─────────────────────────┘       └────────────────────────────────────┘  │
│                                                                            │
│  ┌──────────────┐  ┌──────────┐  ┌──────────────────────┐  ┌────────────┐  │
│  │  File Parser │─▶│ Profiler │─▶│ Relationship Detector│─▶│ SQL Guard  │  │
│  │ CSV/JSON/XML │  │ Types,   │  │ Value-overlap FK/PK  │  │ Read-only  │  │
│  │ XLSX/Parquet │  │ IQR, Dup │  │ & cardinality stats  │  │ SELECT/CTE │  │
│  └──────────────┘  └──────────┘  └──────────────────────┘  └────────────┘  │
│                                                                            │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │                Gemini AI Service (server/services/geminiService.ts)  │  │
│  │  • Schema interpretation & data dictionary enrichment                │  │
│  │  • Grounded Data Chat (SQL planner + result synthesizer + charts)    │  │
│  │  • Natural Language → SQL · Explain SQL · Fix SQL                    │  │
│  │  • Relationship explanation & confidence refinement                  │  │
│  │  • Grounded Insights · Quality Recommendations · "Teach Gemini"      │  │
│  └──────────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

### End-to-End Lifecycle

1. **Session Start**: Opening the app generates an in-memory `sessionId` in the browser (`src/services/api.ts`) and sends it via `X-Session-Id`. On the first request, `SessionStoreManager` allocates an isolated `WorkspaceStore` preloaded with the 4 interconnected Retail Commerce sample tables.
2. **File Ingestion**: When you upload files (up to 10 files per batch, 25 MB each), `fileParser.ts` parses each format on the backend, `profiler.ts` computes types/nulls/duplicates/IQR outliers/quality scores, `queryEngine.ts` indexes the rows into the session's in-memory SQLite WASM database, `relationshipDetector.ts` scans cross-table value overlaps, and Gemini enriches dataset/column descriptions asynchronously in the background.
3. **Interactive Querying & Visualization**: Dashboard charts, Data Chat responses, SQL Builder runs, and baseline insights all execute real read-only SQL queries validated by `sqlGuard.ts`.
4. **Human-in-the-Loop Refinement**: Any corrections you make in **Review & Refine** (column types, descriptions, business terms, relationship statuses, or natural-language "Teach Gemini" rules) are layered over the raw data—leaving original records immutable—and immediately fed into future Gemini prompts and SQL engine typing.
5. **Session End**: Closing the tab, refreshing the page, or clicking **Clear Session** triggers `/api/session/clear` (or `DELETE /api/session`), closing every SQLite WASM database and purging all workspaces, datasets, rows, queries, and chat history from memory.

---

## Global Navigation & Workspace Controls

The persistent `AppShell` (`src/components/layout/AppShell.tsx`) frames every page with:

- **Workspace Selector**: Switch between workspaces inside your current session, see live dataset and row counts, create a new empty workspace (`+ New`), or delete any custom workspace (`Trash` button next to the selector).
- **Primary Navigation Sidebar**: Quick access to all 10 platform pages (collapses into a slide-over drawer on mobile viewports).
- **Top Header Bar**: Shows the active workspace breadcrumb, a `· Sample Data` indicator whenever sample tables are loaded, a Light/Dark theme toggle, and a primary **Upload Data** shortcut.
- **Session Footer**: Displays `Session-only · Not saved`, theme toggle, and a **Clear Session** button (with confirmation dialog) to wipe all workspaces and datasets immediately.

---

## Complete Guide to All 10 Pages

### 1. Overview (`src/pages/OverviewPage.tsx`)
The command center for your active workspace.
- **KPI Strip**: Displays total datasets (and ready count), total indexed records, total typed columns, missing value count & sparsity percentage, active detected relationships, and overall Data Quality Score (`/100`).
- **Automated Interactive Visualizations** (`InteractiveChartCard`): Auto-generated from real SQL aggregations based on detected temporal, categorical, and numeric columns. Every chart supports:
  - Switching chart types on the fly (**Bar, Line, Area, Pie, Scatter**).
  - Live category/period text filtering.
  - Interactive tooltips.
  - Viewing and opening the underlying SQL query directly in **SQL Builder**.
  - Exporting the chart data as **CSV**.
- **AI-Generated Insights Preview**: Displays up to 6 key findings (business segments, trends, outliers, quality observations) with each insight's exact SQL/statistical derivation, plus a **Generate Gemini Insights** trigger.
- **Loaded Datasets Status Table**: Compact summary of every loaded SQL table (format, size, rows, columns, missing cells, quality score, status).
- **One-Click Sample Management**: Shows a **Delete Sample Data** button whenever sample tables are loaded; when a workspace is empty, displays **Upload Data Files** and **Load Sample Data** actions.

### 2. My Datasets (`src/pages/DatasetsPage.tsx`)
Dataset ingestion, inventory management, and server-paginated data inspection.
- **Multi-File Drag-and-Drop Uploader**: Upload up to 10 files simultaneously (`.csv`, `.tsv`, `.json`, `.ndjson`, `.jsonl`, `.xml`, `.xlsx`, `.xls`, `.parquet`) with progress feedback and backend format/size validation.
- **Session Datasets Inventory**: Lists every table with file metadata, format, size, row/column counts, quality score, and `· Sample` markers. Supports:
  - **Delete Sample Data (N)**: Removes all preloaded sample datasets, sample relationships, and sample queries at once while keeping any user-uploaded files intact.
  - **Replace**: Swap a table's underlying file in place and automatically re-profile and re-index it.
  - **Remove**: Delete a single dataset and clean up linked relationships.
- **Table Inspector**:
  - **Data Preview Tab**: Server-paginated rows (25 rows per page via `/datasets/:id/rows`) so large tables never overload browser memory.
  - **Column Schema Tab**: Displays column name, primary-key candidate badges, effective/verified data type, unique counts, missing counts/percentages, numeric min/max or sample values, and AI/user descriptions.

### 3. AI Data Chat (`src/pages/DataChatPage.tsx`)
Conversational analytics grounded in real SQL execution.
- **Natural-Language Question Input**: Ask business or analytical questions with multi-turn conversational context and starter question chips.
- **Grounded Execution Pipeline**:
  1. Gemini plans a read-only SQL query using your workspace schema, verified relationships, and user metadata corrections.
  2. The backend executes the SQL query against the real datasets (with an automatic 1-pass Gemini SQL repair if syntax fails).
  3. If the data cannot answer a question, the assistant transparently explains why instead of guessing.
  4. Gemini synthesizes a clear answer strictly from the returned rows.
- **Rich Grounded Responses**: Each answer includes:
  - Direct written summary and transparent analytical explanation.
  - Auto-rendered inline chart (Bar, Line, Area, Pie, or Scatter) when appropriate.
  - Interactive result table with full column/row output.
  - Citations showing exact datasets used, columns used, execution time, and the executed SQL query (with an **Open in SQL Builder** button).
- **Exports & Controls**: Export individual result tables to **CSV**, export full answers/metadata as **JSON**, or clear the chat history.

### 4. SQL Builder (`src/pages/SqlBuilderPage.tsx`)
Full-featured read-only SQL IDE with Gemini AI assistance.
- **Schema Explorer & Saved Queries Sidebar**: Browse every loaded table and its columns (click to insert identifiers), or load/delete saved SQL queries (preloaded with 3 sample analytical queries for the demo workspace).
- **Natural Language to SQL Bar**: Describe what you want in plain English and let Gemini generate dialect-accurate SQL with an explanation of tables and columns used.
- **Code Editor** (`SqlCodeEditor`): Syntax-highlighted SQL editor with keyboard execution (`Ctrl/Cmd + Enter`), one-click **Copy SQL**, **Save Query**, and **Explain SQL** (Gemini breaks down the query step-by-step with performance notes).
- **AI Error Diagnosis & Auto-Fix**: If a query fails with a SQL error, click **Fix with Gemini** to get a root-cause diagnosis and a one-click corrected SQL replacement.
- **Results Panel**: Displays execution duration, row count, scrollable tabular results, and **Export CSV**.

### 5. Suggested Relationships (`src/pages/RelationshipsPage.tsx`)
Automated foreign-key/primary-key discovery and relationship governance.
- **Statistical + AI Discovery**: Run **Re-scan with Gemini** to combine actual cross-table value overlap statistics with Gemini semantic verification, adjusted confidence scores, cardinality recommendations (`one-to-one`, `one-to-many`, `many-to-one`, `many-to-many`), and human-readable explanations.
- **Evidence Transparency**: Every suggested relationship shows exact value overlap percentage, matching value count, distinct counts on both sides, and concrete sample matching values.
- **Review & Edit Controls**:
  - **Accept**, **Verify**, or **Reject** suggestions.
  - Inline edit cardinality, business explanation, and analyst notes.
  - **Delete** unwanted relationships.
- **Manual Relationship Creator**: Define custom relationships between any two datasets and columns; the backend automatically computes real data overlap evidence on creation.

### 6. Relationship Map (`src/pages/RelationshipMapPage.tsx`)
Interactive visual Entity-Relationship Diagram (ERD) built with `@xyflow/react`.
- **Interactive Canvas**: Draggable table nodes displaying column names, effective data types, and primary-key (`PK`) / foreign-key (`FK`) icons, connected by cardinality-labeled edges styled by review status (verified, accepted, suggested).
- **Drag-to-Connect**: Draw a connection directly between two table nodes to create a new relationship from the canvas.
- **Auto-Layout & Position Persistence (In-Session)**: Re-arrange tables cleanly with **Auto-Layout**; manual drag positions are saved to the active session.
- **Inspector Drawer**: Click any relationship edge to inspect its overlap evidence, edit cardinality/explanation, verify/accept/reject, or delete it.
- **Diagram Export**: Export the ER diagram as **PNG**, **SVG**, or **PDF** (`html-to-image` + `jsPDF`).

### 7. AI Insights (`src/pages/InsightsPage.tsx`)
Dedicated feed of statistical and Gemini-generated discoveries.
- **Category Filtering**: Filter insights across `All`, `Business`, `Trends`, `Patterns`, `Outliers`, `Correlations`, `Anomalies`, and `Quality`.
- **On-Demand Gemini Deep Analysis**: Click **Generate Gemini Insights** to feed SQL-computed aggregates and column statistical summaries to Gemini for high-signal business and anomaly findings.
- **Full Auditability**: Every insight card displays its origin (`Gemini AI` vs `Statistical Profile`), severity indicator, key metric, and a **Derived via** explanation detailing the exact computation. Includes a shortcut to edit summaries in **Review & Refine**.

### 8. Data Quality (`src/pages/DataQualityPage.tsx`)
Automated hygiene auditing and AI remediation planning.
- **Quality Scorecard & Filtering**: View per-dataset quality scores (`/100`), filter issues by table, and review issues sorted by severity (`high`, `medium`, `low`).
- **Detected Issue Categories**:
  - Missing/null values and high-sparsity columns.
  - Exact duplicate rows.
  - Duplicate column names.
  - Malformed email addresses.
  - Statistical numeric outliers (`> 2.5× IQR` from Q1/Q3).
- **Record Inspection & SQL Drill-Down**: Inspect affected sample values/row indices in a detail modal or open a generated diagnostic SQL query directly in **SQL Builder**.
- **AI Remediation Plan**: Click **Get AI Recommendations** for a Gemini-generated executive summary and prioritized cleaning actions with SQL previews.
- **Export Report**: Download the full data quality audit as a structured **JSON** report.

### 9. Review & Refine (`src/pages/ReviewRefinePage.tsx`)
Human-in-the-loop metadata governance studio.
- **"Teach Gemini" Natural-Language Correction Bar**: Type plain-English instructions (e.g., *"In orders, total_amount is net USD after discounts, and treat customer_id as an ID"*). Gemini parses your instruction into structured updates across datasets, columns, and relationships, applies them, reloads SQL types if needed, and logs every change.
- **5 Structured Refinement Tabs**:
  1. **Columns**: Override inferred data types (`string`, `integer`, `float`, `boolean`, `date`, `datetime`, `email`, `id`), edit column descriptions, assign data dictionary terms, and attach analyst notes. Changing a column's data type automatically reloads the SQL engine with updated column typing.
  2. **Datasets**: Edit dataset-level business descriptions and notes.
  3. **Relationships**: Edit relationship explanations, cardinalities, and verification statuses.
  4. **Insights**: Refine AI-generated insight summaries and attach context notes.
  5. **Correction History**: Chronological audit log of every manual edit and Gemini-applied instruction (previous value → new value, timestamp, source).

### 10. Settings (`src/pages/SettingsPage.tsx`)
Workspace appearance, engine inspection, and session lifecycle controls.
- **Appearance**: Toggle between **Light Mode** and **Dark Mode** across all pages, charts, SQL editor, and ER diagrams.
- **Query Engine & Dialect Abstraction**: Inspect the active analytical engine (`SQLite WASM Analytical Engine`), SQL dialect (`SQLite / ANSI SQL`), and pluggable connector target architecture (`DuckDB`, `PostgreSQL`, `BigQuery` adapter-ready).
- **Session Privacy & Governance**: Clear documentation of session-limited memory storage, read-only SQL guardrails, AI privacy boundaries, and upload limits.
- **Sample Dataset Management**: One-click **Delete Sample Data (N)**, **Reset Sample Data**, or **Load Sample Data**.
- **Clear Current Session**: Destructive action with confirmation modal that immediately purges all workspaces, uploaded datasets, queries, chat history, and metadata edits from server memory and starts a fresh session.

---

## Core Backend Engine & AI Functions

| Module | Path | Responsibilities |
| :--- | :--- | :--- |
| **File Parser** | `server/engine/fileParser.ts` | Parses CSV/TSV (`papaparse`), JSON/NDJSON/JSONL (nested flattening), XML (`fast-xml-parser`), Excel XLSX/XLS (`xlsx`), and Apache Parquet (`hyparquet`). Normalizes and sanitizes column names. |
| **Statistical Profiler** | `server/engine/profiler.ts` | Infers column types (`integer`, `float`, `boolean`, `date`, `datetime`, `email`, `id`, `string`), counts nulls/uniques/duplicates, computes numeric min/max/mean/median/IQR outliers, detects primary-key candidates, scores dataset quality (`0–100`), and emits structured `DataQualityIssue[]`. |
| **Relationship Detector** | `server/engine/relationshipDetector.ts` | Discovers candidate FK → PK relationships across tables using column name similarity, type compatibility, uniqueness ratios, and real value-set overlap percentages (`overlapPct`, `matchingValuesCount`, `sampleMatches`). |
| **Query Engine** | `server/engine/queryEngine.ts` | Implements `QueryEngineAdapter` via `LocalAnalyticalEngine` (`sql.js` in-memory SQLite WASM). Loads typed tables per project, runs guarded read-only SQL queries, generates automated dashboard chart specifications (`generateAutoDashboardCharts`), and builds SQL-grounded baseline insights (`generateBaselineInsights`). |
| **SQL Guard** | `server/engine/sqlGuard.ts` | Enforces read-only SQL safety: allows only single `SELECT`, `WITH`, or `EXPLAIN` statements; blocks multi-statement stacking and mutating DDL/DML keywords (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `ATTACH`, `PRAGMA`, etc.) while safely ignoring keywords inside string literals or comments. |
| **Session & Workspace Store** | `server/engine/store.ts` | `WorkspaceStore` holds workspaces, rows, quality caches, and SQLite DBs strictly in memory (with `deleteProject`, `deleteAllSampleDatasets`, and `dispose`). `SessionStoreManager` isolates stores per `X-Session-Id` with concurrent-init deduplication, 60-minute idle TTL eviction, LRU cap (`maxSessions`), and explicit `destroySession`. |
| **Sample Data Generator** | `server/engine/demoData.ts` | Deterministically generates the interconnected Retail Commerce Demo (`customers`, `products`, `orders`, `payments`) with realistic temporal trends, segments, intentional hygiene anomalies (missing emails, duplicate orders, outliers), and curated column descriptions. |
| **Gemini AI Service** | `server/services/geminiService.ts` | Uses `@google/genai` with structured JSON schemas (`responseSchema`) and exponential backoff retries for: `interpretDatasetSchema`, `planDataChatQuery`, `synthesizeGroundedAnswer`, `normalizeChatChartConfig`, `naturalLanguageToSql`, `explainSqlQuery`, `suggestSqlFix`, `enhanceRelationshipsWithGemini`, `generateGeminiInsights`, `generateQualityRecommendations`, and `interpretUserCorrection`. |

---

## REST API Reference

All `/api/projects*` endpoints are isolated by the `X-Session-Id` request header.

### Session & Health
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Returns server status, active engine/dialect info, Gemini configuration state, and `sessionOnly: true`. |
| `DELETE` | `/api/session` | Immediately destroys the active session and disposes all workspaces, rows, and SQLite WASM DBs. |
| `POST` | `/api/session/clear` | Beacon-compatible session teardown endpoint (reads `X-Session-Id`, query `?sessionId=`, or JSON body). |

### Workspaces & Datasets
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/projects` | Lists all workspaces in the active session. |
| `POST` | `/api/projects` | Creates a new empty ephemeral workspace in the active session. |
| `GET` | `/api/projects/:projectId` | Returns full workspace state, auto-generated dashboard charts, and data quality issues. |
| `DELETE` | `/api/projects/:projectId` | Deletes a custom workspace and frees all its rows and SQLite memory. |
| `POST` | `/api/projects/demo/reset` | Loads or resets the Retail Commerce sample dataset in the active session. |
| `POST` | `/api/projects/:projectId/upload` | Uploads (or replaces) up to 10 files (`multipart/form-data`), profiles schemas, updates SQL tables, relationships, and insights. |
| `DELETE` | `/api/projects/:projectId/datasets/sample` | Deletes **all** preloaded sample datasets in the workspace at once while keeping user-uploaded files. |
| `DELETE` | `/api/projects/:projectId/datasets/:datasetId` | Removes a single dataset and cleans up linked relationships. |
| `GET` | `/api/projects/:projectId/datasets/:datasetId/rows` | Returns server-paginated rows (`?offset=0&limit=50`, max 200 per page). |

### SQL Builder & AI Data Chat
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/projects/:projectId/sql/execute` | Executes a read-only SQL query via `sqlGuard` and returns columns, rows, and execution time. |
| `POST` | `/api/projects/:projectId/sql/generate` | Converts a natural-language prompt into dialect-accurate SQL via Gemini. |
| `POST` | `/api/projects/:projectId/sql/explain` | Explains a SQL query step-by-step with performance notes via Gemini. |
| `POST` | `/api/projects/:projectId/sql/fix` | Diagnoses a SQL error and returns a corrected query via Gemini. |
| `POST` | `/api/projects/:projectId/saved-queries` | Saves a SQL query to the active session workspace. |
| `DELETE` | `/api/projects/:projectId/saved-queries/:queryId` | Deletes a saved SQL query. |
| `POST` | `/api/projects/:projectId/chat` | Runs the grounded Data Chat pipeline (Plan SQL → Execute SQL → Synthesize Answer + Chart). |
| `DELETE` | `/api/projects/:projectId/chat` | Clears chat history for the workspace. |

### Relationships, ERD, Insights, Quality & Refinement
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/projects/:projectId/relationships/discover` | Re-runs statistical overlap discovery and optional Gemini relationship enhancement. |
| `POST` | `/api/projects/:projectId/relationships` | Creates a manual relationship and computes real overlap evidence. |
| `PATCH` | `/api/projects/:projectId/relationships/:relId` | Updates relationship status (`accepted`, `verified`, `rejected`), cardinality, explanation, or notes. |
| `DELETE` | `/api/projects/:projectId/relationships/:relId` | Deletes a relationship. |
| `PUT` | `/api/projects/:projectId/erd/positions` | Saves dragged ERD table coordinates within the active session. |
| `POST` | `/api/projects/:projectId/insights/generate` | Generates SQL-grounded Gemini insights from profiled summaries and aggregates. |
| `PATCH` | `/api/projects/:projectId/insights/:insightId` | Edits an insight summary or adds analyst notes. |
| `POST` | `/api/projects/:projectId/quality/recommendations` | Generates a prioritized Gemini data-cleaning plan with SQL previews. |
| `PATCH` | `/api/projects/:projectId/metadata/dataset/:datasetId` | Updates dataset business description and notes. |
| `PATCH` | `/api/projects/:projectId/metadata/dataset/:datasetId/column/:columnName` | Overrides column type, description, data dictionary term, or notes (reloads SQL engine on type change). |
| `POST` | `/api/projects/:projectId/metadata/teach` | Parses natural-language instructions via Gemini to update dataset, column, and relationship metadata automatically. |

---

## Security & Governance Guardrails

1. **Read-Only SQL Enforcement**: Every SQL query—whether written by a user or generated by Gemini—passes through `validateReadOnlySql` before execution. Destructive statements (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `ATTACH`, `PRAGMA`, etc.) and stacked multi-statement injections are rejected.
2. **File Upload Safety**: Enforces a 25 MB per-file limit, max 10 files per batch, strict extension allowlist (`csv`, `tsv`, `json`, `ndjson`, `jsonl`, `xml`, `xlsx`, `xls`, `parquet`), and memory-only Multer buffering (files are never written to disk).
3. **Server-Side API Key Handling**: `GEMINI_API_KEY` is read exclusively on the Express backend (`process.env.GEMINI_API_KEY`) and is never exposed to the browser bundle.
4. **Immutable Raw Records**: Metadata overrides and business definitions are layered separately in `Review & Refine` without mutating uploaded source rows.

---

## Tech Stack & Project Structure

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Recharts, `@xyflow/react`, Lucide icons, `html-to-image`, `jsPDF`.
- **Backend**: Node.js 22+ (native ESM + TypeScript), Express 4, `multer`, `sql.js` (SQLite WASM), `@google/genai`, `papaparse`, `xlsx`, `fast-xml-parser`, `hyparquet`.

```text
.
├── server.ts                            # Express server, session middleware, API routes, Vite/static serving
├── server/
│   ├── engine/
│   │   ├── demoData.ts                  # Deterministic Retail Commerce sample datasets
│   │   ├── engine.test.ts               # Unit tests (sqlGuard, parser, profiler, relationships, SQL, sessions)
│   │   ├── fileParser.ts                # Multi-format parser (CSV, TSV, JSON, XML, XLSX/XLS, Parquet)
│   │   ├── profiler.ts                  # Type inference, IQR outlier detection, quality scoring
│   │   ├── queryEngine.ts               # LocalAnalyticalEngine (sql.js), auto-charts, baseline insights
│   │   ├── relationshipDetector.ts      # Statistical cross-table overlap FK/PK discovery
│   │   ├── sqlGuard.ts                  # Read-only SQL validator & identifier sanitizer
│   │   └── store.ts                     # In-memory WorkspaceStore & SessionStoreManager
│   └── services/
│       └── geminiService.ts             # Structured Gemini AI workflows (Chat, SQL, Insights, Teach)
└── src/
    ├── App.tsx                          # Root state orchestration & navigation
    ├── services/api.ts                  # Ephemeral in-memory session API client & unload teardown
    ├── types/analytics.ts               # Shared TypeScript interfaces for frontend & backend
    ├── components/
    │   ├── charts/InteractiveChartCard.tsx
    │   ├── layout/AppShell.tsx
    │   ├── sql/SqlCodeEditor.tsx
    │   └── ui/{ConfirmDialog,Toast}.tsx
    └── pages/
        ├── OverviewPage.tsx
        ├── DatasetsPage.tsx
        ├── DataChatPage.tsx
        ├── SqlBuilderPage.tsx
        ├── RelationshipsPage.tsx
        ├── RelationshipMapPage.tsx
        ├── InsightsPage.tsx
        ├── DataQualityPage.tsx
        ├── ReviewRefinePage.tsx
        └── SettingsPage.tsx
```

---

## Getting Started, Testing & Production Build

### Environment Variables
Copy `.env.example` to `.env` and configure your Gemini API key:

```env
GEMINI_API_KEY="your_gemini_api_key"
PORT=3000
```

> **Note**: All local data profiling, visualizations, SQL execution, relationship discovery, and ERD mapping work even without an API key; `GEMINI_API_KEY` enables AI Data Chat, Natural Language → SQL, Explain/Fix SQL, Gemini Insights, AI Quality Recommendations, and "Teach Gemini".

### Install & Run Locally

```bash
# Install dependencies
npm install

# Start development server (Express + Vite middleware on http://localhost:3000)
npm run dev
```

### Run Tests & Checks

```bash
# Type-check the full TypeScript codebase
npm run lint

# Run unit tests (works with both tsx and native Node.js 22+)
npx --yes tsx --test server/engine/engine.test.ts
node --test server/engine/engine.test.ts
```

### Build & Run in Production

```bash
# Build static frontend assets into dist/
npm run build

# Start production server with native Node.js 22+
NODE_ENV=production npm start
```
