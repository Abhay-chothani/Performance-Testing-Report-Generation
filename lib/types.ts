export type ScreenType = 'Mobile' | 'Desktop';

export interface CoreWebVitals {
  fcp?: string;
  lcp?: string;
  tbt?: string;
  cls?: string;
  speedIndex?: string;
}

export interface ReportDiagnosticItem {
  id: string;
  title: string;
  description?: string;
  displayValue?: string;
  score: number | null;
}

export interface AuditMetrics {
  screenType: ScreenType;
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  totalBlockingTime: number | null;
  vitals?: CoreWebVitals;
  diagnostics?: ReportDiagnosticItem[];
  screenshotUrl: string | null;
  screenshotDataUri?: string | null;
  imgbbUrl?: string | null;
  directImageUrl?: string | null;
  capturingScreenshot?: boolean;
  reportUrl: string;
  comment: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  errorMessage?: string;
  timestamp?: string;
}

export interface PageAuditItem {
  id: string;
  srNoMobile: number;
  srNoDesktop: number;
  pageName: string;
  pageUrl: string;
  analysisBaseUrl?: string;
  reportUrl?: string;
  mobile: AuditMetrics;
  desktop: AuditMetrics;
  status: 'pending' | 'running' | 'completed' | 'error';
  errorMessage?: string;
}

export interface ReportMetadata {
  siteName: string;
  siteUrl: string;
  environment: string;
  createdBy: string;
  createdDate: string;
}

export interface PageSpeedApiResponse {
  url: string;
  strategy: 'mobile' | 'desktop';
  pageName?: string;
  metrics: {
    performance: number;
    accessibility: number;
    bestPractices: number;
    seo: number;
    totalBlockingTime: number;
  };
  vitals?: CoreWebVitals;
  diagnostics?: ReportDiagnosticItem[];
  screenshotDataUri?: string;
  screenshotUrl: string;
  imgbbUrl?: string;
  directImageUrl?: string;
  analysisBaseUrl?: string;
  reportUrl: string;
  error?: string;
  rateLimited?: boolean;
  quotaExhausted?: boolean;
}

export interface BatchProgress {
  total: number;
  completed: number;
  activeCount?: number;
  activeUrls?: string[];
  current: number;
  currentUrl: string;
  currentStrategy: string;
  percentage: number;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'cancelled';
}

export type DayOfMonthOption = number | 'last';

export interface MonthlySchedule {
  id: string;
  name: string;
  urls: string[];
  concurrency?: number; // 1..5 parallel URLs (default: 2)
  dayOfMonth: DayOfMonthOption;
  timeOfDay: string; // e.g. "09:00"
  timezone: string; // e.g. "Asia/Kolkata (IST)"
  status: 'active' | 'paused';
  notificationEmail?: string;
  webhookUrl?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedReportSnapshot {
  id: string;
  scheduleId?: string;
  scheduleName?: string;
  reportName: string;
  monthYear: string; // e.g. "November 2026"
  runDate: string; // ISO string
  createdAt?: string;
  updatedAt?: string;
  totalUrls: number;
  totalAudits: number;
  avgMobilePerformance: number;
  avgDesktopPerformance: number;
  avgMobileAccessibility: number;
  avgDesktopAccessibility: number;
  avgMobileBestPractices: number;
  avgDesktopBestPractices: number;
  avgMobileSeo: number;
  avgDesktopSeo: number;
  avgMobileTbt: number;
  avgDesktopTbt: number;
  metadata: ReportMetadata;
  items: PageAuditItem[];
  status: 'completed' | 'partial' | 'error';
  // Calculated trends vs previous month for history display
  trends?: {
    mobilePerformanceDiff: number;
    desktopPerformanceDiff: number;
  };
}
