import type { AuthStatus, DialogItem, MessageItem } from '../types';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(body?.detail || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export function fetchAuthStatus(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/status');
}

export function saveCredentials(
  api_id: number,
  api_hash: string
): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/credentials', {
    method: 'POST',
    body: JSON.stringify({ api_id, api_hash }),
  });
}

export function startQrLogin(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/qr/start', { method: 'POST' });
}

export function submitTwoFactor(password: string): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/2fa', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
}

export async function fetchDialogs(limit = 200): Promise<DialogItem[]> {
  const res = await apiRequest<{ dialogs: DialogItem[] }>(
    `/api/dialogs?limit=${limit}`
  );
  return res.dialogs;
}

export async function fetchMessagesInvisible(
  chatId: number,
  limit = 30
): Promise<MessageItem[]> {
  const res = await apiRequest<{ messages: MessageItem[] }>(
    `/api/chats/${chatId}/messages?limit=${limit}`
  );
  return res.messages;
}

export async function sendReply(
  chatId: number,
  text: string,
  replyTo?: number | null
): Promise<MessageItem> {
  const res = await apiRequest<{ message: MessageItem }>(
    `/api/chats/${chatId}/reply`,
    {
      method: 'POST',
      body: JSON.stringify({ text, reply_to: replyTo ?? null }),
    }
  );
  return res.message;
}

export async function markChatRead(chatId: number): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/chats/${chatId}/mark-read`, {
    method: 'POST',
  });
}

export async function updateChatTriage(
  chatId: number,
  payload: {
    action: 'done' | 'snooze' | 'clear';
    snoozed_until?: string | null;
    last_message_id?: number | null;
  }
): Promise<{ status: 'done' | 'snoozed'; snoozed_until: string | null } | null> {
  const res = await apiRequest<{
    triage: { status: 'done' | 'snoozed'; snoozed_until: string | null } | null;
  }>(`/api/chats/${chatId}/triage`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.triage;
}

export function formatRelativeTime(isoDate: string | null): string {
  if (!isoDate) return '';
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';

  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  const days = Math.floor(diffSec / 86400);
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(new Date(ts));
}

export function formatMessageTimestamp(isoDate: string | null): string {
  if (!isoDate) return '';
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return '';
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}
