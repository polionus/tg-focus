import QRCode from 'qrcode';
import { Api, TelegramClient } from 'telegram';
import { Logger, LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions';
import type {
  AudioMediaInfo,
  AuthStatus,
  AuthUser,
  DialogItem,
  DialogKind,
  MessageItem,
} from '../types';
import { clearAudioCache } from './audioPlayback';
import { computeSrpPasswordCheck } from './srp';
import { clearChatTriageLocally, getEffectiveTriage } from './triageStore';

const CREDS_KEY = 'tg_focus_creds_v1';
const SESSION_KEY = 'tg_focus_session_v1';

interface StoredCreds {
  apiId: number;
  apiHash: string;
}

function loadCreds(): StoredCreds | null {
  try {
    const raw = localStorage.getItem(CREDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCreds>;
    if (
      typeof parsed.apiId === 'number' &&
      parsed.apiId > 0 &&
      typeof parsed.apiHash === 'string' &&
      parsed.apiHash.length >= 8
    ) {
      return { apiId: parsed.apiId, apiHash: parsed.apiHash };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveCreds(creds: StoredCreds): void {
  localStorage.setItem(CREDS_KEY, JSON.stringify(creds));
}

function loadSessionString(): string {
  try {
    return localStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveSessionString(value: string): void {
  if (value) {
    localStorage.setItem(SESSION_KEY, value);
  } else {
    localStorage.removeItem(SESSION_KEY);
  }
}

function toBase64Url(token: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < token.length; i += 1) {
    binary += String.fromCharCode(token[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function formatDurationSec(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function decodeTelegramWaveform(raw: Uint8Array | undefined): number[] | null {
  if (!raw || raw.length === 0) return null;
  const sampleCount = Math.floor((raw.length * 8) / 5);
  if (sampleCount <= 0) return null;

  const samples: number[] = [];
  for (let i = 0; i < sampleCount; i += 1) {
    const bitPos = i * 5;
    const byteIndex = Math.floor(bitPos / 8);
    const bitOffset = bitPos % 8;
    let val = (raw[byteIndex] >> bitOffset) & 0x1f;
    if (bitOffset > 3 && byteIndex + 1 < raw.length) {
      val |= (raw[byteIndex + 1] << (8 - bitOffset)) & 0x1f;
    }
    samples.push(Math.min(1, val / 31));
  }
  return samples;
}

function toSafeNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'bigint') return Number(value);
  if (value && typeof value === 'object' && 'toString' in value) {
    const parsed = Number(String(value));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function extractAudioInfo(msg: Api.Message | undefined): AudioMediaInfo | null {
  const media = msg?.media;
  if (
    !(media instanceof Api.MessageMediaDocument) ||
    !(media.document instanceof Api.Document)
  ) {
    return null;
  }
  const doc = media.document;
  let filename: string | null = null;
  let audioAttr: Api.DocumentAttributeAudio | null = null;

  for (const attr of doc.attributes ?? []) {
    if (attr instanceof Api.DocumentAttributeAudio) {
      audioAttr = attr;
    } else if (attr instanceof Api.DocumentAttributeFilename) {
      filename = attr.fileName;
    }
  }

  if (audioAttr) {
    return {
      is_voice: Boolean(audioAttr.voice),
      duration: audioAttr.duration ?? 0,
      mime_type: doc.mimeType || (audioAttr.voice ? 'audio/ogg' : 'audio/mpeg'),
      title: audioAttr.title || filename || null,
      performer: audioAttr.performer || null,
      size: toSafeNumber(doc.size),
      waveform: decodeTelegramWaveform(audioAttr.waveform),
    };
  }

  if (doc.mimeType && doc.mimeType.toLowerCase().startsWith('audio/')) {
    return {
      is_voice: false,
      duration: 0,
      mime_type: doc.mimeType,
      title: filename || null,
      performer: null,
      size: toSafeNumber(doc.size),
      waveform: null,
    };
  }

  return null;
}

function describeMedia(msg: Api.Message | undefined): string | null {
  const media = msg?.media;
  if (!media || media instanceof Api.MessageMediaWebPage) return null;
  if (media instanceof Api.MessageMediaPhoto) return 'Photo';
  if (media instanceof Api.MessageMediaContact) {
    const name = [media.firstName, media.lastName].filter(Boolean).join(' ').trim();
    return name ? `Contact: ${name}` : 'Contact';
  }
  if (media instanceof Api.MessageMediaPoll) {
    const q =
      typeof media.poll?.question === 'string'
        ? media.poll.question
        : media.poll?.question?.text;
    return q ? `Poll: ${q}` : 'Poll';
  }
  if (media instanceof Api.MessageMediaGeo || media instanceof Api.MessageMediaGeoLive) {
    return 'Location';
  }
  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    let filename: string | null = null;
    for (const attr of media.document.attributes ?? []) {
      if (attr instanceof Api.DocumentAttributeSticker) {
        return attr.alt ? `Sticker ${attr.alt}` : 'Sticker';
      }
      if (attr instanceof Api.DocumentAttributeAudio) {
        const dur = formatDurationSec(attr.duration);
        if (attr.voice) return dur ? `Voice note (${dur})` : 'Voice note';
        return attr.title ? `Audio: ${attr.title}` : dur ? `Audio (${dur})` : 'Audio';
      }
      if (attr instanceof Api.DocumentAttributeVideo) {
        const dur = formatDurationSec(attr.duration);
        if (attr.roundMessage) return dur ? `Video note (${dur})` : 'Video note';
        return dur ? `Video (${dur})` : 'Video';
      }
      if (attr instanceof Api.DocumentAttributeFilename) {
        filename = attr.fileName;
      }
    }
    return filename ? `File: ${filename}` : 'Attachment';
  }
  return 'Media';
}

function getEntityDisplayName(entity: unknown): string {
  if (!entity || typeof entity !== 'object') return 'Unknown';
  if (entity instanceof Api.User) {
    const full = [entity.firstName, entity.lastName].filter(Boolean).join(' ').trim();
    return full || entity.username || 'User';
  }
  if ('title' in entity && typeof (entity as { title?: unknown }).title === 'string') {
    return (entity as { title: string }).title || 'Chat';
  }
  return 'Unknown';
}

function isDialogMuted(dialog: Api.Dialog | undefined): boolean {
  const settings = dialog?.notifySettings;
  if (!settings) return false;
  if (settings.silent) return true;
  if (typeof settings.muteUntil === 'number') {
    return settings.muteUntil * 1000 > Date.now();
  }
  return false;
}

function getErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  if ('errorMessage' in err && typeof (err as { errorMessage?: unknown }).errorMessage === 'string') {
    return (err as { errorMessage: string }).errorMessage;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

class BrowserTelegramService {
  private client: TelegramClient | null = null;
  private me: AuthUser | null = null;
  private inputEntities = new Map<string, Api.TypeInputPeer>();
  private messageCache = new Map<string, Api.Message>();
  private inFlightAudioDownloads = new Map<
    string,
    Promise<{ bytes: Uint8Array; mimeType: string }>
  >();
  private listeners = new Set<(status: AuthStatus) => void>();

  private status: AuthStatus = {
    state: 'booting',
    has_credentials: false,
    me: null,
    qr_data_url: null,
    error: null,
  };

  private initPromise: Promise<AuthStatus> | null = null;
  private authRunId = 0;
  private wakeQrWaiter: (() => void) | null = null;
  private qrEventHandler: ((update: Api.TypeUpdate) => void) | null = null;

  subscribe(listener: (status: AuthStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<AuthStatus>): AuthStatus {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) {
      listener(this.status);
    }
    return this.status;
  }

  getStatus(): AuthStatus {
    return this.status;
  }

  init(): Promise<AuthStatus> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._doInit();
    return this.initPromise;
  }

  private async _doInit(): Promise<AuthStatus> {
    const creds = loadCreds();
    if (!creds) {
      return this.emit({
        state: 'needs_credentials',
        has_credentials: false,
        me: null,
        qr_data_url: null,
        error: null,
      });
    }

    const sessionStr = loadSessionString();
    if (!sessionStr) {
      return this.emit({
        state: 'needs_login',
        has_credentials: true,
        me: null,
        qr_data_url: null,
        error: null,
      });
    }

    try {
      const client = await this.ensureConnectedClient(creds, sessionStr);
      const authorized = await client.checkAuthorization();
      if (authorized) {
        const me = (await client.getMe()) as Api.User;
        this.me = {
          id: me.id.toString(),
          name: getEntityDisplayName(me),
          username: me.username ?? null,
        };
        return this.emit({
          state: 'authorized',
          has_credentials: true,
          me: this.me,
          qr_data_url: null,
          error: null,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not restore Telegram session.';
      saveSessionString('');
      return this.emit({
        state: 'needs_login',
        has_credentials: true,
        me: null,
        qr_data_url: null,
        error: message,
      });
    }

    saveSessionString('');
    return this.emit({
      state: 'needs_login',
      has_credentials: true,
      me: null,
      qr_data_url: null,
      error: null,
    });
  }

  private cancelActiveQr(): void {
    this.authRunId += 1;
    if (this.wakeQrWaiter) {
      const wake = this.wakeQrWaiter;
      this.wakeQrWaiter = null;
      wake();
    }
    if (this.client && this.qrEventHandler) {
      try {
        this.client.removeEventHandler(this.qrEventHandler, undefined as never);
      } catch {
        // Ignore handler cleanup issues
      }
      this.qrEventHandler = null;
    }
  }

  private async ensureConnectedClient(
    creds: StoredCreds,
    sessionStr: string
  ): Promise<TelegramClient> {
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.client = null;
    }

    const client = new TelegramClient(
      new StringSession(sessionStr),
      creds.apiId,
      creds.apiHash,
      {
        connectionRetries: 5,
        useWSS: true,
        baseLogger: new Logger(LogLevel.NONE),
      }
    );
    await client.connect();
    this.client = client;
    return client;
  }

  private async finishAuthorization(
    client: TelegramClient,
    userHint?: Api.TypeUser
  ): Promise<void> {
    this.cancelActiveQr();

    const savedSession = String(client.session.save() ?? '');
    if (savedSession) {
      saveSessionString(savedSession);
    }

    let meUser: Api.User | null =
      userHint instanceof Api.User ? userHint : null;
    if (!meUser) {
      const fetched = await client.getMe();
      if (fetched instanceof Api.User) {
        meUser = fetched;
      }
    }

    this.me = {
      id: meUser ? meUser.id.toString() : 'me',
      name: meUser ? getEntityDisplayName(meUser) : 'Telegram User',
      username: meUser?.username ?? null,
    };

    this.emit({
      state: 'authorized',
      has_credentials: true,
      me: this.me,
      qr_data_url: null,
      error: null,
    });
  }

  private async handleExportResult(
    client: TelegramClient,
    result: Api.auth.TypeLoginToken,
    runId: number
  ): Promise<'continue' | 'done'> {
    if (this.authRunId !== runId) return 'done';

    if (
      result instanceof Api.auth.LoginTokenSuccess &&
      result.authorization instanceof Api.auth.Authorization
    ) {
      await this.finishAuthorization(client, result.authorization.user);
      return 'done';
    }

    if (result instanceof Api.auth.LoginTokenMigrateTo) {
      await client._switchDC(result.dcId);
      const migrated = await client.invoke(
        new Api.auth.ImportLoginToken({ token: result.token })
      );
      if (
        migrated instanceof Api.auth.LoginTokenSuccess &&
        migrated.authorization instanceof Api.auth.Authorization
      ) {
        await this.finishAuthorization(client, migrated.authorization.user);
        return 'done';
      }
      throw new Error('Unexpected response while migrating Telegram login DC.');
    }

    if (result instanceof Api.auth.LoginToken) {
      const tokenB64 = toBase64Url(result.token);
      const url = `tg://login?token=${tokenB64}`;
      const dataUrl = await QRCode.toDataURL(url, {
        width: 240,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' },
      });
      if (this.authRunId !== runId || this.status.state !== 'qr_waiting') {
        return 'done';
      }
      this.emit({
        state: 'qr_waiting',
        qr_data_url: dataUrl,
        error: null,
      });
      return 'continue';
    }

    return 'continue';
  }

  private waitForScanOrExpiry(ms: number, runId: number): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.authRunId !== runId) {
        resolve();
        return;
      }
      const timer = window.setTimeout(() => {
        if (this.wakeQrWaiter === finish) {
          this.wakeQrWaiter = null;
        }
        resolve();
      }, ms);

      const finish = () => {
        window.clearTimeout(timer);
        if (this.wakeQrWaiter === finish) {
          this.wakeQrWaiter = null;
        }
        resolve();
      };
      this.wakeQrWaiter = finish;
    });
  }

  async saveCredentialsAndStartQr(
    apiId: number,
    apiHash: string
  ): Promise<void> {
    saveCreds({ apiId, apiHash: apiHash.trim() });
    this.emit({ has_credentials: true, error: null });
    await this.startQrLogin();
  }

  async startQrLogin(): Promise<void> {
    const creds = loadCreds();
    if (!creds) {
      this.emit({ state: 'needs_credentials', has_credentials: false });
      return;
    }

    this.cancelActiveQr();
    const runId = this.authRunId;

    this.emit({
      state: 'qr_waiting',
      has_credentials: true,
      qr_data_url: null,
      error: null,
    });

    try {
      const client = await this.ensureConnectedClient(creds, '');
      if (this.authRunId !== runId) return;

      const onUpdate = (update: Api.TypeUpdate) => {
        if (this.authRunId !== runId) return;
        if (update instanceof Api.UpdateLoginToken) {
          this.wakeQrWaiter?.();
        }
      };
      this.qrEventHandler = onUpdate;
      client.addEventHandler(onUpdate);

      for (let attempt = 0; attempt < 15; attempt += 1) {
        if (this.authRunId !== runId || this.status.state !== 'qr_waiting') {
          return;
        }

        try {
          const result = await client.invoke(
            new Api.auth.ExportLoginToken({
              apiId: creds.apiId,
              apiHash: creds.apiHash,
              exceptIds: [],
            })
          );

          const outcome = await this.handleExportResult(client, result, runId);
          if (outcome === 'done') return;

          const expiresMs =
            result instanceof Api.auth.LoginToken && result.expires
              ? Math.max(5000, Math.min(28000, result.expires * 1000 - Date.now() - 1000))
              : 25000;

          await this.waitForScanOrExpiry(expiresMs, runId);
        } catch (err) {
          const code = getErrorCode(err);
          if (/SESSION_PASSWORD_NEEDED/i.test(code)) {
            this.cancelActiveQr();
            this.emit({
              state: 'needs_2fa',
              qr_data_url: null,
              error: null,
            });
            return;
          }
          throw err;
        }
      }

      if (this.authRunId === runId && this.status.state === 'qr_waiting') {
        this.cancelActiveQr();
        this.emit({
          state: 'needs_login',
          qr_data_url: null,
          error: 'QR code expired. Click Generate QR code to try again.',
        });
      }
    } catch (err) {
      if (this.authRunId !== runId) return;
      const code = getErrorCode(err);
      if (/SESSION_PASSWORD_NEEDED/i.test(code)) {
        this.cancelActiveQr();
        this.emit({
          state: 'needs_2fa',
          qr_data_url: null,
          error: null,
        });
        return;
      }
      this.cancelActiveQr();
      this.emit({
        state: 'needs_login',
        qr_data_url: null,
        error: code || 'QR login failed.',
      });
    }
  }

  async submitTwoFactorPassword(password: string): Promise<void> {
    const client = this.client;
    if (!client) {
      this.emit({
        state: 'needs_login',
        qr_data_url: null,
        error: 'Connection was reset. Please scan a fresh QR code.',
      });
      return;
    }

    // Ensure no QR timer is still active
    this.cancelActiveQr();
    this.emit({ error: null });

    try {
      const passwordInfo = await client.invoke(new Api.account.GetPassword());
      const srpCheck = await computeSrpPasswordCheck(passwordInfo, password);
      const authResult = await client.invoke(
        new Api.auth.CheckPassword({ password: srpCheck })
      );

      const user =
        authResult instanceof Api.auth.Authorization
          ? authResult.user
          : undefined;
      await this.finishAuthorization(client, user);
    } catch (err) {
      const code = getErrorCode(err);
      if (/PASSWORD_HASH_INVALID/i.test(code)) {
        this.emit({
          state: 'needs_2fa',
          error: 'Incorrect 2FA cloud password. Please try again.',
        });
        return;
      }
      // Stay on the 2FA screen and show the exact error instead of jumping back to QR
      this.emit({
        state: 'needs_2fa',
        error: code || 'Could not verify 2FA password. Please try again.',
      });
    }
  }

  async changeCredentials(): Promise<void> {
    await this.logout(true);
  }

  async logout(clearCredentials = false): Promise<void> {
    this.cancelActiveQr();
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.client = null;
    }
    this.inputEntities.clear();
    this.messageCache.clear();
    this.inFlightAudioDownloads.clear();
    clearAudioCache();
    this.me = null;
    saveSessionString('');
    if (clearCredentials) {
      localStorage.removeItem(CREDS_KEY);
    }

    const hasCreds = Boolean(loadCreds());
    this.emit({
      state: hasCreds ? 'needs_login' : 'needs_credentials',
      has_credentials: hasCreds,
      me: null,
      qr_data_url: null,
      error: null,
    });
  }

  private requireClient(): TelegramClient {
    if (!this.client) {
      throw new Error('Not connected to Telegram.');
    }
    return this.client;
  }

  async listDialogs(limit = 200): Promise<DialogItem[]> {
    const client = this.requireClient();
    const dialogs = await client.getDialogs({ limit });

    const results: DialogItem[] = [];
    for (const dialog of dialogs) {
      const entity = dialog.entity;
      const chatId = dialog.id?.toString();
      if (!chatId) continue;

      if (dialog.inputEntity) {
        this.inputEntities.set(chatId, dialog.inputEntity);
      }

      let kind: DialogKind = 'other';
      let username: string | null = null;
      let title = dialog.title || dialog.name || chatId;

      if (entity instanceof Api.User) {
        if (entity.self) {
          kind = 'saved';
        } else if (chatId === '777000') {
          kind = 'system';
        } else if (entity.bot) {
          kind = 'bot';
        } else if (entity.deleted) {
          kind = 'deleted';
        } else {
          kind = 'human';
        }
        username = entity.username ?? null;
        title = getEntityDisplayName(entity);
      } else if (entity instanceof Api.Chat || entity instanceof Api.ChatForbidden) {
        kind = 'group';
        title = entity.title || 'Group';
      } else if (entity instanceof Api.Channel || entity instanceof Api.ChannelForbidden) {
        const isMegagroup =
          entity instanceof Api.Channel ? Boolean(entity.megagroup) : false;
        kind = isMegagroup ? 'group' : 'channel';
        username = entity instanceof Api.Channel ? entity.username ?? null : null;
        title = entity.title || 'Channel';
      }

      const msg = dialog.message;
      const lastMessageId = msg?.id ?? null;
      const lastMessageDate = msg?.date
        ? new Date(msg.date * 1000).toISOString()
        : null;
      const lastSenderIsMe = Boolean(msg?.out);
      const mediaLabel = describeMedia(msg);
      const rawText = (msg?.message ?? '').trim();

      let preview = '';
      if (rawText && mediaLabel) {
        preview = `[${mediaLabel}] ${rawText}`;
      } else if (rawText) {
        preview = rawText;
      } else if (mediaLabel) {
        preview = `[${mediaLabel}]`;
      }

      const unreadCount = dialog.unreadCount ?? 0;
      const waitingOnMe = unreadCount > 0 || (Boolean(msg) && !lastSenderIsMe);
      const triage = getEffectiveTriage(chatId, lastMessageId);

      results.push({
        chat_id: chatId,
        title,
        username,
        kind,
        unread_count: unreadCount,
        waiting_on_me: waitingOnMe,
        last_sender_is_me: lastSenderIsMe,
        last_message_id: lastMessageId,
        last_message_date: lastMessageDate,
        last_message_preview: preview.slice(0, 220),
        archived: Boolean(dialog.archived),
        muted: isDialogMuted(dialog.dialog),
        pinned: Boolean(dialog.pinned),
        triage_status: triage?.status ?? null,
        snoozed_until: triage?.snoozed_until ?? null,
      });
    }

    return results;
  }

  /** Strictly read-only fetch. NEVER calls markAsRead (zero read receipts). */
  async getMessagesInvisible(chatId: string, limit = 30): Promise<MessageItem[]> {
    const client = this.requireClient();
    const peer = this.inputEntities.get(chatId) ?? chatId;
    const fetched = await client.getMessages(peer, { limit });

    const byId = new Map<number, Api.Message>();
    for (const msg of fetched) {
      if (msg) {
        byId.set(msg.id, msg);
        this.rememberMessage(chatId, msg);
      }
    }

    const chronological = [...fetched].reverse();
    const items: MessageItem[] = [];

    for (const msg of chronological) {
      if (!msg) continue;
      let senderName = '';
      try {
        const sender = await msg.getSender();
        senderName = getEntityDisplayName(sender);
      } catch {
        senderName = '';
      }

      const replyToId =
        msg.replyTo && 'replyToMsgId' in msg.replyTo
          ? (msg.replyTo.replyToMsgId ?? null)
          : null;
      let replyPreview: string | null = null;
      if (replyToId && byId.has(replyToId)) {
        const replied = byId.get(replyToId)!;
        const text = (replied.message ?? '').trim();
        replyPreview = text.slice(0, 90) || describeMedia(replied);
      }

      items.push({
        id: msg.id,
        date: msg.date ? new Date(msg.date * 1000).toISOString() : null,
        text: msg.message ?? '',
        is_me: Boolean(msg.out),
        sender_name: senderName,
        media_label: describeMedia(msg),
        audio: extractAudioInfo(msg),
        reply_to_id: replyToId,
        reply_preview: replyPreview,
      });
    }

    return items;
  }

  private rememberMessage(chatId: string, msg: Api.Message): void {
    const key = `${chatId}:${msg.id}`;
    this.messageCache.delete(key);
    this.messageCache.set(key, msg);
    while (this.messageCache.size > 400) {
      const oldestKey = this.messageCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.messageCache.delete(oldestKey);
    }
  }

  private async fetchSingleMessageInvisible(
    chatId: string,
    messageId: number
  ): Promise<Api.Message> {
    const client = this.requireClient();
    const peer = this.inputEntities.get(chatId) ?? chatId;
    const fetched = await client.getMessages(peer, { ids: [messageId] });
    const msg = fetched.find((m): m is Api.Message => Boolean(m));
    if (!msg) {
      throw new Error('Audio message is no longer available.');
    }
    this.rememberMessage(chatId, msg);
    return msg;
  }

  private async downloadDocumentBytes(
    client: TelegramClient,
    doc: Api.Document,
    onProgress?: (ratio: number) => void
  ): Promise<Uint8Array> {
    const totalBytes = toSafeNumber(doc.size);
    const targetDc =
      doc.dcId && doc.dcId !== client.session.dcId ? doc.dcId : undefined;

    const raw = await client.downloadFile(
      new Api.InputDocumentFileLocation({
        id: doc.id,
        accessHash: doc.accessHash,
        fileReference: doc.fileReference,
        thumbSize: '',
      }),
      {
        dcId: targetDc,
        fileSize: doc.size,
        progressCallback: onProgress
          ? (downloaded, total) => {
              const dl = toSafeNumber(downloaded);
              const tot = toSafeNumber(total) || totalBytes;
              if (tot > 0) {
                onProgress(Math.max(0, Math.min(1, dl / tot)));
              }
            }
          : undefined,
      }
    );

    if (!raw || typeof raw === 'string') {
      throw new Error('Could not download audio data from Telegram.');
    }
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }

  /**
   * Stealth download of a voice note or audio document via upload.getFile.
   * NEVER sends read receipts or listened notifications (does not call readMessageContents).
   */
  async downloadMessageAudio(
    chatId: string,
    messageId: number,
    onProgress?: (ratio: number) => void
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const key = `${chatId}:${messageId}`;
    const existing = this.inFlightAudioDownloads.get(key);
    if (existing) return existing;

    const task = (async () => {
      const client = this.requireClient();
      let msg =
        this.messageCache.get(key) ??
        (await this.fetchSingleMessageInvisible(chatId, messageId));

      const getDocument = (m: Api.Message): Api.Document => {
        if (
          m.media instanceof Api.MessageMediaDocument &&
          m.media.document instanceof Api.Document
        ) {
          return m.media.document;
        }
        throw new Error('Message does not contain playable audio.');
      };

      let doc = getDocument(msg);
      try {
        const bytes = await this.downloadDocumentBytes(client, doc, onProgress);
        return { bytes, mimeType: doc.mimeType || 'audio/ogg' };
      } catch (err) {
        const code = getErrorCode(err);
        if (/FILE_REFERENCE/i.test(code)) {
          // Refresh expired fileReference silently and retry once.
          msg = await this.fetchSingleMessageInvisible(chatId, messageId);
          doc = getDocument(msg);
          const bytes = await this.downloadDocumentBytes(client, doc, onProgress);
          return { bytes, mimeType: doc.mimeType || 'audio/ogg' };
        }
        throw err;
      }
    })();

    this.inFlightAudioDownloads.set(key, task);
    try {
      return await task;
    } finally {
      if (this.inFlightAudioDownloads.get(key) === task) {
        this.inFlightAudioDownloads.delete(key);
      }
    }
  }

  async sendReply(
    chatId: string,
    text: string,
    replyTo?: number | null
  ): Promise<MessageItem> {
    const client = this.requireClient();
    const cleaned = text.trim();
    if (!cleaned) throw new Error('Message cannot be empty.');
    const peer = this.inputEntities.get(chatId) ?? chatId;

    const sent = await client.sendMessage(peer, {
      message: cleaned,
      replyTo: replyTo ?? undefined,
    });
    clearChatTriageLocally(chatId);

    return {
      id: sent.id,
      date: sent.date
        ? new Date(sent.date * 1000).toISOString()
        : new Date().toISOString(),
      text: sent.message ?? cleaned,
      is_me: true,
      sender_name: this.me?.name ?? 'You',
      media_label: null,
      audio: null,
      reply_to_id: replyTo ?? null,
      reply_preview: null,
    };
  }

  async markChatRead(chatId: string): Promise<void> {
    const client = this.requireClient();
    const peer = this.inputEntities.get(chatId) ?? chatId;
    await client.markAsRead(peer);
  }
}

export const telegramService = new BrowserTelegramService();
