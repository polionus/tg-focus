import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  EyeOff,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { AuthStatus, DialogItem, FilterSettings } from './types';
import { formatRelativeTime } from './lib/api';
import { telegramService } from './lib/telegramClient';
import {
  applyDialogFilters,
  computeStatusCounts,
  DEFAULT_FILTERS,
} from './lib/filters';
import { getAvatarStyle, getInitials } from './lib/avatar';
import { AuthView } from './components/AuthView';
import { ChatPreview } from './components/ChatPreview';
import { FilterBar } from './components/FilterBar';

const FILTERS_STORAGE_KEY = 'tg_focus_filters_v1';
const THEME_STORAGE_KEY = 'tg_focus_theme_v1';

function loadSavedFilters(): FilterSettings {
  try {
    const raw = localStorage.getItem(FILTERS_STORAGE_KEY);
    if (!raw) return DEFAULT_FILTERS;
    const parsed = JSON.parse(raw) as Partial<FilterSettings>;
    return {
      kind: parsed.kind ?? DEFAULT_FILTERS.kind,
      status: parsed.status ?? DEFAULT_FILTERS.status,
      timeWindow: parsed.timeWindow ?? DEFAULT_FILTERS.timeWindow,
      hideArchived:
        typeof parsed.hideArchived === 'boolean'
          ? parsed.hideArchived
          : DEFAULT_FILTERS.hideArchived,
      query: '',
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function loadTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export default function App() {
  const [auth, setAuth] = useState<AuthStatus>(() => telegramService.getStatus());
  const [dialogs, setDialogs] = useState<DialogItem[]>([]);
  const [loadingDialogs, setLoadingDialogs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterSettings>(() => loadSavedFilters());
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme());

  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    const unsubscribe = telegramService.subscribe(setAuth);
    void telegramService.init();
    return unsubscribe;
  }, []);

  const loadDialogs = useCallback(async () => {
    setLoadingDialogs(true);
    setError(null);
    try {
      const items = await telegramService.listDialogs(200);
      setDialogs(items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load Telegram chats.'
      );
    } finally {
      setLoadingDialogs(false);
    }
  }, []);

  useEffect(() => {
    if (auth.state === 'authorized') {
      void loadDialogs();
    } else {
      setDialogs([]);
      setSelectedChatId(null);
    }
  }, [auth.state, loadDialogs]);

  const handleFiltersChange = (next: FilterSettings) => {
    setFilters(next);
    try {
      localStorage.setItem(
        FILTERS_STORAGE_KEY,
        JSON.stringify({ ...next, query: '' })
      );
    } catch {
      // Ignore storage errors
    }
  };

  const filteredDialogs = useMemo(
    () => applyDialogFilters(dialogs, filters),
    [dialogs, filters]
  );

  const statusCounts = useMemo(
    () => computeStatusCounts(dialogs, filters),
    [dialogs, filters]
  );

  const selectedDialog = useMemo(
    () => dialogs.find((d) => d.chat_id === selectedChatId) ?? null,
    [dialogs, selectedChatId]
  );

  useEffect(() => {
    if (filteredDialogs.length === 0) {
      setSelectedChatId(null);
      return;
    }
    const stillVisible = filteredDialogs.some(
      (d) => d.chat_id === selectedChatId
    );
    if (!stillVisible) {
      setSelectedChatId(filteredDialogs[0].chat_id);
    }
  }, [filteredDialogs, selectedChatId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }

      if (
        (e.key === 'j' || e.key === 'ArrowDown' || e.key === 'k' || e.key === 'ArrowUp') &&
        filteredDialogs.length > 0
      ) {
        e.preventDefault();
        const currentIndex = filteredDialogs.findIndex(
          (d) => d.chat_id === selectedChatId
        );
        const delta = e.key === 'j' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIndex =
          currentIndex === -1
            ? 0
            : Math.max(0, Math.min(filteredDialogs.length - 1, currentIndex + delta));
        setSelectedChatId(filteredDialogs[nextIndex].chat_id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredDialogs, selectedChatId]);

  const handleDialogPatched = (chatId: string, patch: Partial<DialogItem>) => {
    setDialogs((prev) =>
      prev.map((d) => (d.chat_id === chatId ? { ...d, ...patch } : d))
    );
  };

  if (auth.state === 'booting') {
    return (
      <div className="boot-screen">
        <Loader2 size={24} className="spin accent-icon" />
      </div>
    );
  }

  if (auth.state !== 'authorized') {
    return <AuthView status={auth} />;
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-row">
          <div className="brand">
            <span className="brand-dot" aria-hidden="true" />
            <span className="brand-name">tg-focus</span>
            {auth.me?.name && (
              <span className="brand-user">{auth.me.name}</span>
            )}
          </div>

          <div className="header-search">
            <Search size={14} className="muted-icon" aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Search people or previews..."
              value={filters.query}
              onChange={(e) =>
                handleFiltersChange({ ...filters, query: e.target.value })
              }
              aria-label="Filter chats"
              dir="auto"
            />
            {filters.query ? (
              <button
                type="button"
                className="clear-inline-btn"
                onClick={() => handleFiltersChange({ ...filters, query: '' })}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            ) : (
              <kbd className="search-kbd">/</kbd>
            )}
          </div>

          <div className="top-bar-right">
            <span
              className="quiet-pill"
              title="Reading chats never sends a read receipt"
            >
              <EyeOff size={12} />
              <span>Stealth preview</span>
            </span>

            <button
              type="button"
              className="icon-pill-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadDialogs()}
              disabled={loadingDialogs}
            >
              <RefreshCw size={13} className={loadingDialogs ? 'spin' : ''} />
              <span>Sync</span>
            </button>

            <button
              type="button"
              className="icon-pill-btn"
              onClick={() => void telegramService.logout(false)}
              title="Sign out (clears browser session)"
              aria-label="Sign out"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>

        <FilterBar
          filters={filters}
          counts={statusCounts}
          onChange={handleFiltersChange}
        />
      </header>

      {error && <div className="top-error">{error}</div>}

      <main className="workspace-split">
        <aside className="chat-list-pane" aria-label="Filtered chats">
          <div className="list-meta">
            <span>
              <strong>{filteredDialogs.length}</strong>{' '}
              {filteredDialogs.length === 1 ? 'conversation' : 'conversations'}
            </span>
            <span className="list-meta-muted">
              {dialogs.length} scanned
            </span>
          </div>

          {loadingDialogs && dialogs.length === 0 ? (
            <div className="list-empty">
              <Loader2 size={20} className="spin accent-icon" />
              <p>Scanning your chats invisibly...</p>
            </div>
          ) : filteredDialogs.length === 0 ? (
            <div className="list-empty">
              <CheckCircle2 size={28} className="empty-calm-icon" />
              <p className="list-empty-title">All clear here.</p>
              <p className="list-empty-sub">
                Nothing needs your attention in this view. Widen the time window
                or switch tabs to look further back.
              </p>
            </div>
          ) : (
            <div className="chat-list">
              {filteredDialogs.map((dialog) => {
                const isSelected = dialog.chat_id === selectedChatId;
                const avatarStyle = getAvatarStyle(dialog.chat_id);
                return (
                  <button
                    key={dialog.chat_id}
                    type="button"
                    className={`chat-row ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedChatId(dialog.chat_id)}
                  >
                    <div
                      className="avatar avatar--sm"
                      style={{
                        background: avatarStyle.bg,
                        color: avatarStyle.fg,
                        borderColor: avatarStyle.border,
                      }}
                      aria-hidden="true"
                    >
                      {getInitials(dialog.title)}
                    </div>

                    <div className="chat-row-content">
                      <div className="chat-row-top">
                        <span className="chat-row-title" dir="auto">
                          {dialog.title}
                        </span>
                        <span className="chat-row-time">
                          {formatRelativeTime(dialog.last_message_date)}
                        </span>
                      </div>

                      <p className="chat-row-preview" dir="auto">
                        {dialog.last_sender_is_me && (
                          <span className="preview-you">You: </span>
                        )}
                        {dialog.last_message_preview || 'No text preview'}
                      </p>

                      <div className="chat-row-indicators">
                        {dialog.unread_count > 0 ? (
                          <span className="status-pill is-unread">
                            <span className="status-dot" />
                            {dialog.unread_count} unread
                          </span>
                        ) : dialog.waiting_on_me ? (
                          <span className="status-pill is-waiting">
                            <span className="status-dot" />
                            waiting on you
                          </span>
                        ) : null}

                        {dialog.triage_status === 'snoozed' && (
                          <span className="status-pill">snoozed</span>
                        )}
                        {dialog.triage_status === 'done' && (
                          <span className="status-pill">done</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {selectedDialog ? (
          <ChatPreview
            dialog={selectedDialog}
            onDialogPatched={handleDialogPatched}
          />
        ) : (
          <section className="preview-empty">
            <CheckCircle2 size={32} className="empty-calm-icon" />
            <p className="preview-empty-title">Quiet inbox.</p>
            <p className="preview-empty-sub">
              Pick a conversation on the left to preview it invisibly without
              sending a read receipt.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
