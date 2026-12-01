export type AuthState =
  | 'booting'
  | 'needs_credentials'
  | 'needs_login'
  | 'qr_waiting'
  | 'needs_2fa'
  | 'authorized';

export interface AuthUser {
  id: string;
  name: string;
  username: string | null;
}

export interface AuthStatus {
  state: AuthState;
  has_credentials: boolean;
  me: AuthUser | null;
  qr_data_url: string | null;
  error: string | null;
}

export type DialogKind =
  | 'human'
  | 'bot'
  | 'system'
  | 'saved'
  | 'deleted'
  | 'group'
  | 'channel'
  | 'other';

export interface DialogItem {
  chat_id: string;
  title: string;
  username: string | null;
  kind: DialogKind;
  unread_count: number;
  waiting_on_me: boolean;
  last_sender_is_me: boolean;
  last_message_id: number | null;
  last_message_date: string | null;
  last_message_preview: string;
  archived: boolean;
  muted: boolean;
  pinned: boolean;
  triage_status: 'done' | 'snoozed' | null;
  snoozed_until: string | null;
}

export interface AudioMediaInfo {
  is_voice: boolean;
  duration: number;
  mime_type: string;
  title: string | null;
  performer: string | null;
  size: number;
  waveform: number[] | null;
}

export interface MessageItem {
  id: number;
  date: string | null;
  text: string;
  is_me: boolean;
  sender_name: string;
  media_label: string | null;
  audio: AudioMediaInfo | null;
  reply_to_id: number | null;
  reply_preview: string | null;
}

export type KindFilter = 'human' | 'group' | 'channel' | 'all';
export type StatusFilter = 'waiting' | 'unread' | 'active' | 'snoozed' | 'done';
export type TimeWindowFilter = '7d' | '30d' | '90d' | 'all';

export interface FilterSettings {
  kind: KindFilter;
  status: StatusFilter;
  timeWindow: TimeWindowFilter;
  hideArchived: boolean;
  query: string;
}
