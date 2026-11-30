import { useCallback, useEffect, useMemo, useState } from 'react';
import { EyeOff, Loader2, RefreshCw } from 'lucide-react';
import type { AuthStatus, DialogItem, FilterSettings } from './types';
import {
  fetchAuthStatus,
  fetchDialogs,
  formatRelativeTime,
} from './lib/api';
import {
  applyDialogFilters,
  computeStatusCounts,
  DEFAULT_FILTERS,
} from './lib/filters';
import { AuthView } from './components/AuthView';
import { ChatPreview } from './components/ChatPreview';
import { FilterBar } from './components/FilterBar';

const FILTERS_STORAGE_KEY = 'tg_focus_filters_v1';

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

export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [dialogs, setDialogs] = useState<DialogItem[]>([]);
  const [loadingDialogs, setLoadingDialogs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterSettings>(() => loadSavedFilters());
  const [selectedChatId, setSelectedChatId] = useState<number | null>(null);

  const loadDialogs = useCallback(async () => {
    setLoadingDialogs(true);
    setError(null);
    try {
      const items = await fetchDialogs(200);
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
    fetchAuthStatus()
      .then(setAuth)
      .catch((err) =>
        setError(
          err instanceof Error ? err.message : 'Cannot reach local backend.'
        )
      );
  }, []);

  useEffect(() => {
    if (auth?.state === 'authorized') {
      void loadDialogs();
    }
  }, [auth?.state, loadDialogs]);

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

  // Auto-advance selection if the current chat leaves the active filtered list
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

  const handleDialogPatched = (chatId: number, patch: Partial<DialogItem>) => {
    setDialogs((prev) =>
      prev.map((d) => (d.chat_id === chatId ? { ...d, ...patch } : d))
    );
  };

  if (!auth) {
    return (
      <div className="boot-screen">
        {error ? (
          <div className="error-pill">{error}</div>
        ) : (
          <Loader2 size={24} className="spin accent-icon" />
        )}
      </div>
    );
  }

  if (auth.state !== 'authorized') {
    return <AuthView status={auth} onStatusChange={setAuth} />;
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

          <div className="top-bar-right">
            <span className="quiet-pill" title="Reading chats never sends a read receipt">
              <EyeOff size={13} />
              <span>No read receipts</span>
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadDialogs()}
              disabled={loadingDialogs}
            >
              <RefreshCw size={13} className={loadingDialogs ? 'spin' : ''} />
              <span>Refresh</span>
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
              Showing <strong>{filteredDialogs.length}</strong>{' '}
              {filteredDialogs.length === 1 ? 'chat' : 'chats'}
            </span>
            <span className="list-meta-muted">
              of {dialogs.length} scanned
            </span>
          </div>

          {loadingDialogs && dialogs.length === 0 ? (
            <div className="list-empty">
              <Loader2 size={20} className="spin accent-icon" />
              <p>Scanning your chats invisibly...</p>
            </div>
          ) : filteredDialogs.length === 0 ? (
            <div className="list-empty">
              <p className="list-empty-title">All clear here.</p>
              <p className="list-empty-sub">
                No chats match your current filter. Widen the time window or
                switch tabs to inspect older threads.
              </p>
            </div>
          ) : (
            <div className="chat-list">
              {filteredDialogs.map((dialog) => {
                const isSelected = dialog.chat_id === selectedChatId;
                return (
                  <button
                    key={dialog.chat_id}
                    type="button"
                    className={`chat-row ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedChatId(dialog.chat_id)}
                  >
                    <div className="chat-row-top">
                      <span className="chat-row-title" dir="auto">
                        {dialog.title}
                      </span>
                      <span className="chat-row-time">
                        {formatRelativeTime(dialog.last_message_date)}
                      </span>
                    </div>

                    <p className="chat-row-preview" dir="auto">
                      {dialog.last_sender_is_me ? 'You: ' : ''}
                      {dialog.last_message_preview || 'No text preview'}
                    </p>

                    <div className="chat-row-tags">
                      {dialog.unread_count > 0 && (
                        <span className="soft-tag is-accent">
                          {dialog.unread_count} unread
                        </span>
                      )}
                      {dialog.unread_count === 0 && dialog.waiting_on_me && (
                        <span className="soft-tag">their turn last</span>
                      )}
                      {dialog.triage_status === 'snoozed' && (
                        <span className="soft-tag">snoozed</span>
                      )}
                      {dialog.triage_status === 'done' && (
                        <span className="soft-tag">done</span>
                      )}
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
            <p className="preview-empty-title">Nothing waiting right now.</p>
            <p className="preview-empty-sub">
              Pick a chat on the left to preview it invisibly without sending a
              read receipt.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
