import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Loader2, Music, Pause, Play, RotateCcw } from 'lucide-react';
import type { AudioMediaInfo } from '../types';
import { telegramService } from '../lib/telegramClient';
import {
  cyclePlaybackSpeed,
  fallbackTranscodeOggAudio,
  getCachedPreparedAudio,
  getSavedPlaybackSpeed,
  notifyAudioPlaying,
  preparePlayableAudio,
  registerAudioPlayer,
  subscribePlaybackSpeed,
  type PlaybackSpeed,
  type PreparedAudio,
} from '../lib/audioPlayback';

interface VoiceNotePlayerProps {
  chatId: string;
  messageId: number;
  audio: AudioMediaInfo;
}

const WAVEFORM_BARS = 36;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function resampleWaveform(
  raw: number[] | null,
  seed: number,
  targetBars = WAVEFORM_BARS
): number[] {
  if (raw && raw.length > 0) {
    const out: number[] = [];
    for (let i = 0; i < targetBars; i += 1) {
      const start = Math.floor((i * raw.length) / targetBars);
      const end = Math.max(
        start + 1,
        Math.floor(((i + 1) * raw.length) / targetBars)
      );
      let peak = 0;
      for (let j = start; j < end && j < raw.length; j += 1) {
        if (raw[j] > peak) peak = raw[j];
      }
      out.push(Math.max(0.14, Math.min(1, peak)));
    }
    return out;
  }

  // Gentle deterministic fallback pattern if a voice note lacks waveform metadata.
  const out: number[] = [];
  let x = (seed ^ 0x5f3759df) >>> 0;
  for (let i = 0; i < targetBars; i += 1) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const envelope = Math.sin(((i + 0.5) / targetBars) * Math.PI);
    const jitter = (x & 0xff) / 255;
    out.push(0.18 + envelope * (0.28 + jitter * 0.5));
  }
  return out;
}

export function VoiceNotePlayer({
  chatId,
  messageId,
  audio,
}: VoiceNotePlayerProps) {
  const cacheKey = `${chatId}:${messageId}`;
  const [prepared, setPrepared] = useState<PreparedAudio | null>(() =>
    getCachedPreparedAudio(cacheKey)
  );
  const [loading, setLoading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(audio.duration || 0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(() =>
    getSavedPlaybackSpeed()
  );
  const [error, setError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const preparedRef = useRef<PreparedAudio | null>(prepared);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const fallbackPromiseRef = useRef<Promise<boolean> | null>(null);
  const mountedRef = useRef(true);

  preparedRef.current = prepared;

  const setAudioSourceIfNeeded = useCallback((el: HTMLAudioElement, url: string) => {
    if (el.dataset.loadedSrc !== url) {
      el.dataset.loadedSrc = url;
      el.src = url;
      el.load();
    }
  }, []);

  // Hydrate cached audio element source once if already cached on mount.
  useEffect(() => {
    const el = audioRef.current;
    if (el && prepared?.url) {
      setAudioSourceIfNeeded(el, prepared.url);
    }
  }, [prepared?.url, setAudioSourceIfNeeded]);

  const bars = useMemo(
    () =>
      audio.is_voice ? resampleWaveform(audio.waveform, messageId) : null,
    [audio.is_voice, audio.waveform, messageId]
  );

  // Sync playback speed across all players.
  useEffect(() => {
    const unsubscribe = subscribePlaybackSpeed(setSpeed);
    return unsubscribe;
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.playbackRate = speed;
    }
  }, [speed, prepared?.url]);

  // Register pause hook for single-active-audio coordination & pause on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const unregister = registerAudioPlayer(cacheKey, () => {
      const el = audioRef.current;
      if (el && !el.paused) {
        el.pause();
      }
    });
    return () => {
      mountedRef.current = false;
      unregister();
      const el = audioRef.current;
      if (el) {
        el.pause();
      }
    };
  }, [cacheKey]);

  const waitForMetadata = (el: HTMLAudioElement): Promise<void> =>
    new Promise((resolve, reject) => {
      if (el.readyState >= 1) {
        resolve();
        return;
      }
      const cleanup = () => {
        el.removeEventListener('loadedmetadata', onLoaded);
        el.removeEventListener('canplay', onLoaded);
        el.removeEventListener('error', onErr);
      };
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('MEDIA_LOAD_ERROR'));
      };
      el.addEventListener('loadedmetadata', onLoaded);
      el.addEventListener('canplay', onLoaded);
      el.addEventListener('error', onErr);
    });

  const attemptFallbackTranscode = useCallback(
    (
      currentPrepared: PreparedAudio,
      el: HTMLAudioElement,
      seekRatio?: number
    ): Promise<boolean> => {
      if (fallbackPromiseRef.current) {
        return fallbackPromiseRef.current;
      }
      if (
        !currentPrepared.isOgg ||
        currentPrepared.wasTranscoded ||
        !currentPrepared.rawBytes
      ) {
        return Promise.resolve(false);
      }

      const task = (async () => {
        setLoading(true);
        try {
          const transcoded = await fallbackTranscodeOggAudio(
            cacheKey,
            currentPrepared.rawBytes!
          );
          if (!mountedRef.current) return false;
          setPrepared(transcoded);
          preparedRef.current = transcoded;

          setAudioSourceIfNeeded(el, transcoded.url);
          await waitForMetadata(el);
          el.playbackRate = speed;
          if (
            typeof seekRatio === 'number' &&
            Number.isFinite(el.duration) &&
            el.duration > 0
          ) {
            el.currentTime = seekRatio * el.duration;
          }
          notifyAudioPlaying(cacheKey);
          await el.play();
          return true;
        } catch {
          return false;
        } finally {
          if (mountedRef.current) setLoading(false);
        }
      })();

      fallbackPromiseRef.current = task;
      return task;
    },
    [cacheKey, setAudioSourceIfNeeded, speed]
  );

  const ensureLoadedAndPlay = useCallback(
    async (seekRatio?: number) => {
      const el = audioRef.current;
      if (!el || loading) return;

      setError(null);
      let entry = preparedRef.current ?? getCachedPreparedAudio(cacheKey);

      if (!entry) {
        setLoading(true);
        setDownloadProgress(0);
        try {
          const { bytes, mimeType } = await telegramService.downloadMessageAudio(
            chatId,
            messageId,
            (ratio) => {
              if (mountedRef.current) setDownloadProgress(ratio);
            }
          );
          if (!mountedRef.current) return;
          entry = await preparePlayableAudio(cacheKey, bytes, mimeType);
          if (!mountedRef.current) return;
          setPrepared(entry);
          preparedRef.current = entry;
          fallbackPromiseRef.current = null;
        } catch (err) {
          if (mountedRef.current) {
            setError(
              err instanceof Error ? err.message : 'Failed to load voice note.'
            );
          }
          return;
        } finally {
          if (mountedRef.current) {
            setLoading(false);
            setDownloadProgress(null);
          }
        }
      } else if (!prepared) {
        setPrepared(entry);
        preparedRef.current = entry;
      }

      setAudioSourceIfNeeded(el, entry.url);

      try {
        if (typeof seekRatio === 'number') {
          await waitForMetadata(el);
          if (Number.isFinite(el.duration) && el.duration > 0) {
            el.currentTime = seekRatio * el.duration;
            setCurrentTime(el.currentTime);
          }
        } else if (
          Number.isFinite(el.duration) &&
          el.duration > 0 &&
          el.currentTime >= el.duration - 0.1
        ) {
          el.currentTime = 0;
          setCurrentTime(0);
        }

        el.playbackRate = speed;
        notifyAudioPlaying(cacheKey);
        await el.play();
      } catch (err) {
        const isNotAllowed =
          err instanceof DOMException && err.name === 'NotAllowedError';
        if (isNotAllowed) {
          // Browser autoplay gate after async fetch: ready now, one click starts playback.
          setError('Click play once more to start audio.');
          return;
        }

        const recovered = await attemptFallbackTranscode(entry, el, seekRatio);
        if (!recovered && mountedRef.current) {
          setError('Unable to play this audio format in this browser.');
        }
      }
    },
    [
      attemptFallbackTranscode,
      cacheKey,
      chatId,
      loading,
      messageId,
      prepared,
      setAudioSourceIfNeeded,
      speed,
    ]
  );

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (loading) return;
    if (playing && el) {
      el.pause();
      return;
    }
    void ensureLoadedAndPlay();
  };

  const computeRatioFromClientX = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const applySeekRatio = (ratio: number) => {
    const el = audioRef.current;
    const effectiveDuration =
      el && Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : duration;

    if (el && preparedRef.current && effectiveDuration > 0) {
      const target = ratio * effectiveDuration;
      el.currentTime = target;
      setCurrentTime(target);
    }
  };

  const handleTrackPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const ratio = computeRatioFromClientX(e.clientX);
    if (!preparedRef.current) {
      void ensureLoadedAndPlay(ratio);
      return;
    }
    scrubbingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    applySeekRatio(ratio);
  };

  const handleTrackPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    const ratio = computeRatioFromClientX(e.clientX);
    applySeekRatio(ratio);
  };

  const handleTrackPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleTrackKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || !preparedRef.current || !duration) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 5 : -5;
      const next = Math.max(0, Math.min(duration, el.currentTime + delta));
      el.currentTime = next;
      setCurrentTime(next);
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      handleTogglePlay();
    }
  };

  const handleCycleSpeed = () => {
    const next = cyclePlaybackSpeed(speed);
    setSpeed(next);
  };

  const progress =
    duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const displayTime =
    playing || currentTime > 0
      ? `${formatAudioTime(currentTime)} / ${formatAudioTime(duration)}`
      : duration > 0
        ? formatAudioTime(duration)
        : audio.is_voice
          ? 'Voice note'
          : 'Audio';

  const audioTitle =
    !audio.is_voice && (audio.title || audio.performer)
      ? [audio.performer, audio.title].filter(Boolean).join(' — ')
      : null;

  return (
    <div
      className={`voice-player ${audio.is_voice ? 'is-voice' : 'is-audio'}`}
      dir="ltr"
    >
      <audio
        ref={audioRef}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
          e.currentTarget.playbackRate = speed;
        }}
        onTimeUpdate={(e) => {
          if (!scrubbingRef.current) {
            setCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onError={() => {
          const entry = preparedRef.current;
          const el = audioRef.current;
          if (
            entry &&
            el &&
            entry.isOgg &&
            !entry.wasTranscoded &&
            entry.rawBytes &&
            !fallbackPromiseRef.current
          ) {
            void attemptFallbackTranscode(entry, el);
          }
        }}
      />

      {audioTitle && (
        <div className="voice-audio-title" dir="auto">
          <Music size={12} className="muted-icon" />
          <span>{audioTitle}</span>
        </div>
      )}

      <div className="voice-player-row">
        <button
          type="button"
          className={`voice-play-btn ${playing ? 'is-playing' : ''}`}
          onClick={handleTogglePlay}
          disabled={loading}
          aria-label={
            loading
              ? 'Loading audio'
              : playing
                ? 'Pause voice note'
                : 'Play voice note'
          }
          title={
            loading
              ? 'Downloading silently from Telegram...'
              : 'Play stealthily (never sends read or listened receipt)'
          }
        >
          {loading ? (
            <Loader2 size={15} className="spin" />
          ) : playing ? (
            <Pause size={14} fill="currentColor" />
          ) : (
            <Play size={14} fill="currentColor" className="voice-play-icon" />
          )}
        </button>

        <div className="voice-track-col">
          <div
            ref={trackRef}
            className={bars ? 'voice-waveform' : 'voice-progress-rail'}
            role="slider"
            tabIndex={0}
            aria-label="Audio playback position"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={handleTrackPointerUp}
            onPointerCancel={handleTrackPointerUp}
            onKeyDown={handleTrackKeyDown}
          >
            {bars ? (
              bars.map((amp, i) => {
                const barCenter = (i + 0.5) / bars.length;
                const isPlayed = progress > 0 && barCenter <= progress;
                return (
                  <span
                    key={i}
                    className={`voice-bar ${isPlayed ? 'is-played' : ''}`}
                    style={{ height: `${Math.round(amp * 100)}%` }}
                  />
                );
              })
            ) : (
              <div className="voice-rail-track">
                <div
                  className="voice-rail-fill"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            )}
          </div>

          <div className="voice-meta-row">
            <span className="voice-duration">
              {loading && downloadProgress !== null && downloadProgress > 0
                ? `Loading ${Math.round(downloadProgress * 100)}%`
                : loading
                  ? 'Loading...'
                  : displayTime}
            </span>

            <button
              type="button"
              className={`voice-speed-btn ${speed !== 1 ? 'is-boosted' : ''}`}
              onClick={handleCycleSpeed}
              title="Change playback speed"
              aria-label={`Playback speed ${speed}x`}
            >
              {speed}×
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="voice-error-row">
          <span>{error}</span>
          <button
            type="button"
            className="voice-retry-btn"
            onClick={() => void ensureLoadedAndPlay()}
          >
            <RotateCcw size={11} />
            <span>Retry</span>
          </button>
        </div>
      )}
    </div>
  );
}
