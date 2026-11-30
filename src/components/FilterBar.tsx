import {
  Archive,
  Layers,
  Megaphone,
  RotateCcw,
  User,
  Users,
} from 'lucide-react';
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
  { id: 'all', label: 'All' },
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
    <div className="controls-bar">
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

      <div className="filter-segments">
        <div className="segmented" role="group" aria-label="Chat type">
          {KIND_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`seg-btn ${filters.kind === opt.id ? 'is-active' : ''}`}
              onClick={() => update({ kind: opt.id })}
            >
              {renderKindIcon(opt.id)}
              <span>{opt.label}</span>
            </button>
          ))}
        </div>

        <div className="segmented" role="group" aria-label="Time window">
          {TIME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`seg-btn ${filters.timeWindow === opt.id ? 'is-active' : ''}`}
              onClick={() => update({ timeWindow: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`toggle-chip ${filters.hideArchived ? 'is-active' : ''}`}
          onClick={() => update({ hideArchived: !filters.hideArchived })}
          aria-pressed={filters.hideArchived}
          title="Hide archived Telegram chats"
        >
          <Archive size={13} />
          <span>No archived</span>
        </button>

        {isModified && (
          <button
            type="button"
            className="btn-reset"
            onClick={() => onChange(DEFAULT_FILTERS)}
            title="Reset filters"
          >
            <RotateCcw size={13} />
            <span>Reset</span>
          </button>
        )}
      </div>
    </div>
  );
}
