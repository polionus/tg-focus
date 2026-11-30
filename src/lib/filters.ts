import type {
  DialogItem,
  FilterSettings,
  StatusFilter,
  TimeWindowFilter,
} from '../types';

export const DEFAULT_FILTERS: FilterSettings = {
  kind: 'human',
  status: 'waiting',
  timeWindow: '30d',
  hideArchived: true,
  query: '',
};

const WINDOW_DAYS: Record<TimeWindowFilter, number | null> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  all: null,
};

function matchesBaseFilters(
  dialog: DialogItem,
  filters: FilterSettings
): boolean {
  if (filters.kind === 'human' && dialog.kind !== 'human') return false;
  if (filters.kind === 'group' && dialog.kind !== 'group') return false;
  if (filters.kind === 'channel' && dialog.kind !== 'channel') return false;

  if (filters.hideArchived && dialog.archived) return false;

  const maxDays = WINDOW_DAYS[filters.timeWindow];
  if (maxDays !== null) {
    if (!dialog.last_message_date) return false;
    const ts = Date.parse(dialog.last_message_date);
    if (Number.isNaN(ts)) return false;
    const cutoff = Date.now() - maxDays * 86400 * 1000;
    if (ts < cutoff) return false;
  }

  const q = filters.query.trim().toLowerCase();
  if (q) {
    const haystack = `${dialog.title} ${dialog.username ?? ''} ${dialog.last_message_preview}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

function matchesStatus(dialog: DialogItem, status: StatusFilter): boolean {
  if (status === 'snoozed') return dialog.triage_status === 'snoozed';
  if (status === 'done') return dialog.triage_status === 'done';

  // Active inbox tabs exclude snoozed and done chats
  if (dialog.triage_status === 'snoozed' || dialog.triage_status === 'done') {
    return false;
  }

  if (status === 'waiting') return dialog.waiting_on_me;
  if (status === 'unread') return dialog.unread_count > 0;
  return true;
}

export function applyDialogFilters(
  dialogs: DialogItem[],
  filters: FilterSettings
): DialogItem[] {
  return dialogs.filter(
    (d) => matchesBaseFilters(d, filters) && matchesStatus(d, filters.status)
  );
}

export function computeStatusCounts(
  dialogs: DialogItem[],
  filters: FilterSettings
): Record<StatusFilter, number> {
  const counts: Record<StatusFilter, number> = {
    waiting: 0,
    unread: 0,
    active: 0,
    snoozed: 0,
    done: 0,
  };

  for (const dialog of dialogs) {
    if (!matchesBaseFilters(dialog, filters)) continue;
    if (dialog.triage_status === 'snoozed') {
      counts.snoozed += 1;
      continue;
    }
    if (dialog.triage_status === 'done') {
      counts.done += 1;
      continue;
    }
    counts.active += 1;
    if (dialog.waiting_on_me) counts.waiting += 1;
    if (dialog.unread_count > 0) counts.unread += 1;
  }

  return counts;
}
