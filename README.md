# PageSpeed QA Report Generator

An automated **Google PageSpeed Insights** auditing and QA reporting web application built with **Next.js 14 (App Router)**, **TypeScript**, **Tailwind CSS**, **Playwright**, and **`exceljs`**. It audits both **Mobile** and **Desktop** under a single unified PageSpeed analysis run per URL, captures full-page `pagespeed.web.dev` screenshots, tracks monthly report history, and exports styled `.xlsx` spreadsheets matching `Book.xlsx`.

---

## Key Features

### 1. Unified PageSpeed Insights Audit per URL
- **Single Unified Report URL (`analysisBaseUrl`):** Each tested URL runs Mobile and Desktop together and shares one canonical `https://pagespeed.web.dev/analysis/<slug>/<id>` base URL, linking `?form_factor=mobile` for Mobile and `?form_factor=desktop` for Desktop in the table, copy actions, Google Sheets paste, and Excel exports.
- **Immediate Default Page Name:** As soon as URLs are queued, clean, readable page names are derived immediately from the URL path (e.g., `/` → `Home page`, `/about-us` → `About Us`, `/services/web-development` → `Web Development`) with no `"Auditing..."` placeholder.
- **Server Key Detection:** Safely checks `/api/config/status` and displays a **`Server Key Active`** badge in the header when `PAGESPEED_API_KEY` is configured on the server (with an optional override input in the UI).

### 2. Full-Page Screenshot Capture & Preview Modal
- **Real `pagespeed.web.dev` Full-Page Captures:** Captures full-page JPEG screenshots (`quality: 85`, `1440px+` width, user local timezone defaulting to `Asia/Kolkata`) of both Mobile and Desktop tabs from the same report session:
  - **Locally:** Runs headless Chromium via Python Playwright (`run_pagespeed.py`).
  - **On Vercel Serverless:** Connects to a remote Chromium browser over CDP/WebSocket via `playwright-core` (`lib/remotePlaywrightAuditor.ts`).
- **ImgBB + Automatic Fallback Hosting:** Uploads captured screenshots to **ImgBB (`ibb.co`)** with automatic retry on transient `400`/`429`/`5xx` errors and an automatic **Freeimage.host** fallback if ImgBB rejects a request.
- **Serialized Recovery Queue:** When parallel concurrency (`2`, `3`, or `5` Parallel) triggers a remote browser `429` and falls back to the PageSpeed REST API for fast scores, a serialized 1-at-a-time recovery queue (`enqueueMissingScreenshotCapture`) captures and populates the missing `LINKS` screenshots automatically.
- **Fit-to-Width Scrollable Preview Modal:** Clicking the preview icon in the **LINKS** column opens `ScreenshotModal` with `100%` fit-to-width vertical scrolling starting at the top, a **Zoom 150% / Fit Width** toggle, download button, and clickable hosted link.

### 3. Standardized 12-Column Table & Instant Stop Audit
- **Uniform Metric Columns & Loading States:** `Performance`, `Accessibility`, `Best Practices`, `SEO`, and `Total Blocking Time (ms)` all share identical `130px` fixed column widths, 2-line wrapped headers, `84x32` inner score boxes, and identical `...` loading placeholders with zero layout shift.
- **Instant "Stop Audit" Cancellation:** Clicking **Stop Audit** immediately aborts all in-flight `fetch` calls (`AbortController`), cancels retry/cooldown timers, flushes pending background screenshot captures/uploads, kills active local Playwright processes / closes remote Browserless sessions, preserves already-completed rows, and resets running rows to idle.

### 4. Dynamic Monthly Report History, Scheduling & Exports
- **Dynamic Monthly Report History:** Completed audit runs (and subsequent re-audits, edits, or background screenshot updates) are automatically saved and synced to `/api/reports`, grouped dynamically by **Month & Year** in reverse chronological order with per-month summary metrics (total runs, total pages, average Mobile & Desktop performance, last updated timestamp), Month/Year filter tabs, domain/URL search, **View**, **Re-run**, **Excel** download, and **Delete**.
- **Recurring Monthly Schedules:** Configure automated monthly audits (`/api/schedules`, `/api/cron/monthly-audit` in `vercel.json`).
- **Excel (`.xlsx`) & Google Sheets Export:** Generates styled 12-column spreadsheets (`lib/excelExport.ts`) with Rows 1–5 metadata (auto-populating today's `Created Date` in exports), merged `Page Name` & `Page URL` cells, Lighthouse color coding (`#38761D`, `#FFFF00`, `#FF0000`), and clickable hyperlinks, plus one-click rich HTML/TSV **Copy for Google Sheets** (`lib/clipboardCopy.ts`).

---

## Tech Stack & Project Structure

- **Framework & UI:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Lucide React
- **Auditing & Screenshots:** Google PageSpeed Insights v5 API, `playwright-core` (Browserless/CDP), Python Playwright (`run_pagespeed.py`), ImgBB API (`ibb.co`), Freeimage.host fallback
- **Exports & Parsing:** `exceljs`, `xlsx`

| Path | Purpose |
| --- | --- |
| `app/page.tsx` | Main dashboard, batch worker orchestration, instant Stop Audit, auto-save/sync to Report History |
| `app/api/pagespeed/route.ts` | Unified PageSpeed endpoint (Playwright/CDP primary + REST API fallback + `screenshotOnly` mode) |
| `app/api/screenshots/upload/route.ts` | Background screenshot upload endpoint |
| `app/api/config/status/route.ts` | Non-sensitive boolean check for server-configured `PAGESPEED_API_KEY` |
| `app/api/reports/**` & `app/api/schedules/**` | Dynamic report history and monthly schedule CRUD endpoints |
| `app/api/cron/monthly-audit/route.ts` | Scheduled monthly audit cron handler (configured in `vercel.json`) |
| `app/api/export-excel/route.ts` & `app/api/sitemap/route.ts` | Server-side `.xlsx` export and XML sitemap crawler |
| `components/AuditHeader.tsx` | Header metadata (4 fields), `Server Key Active` badge, and schedule/history triggers |
| `components/ReportTable.tsx` | 12-column paired Mobile/Desktop table with uniform `130px` metric columns |
| `components/ScreenshotModal.tsx` | Fit-to-width vertically scrollable screenshot preview modal with 150% zoom toggle |
| `components/MonthlyReportHistoryModal.tsx` | Dynamic Month & Year grouped report history with filters, View, Re-run, Excel, Delete |
| `lib/auditEngine.ts` & `lib/concurrencyQueue.ts` | Abortable batch audit engine, worker pool, serialized upload & screenshot recovery queues |
| `lib/liveAuditor.ts` & `lib/remotePlaywrightAuditor.ts` | Local Python/Playwright pacer and remote Browserless CDP full-page screenshot auditor |
| `lib/pageName.ts` & `lib/reportUrl.ts` | Client-safe URL-to-Page-Name derivation and unified `analysisBaseUrl` normalization |
| `lib/excelExport.ts` & `lib/clipboardCopy.ts` | Styled `.xlsx` workbook generator and Google Sheets HTML/TSV clipboard formatter |
| `lib/scheduleStore.ts` | JSON persistence in `data/` with automatic `/tmp` fallback on read-only serverless filesystems |
| `run_pagespeed.py` | Local headless Chromium script capturing unified Mobile & Desktop full-page screenshots |

---

## Environment Variables & Local Setup

Copy `.env.example` to `.env.local` and configure the variables you need:

| Variable | Required | Description |
| --- | --- | --- |
| `PAGESPEED_API_KEY` | Recommended | Google PageSpeed Insights v5 API key for higher quota and reliable REST fallback |
| `IMGBB_API_KEY` | Optional | ImgBB API key for hosting screenshots (falls back to built-in default / Freeimage.host) |
| `BROWSERLESS_TOKEN` | Required on Vercel | Browserless.io token for remote full-page `pagespeed.web.dev` screenshots on Vercel |
| `BROWSER_WS_ENDPOINT` | Optional | Custom Playwright/CDP WebSocket URL (overrides `BROWSERLESS_TOKEN` if set) |
| `FREEIMAGE_API_KEY` | Optional | Freeimage.host API key override for fallback image uploads |
| `CRON_SECRET` | Optional | Bearer secret to protect `/api/cron/monthly-audit` |

### Run Locally
```bash
npm install
npm run dev
```
Open [http://localhost:3001](http://localhost:3001) in your browser.

*(For local Playwright full-page captures, ensure Python and Playwright Chromium are installed: `pip install playwright` and `playwright install chromium`.)*

### Production Build
```bash
npm run build
npm run start
```

---

## Deployment (GitHub + Vercel)

1. Push your repository to GitHub (branch `main`).
2. Import the repository at [vercel.com/new](https://vercel.com/new) using the default **Next.js** build settings (`next build`).
3. Under **Project Settings → Environment Variables**, add `PAGESPEED_API_KEY`, `BROWSERLESS_TOKEN` (or `BROWSER_WS_ENDPOINT`), and optionally `IMGBB_API_KEY` / `CRON_SECRET` for **Production** and **Preview**.
4. Deploy—every subsequent push to `main` automatically triggers a new Vercel Production deployment.

> **Note:** On Vercel's read-only filesystem, `lib/scheduleStore.ts` automatically falls back to `/tmp` for schedules and report history (ephemeral across cold starts unless connected to an external database). Long multi-tab audits in `app/api/pagespeed/route.ts` use `maxDuration = 180` (Vercel Pro recommended for extended serverless timeouts).
