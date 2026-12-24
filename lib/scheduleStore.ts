import fs from 'fs';
import path from 'path';
import os from 'os';
import { MonthlySchedule, SavedReportSnapshot, PageAuditItem, ReportMetadata } from './types';
import { DEMO_URLS } from './demoData';

// Determine storage directory
function getStorageDir(): string {
  const localDataDir = path.join(process.cwd(), 'data');
  try {
    if (!fs.existsSync(localDataDir)) {
      fs.mkdirSync(localDataDir, { recursive: true });
    }
    // Test write permission
    const testFile = path.join(localDataDir, '.test_write');
    fs.writeFileSync(testFile, 'ok');
    fs.unlinkSync(testFile);
    return localDataDir;
  } catch {
    const tmpDataDir = path.join(os.tmpdir(), 'pagespeed_qa_data');
    if (!fs.existsSync(tmpDataDir)) {
      fs.mkdirSync(tmpDataDir, { recursive: true });
    }
    return tmpDataDir;
  }
}

const SCHEDULES_FILE = 'schedules.json';
const REPORTS_FILE = 'reports.json';

// Helper to compute summary KPIs from PageAuditItem array
export function calculateSnapshotMetrics(items: PageAuditItem[]) {
  const validMobile = items
    .map((i) => i.mobile)
    .filter((m) => m && m.performance !== null && !isNaN(m.performance));
  const validDesktop = items
    .map((i) => i.desktop)
    .filter((d) => d && d.performance !== null && !isNaN(d.performance));

  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);

  return {
    totalUrls: items.length,
    totalAudits: items.length * 2,
    avgMobilePerformance: avg(validMobile.map((m) => m.performance ?? 0)),
    avgDesktopPerformance: avg(validDesktop.map((d) => d.performance ?? 0)),
    avgMobileAccessibility: avg(validMobile.map((m) => m.accessibility ?? 0)),
    avgDesktopAccessibility: avg(validDesktop.map((d) => d.accessibility ?? 0)),
    avgMobileBestPractices: avg(validMobile.map((m) => m.bestPractices ?? 0)),
    avgDesktopBestPractices: avg(validDesktop.map((d) => d.bestPractices ?? 0)),
    avgMobileSeo: avg(validMobile.map((m) => m.seo ?? 0)),
    avgDesktopSeo: avg(validDesktop.map((d) => d.seo ?? 0)),
    avgMobileTbt: avg(validMobile.map((m) => m.totalBlockingTime ?? 0)),
    avgDesktopTbt: avg(validDesktop.map((d) => d.totalBlockingTime ?? 0)),
  };
}

// Generate seeded default schedule
function getDefaultSchedule(): MonthlySchedule {
  return {
    id: 'schedule_default_gd',
    name: 'Giriraj Digital Monthly QA',
    urls: DEMO_URLS.slice(0, 11),
    dayOfMonth: 1,
    timeOfDay: '09:00',
    timezone: 'Asia/Kolkata (IST)',
    status: 'active',
    notificationEmail: 'qa@girirajdigital.com',
    webhookUrl: '',
    lastRunAt: '2026-11-01T03:30:00.000Z',
    nextRunAt: '2026-12-01T03:30:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-11-01T09:00:00.000Z',
  };
}

// Read Schedules
export function getAllSchedules(): MonthlySchedule[] {
  try {
    const dir = getStorageDir();
    const filePath = path.join(dir, SCHEDULES_FILE);
    if (!fs.existsSync(filePath)) {
      const defaultSchedules = [getDefaultSchedule()];
      fs.writeFileSync(filePath, JSON.stringify(defaultSchedules, null, 2), 'utf-8');
      return defaultSchedules;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const schedules = JSON.parse(raw);
    if (!Array.isArray(schedules) || schedules.length === 0) {
      const defaultSchedules = [getDefaultSchedule()];
      fs.writeFileSync(filePath, JSON.stringify(defaultSchedules, null, 2), 'utf-8');
      return defaultSchedules;
    }
    return schedules;
  } catch (err) {
    console.error('Error reading schedules:', err);
    return [getDefaultSchedule()];
  }
}

// Save or Update Schedule
export function saveSchedule(schedule: MonthlySchedule): MonthlySchedule[] {
  const dir = getStorageDir();
  const filePath = path.join(dir, SCHEDULES_FILE);
  const schedules = getAllSchedules();

  const existingIdx = schedules.findIndex((s) => s.id === schedule.id);
  if (existingIdx >= 0) {
    schedules[existingIdx] = {
      ...schedule,
      updatedAt: new Date().toISOString(),
    };
  } else {
    schedules.push({
      ...schedule,
      id: schedule.id || `schedule_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      createdAt: schedule.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  fs.writeFileSync(filePath, JSON.stringify(schedules, null, 2), 'utf-8');
  return schedules;
}

// Delete Schedule
export function deleteSchedule(scheduleId: string): MonthlySchedule[] {
  const dir = getStorageDir();
  const filePath = path.join(dir, SCHEDULES_FILE);
  const schedules = getAllSchedules().filter((s) => s.id !== scheduleId);
  fs.writeFileSync(filePath, JSON.stringify(schedules, null, 2), 'utf-8');
  return schedules;
}

// Read Reports (strictly dynamic, no static mock seeding)
export function getAllReports(): SavedReportSnapshot[] {
  try {
    const dir = getStorageDir();
    const filePath = path.join(dir, REPORTS_FILE);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, '[]', 'utf-8');
      return [];
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const reports = JSON.parse(raw);
    if (!Array.isArray(reports)) {
      return [];
    }
    return reports;
  } catch (err) {
    console.error('Error reading reports:', err);
    return [];
  }
}

// Read Reports with calculated trends vs previous month (▲ / ▼)
export function getReportsWithTrends(): SavedReportSnapshot[] {
  const reports = getAllReports();
  // Sort descending by runDate
  const sorted = [...reports].sort((a, b) => new Date(b.runDate).getTime() - new Date(a.runDate).getTime());

  // Attach trend diffs comparing with the next chronologically older report
  return sorted.map((report, idx) => {
    const prevReport = sorted[idx + 1];
    let mobileDiff = 0;
    let desktopDiff = 0;

    if (prevReport) {
      mobileDiff = report.avgMobilePerformance - prevReport.avgMobilePerformance;
      desktopDiff = report.avgDesktopPerformance - prevReport.avgDesktopPerformance;
    }

    return {
      ...report,
      trends: {
        mobilePerformanceDiff: mobileDiff,
        desktopPerformanceDiff: desktopDiff,
      },
    };
  });
}

function compactItemsForStorage(items: PageAuditItem[]): PageAuditItem[] {
  return items.map((item) => {
    const compactDevice = <T extends PageAuditItem['mobile'] | PageAuditItem['desktop']>(device: T): T => {
      if (!device || !device.screenshotDataUri) return device;
      const hasHostedUrl =
        Boolean(device.directImageUrl?.startsWith('http')) ||
        Boolean(device.imgbbUrl?.startsWith('http')) ||
        Boolean(device.screenshotUrl?.startsWith('http'));
      if (!hasHostedUrl) return device;
      return { ...device, screenshotDataUri: null };
    };
    return {
      ...item,
      mobile: compactDevice(item.mobile),
      desktop: compactDevice(item.desktop),
    };
  });
}

// Save Report Snapshot
export function saveReportSnapshot(snapshot: Partial<SavedReportSnapshot> & { items: PageAuditItem[]; metadata: ReportMetadata }): SavedReportSnapshot {
  const dir = getStorageDir();
  const filePath = path.join(dir, REPORTS_FILE);
  const reports = getAllReports();
  const compactedItems = compactItemsForStorage(snapshot.items);

  const metrics = calculateSnapshotMetrics(compactedItems);
  const now = new Date();
  const runIso = snapshot.runDate || now.toISOString();
  const runDateObj = new Date(runIso);
  const validDate = isNaN(runDateObj.getTime()) ? now : runDateObj;
  const monthName = validDate.toLocaleString('en-US', { month: 'long' });
  const year = validDate.getFullYear();
  const monthYear = snapshot.monthYear || `${monthName} ${year}`;
  const timestampIso = now.toISOString();

  const completedItemsCount = compactedItems.filter((item) => item.status === 'completed').length;
  const derivedStatus: SavedReportSnapshot['status'] =
    completedItemsCount === compactedItems.length
      ? 'completed'
      : completedItemsCount > 0
      ? 'partial'
      : 'error';

  const fullSnapshot: SavedReportSnapshot = {
    id: snapshot.id || `report_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    scheduleId: snapshot.scheduleId,
    scheduleName: snapshot.scheduleName || snapshot.metadata.siteName || 'Live Audit Run',
    reportName:
      snapshot.reportName ||
      `${snapshot.scheduleName || snapshot.metadata.siteName || 'PageSpeed Audit'} - ${monthYear}`,
    monthYear,
    runDate: runIso,
    createdAt: snapshot.createdAt || timestampIso,
    updatedAt: timestampIso,
    ...metrics,
    metadata: snapshot.metadata,
    items: compactedItems,
    status: snapshot.status || derivedStatus,
  };

  // Prepend new report
  reports.unshift(fullSnapshot);
  fs.writeFileSync(filePath, JSON.stringify(reports, null, 2), 'utf-8');

  return fullSnapshot;
}

// Update existing Report Snapshot items & recalculated metrics
export function updateReportSnapshot(
  reportId: string,
  items: PageAuditItem[]
): SavedReportSnapshot | null {
  const dir = getStorageDir();
  const filePath = path.join(dir, REPORTS_FILE);
  const reports = getAllReports();
  const idx = reports.findIndex((r) => r.id === reportId);
  if (idx === -1) return null;

  const compactedItems = compactItemsForStorage(items);
  const metrics = calculateSnapshotMetrics(compactedItems);
  const completedItemsCount = compactedItems.filter((item) => item.status === 'completed').length;
  const status: SavedReportSnapshot['status'] =
    completedItemsCount === compactedItems.length
      ? 'completed'
      : completedItemsCount > 0
      ? 'partial'
      : 'error';

  const updated: SavedReportSnapshot = {
    ...reports[idx],
    ...metrics,
    updatedAt: new Date().toISOString(),
    items: compactedItems,
    status,
  };

  reports[idx] = updated;
  fs.writeFileSync(filePath, JSON.stringify(reports, null, 2), 'utf-8');
  return updated;
}

// Delete Report
export function deleteReport(reportId: string): SavedReportSnapshot[] {
  const dir = getStorageDir();
  const filePath = path.join(dir, REPORTS_FILE);
  const reports = getAllReports().filter((r) => r.id !== reportId);
  fs.writeFileSync(filePath, JSON.stringify(reports, null, 2), 'utf-8');
  return reports;
}
