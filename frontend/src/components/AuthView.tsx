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
import {
  fetchAuthStatus,
  saveCredentials,
  startQrLogin,
  submitTwoFactor,
} from '../lib/api';

interface AuthViewProps {
  status: AuthStatus;
  onStatusChange: (next: AuthStatus) => void;
}

export function AuthView({ status, onStatusChange }: AuthViewProps) {
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Auto-start QR generation when credentials exist and login is needed
  useEffect(() => {
    if (status.state === 'needs_login' && !busy && !status.error) {
      setBusy(true);
      startQrLogin()
        .then(onStatusChange)
        .catch((err) =>
          setLocalError(err instanceof Error ? err.message : 'Failed to start QR login')
        )
        .finally(() => setBusy(false));
    }
  }, [status.state, status.error, busy, onStatusChange]);

  // Poll auth status every 2s while waiting for QR scan (handles automatic QR rotation)
  useEffect(() => {
    if (status.state !== 'qr_waiting') return;
    const id = window.setInterval(() => {
      fetchAuthStatus()
        .then(onStatusChange)
        .catch(() => {
          // Ignore transient poll errors
        });
    }, 2000);
    return () => window.clearInterval(id);
  }, [status.state, onStatusChange]);

  const handleSaveCredentials = async (e: FormEvent) => {
    e.preventDefault();
    const numericId = Number(apiId.trim());
    if (!Number.isInteger(numericId) || numericId <= 0) {
      setLocalError('API ID must be a positive integer.');
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      const next = await saveCredentials(numericId, apiHash.trim());
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to save credentials');
    } finally {
      setBusy(false);
    }
  };

  const handleRestartQr = async () => {
    setBusy(true);
    setLocalError(null);
    try {
      const next = await startQrLogin();
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to start QR login');
    } finally {
      setBusy(false);
    }
  };

  const handleTwoFactor = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setLocalError(null);
    try {
      const next = await submitTwoFactor(password);
      setPassword('');
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Invalid password');
    } finally {
      setBusy(false);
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
          and snooze or clear stale threads locally.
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
              {busy ? <Loader2 size={15} className="spin" /> : 'Save & Generate QR'}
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
              . Saved locally in <code>.env</code> (never uploaded).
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
                    The QR code refreshes automatically while waiting.
                  </p>
                </div>
              </>
            ) : (
              <div className="qr-loading">
                <Loader2 size={24} className="spin accent-icon" />
                <p>Preparing live QR code...</p>
                {status.state === 'needs_login' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleRestartQr}
                    disabled={busy}
                  >
                    <RefreshCw size={13} />
                    Generate QR code
                  </button>
                )}
              </div>
            )}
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
                autoFocus
                required
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? <Loader2 size={15} className="spin" /> : 'Unlock Session'}
            </button>
          </form>
        )}

        <div className="privacy-footer">
          <ShieldCheck size={14} />
          <span>100% local on 127.0.0.1 · Previewing never sends read receipts</span>
        </div>
      </div>
    </main>
  );
}
