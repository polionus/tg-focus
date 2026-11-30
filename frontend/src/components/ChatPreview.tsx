import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  CornerUpLeft,
  EyeOff,
  FileText,
  Image,
  Inbox,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Video,
  X,
} from 'lucide-react';
import type { DialogItem, MessageItem } from '../types';
import {
  fetchMessagesInvisible,
  markChatRead,
  sendReply,
  updateChatTriage,
} from '../lib/api';
import { getAvatarStyle, getInitials } from '../lib/avatar';

interface ChatPreviewProps {
  dialog: DialogItem;
  onDialogPatched: (chatId: number, patch: Partial<DialogItem>) => void;
}

function buildSnoozeIso(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3600 * 1000).toISOString();
}

function getDayKey(isoDate: string | null): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDayLabel(isoDate: string | null): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round(
    (startOfToday.getTime() - startOfMsg.getTime()) / 86400000
  );

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(d);
}

function formatClockTime(isoDate: string | null): string {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

function renderMediaIcon(label: string) {
  const lower = label.toLowerCase();
  if (lower.startsWith('voice') || lower.startsWith('audio')) return <Mic size={13} />;
  if (lower.startsWith('photo')) return <Image size={13} />;
  if (lower.startsWith('video')) return <Video size={13} />;
  if (lower.startsWith('file')) return <FileText size={13} />;
  return <Paperclip size={13} />;
}

export function ChatPreview({ dialog, onDialogPatched }: ChatPreviewProps) {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const snoozeRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const avatarStyle = useMemo(() => getAvatarStyle(dialog.chat_id), [dialog.chat_id]);

  // Close snooze menu on outside click
  useEffect(() => {
    if (!snoozeOpen) return;
    const onClick = (e: MouseEvent) => {
      if (snoozeRef.current && !snoozeRef.current.contains(e.target as Node)) {
        setSnoozeOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [snoozeOpen]);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReplyTo(null);
    setSnoozeOpen(false);
    setStatusNotice(null);

    fetchMessagesInvisible(dialog.chat_id, 30)
      .then((items) => {
        if (!cancelled) setMessages(items);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load messages.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dialog.chat_id]);

  useEffect(() => {
    if (!loading) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [loading, messages.length]);

  const flashNotice = (text: string) => {
    setStatusNotice(text);
    window.setTimeout(() => setStatusNotice(null), 2200);
  };

  const handleSend = async (e?: FormEvent) => {
    e?.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || sending) return;

    setSending(true);
    setError(null);
    try {
      const sent = await sendReply(dialog.chat_id, cleaned, replyTo?.id ?? null);
      setMessages((prev) => [...prev, sent]);
      setDraft('');
      setReplyTo(null);
      onDialogPatched(dialog.chat_id, {
        last_message_id: sent.id,
        last_message_date: sent.date,
        last_message_preview: sent.text.slice(0, 220),
        last_sender_is_me: true,
        waiting_on_me: false,
        triage_status: null,
        snoozed_until: null,
      });
      flashNotice('Sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleMarkDone = async () => {
    try {
      const latestId =
        messages.length > 0
          ? messages[messages.length - 1].id
          : dialog.last_message_id;
      await updateChatTriage(dialog.chat_id, {
        action: 'done',
        last_message_id: latestId,
      });
      onDialogPatched(dialog.chat_id, {
        triage_status: 'done',
        snoozed_until: null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark done.');
    }
  };

  const handleSnooze = async (hours: number) => {
    setSnoozeOpen(false);
    try {
      const until = buildSnoozeIso(hours);
      await updateChatTriage(dialog.chat_id, {
        action: 'snooze',
        snoozed_until: until,
      });
      onDialogPatched(dialog.chat_id, {
        triage_status: 'snoozed',
        snoozed_until: until,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to snooze chat.');
    }
  };

  const handleReturnToInbox = async () => {
    try {
      await updateChatTriage(dialog.chat_id, { action: 'clear' });
      onDialogPatched(dialog.chat_id, {
        triage_status: null,
        snoozed_until: null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore chat.');
    }
  };

  const handleMarkReadOnTelegram = async () => {
    if (markingRead) return;
    setMarkingRead(true);
    try {
      await markChatRead(dialog.chat_id);
      onDialogPatched(dialog.chat_id, {
        unread_count: 0,
        waiting_on_me: !dialog.last_sender_is_me,
      });
      flashNotice('Marked read');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark read.');
    } finally {
      setMarkingRead(false);
    }
  };

  const isTriagedAway =
    dialog.triage_status === 'done' || dialog.triage_status === 'snoozed';

  return (
    <section className="preview-pane" aria-label={`Preview of ${dialog.title}`}>
      <header className="preview-header">
        <div className="preview-identity-wrap">
          <div
            className="avatar avatar--md"
            style={{
              background: avatarStyle.bg,
              color: avatarStyle.fg,
              borderColor: avatarStyle.border,
            }}
            aria-hidden="true"
          >
            {getInitials(dialog.title)}
          </div>
          <div className="preview-identity">
            <h2 className="preview-title" dir="auto">
              {dialog.title}
            </h2>
            <div className="preview-subtitle">
              {dialog.username && <span className="handle">@{dialog.username}</span>}
              <span
                className="invisible-badge"
                title="Previewing never sends a read receipt"
              >
                <EyeOff size={11} />
                Invisible preview
              </span>
              {statusNotice && <span className="notice-badge">{statusNotice}</span>}
            </div>
          </div>
        </div>

        <div className="preview-actions">
          {dialog.unread_count > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleMarkReadOnTelegram}
              disabled={markingRead}
              title="Explicitly send read receipt and clear unread count on Telegram"
            >
              {markingRead ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <CheckCheck size={14} />
              )}
              <span>Mark read</span>
            </button>
          )}

          <div className="snooze-wrap" ref={snoozeRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSnoozeOpen((prev) => !prev)}
            >
              <Clock size={14} />
              <span>Snooze</span>
            </button>
            {snoozeOpen && (
              <div className="snooze-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleSnooze(24)}
                >
                  <span>Tomorrow</span>
                  <span className="menu-hint">24h</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleSnooze(72)}
                >
                  <span>In 3 days</span>
                  <span className="menu-hint">72h</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleSnooze(168)}
                >
                  <span>Next week</span>
                  <span className="menu-hint">7d</span>
                </button>
              </div>
            )}
          </div>

          {isTriagedAway ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleReturnToInbox}
            >
              <Inbox size={14} />
              <span>Restore</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-done btn-sm"
              onClick={handleMarkDone}
              title="Clear locally without sending a read receipt; reappears if they message again"
            >
              <Check size={14} />
              <span>Done</span>
            </button>
          )}
        </div>
      </header>

      {error && <div className="inline-error">{error}</div>}

      <div className="messages-scroll">
        {loading ? (
          <div className="messages-loading">
            <Loader2 size={20} className="spin accent-icon" />
            <span>Loading invisible preview...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="messages-empty">No recent messages in this chat.</div>
        ) : (
          <div className="messages-list">
            {messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const next = idx < messages.length - 1 ? messages[idx + 1] : null;
              const dayKey = getDayKey(msg.date);
              const prevDayKey = prev ? getDayKey(prev.date) : '';
              const nextDayKey = next ? getDayKey(next.date) : '';
              const showDayDivider = dayKey !== '' && dayKey !== prevDayKey;

              const groupedWithPrev =
                !showDayDivider &&
                prev !== null &&
                prev.is_me === msg.is_me &&
                prev.sender_name === msg.sender_name;
              const groupedWithNext =
                next !== null &&
                dayKey === nextDayKey &&
                next.is_me === msg.is_me &&
                next.sender_name === msg.sender_name;

              const clusterClass = groupedWithPrev
                ? groupedWithNext
                  ? 'is-mid'
                  : 'is-last'
                : groupedWithNext
                  ? 'is-first'
                  : 'is-single';

              return (
                <div key={msg.id}>
                  {showDayDivider && (
                    <div className="day-divider">
                      <span>{formatDayLabel(msg.date)}</span>
                    </div>
                  )}

                  <div
                    className={`msg-row ${msg.is_me ? 'is-me' : 'is-them'} ${clusterClass}`}
                  >
                    <div className="msg-bubble">
                      {!msg.is_me &&
                        !groupedWithPrev &&
                        dialog.kind !== 'human' &&
                        msg.sender_name && (
                          <div className="msg-sender" dir="auto">
                            {msg.sender_name}
                          </div>
                        )}

                      {msg.reply_preview && (
                        <div className="msg-reply-quote" dir="auto">
                          {msg.reply_preview}
                        </div>
                      )}

                      {msg.media_label && (
                        <div className="msg-media-chip">
                          {renderMediaIcon(msg.media_label)}
                          <span>{msg.media_label}</span>
                        </div>
                      )}

                      {msg.text && (
                        <p className="msg-text" dir="auto">
                          {msg.text}
                        </p>
                      )}

                      <div className="msg-footer">
                        <span className="msg-time">
                          {formatClockTime(msg.date)}
                        </span>
                        <button
                          type="button"
                          className="msg-reply-btn"
                          onClick={() => {
                            setReplyTo(msg);
                            textareaRef.current?.focus();
                          }}
                          title="Reply to this message"
                        >
                          <CornerUpLeft size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="composer-dock">
        <form className="composer-shell" onSubmit={handleSend}>
          {replyTo && (
            <div className="composer-reply-bar">
              <CornerUpLeft size={13} className="accent-icon" />
              <span className="composer-reply-text" dir="auto">
                {replyTo.text.slice(0, 90) || replyTo.media_label || 'message'}
              </span>
              <button
                type="button"
                className="clear-inline-btn"
                onClick={() => setReplyTo(null)}
                aria-label="Cancel reply quote"
              >
                <X size={13} />
              </button>
            </div>
          )}
          <div className="composer-row">
            <textarea
              ref={textareaRef}
              className="composer-input"
              rows={1}
              placeholder={`Reply to ${dialog.title}...`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              dir="auto"
            />
            <button
              type="submit"
              className="composer-send-btn"
              disabled={!draft.trim() || sending}
              aria-label="Send reply"
            >
              {sending ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
