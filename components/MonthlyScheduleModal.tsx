'use client';

import React, { useState, useEffect } from 'react';
import {
  Calendar,
  Clock,
  Mail,
  Webhook,
  Play,
  Save,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Bell,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import { MonthlySchedule, DayOfMonthOption, SavedReportSnapshot } from '@/lib/types';
import { CustomSelect, CustomSelectOption } from './CustomSelect';
import { CustomTimePicker } from './CustomTimePicker';
import { useToast } from './ToastProvider';

interface MonthlyScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUrls: string[];
  apiKey?: string;
  onReportGenerated?: (snapshot: SavedReportSnapshot) => void;
  onRunLive?: (schedule: MonthlySchedule) => void;
}

export const MonthlyScheduleModal: React.FC<MonthlyScheduleModalProps> = ({
  isOpen,
  onClose,
  currentUrls,
  apiKey,
  onReportGenerated,
  onRunLive,
}) => {
  const [schedules, setSchedules] = useState<MonthlySchedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');
  const [name, setName] = useState('Giriraj Digital Monthly QA');
  const [urlsText, setUrlsText] = useState('');
  const [concurrency, setConcurrency] = useState<number>(2);
  const [dayOfMonth, setDayOfMonth] = useState<DayOfMonthOption>(1);
  const [timeOfDay, setTimeOfDay] = useState('09:00');
  const [status, setStatus] = useState<'active' | 'paused'>('active');
  const [notificationEmail, setNotificationEmail] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRunningNow, setIsRunningNow] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const { showToast } = useToast();

  // Load schedules from API when modal opens
  useEffect(() => {
    if (!isOpen) return;

    setIsLoading(true);
    setMessage(null);
    fetch('/api/schedules', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (data.schedules && data.schedules.length > 0) {
          setSchedules(data.schedules);
          const first = data.schedules[0];
          setSelectedScheduleId(first.id);
          setName(first.name);
          setUrlsText(first.urls.join('\n'));
          setConcurrency(Math.min(5, Math.max(1, Number(first.concurrency) || 2)));
          setDayOfMonth(first.dayOfMonth);
          setTimeOfDay(first.timeOfDay || '09:00');
          setStatus(first.status);
          setNotificationEmail(first.notificationEmail || '');
          setWebhookUrl(first.webhookUrl || '');
        } else if (currentUrls.length > 0) {
          setSelectedScheduleId('');
          setUrlsText(currentUrls.join('\n'));
        }
      })
      .catch((err) => {
        console.error('Failed to load schedules:', err);
        if (currentUrls.length > 0) {
          setUrlsText(currentUrls.join('\n'));
        }
      })
      .finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSelectSchedule = (id: string) => {
    const s = schedules.find((x) => x.id === id);
    if (!s) return;
    setSelectedScheduleId(s.id);
    setName(s.name);
    setUrlsText(s.urls.join('\n'));
    setConcurrency(Math.min(5, Math.max(1, Number(s.concurrency) || 2)));
    setDayOfMonth(s.dayOfMonth);
    setTimeOfDay(s.timeOfDay || '09:00');
    setStatus(s.status);
    setNotificationEmail(s.notificationEmail || '');
    setWebhookUrl(s.webhookUrl || '');
  };

  const getCleanUrls = (): string[] => {
    return urlsText
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter((u) => u.length > 0 && !u.startsWith('#'));
  };

  const handleSave = async () => {
    const urls = getCleanUrls();
    if (!name.trim()) {
      setMessage({ type: 'error', text: 'Schedule name is required.' });
      return;
    }
    if (urls.length === 0) {
      setMessage({ type: 'error', text: 'Please provide at least one URL for the schedule.' });
      return;
    }

    setIsSaving(true);
    setMessage(null);

    const newId = selectedScheduleId || `schedule_${Date.now()}`;
    const schedulePayload: MonthlySchedule = {
      id: newId,
      name: name.trim(),
      urls,
      concurrency: Math.min(5, Math.max(1, concurrency)),
      dayOfMonth,
      timeOfDay,
      timezone: 'Asia/Kolkata (IST)',
      status,
      notificationEmail: notificationEmail.trim() || undefined,
      webhookUrl: webhookUrl.trim() || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      const res = await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(schedulePayload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save schedule');

      setSchedules(data.schedules);
      setSelectedScheduleId(newId);
      setMessage({ type: 'success', text: 'Monthly audit schedule saved successfully!' });
      setTimeout(() => setMessage(null), 3000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Save error';
      setMessage({ type: 'error', text: msg });
    } finally {
      setIsSaving(false);
    }
  };

  const handleNewSchedule = () => {
    setSelectedScheduleId('');
    setName('');
    setUrlsText(currentUrls.join('\n'));
    setConcurrency(2);
    setDayOfMonth(1);
    setTimeOfDay('09:00');
    setStatus('active');
    setNotificationEmail('');
    setWebhookUrl('');
    setMessage(null);
  };

  const handleDeleteSchedule = async () => {
    if (!selectedScheduleId) return;
    try {
      const res = await fetch(`/api/schedules?id=${encodeURIComponent(selectedScheduleId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete schedule');
      const nextList: MonthlySchedule[] = data.schedules || [];
      setSchedules(nextList);
      if (nextList.length > 0) {
        handleSelectSchedule(nextList[0].id);
      } else {
        handleNewSchedule();
      }
      setMessage({ type: 'success', text: 'Schedule deleted.' });
      setTimeout(() => setMessage(null), 2500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Delete error';
      setMessage({ type: 'error', text: msg });
    }
  };

  const handleRunNow = async () => {
    const urls = getCleanUrls();
    if (urls.length === 0) {
      setMessage({ type: 'error', text: 'Please provide URLs to audit.' });
      return;
    }

    const scheduleData: MonthlySchedule = {
      id: selectedScheduleId || 'schedule_temp',
      name: name.trim() || 'Giriraj Digital Monthly QA',
      urls,
      concurrency: Math.min(5, Math.max(1, concurrency)),
      dayOfMonth,
      timeOfDay,
      timezone: 'Asia/Kolkata (IST)',
      status: 'active',
      notificationEmail: notificationEmail.trim() || undefined,
      webhookUrl: webhookUrl.trim() || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (onRunLive) {
      setMessage(null);
      onClose();
      onRunLive(scheduleData);
      return;
    }

    setIsRunningNow(true);
    setMessage({ type: 'success', text: `Running parallel audit on ${urls.length} URLs right now...` });

    try {
      const res = await fetch('/api/schedules/run-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduleData,
          apiKey,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Execution failed');

      setMessage(null);
      showToast({
        type: 'success',
        title: 'Scheduled Audit Complete',
        message: `Generated report with ${data.report?.totalUrls || urls.length} URL(s). Loaded on the main page.`,
      });

      if (onReportGenerated && data.report) {
        onReportGenerated(data.report);
      } else {
        onClose();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Execution error';
      setMessage({ type: 'error', text: msg });
    } finally {
      setIsRunningNow(false);
    }
  };

  // Helper for day labels
  const getDayLabel = (d: number) => {
    if (d === 1 || d === 21 || d === 31) return `${d}st`;
    if (d === 2 || d === 22) return `${d}nd`;
    if (d === 3 || d === 23) return `${d}rd`;
    return `${d}th`;
  };

  const dayOptions: CustomSelectOption<string>[] = [
    ...Array.from({ length: 28 }, (_, i) => i + 1).map((d) => ({
      value: String(d),
      label: `${getDayLabel(d)} of month`,
    })),
    { value: 'last', label: 'Last day of month' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-[95vw] sm:w-full max-w-4xl max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white p-4 sm:p-6 border-b border-slate-700 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold truncate">Schedule Monthly PageSpeed Audit</h2>
              <p className="text-xs text-slate-400 truncate sm:whitespace-normal">
                Automate monthly audits, save full 12-column snapshots &amp; track historical trends
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 space-y-5 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {message && (
            <div
              className={`flex items-center gap-2 p-3 text-xs rounded-xl border ${
                message.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {message.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              )}
              <span>{message.text}</span>
            </div>
          )}

          {/* Saved Schedules Bar (Select / New / Delete) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <span className="text-xs font-bold text-slate-600 whitespace-nowrap">Schedule:</span>
              {schedules.length > 0 ? (
                <CustomSelect<string>
                  value={selectedScheduleId || '__new__'}
                  onChange={(val) => {
                    if (val === '__new__') {
                      handleNewSchedule();
                    } else {
                      handleSelectSchedule(val);
                    }
                  }}
                  options={[
                    ...schedules.map((s) => ({
                      value: s.id,
                      label: `${s.name} (${s.status})`,
                    })),
                    ...(selectedScheduleId === '' ? [{ value: '__new__', label: 'New Unsaved Schedule' }] : []),
                  ]}
                  className="flex-1 min-w-0 !w-full"
                  triggerClassName="!w-full min-w-0"
                  ariaLabel="Select Schedule"
                />
              ) : (
                <span className="text-xs text-slate-500">New Schedule</span>
              )}
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleNewSchedule}
                className="flex-1 sm:flex-none min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
              {selectedScheduleId && (
                <button
                  type="button"
                  onClick={handleDeleteSchedule}
                  className="flex-1 sm:flex-none min-h-[38px] sm:min-h-0 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-rose-50 text-rose-600 border border-slate-300 hover:border-rose-200 transition"
                  title="Delete selected schedule"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          {/* Schedule Name */}
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1.5">Schedule Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Giriraj Digital Monthly QA"
              className="w-full px-3.5 py-2 text-base sm:text-sm border border-slate-300 rounded-xl bg-slate-50 focus:bg-white text-slate-800 focus:outline-none focus:border-emerald-500 font-medium"
            />
          </div>

          {/* Schedule Picker Row: Day of Month, Time of Day, Concurrency, Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            {/* Day of Month */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                <span>Day of Month</span>
              </label>
              <CustomSelect<string>
                value={dayOfMonth === 'last' ? 'last' : String(dayOfMonth)}
                onChange={(val) => setDayOfMonth(val === 'last' ? 'last' : Number(val))}
                options={dayOptions}
                className="!w-full min-w-0"
                triggerClassName="!w-full min-w-0"
                ariaLabel="Day of Month"
              />
            </div>

            {/* Time of Day */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span>Time of Day (IST)</span>
              </label>
              <CustomTimePicker
                value={timeOfDay}
                onChange={setTimeOfDay}
                ariaLabel="Time of Day (IST)"
              />
            </div>

            {/* Concurrency */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Zap className="w-3.5 h-3.5 text-slate-500" />
                <span>Concurrency</span>
              </label>
              <CustomSelect<string>
                value={String(concurrency)}
                onChange={(val) => setConcurrency(Math.min(5, Math.max(1, Number(val) || 2)))}
                options={[
                  { value: '1', label: '1 Sequential (Safest)' },
                  { value: '2', label: '2 Parallel (Recommended)' },
                  { value: '3', label: '3 Parallel (Fast)' },
                  { value: '5', label: '5 Parallel (Max Speed)' },
                ]}
                className="!w-full min-w-0"
                triggerClassName="!w-full min-w-0"
                ariaLabel="Schedule Concurrency"
              />
            </div>

            {/* Status Toggle */}
            <div>
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                <Bell className="w-3.5 h-3.5 text-slate-500" />
                <span>Schedule Status</span>
              </label>
              <div className="h-10 flex rounded-xl overflow-hidden border border-slate-200 bg-white p-0.5 shadow-sm">
                <button
                  type="button"
                  onClick={() => setStatus('active')}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                    status === 'active'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Active
                </button>
                <button
                  type="button"
                  onClick={() => setStatus('paused')}
                  className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                    status === 'paused'
                      ? 'bg-slate-700 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Paused
                </button>
              </div>
            </div>
          </div>

          {/* Saved URL List */}
          <div>
            <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                Target URLs for Monthly Audit ({getCleanUrls().length} URLs)
              </label>
              {currentUrls.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUrlsText(currentUrls.join('\n'))}
                  className="text-[11px] text-emerald-600 hover:underline font-semibold"
                >
                  Sync from main URL box
                </button>
              )}
            </div>
            <textarea
              value={urlsText}
              onChange={(e) => setUrlsText(e.target.value)}
              placeholder="Enter URLs to be audited each month (one per line)..."
              rows={5}
              className="w-full font-mono text-base sm:text-sm bg-slate-50 border border-slate-300 rounded-xl p-3 text-slate-800 focus:outline-none focus:border-emerald-500 focus:bg-white resize-y"
            />
          </div>

          {/* Optional Notifications */}
          <div className="space-y-3 pt-1 border-t border-slate-100">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Optional Notifications
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5 mb-1">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  <span>Notification Email</span>
                </label>
                <input
                  type="email"
                  value={notificationEmail}
                  onChange={(e) => setNotificationEmail(e.target.value)}
                  placeholder="qa-team@girirajdigital.com"
                  className="w-full px-3 py-1.5 text-base sm:text-sm border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-emerald-500"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Sends a summary email with .xlsx report via Resend when complete.
                </p>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5 mb-1">
                  <Webhook className="w-3.5 h-3.5 text-slate-400" />
                  <span>Webhook URL</span>
                </label>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                  className="w-full px-3 py-1.5 text-base sm:text-sm border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-emerald-500"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Optional Slack, Teams, Zapier, or n8n URL to receive a JSON POST summary.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="bg-slate-50 p-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500 font-mono text-center sm:text-left">
            Cron: <code className="bg-slate-200 px-1.5 py-0.5 rounded text-slate-700">*/15 * * * *</code> (every 15 min, IST)
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
            {/* Run Scheduled Audit Now */}
            <button
              type="button"
              disabled={isRunningNow || isSaving || getCleanUrls().length === 0}
              onClick={handleRunNow}
              className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-xs bg-slate-800 hover:bg-slate-700 text-white transition disabled:opacity-50"
              title="Execute full parallel audit right now and save snapshot"
            >
              {isRunningNow ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  <span>Auditing Now...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>Run Scheduled Audit Now</span>
                </>
              )}
            </button>

            {/* Save Monthly Schedule */}
            <button
              type="button"
              disabled={isSaving || isRunningNow}
              onClick={handleSave}
              className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/20 transition disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Monthly Schedule</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
