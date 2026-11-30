import { Archive, RotateCcw, Search, User, Users, Megaphone, Layers, X } from 'lucide-react';
import type {
  FilterSettings,
  KindFilter,
  StatusFilter,
  TimeWindowFilter,
} from '../types';
import { DEFAULT_FILTERS } from '../lib/filters';

interface FilterBarProps {
  filters: FilterSettings;
  counts: Record<StatusFilter, number>;
  onChange: (next: FilterSettings) => void;
}

const KIND_OPTIONS: Array<{ id: KindFilter; label: string }> = [
  { id: 'human', label: 'Humans' },
  { id: 'group', label: 'Groups' },
  { id: 'channel', label: 'Channels' },
  { id: 'all', label: 'All' },
];

const TIME_OPTIONS: Array<{ id: TimeWindowFilter; label: string }> = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: 'all', label: 'All time' },
];

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'waiting', label: 'Waiting on me' },
  { id: 'unread', label: 'Unread' },
  { id: 'active', label: 'All recent' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'done', label: 'Done' },
];

export function FilterBar({ filters, counts, onChange }: FilterBarProps) {
  const update = (patch: Partial<FilterSettings>) => {
    onChange({ ...filters, ...patch });
  };

  const isModified =
    filters.kind !== DEFAULT_FILTERS.kind ||
    filters.status !== DEFAULT_FILTERS.status ||
    filters.timeWindow !== DEFAULT_FILTERS.timeWindow ||
    filters.hideArchived !== DEFAULT_FILTERS.hideArchived ||
    filters.query.trim() !== '';

  const renderKindIcon = (id: KindFilter) => {
    if (id === 'human') return <User size={13} />;
    if (id === 'group') return <Users size={13} />;
    if (id === 'channel') return <Megaphone size={13} />;
    return <Layers size={13} />;
  };

  return (
    <div className="controls-stack">
      <div className="filter-row">
        <div className="search-box">
          <Search size={15} className="muted-icon" aria-hidden="true" />
          <input
            type="search"
            placeholder="Filter by person or message..."
            value={filters.query}
            onChange={(e) => update({ query: e.target.value })}
            aria-label="Filter chats"
            dir="auto"
          />
          {filters.query && (
            <button
              type="button"
              className="clear-inline-btn"
              onClick={() => update({ query: '' })}
              aria-label="Clear filter search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="pill-group" role="group" aria-label="Chat type">
          {KIND_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`pill-btn ${filters.kind === opt.id ? 'is-accent' : ''}`}
              onClick={() => update({ kind: opt.id })}
            >
              {renderKindIcon(opt.id)}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>

        <div className="pill-group" role="group" aria-label="Time window">
          {TIME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`pill-btn ${filters.timeWindow === opt.id ? 'is-active' : ''}`}
              onClick={() => update({ timeWindow: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`pill-btn ${filters.hideArchived ? 'is-active' : ''}`}
          onClick={() => update({ hideArchived: !filters.hideArchived })}
          aria-pressed={filters.hideArchived}
        >
          <Archive size={13} />
          <span>Hide archived</span>
        </button>

        {isModified && (
          <button
            type="button"
            className="btn-reset"
            onClick={() => onChange(DEFAULT_FILTERS)}
          >
            <RotateCcw size={13} />
            Reset
          </button>
        )}
      </div>

      <div className="status-tabs" role="tablist" aria-label="Inbox triage bucket">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filters.status === tab.id}
            className={`status-tab ${filters.status === tab.id ? 'is-selected' : ''}`}
            onClick={() => update({ status: tab.id })}
          >
            <span>{tab.label}</span>
            <span className="tab-count">{counts[tab.id]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
