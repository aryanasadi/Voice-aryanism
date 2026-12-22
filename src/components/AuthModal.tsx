import { useEffect, useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import type { SafeUser } from '../types';
import { apiFetch, setAuthToken } from '../lib/api';
import { signInWithGoogle } from '../lib/firebase';

interface AuthModalProps {
  isOpen: boolean;
  initialMode: 'login' | 'register' | 'claim-admin';
  needsAdminSetup: boolean;
  onClose: () => void;
  onAuthenticated: (user: SafeUser, token: string) => void;
}

function getPasswordStrength(pw: string): { score: number; label: string; colorClass: string } {
  if (!pw) return { score: 0, label: 'حداقل ۸ کاراکتر', colorClass: 'bg-slate-600' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) || /[^a-zA-Z0-9]/.test(pw)) score += 1;
  if (score <= 1) return { score: 1, label: 'ضعیف', colorClass: 'bg-rose-500' };
  if (score === 2) return { score: 2, label: 'متوسط', colorClass: 'bg-amber-500' };
  if (score === 3) return { score: 3, label: 'خوب', colorClass: 'bg-emerald-500' };
  return { score: 4, label: 'بسیار قوی', colorClass: 'bg-emerald-400' };
}

export function AuthModal({ isOpen, initialMode, needsAdminSetup, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'claim-admin'>(
    needsAdminSetup && initialMode === 'claim-admin' ? 'claim-admin' : initialMode
  );
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setMode(needsAdminSetup && initialMode === 'claim-admin' ? 'claim-admin' : initialMode);
      setError('');
    }
  }, [isOpen, initialMode, needsAdminSetup]);

  if (!isOpen) return null;

  const strength = getPasswordStrength(password);

  async function handleGoogleLogin() {
    setError('');
    setBusy(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ورود با حساب گوگل ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      } else if (mode === 'register') {
        const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, username, displayName, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      } else {
        const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify({ email, username, displayName, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عملیات ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="ورود یا ثبت‌نام در پژواک"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-emerald-950/80 dark:bg-[#0d1612] dark:text-[#eef5f0]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              {mode === 'login'
                ? 'ورود به پژواک'
                : mode === 'claim-admin'
                ? 'راه‌اندازی اولیه حساب مدیر'
                : 'ساخت حساب کاربری جدید'}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'نشست شما با توکن امن سمت سرور محافظت می‌شود.'
                : mode === 'claim-admin'
                ? 'چون هنوز مدیری تعریف نشده، این فرم یک‌بار برای ثبت مدیر سرور باز است.'
                : 'دسترسی رایگان به اتاق‌های صوتی، تصویری و چت تیمی.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-white"
            aria-label="بستن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="mt-5 flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-black/35">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(''); }}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              mode === 'login'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#17261f] dark:text-emerald-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            ورود
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(''); }}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              mode === 'register'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-[#17261f] dark:text-emerald-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            ثبت‌نام
          </button>
          {needsAdminSetup && (
            <button
              type="button"
              onClick={() => { setMode('claim-admin'); setError(''); }}
              className={`flex-1 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium transition-colors ${
                mode === 'claim-admin'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-emerald-600 hover:text-emerald-500 dark:text-emerald-400'
              }`}
            >
              تنظیم مدیر
            </button>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'login' ? (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                ایمیل یا نام کاربری
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30 dark:text-white"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                  نام نمایشی
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={48}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="مثلاً: آریا محمدی"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                    نام کاربری (انگلیسی)
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    pattern="[a-zA-Z0-9._-]{3,32}"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="arya_dev"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
                    ایمیل
                  </label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.ir"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30 dark:text-white"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">
              رمز عبور
            </label>
            <input
              type="password"
              required
              minLength={mode === 'login' ? 1 : 8}
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-emerald-500 dark:border-white/10 dark:bg-black/30 dark:text-white"
            />
            {mode !== 'login' && (
              <div className="mt-2">
                <div className="flex h-1.5 gap-1 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`h-full flex-1 transition-all ${
                        strength.score >= step ? strength.colorClass : 'bg-transparent'
                      }`}
                    />
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  استحکام رمز عبور: {strength.label}
                </p>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="brand-bg flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60"
          >
            {mode === 'claim-admin' ? <ShieldCheck className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            <span>
              {busy
                ? 'در حال بررسی...'
                : mode === 'login'
                ? 'ورود امن'
                : mode === 'claim-admin'
                ? 'ثبت مدیر و ورود به پنل'
                : 'ایجاد حساب کاربری'}
            </span>
          </button>
        </form>

        {mode !== 'claim-admin' && (
          <div className="mt-4">
            <div className="my-3 flex items-center gap-3 text-xs text-slate-400">
              <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
              <span>یا</span>
              <div className="h-px flex-1 bg-slate-200 dark:bg-white/10" />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleLogin}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:hover:bg-white/[0.08]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
                <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
              </svg>
              <span>ورود سریع با حساب گوگل</span>
            </button>
          </div>
        )}

        <div className="mt-4 border-t border-slate-200 pt-3 text-center text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
          رمزهای عبور با scrypt هش می‌شوند و داده‌ها در PostgreSQL ذخیره می‌گردند.
        </div>
      </div>
    </div>
  );
}
