import { useEffect, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { AuthStatus } from '../types';
import { telegramService } from '../lib/telegramClient';

interface AuthViewProps {
  status: AuthStatus;
}

export function AuthView({ status }: AuthViewProps) {
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (status.state === 'needs_login' && !status.error) {
      void telegramService.startQrLogin();
    }
  }, [status.state, status.error]);

  const handleSaveCredentials = async (e: FormEvent) => {
    e.preventDefault();
    const numericId = Number(apiId.trim());
    if (!Number.isInteger(numericId) || numericId <= 0) {
      setLocalError('API ID must be a positive integer.');
      return;
    }
    if (apiHash.trim().length < 8) {
      setLocalError('Please enter a valid 32-character API Hash.');
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      void telegramService.saveCredentialsAndStartQr(numericId, apiHash.trim());
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to save credentials.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRestartQr = () => {
    setLocalError(null);
    void telegramService.startQrLogin();
  };

  const handleTwoFactor = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || unlocking) return;
    setLocalError(null);
    setUnlocking(true);
    try {
      await telegramService.submitTwoFactorPassword(password);
      setPassword('');
    } finally {
      setUnlocking(false);
    }
  };

  const displayError = localError || status.error;

  return (
    <main className="auth-main">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">tg-focus</span>
        </div>

        <h1 className="auth-heading">A calmer inbox for Telegram.</h1>
        <p className="auth-subheading">
          Preview messages invisibly (no read receipts), filter to real people,
          and snooze or clear stale threads locally in your browser.
        </p>

        {displayError && <div className="error-pill">{displayError}</div>}

        {status.state === 'needs_credentials' && (
          <form onSubmit={handleSaveCredentials} className="auth-form">
            <div className="auth-step-header">
              <KeyRound size={16} className="accent-icon" />
              <span>Connect your Telegram API credentials</span>
            </div>
            <label className="field-group">
              <span>API ID</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="e.g. 12345678"
                value={apiId}
                onChange={(e) => setApiId(e.target.value)}
                required
              />
            </label>
            <label className="field-group">
              <span>API Hash</span>
              <input
                type="password"
                placeholder="32-character hex hash"
                value={apiHash}
                onChange={(e) => setApiHash(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <Loader2 size={15} className="spin" /> : 'Continue to QR Login'}
            </button>
            <p className="auth-help">
              Get these free from{' '}
              <a
                href="https://my.telegram.org/apps"
                target="_blank"
                rel="noopener noreferrer"
              >
                my.telegram.org/apps <ExternalLink size={11} />
              </a>
              . Stored only in your browser&apos;s <code>localStorage</code>.
            </p>
          </form>
        )}

        {(status.state === 'qr_waiting' || status.state === 'needs_login') && (
          <div className="qr-panel">
            {status.qr_data_url ? (
              <>
                <div className="qr-frame">
                  <img
                    src={status.qr_data_url}
                    alt="Telegram login QR code"
                    className="qr-image"
                  />
                </div>
                <div className="qr-instructions">
                  <p className="qr-title">
                    <QrCode size={15} className="accent-icon" />
                    Scan with Telegram on your phone
                  </p>
                  <p className="qr-steps">
                    Open Telegram → <strong>Settings → Devices → Link Desktop Device</strong>.
                    Refreshes automatically while waiting.
                  </p>
                </div>
              </>
            ) : (
              <div className="qr-loading">
                <Loader2 size={24} className="spin accent-icon" />
                <p>Connecting directly to Telegram...</p>
                {status.state === 'needs_login' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleRestartQr}
                  >
                    <RefreshCw size={13} />
                    Generate QR code
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void telegramService.changeCredentials()}
            >
              Change API ID / Hash
            </button>
          </div>
        )}

        {status.state === 'needs_2fa' && (
          <form onSubmit={handleTwoFactor} className="auth-form">
            <div className="auth-step-header">
              <Lock size={16} className="accent-icon" />
              <span>Two-Step Verification</span>
            </div>
            <label className="field-group">
              <span>Telegram Cloud Password</span>
              <input
                type="password"
                placeholder="Enter your 2FA password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={unlocking}
                autoFocus
                required
              />
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!password || unlocking}
            >
              {unlocking ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>Unlocking...</span>
                </>
              ) : (
                'Unlock Session'
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleRestartQr}
              disabled={unlocking}
            >
              Back to QR login
            </button>
          </form>
        )}

        <div className="privacy-footer">
          <ShieldCheck size={14} />
          <span>100% browser-only · No server · Previewing never sends read receipts</span>
        </div>
      </div>
    </main>
  );
}
