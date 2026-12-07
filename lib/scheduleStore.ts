import fs from 'fs';
import path from 'path';
import os from 'os';
import { MonthlySchedule, SavedReportSnapshot, PageAuditItem, ReportMetadata } from './types';
import { DEMO_ITEMS, DEMO_URLS, DEFAULT_METADATA } from './demoData';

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

// Generate seeded historical reports
function getDefaultReports(): SavedReportSnapshot[] {
  const base11Items = DEMO_ITEMS.slice(0, 11);

  // November 2026 (Recent)
  const novMetrics = calculateSnapshotMetrics(base11Items);
  const novReport: SavedReportSnapshot = {
    id: 'report_2026_11',
    scheduleId: 'schedule_default_gd',
    scheduleName: 'Giriraj Digital Monthly QA',
    reportName: 'Giriraj Digital Monthly QA - November 2026',
    monthYear: 'November 2026',
    runDate: '2026-11-01T09:00:00.000Z',
    ...novMetrics,
    metadata: {
      ...DEFAULT_METADATA,
      createdDate: '2026-11-01',
    },
    items: base11Items,
    status: 'completed',
  };

  // October 2026 (Slightly lower mobile score, so Nov has +▲)
  const octItems: PageAuditItem[] = base11Items.map((item, idx) => ({
    ...item,
    id: `oct_${idx}`,
    mobile: {
      ...item.mobile,
      performance: Math.max(30, (item.mobile.performance ?? 80) - (idx % 2 === 0 ? 4 : 2)),
      accessibility: Math.max(70, (item.mobile.accessibility ?? 90) - 2),
      bestPractices: Math.max(70, (item.mobile.bestPractices ?? 90) - 1),
      seo: 98,
      totalBlockingTime: (item.mobile.totalBlockingTime ?? 100) + 40,
    },
    desktop: {
      ...item.desktop,
      performance: Math.max(50, (item.desktop.performance ?? 90) - (idx % 3 === 0 ? 3 : 1)),
      accessibility: item.desktop.accessibility,
      bestPractices: item.desktop.bestPractices,
      seo: 100,
      totalBlockingTime: (item.desktop.totalBlockingTime ?? 50) + 20,
    },
  }));
  const octMetrics = calculateSnapshotMetrics(octItems);
  const octReport: SavedReportSnapshot = {
    id: 'report_2026_10',
    scheduleId: 'schedule_default_gd',
    scheduleName: 'Giriraj Digital Monthly QA',
    reportName: 'Giriraj Digital Monthly QA - October 2026',
    monthYear: 'October 2026',
    runDate: '2026-10-01T09:00:00.000Z',
    ...octMetrics,
    metadata: {
      ...DEFAULT_METADATA,
      createdDate: '2026-10-01',
    },
    items: octItems,
    status: 'completed',
  };

  // September 2026
  const sepItems: PageAuditItem[] = octItems.map((item, idx) => ({
    ...item,
    id: `sep_${idx}`,
    mobile: {
      ...item.mobile,
      performance: Math.max(25, (item.mobile.performance ?? 75) - (idx % 2 === 0 ? 5 : 3)),
      totalBlockingTime: (item.mobile.totalBlockingTime ?? 140) + 50,
    },
    desktop: {
      ...item.desktop,
      performance: Math.max(45, (item.desktop.performance ?? 85) - 2),
    },
  }));
  const sepMetrics = calculateSnapshotMetrics(sepItems);
  const sepReport: SavedReportSnapshot = {
    id: 'report_2026_09',
    scheduleId: 'schedule_default_gd',
    scheduleName: 'Giriraj Digital Monthly QA',
    reportName: 'Giriraj Digital Monthly QA - September 2026',
    monthYear: 'September 2026',
    runDate: '2026-09-01T09:00:00.000Z',
    ...sepMetrics,
    metadata: {
      ...DEFAULT_METADATA,
      createdDate: '2026-09-01',
    },
    items: sepItems,
    status: 'completed',
  };

  return [novReport, octReport, sepReport];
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

// Read Reports
export function getAllReports(): SavedReportSnapshot[] {
  try {
    const dir = getStorageDir();
    const filePath = path.join(dir, REPORTS_FILE);
    if (!fs.existsSync(filePath)) {
      const defaultReports = getDefaultReports();
      fs.writeFileSync(filePath, JSON.stringify(defaultReports, null, 2), 'utf-8');
      return defaultReports;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const reports = JSON.parse(raw);
    if (!Array.isArray(reports) || reports.length === 0) {
      const defaultReports = getDefaultReports();
      fs.writeFileSync(filePath, JSON.stringify(defaultReports, null, 2), 'utf-8');
      return defaultReports;
    }
    return reports;
  } catch (err) {
    console.error('Error reading reports:', err);
    return getDefaultReports();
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

// Save Report Snapshot
export function saveReportSnapshot(snapshot: Partial<SavedReportSnapshot> & { items: PageAuditItem[]; metadata: ReportMetadata }): SavedReportSnapshot {
  const dir = getStorageDir();
  const filePath = path.join(dir, REPORTS_FILE);
  const reports = getAllReports();

  const metrics = calculateSnapshotMetrics(snapshot.items);
  const now = new Date();
  const monthName = now.toLocaleString('default', { month: 'long' });
  const year = now.getFullYear();
  const monthYear = snapshot.monthYear || `${monthName} ${year}`;

  const fullSnapshot: SavedReportSnapshot = {
    id: snapshot.id || `report_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    scheduleId: snapshot.scheduleId,
    scheduleName: snapshot.scheduleName || snapshot.metadata.siteName || 'Giriraj Digital Monthly QA',
    reportName: snapshot.reportName || `${snapshot.scheduleName || snapshot.metadata.siteName || 'Giriraj Digital'} - ${monthYear}`,
    monthYear,
    runDate: snapshot.runDate || now.toISOString(),
    ...metrics,
    metadata: snapshot.metadata,
    items: snapshot.items,
    status: snapshot.status || 'completed',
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

  const metrics = calculateSnapshotMetrics(items);
  const completedItemsCount = items.filter((item) => item.status === 'completed').length;
  const status: SavedReportSnapshot['status'] =
    completedItemsCount === items.length
      ? 'completed'
      : completedItemsCount > 0
      ? 'partial'
      : 'error';

  const updated: SavedReportSnapshot = {
    ...reports[idx],
    ...metrics,
    items,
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
