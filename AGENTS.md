# AGENTS.md — PageSpeed QA Report Generator

Project-level guide for AI coding agents working in this repository.

## 1. Project Overview
- **Purpose:** Automated Google PageSpeed Insights QA audit tool that runs paired **Mobile** and **Desktop** audits (2 rows per URL), captures/uploads full-page screenshots, supports monthly scheduled audits with saved history, and exports styled **12-column Excel (`.xlsx`)** reports matching `Book.xlsx` as well as Google Sheets clipboard paste.
- **Stack:** Next.js 14 (App Router), React 18, TypeScript 5, Tailwind CSS 3, `exceljs`, `xlsx`, `playwright-core`, `@resvg/resvg-js`, `lucide-react`.
- **Deployment:** Vercel (`https://github.com/Abhay-chothani/Performance-Testing-Report-Generation.git`, default branch `main`).

## 2. Commands & Shell Notes (Windows PowerShell 5.1)
On Windows PowerShell where `.ps1` execution policy may be restricted, **always use `.cmd` shims** and `;` (not `&&`):

```powershell
# Dev server (port 3002)
npm.cmd run dev

# Production build & start
npm.cmd run build
npm.cmd run start

# Verification (run after code edits)
npx.cmd tsc --noEmit
npm.cmd run lint
```

## 3. Repository Structure

### `app/` — Pages & Layout
- `app/page.tsx` — Main client workspace orchestrating batch audits, cancellation, Clear All, historical snapshot viewing, rate-limit banner, re-audits, and modals.
- `app/layout.tsx`, `app/globals.css`, `app/icon.svg`, `app/apple-icon.png` — Root shell, Tailwind styles, and icons.
- `app/analysis/[slug]/[reportId]/page.tsx` & `AnalysisReportClient.tsx` — Shareable saved analysis report view.

### `app/api/` — Route Handlers
| Route | Responsibility |
| --- | --- |
| `api/config/status/route.ts` | Reports whether server-side `PAGESPEED_API_KEY` is configured |
| `api/pagespeed/route.ts` | Runs a single Mobile or Desktop PageSpeed audit (PSI API / fallback) |
| `api/export-excel/route.ts` | Server-side Excel export endpoint |
| `api/sitemap/route.ts` | Crawls `sitemap.xml` to extract target URLs |
| `api/reports/route.ts` | Lists & creates saved monthly report snapshots |
| `api/reports/[id]/route.ts` | Reads, patches (`PATCH` updates from re-audits/uploads), or deletes a saved report |
| `api/schedules/route.ts` | CRUD for monthly audit schedules |
| `api/schedules/run-now/route.ts` | Triggers an immediate run of a scheduled audit |
| `api/cron/monthly-audit/route.ts` | Vercel cron entry point (optionally protected by `CRON_SECRET`) |
| `api/screenshots/upload/route.ts` | Uploads captured screenshot images to hosting / store |
| `api/screenshots/[filename]/route.ts` | Serves locally stored screenshots |

### `components/` — UI Components
| Component | Responsibility |
| --- | --- |
| `AuditHeader.tsx` | Top brand header, metadata/API key drawer, schedule & history buttons |
| `UrlInputSection.tsx` | Target URL textarea, presets (`Load Book.xlsx`, `Load 10 URLs`, `.xlsx/.csv` upload, sitemap modal), concurrency selector, Run button |
| `ConcurrencySelector.tsx` | Worker pool size dropdown (`1 Sequential`, `2 Parallel`, `3 Parallel`, `5 Parallel`) |
| `CustomSelect.tsx` | Reusable accessible dropdown (**note:** has hardcoded `sm:w-auto` default — pass `!w-full` when inside grid/flex columns) |
| `AuditProgress.tsx` | Live parallel progress bar and **Stop Audit** button |
| `ReportStats.tsx` | Real-time aggregate score summary cards |
| `ExportToolbar.tsx` | Search filter, score filter, **Copy for Google Sheets**, **Export Styled Excel (.xlsx)**, **Clear All** (with confirm modal) |
| `ReportTable.tsx` | Responsive dual view: **card layout** (`< lg`) & **exact 12-column spreadsheet table** (`lg+`) |
| `ScreenshotModal.tsx` | Preview modal for Mobile / Desktop screenshots |
| `MonthlyScheduleModal.tsx` | Configure & run monthly automated audits |
| `MonthlyReportHistoryModal.tsx` | Browse, view, re-run, and delete saved monthly snapshots |
| `ConfirmModal.tsx` | Reusable confirmation dialog |
| `ToastProvider.tsx` | Global toast notification context & UI |

### `lib/` — Core Logic & Persistence
| Module | Responsibility |
| --- | --- |
| `types.ts` | Shared TypeScript interfaces (`PageAuditItem`, `ReportMetadata`, `BatchProgress`, `SavedReportSnapshot`, etc.) |
| `auditEngine.ts` | Client-side audit orchestration, retries, background screenshot capture & upload queues (`cancelAllBackgroundUploads`) |
| `concurrencyQueue.ts` | Worker pool with stagger & cooldown delays (`runWorkerPool`) |
| `pagespeed.ts` | Google PageSpeed Insights API parsing & normalization |
| `liveAuditor.ts` | Live local auditing helpers |
| `remotePlaywrightAuditor.ts` | Remote Chromium CDP / Browserless screenshot auditor for Vercel |
| `pagespeedCardGenerator.ts` | Generates visual PageSpeed cards (`@resvg/resvg-js` + fonts in `public/fonts/`) |
| `imgbb.ts` | Screenshot hosting upload integration |
| `screenshotStore.ts` | Local screenshot persistence helpers |
| `scheduledAuditRunner.ts` | Executes scheduled monthly audit batches |
| `scheduleStore.ts` | File-backed persistence for `data/schedules.json` |
| `excelExport.ts` | Styled 12-column `.xlsx` generator matching `Book.xlsx` |
| `clipboardCopy.ts` | HTML/TSV clipboard formatter for Google Sheets |
| `reportUrl.ts` | Builds normalized Google PageSpeed Insights report URLs |
| `pageName.ts` | Derives and resolves clean display page names from URLs |
| `demoData.ts` | Pre-audited 41-page demo report (`DEMO_ITEMS`, `DEMO_URLS`, `DEFAULT_METADATA`) |

### `data/` & `public/`
- `data/reports.json` — Local saved report history (treat as runtime/local data; **do not commit** unless requested).
- `data/schedules.json` — Local scheduled audits store.
- `public/fonts/` — Inter TTF fonts used for server-side card rendering.
- `public/screenshots/` — Local captured screenshot images.

## 4. Audit Lifecycle & Safety Invariants
When touching `app/page.tsx` or `lib/auditEngine.ts`, preserve these rules:
1. **Single cancellation path:** Always route cancellation through `abortActiveAudit(reason)` (used by both `handleCancelAudit` and `handleClearAll`). It must:
   - Increment `auditRunIdRef.current`
   - Set `cancelRequestedRef.current = true`
   - Abort & null out `auditAbortControllerRef.current`
   - Call `cancelAllBackgroundUploads()`
   - Call `setIsAuditing(false)`
2. **Stale-run guards:** Every async callback in `handleRunAudit` (worker start, device update, completion, error, background upload, auto-save) must verify `!controller.signal.aborted && runId === auditRunIdRef.current`.
3. **Clear All safety:** `handleClearAll` must reset `activeSavedReportIdRef.current = null` and `pendingHistorySyncRef.current = false` so the history-sync `useEffect` never `PATCH`es an empty `items: []` array over a saved report.
4. **Concurrency cap:** Batch pool and manual re-audits are capped at `1..5` concurrent URLs.
5. **Confirm modal state:** When `isAuditing` is `true`, `ExportToolbar` warns users that **Clear All** will also stop the active audit.

## 5. Responsive UI & Schema Conventions
- **Desktop (`lg+`, `>=1024px`):** `ReportTable.tsx` renders the exact **12-column `Book.xlsx` spreadsheet table** (2 merged rows per URL: Mobile + Desktop). Keep `table` colors and columns faithful to the Excel schema:
  - Header fill: `#B7E1CD`
  - Good (`90–100`): `#38761D` (white text)
  - Needs improvement (`50–89`): `#FFFF00` (black text)
  - Poor (`0–49`): `#FF0000` (white text)
- **Card View (`< lg`, `<1024px`):**
  - Phones (`<560px`): 1 card wide, Mobile & Desktop stacked.
  - Small tablets (`560px–767px`): 1 card wide, Mobile & Desktop **side-by-side** (`min-[560px]:grid-cols-2`).
  - Tablets (`768px–1023px`): 2-column card grid (`md:grid-cols-2`). **Single item** (`items.length === 1`) and **trailing odd card** (`items.length % 2 === 1`) span full width with side-by-side Mobile & Desktop panels.
  - Loading state uses `animate-pulse` skeleton shimmer bars on score tiles & TBT pill.
  - Action buttons (`Screenshot`, `Report`, `Copy`) use `flex-1 min-h-[36px]` so 1, 2, or 3 buttons always fill the row evenly.
- **Toolbar & Input Footer:**
  - `ExportToolbar.tsx`: Search stretches on tablet (`sm:flex-1 lg:max-w-xs`); Copy/Export share width evenly (`sm:flex-1 lg:flex-none`).
  - `UrlInputSection.tsx`: Action controls use `sm:grid-cols-2 lg:flex` (zero overlap at `640px`, zero gap at `1020px`). Preset buttons row uses `lg:flex-nowrap lg:shrink-0` with `min-w-0` on the heading container.
  - `CustomSelect.tsx` overrides: Pass `className="!w-full lg:!w-auto min-w-0"` and `triggerClassName="!w-full lg:!w-auto min-w-0"` whenever placed inside a responsive grid/flex cell.
- **Mobile Input Zoom Prevention:** Keep `text-base sm:text-xs` (or `sm:text-sm`) on text `<input>` / `<textarea>` elements so iOS Safari does not auto-zoom on focus.

## 6. Environment Variables
Reference `.env.example` for names (never read, print, or commit `.env.local` or secrets):
- `PAGESPEED_API_KEY` — Google PageSpeed Insights REST API key
- `IMGBB_API_KEY` — Optional ImgBB API key for hosting screenshots
- `BROWSER_WS_ENDPOINT` — Remote Playwright/CDP WebSocket endpoint for Vercel serverless screenshots
- `BROWSERLESS_TOKEN` — Alternative Browserless token for remote screenshots
- `CRON_SECRET` — Optional bearer secret for `/api/cron/monthly-audit`

## 7. Verification & Git Hygiene
- Before finishing any code change, run:
  ```powershell
  npx.cmd tsc --noEmit; npm.cmd run lint
  ```
- **Do NOT commit** unless explicitly asked:
  - `data/reports.json` (local audit history)
  - `next-env.d.ts` (Next.js generated file)
  - `.temp_*.json` / `.env.local`
- Always stage only the specific files belonging to the task and ask before pushing to `origin/main`.
- Prefer clean Conventional Commit messages (`fix: ...`, `feat: ...`, `docs: ...`).
