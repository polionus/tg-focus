export interface PreparedAudio {
  url: string;
  wasTranscoded: boolean;
  isOgg: boolean;
  rawBytes?: Uint8Array;
}

const SPEED_STORAGE_KEY = 'tg_focus_voice_speed_v1';
const VALID_SPEEDS = [1, 1.5, 2] as const;
export type PlaybackSpeed = (typeof VALID_SPEEDS)[number];

let cachedOggSupport: boolean | null = null;

// Keep a bounded cache of prepared object URLs so replaying or switching chats is instant.
const MAX_CACHED_AUDIOS = 40;
const audioUrlCache = new Map<string, PreparedAudio>();

// Track active audio players so starting one pauses any other playing voice note.
const activePlayers = new Map<string, () => void>();
const speedListeners = new Set<(speed: PlaybackSpeed) => void>();

export function isOggBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x4f && // O
    bytes[1] === 0x67 && // g
    bytes[2] === 0x67 && // g
    bytes[3] === 0x53 // S
  );
}

export function isOggAudio(bytes: Uint8Array, mimeType: string): boolean {
  return isOggBytes(bytes) || /ogg|opus/i.test(mimeType);
}

export function canPlayOggOpusNatively(): boolean {
  if (cachedOggSupport !== null) return cachedOggSupport;
  if (typeof document === 'undefined') return false;
  try {
    const audio = document.createElement('audio');
    const opusSupport = audio.canPlayType('audio/ogg; codecs="opus"');
    const oggSupport = audio.canPlayType('audio/ogg');
    cachedOggSupport =
      opusSupport === 'probably' ||
      opusSupport === 'maybe' ||
      oggSupport === 'probably' ||
      oggSupport === 'maybe';
  } catch {
    cachedOggSupport = false;
  }
  return cachedOggSupport;
}

function encodePcmToWavBlob(
  channelData: Float32Array[],
  sampleRate: number
): Blob {
  const numChannels = Math.max(1, channelData.length);
  const numFrames = channelData[0]?.length ?? 0;
  const bytesPerSample = 2; // 16-bit signed PCM
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = channelData[ch][i] ?? 0;
      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
      const int16 =
        clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export async function decodeOggOpusToWavBlob(bytes: Uint8Array): Promise<Blob> {
  const { OggOpusDecoder } = await import('ogg-opus-decoder');
  const decoder = new OggOpusDecoder();
  try {
    await decoder.ready;
    const decoded = await decoder.decodeFile(bytes);
    if (!decoded.channelData.length || decoded.samplesDecoded <= 0) {
      throw new Error('Could not decode voice note audio.');
    }
    return encodePcmToWavBlob(decoded.channelData, decoded.sampleRate);
  } finally {
    try {
      decoder.free();
    } catch {
      // Ignore WASM cleanup issues
    }
  }
}

function toArrayBufferBlob(bytes: Uint8Array, mimeType: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType });
}

function cacheSet(key: string, entry: PreparedAudio): void {
  const existing = audioUrlCache.get(key);
  if (existing && existing.url !== entry.url) {
    URL.revokeObjectURL(existing.url);
  }
  audioUrlCache.delete(key);
  audioUrlCache.set(key, entry);

  while (audioUrlCache.size > MAX_CACHED_AUDIOS) {
    const oldestKey = audioUrlCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = audioUrlCache.get(oldestKey);
    if (oldest) {
      URL.revokeObjectURL(oldest.url);
    }
    audioUrlCache.delete(oldestKey);
  }
}

export function getCachedPreparedAudio(key: string): PreparedAudio | null {
  const entry = audioUrlCache.get(key);
  if (!entry) return null;
  // Refresh LRU order
  audioUrlCache.delete(key);
  audioUrlCache.set(key, entry);
  return entry;
}

export async function preparePlayableAudio(
  key: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<PreparedAudio> {
  const isOgg = isOggAudio(bytes, mimeType);

  if (isOgg && !canPlayOggOpusNatively()) {
    const wavBlob = await decodeOggOpusToWavBlob(bytes);
    const entry: PreparedAudio = {
      url: URL.createObjectURL(wavBlob),
      wasTranscoded: true,
      isOgg: true,
    };
    cacheSet(key, entry);
    return entry;
  }

  const effectiveMime = isOgg ? 'audio/ogg' : mimeType || 'audio/mpeg';
  const blob = toArrayBufferBlob(bytes, effectiveMime);
  const entry: PreparedAudio = {
    url: URL.createObjectURL(blob),
    wasTranscoded: false,
    isOgg,
    // Keep raw bytes only for non-transcoded Ogg so we can transparently fall back
    // to WASM decoding if the browser unexpectedly fails native playback.
    rawBytes: isOgg ? bytes : undefined,
  };
  cacheSet(key, entry);
  return entry;
}

export async function fallbackTranscodeOggAudio(
  key: string,
  bytes: Uint8Array
): Promise<PreparedAudio> {
  // Remember that native Ogg failed on this browser so future voice notes decode directly.
  cachedOggSupport = false;
  const wavBlob = await decodeOggOpusToWavBlob(bytes);
  const entry: PreparedAudio = {
    url: URL.createObjectURL(wavBlob),
    wasTranscoded: true,
    isOgg: true,
  };
  cacheSet(key, entry);
  return entry;
}

export function clearAudioCache(): void {
  for (const entry of audioUrlCache.values()) {
    URL.revokeObjectURL(entry.url);
  }
  audioUrlCache.clear();
  for (const pause of activePlayers.values()) {
    try {
      pause();
    } catch {
      // Ignore pause cleanup errors
    }
  }
  activePlayers.clear();
}

export function registerAudioPlayer(id: string, pauseFn: () => void): () => void {
  activePlayers.set(id, pauseFn);
  return () => {
    if (activePlayers.get(id) === pauseFn) {
      activePlayers.delete(id);
    }
  };
}

export function notifyAudioPlaying(activeId: string): void {
  for (const [id, pauseFn] of activePlayers.entries()) {
    if (id !== activeId) {
      try {
        pauseFn();
      } catch {
        // Ignore pause errors
      }
    }
  }
}

export function getSavedPlaybackSpeed(): PlaybackSpeed {
  try {
    const raw = Number(localStorage.getItem(SPEED_STORAGE_KEY));
    if (raw === 1 || raw === 1.5 || raw === 2) return raw;
  } catch {
    // Ignore storage errors
  }
  return 1;
}

export function cyclePlaybackSpeed(current: PlaybackSpeed): PlaybackSpeed {
  const idx = VALID_SPEEDS.indexOf(current);
  const next = VALID_SPEEDS[(idx + 1) % VALID_SPEEDS.length];
  try {
    localStorage.setItem(SPEED_STORAGE_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
  for (const listener of speedListeners) {
    listener(next);
  }
  return next;
}

export function subscribePlaybackSpeed(
  listener: (speed: PlaybackSpeed) => void
): () => void {
  speedListeners.add(listener);
  return () => {
    speedListeners.delete(listener);
  };
}
