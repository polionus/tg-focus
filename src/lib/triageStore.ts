export interface TriageEntry {
  status: 'done' | 'snoozed';
  done_message_id: number | null;
  snoozed_until: string | null;
  updated_at: string;
}

const STORAGE_KEY = 'tg_focus_triage_v1';

function loadAll(): Record<string, TriageEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, TriageEntry>;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

function saveAll(data: Record<string, TriageEntry>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage write errors
  }
}

export function getEffectiveTriage(
  chatId: string,
  lastMessageId: number | null
): TriageEntry | null {
  const all = loadAll();
  const entry = all[chatId];
  if (!entry) return null;

  if (entry.status === 'snoozed' && entry.snoozed_until) {
    const untilTs = Date.parse(entry.snoozed_until);
    if (!Number.isNaN(untilTs) && Date.now() >= untilTs) {
      delete all[chatId];
      saveAll(all);
      return null;
    }
    return entry;
  }

  if (entry.status === 'done') {
    if (
      entry.done_message_id !== null &&
      lastMessageId !== null &&
      lastMessageId > entry.done_message_id
    ) {
      delete all[chatId];
      saveAll(all);
      return null;
    }
    return entry;
  }

  return null;
}

export function markChatDoneLocally(
  chatId: string,
  lastMessageId: number | null
): TriageEntry {
  const all = loadAll();
  const entry: TriageEntry = {
    status: 'done',
    done_message_id: lastMessageId,
    snoozed_until: null,
    updated_at: new Date().toISOString(),
  };
  all[chatId] = entry;
  saveAll(all);
  return entry;
}

export function snoozeChatLocally(
  chatId: string,
  untilIso: string
): TriageEntry {
  const all = loadAll();
  const entry: TriageEntry = {
    status: 'snoozed',
    done_message_id: null,
    snoozed_until: untilIso,
    updated_at: new Date().toISOString(),
  };
  all[chatId] = entry;
  saveAll(all);
  return entry;
}

export function clearChatTriageLocally(chatId: string): void {
  const all = loadAll();
  if (chatId in all) {
    delete all[chatId];
    saveAll(all);
  }
}
