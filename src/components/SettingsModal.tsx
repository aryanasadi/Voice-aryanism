import { useEffect, useRef, useState } from 'react';
import {
  Crown,
  LogOut,
  Mic,
  Palette,
  Shield,
  SlidersHorizontal,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AccentTheme,
  NoiseCancellationMode,
  PaymentTransaction,
  SafeUser,
  SubscriptionPlan,
  UserStatus,
} from '../types';
import { apiFetch, formatDateFa, formatToman } from '../lib/api';
import { createProcessedAudioPipeline, type ProcessedAudioPipeline } from '../lib/audioEngine';

interface SettingsModalProps {
  isOpen: boolean;
  user: SafeUser;
  isPremium: boolean;
  plans: SubscriptionPlan[];
  initialTab?: 'profile' | 'voice' | 'appearance' | 'billing';
  onClose: () => void;
  onUserUpdated: (user: SafeUser, isPremium: boolean) => void;
  onOpenCheckout: (plan: SubscriptionPlan) => void;
  onLogout: () => void;
}

const ACCENT_OPTIONS: Array<{ id: AccentTheme; label: string; swatch: string }> = [
  { id: 'emerald', label: 'زمردی', swatch: 'bg-emerald-500' },
  { id: 'jade', label: 'یشمی', swatch: 'bg-teal-500' },
  { id: 'forest', label: 'جنگلی', swatch: 'bg-green-500' },
  { id: 'mint', label: 'نعنایی', swatch: 'bg-emerald-300' },
];

const NOISE_MODES: Array<{
  id: NoiseCancellationMode;
  title: string;
  desc: string;
  premium?: boolean;
}> = [
  { id: 'off', title: 'خاموش', desc: 'صدای خام میکروفون بدون پردازش' },
  { id: 'standard', title: 'استاندارد', desc: 'حذف نویز و اکو داخلی مرورگر' },
  { id: 'advanced', title: 'پیشرفته', desc: 'فیلتر فرکانس بم + حذف هوم ۵۰ هرتز + گیت هوشمند' },
  {
    id: 'studio',
    title: 'استودیویی (پرو)',
    desc: 'پردازش چندمرحله‌ای، EQ حضور صدا و کمپرسور پخش',
    premium: true,
  },
];

export function SettingsModal({
  isOpen,
  user,
  isPremium,
  plans,
  initialTab = 'profile',
  onClose,
  onUserUpdated,
  onOpenCheckout,
  onLogout,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'profile' | 'voice' | 'appearance' | 'billing'>(initialTab);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [status, setStatus] = useState<UserStatus>(user.status);
  const [prefs, setPrefs] = useState(user.preferences);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  // Live mic test state
  const [testingMic, setTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState('');
  const pipelineRef = useRef<ProcessedAudioPipeline | null>(null);
  const meterTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setDisplayName(user.displayName);
    setBio(user.bio);
    setStatus(user.status);
    setPrefs(user.preferences);
    setFeedback('');
    setError('');
  }, [isOpen, initialTab, user]);

  useEffect(() => {
    if (!isOpen) {
      stopMicTest();
      return;
    }
    if (tab === 'billing') {
      apiFetch<{ transactions: PaymentTransaction[] }>('/api/payments/my-transactions')
        .then((res) => setTransactions(res.transactions))
        .catch(() => {});
    }
    if (tab === 'voice' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => setDevices(list))
        .catch(() => {});
    }
    return () => {
      if (tab !== 'voice') stopMicTest();
    };
  }, [isOpen, tab]);

  useEffect(() => {
    pipelineRef.current?.updateSettings({
      noiseCancellation: prefs.noiseCancellation,
      inputVolume: prefs.inputVolume,
      micSensitivity: prefs.micSensitivity,
      muted: false,
    });
  }, [prefs.noiseCancellation, prefs.inputVolume, prefs.micSensitivity]);

  function stopMicTest() {
    if (meterTimerRef.current) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    pipelineRef.current?.stop();
    pipelineRef.current = null;
    setTestingMic(false);
    setMicLevel(0);
  }

  async function toggleMicTest() {
    if (testingMic) {
      stopMicTest();
      return;
    }
    setMicError('');
    try {
      const pipeline = await createProcessedAudioPipeline({
        deviceId: prefs.inputDeviceId,
        noiseCancellation: prefs.noiseCancellation,
        echoCancellation: prefs.echoCancellation,
        autoGainControl: prefs.autoGainControl,
        inputVolume: prefs.inputVolume,
        micSensitivity: prefs.micSensitivity,
      });
      pipelineRef.current = pipeline;
      setTestingMic(true);
      meterTimerRef.current = window.setInterval(() => {
        setMicLevel(pipeline.getLevel());
      }, 60);
    } catch {
      setMicError('دسترسی به میکروفون رد شد یا دستگاه ورودی صوتی در دسترس نیست.');
    }
  }

  async function saveChanges(nextPrefs = prefs) {
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{ user: SafeUser; isPremium: boolean }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          bio,
          status,
          preferences: nextPrefs,
        }),
      });
      onUserUpdated(res.user, res.isPremium);
      setFeedback('تغییرات با موفقیت ذخیره شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeOthers() {
    try {
      await apiFetch('/api/users/me/revoke-other-sessions', { method: 'POST' });
      setFeedback('سایر نشست‌های فعال شما باطل شدند.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عملیات ناموفق بود.');
    }
  }

  if (!isOpen) return null;

  const audioInputs = devices.filter((d) => d.kind === 'audioinput');
  const audioOutputs = devices.filter((d) => d.kind === 'audiooutput');
  const currentPlan = plans.find((p) => p.id === user.planId) || plans[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="تنظیمات کاربری"
    >
      <div className="flex h-[min(90vh,700px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl md:flex-row dark:border-emerald-950/80 dark:bg-[#0c1410] dark:text-[#eef5f0]">
        {/* Sidebar */}
        <aside className="flex w-full shrink-0 flex-row gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 p-3 md:w-56 md:flex-col md:border-b-0 md:border-l dark:border-white/[0.08] dark:bg-[#08100c]">
          <p className="mb-2 hidden px-3 pt-1 text-xs font-semibold text-slate-500 md:block dark:text-slate-400">
            تنظیمات کاربری
          </p>
          {[
            { id: 'profile', label: 'پروفایل و امنیت', icon: User },
            { id: 'voice', label: 'صدا و نویز کنسلینگ', icon: Mic },
            { id: 'appearance', label: 'ظاهر و رنگ برند', icon: Palette },
            { id: 'billing', label: 'اشتراک و پرداخت‌ها', icon: Crown },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id as typeof tab);
                  setFeedback('');
                  setError('');
                }}
                className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  tab === item.id
                    ? 'brand-soft brand-text'
                    : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-white/[0.05]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
          <div className="mt-auto hidden pt-4 md:block">
            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
              <span>خروج از حساب</span>
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-white/[0.08]">
            <h2 className="text-lg font-bold">
              {tab === 'profile'
                ? 'پروفایل و امنیت حساب'
                : tab === 'voice'
                ? 'تنظیمات صدا و نویز کنسلینگ زنده'
                : tab === 'appearance'
                ? 'شخصی‌سازی تم و طیف سبز برند'
                : 'اشتراک و تاریخچه تراکنش‌ها'}
            </h2>
            <button
              type="button"
              onClick={() => {
                stopMicTest();
                onClose();
              }}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-white"
              aria-label="بستن تنظیمات"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {feedback && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">
                {feedback}
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            {tab === 'profile' && (
              <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">نام نمایشی</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium">وضعیت نمایشی</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as UserStatus)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-[#101c16]"
                    >
                      <option value="online">آنلاین</option>
                      <option value="idle">دور از سیستم</option>
                      <option value="dnd">مزاحم نشوید</option>
                      <option value="invisible">مخفی</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium">درباره من (Bio)</label>
                  <textarea
                    rows={3}
                    maxLength={220}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="چند کلمه درباره خودتان یا تیم‌تان بنویسید..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
                  />
                </div>

                <div className="border-t border-slate-200 pt-5 dark:border-white/[0.08]">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Shield className="h-4 w-4 brand-text" />
                    <span>امنیت نشست‌ها</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-6 text-slate-500 dark:text-slate-400">
                    توکن ورود شما در حافظه رم نگهداری می‌شود و در localStorage ذخیره نمی‌گردد.
                  </p>
                  <button
                    type="button"
                    onClick={handleRevokeOthers}
                    className="mt-3 rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/[0.05]"
                  >
                    خروج از همه دستگاه‌های دیگر
                  </button>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => saveChanges()}
                    className="brand-bg rounded-xl px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات پروفایل'}
                  </button>
                </div>
              </div>
            )}

            {tab === 'voice' && (
              <div className="space-y-6">
                {/* Noise Cancellation Modes */}
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <SlidersHorizontal className="h-4 w-4 brand-text" />
                    <span>حالت نویز کنسلینگ (پردازش زنده صدا)</span>
                  </div>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {NOISE_MODES.map((m) => {
                      const locked = Boolean(m.premium && !isPremium);
                      const active = prefs.noiseCancellation === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (locked) {
                              setError('حالت استودیویی ویژه اعضای پرو است. برای فعال‌سازی ارتقا دهید.');
                              return;
                            }
                            setPrefs((p) => ({ ...p, noiseCancellation: m.id }));
                          }}
                          className={`rounded-xl border p-3.5 text-right transition-colors ${
                            active
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : 'border-slate-200 hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/[0.03]'
                          } ${locked ? 'opacity-65' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">{m.title}</span>
                            {locked && <span className="text-[11px] font-medium text-amber-500">ویژه پرو</span>}
                          </div>
                          <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{m.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Mic Meter Test */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-black/30">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold">تست زنده میکروفون و گیت نویز</p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        سطح حساسیت را طوری تنظیم کنید که فقط هنگام صحبت کردن نوار از خط عبور کند.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={toggleMicTest}
                      className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                        testingMic
                          ? 'bg-rose-600 text-white hover:bg-rose-500'
                          : 'brand-bg text-white'
                      }`}
                    >
                      {testingMic ? 'توقف تست' : 'شروع تست میکروفون'}
                    </button>
                  </div>
                  {micError && <p className="mt-2 text-xs text-rose-500">{micError}</p>}

                  <div className="relative mt-4 h-3 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-75"
                      style={{ width: `${micLevel}%` }}
                    />
                    <div
                      className="absolute bottom-0 top-0 w-0.5 bg-amber-400"
                      style={{ right: `${prefs.micSensitivity}%` }}
                      title="آستانه گیت نویز"
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>سطح فعلی: <strong className="tabular-nums">{micLevel}%</strong></span>
                    <span>آستانه حذف نویز: <strong className="tabular-nums">{prefs.micSensitivity}%</strong></span>
                  </div>
                </div>

                {/* Sliders */}
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 flex justify-between text-xs font-medium">
                      <span>حساسیت میکروفون</span>
                      <span className="tabular-nums">{prefs.micSensitivity}%</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={prefs.micSensitivity}
                      onChange={(e) => setPrefs((p) => ({ ...p, micSensitivity: Number(e.target.value) }))}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex justify-between text-xs font-medium">
                      <span>بلندی ورودی</span>
                      <span className="tabular-nums">{prefs.inputVolume}%</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={150}
                      value={prefs.inputVolume}
                      onChange={(e) => setPrefs((p) => ({ ...p, inputVolume: Number(e.target.value) }))}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex justify-between text-xs font-medium">
                      <span>بلندی خروجی</span>
                      <span className="tabular-nums">{prefs.outputVolume}%</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={150}
                      value={prefs.outputVolume}
                      onChange={(e) => setPrefs((p) => ({ ...p, outputVolume: Number(e.target.value) }))}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                </div>

                {/* Toggles */}
                <div className="grid gap-3 sm:grid-cols-3">
                  {[
                    { key: 'echoCancellation' as const, label: 'حذف اکو (Echo Cancellation)' },
                    { key: 'autoGainControl' as const, label: 'تنظیم خودکار صدا (AGC)' },
                    { key: 'pushToTalk' as const, label: 'فشار برای صحبت (Space)' },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium dark:border-white/10"
                    >
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        checked={prefs[item.key]}
                        onChange={(e) => setPrefs((p) => ({ ...p, [item.key]: e.target.checked }))}
                        className="h-4 w-4 accent-emerald-500"
                      />
                    </label>
                  ))}
                </div>

                {/* Device Pickers */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                      <Mic className="h-3.5 w-3.5" />
                      <span>دستگاه ورودی (میکروفون)</span>
                    </label>
                    <select
                      value={prefs.inputDeviceId}
                      onChange={(e) => setPrefs((p) => ({ ...p, inputDeviceId: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#101c16]"
                    >
                      <option value="default">پیش‌فرض سیستم</option>
                      {audioInputs.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || 'میکروفون'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>دستگاه خروجی (اسپیکر/هدست)</span>
                    </label>
                    <select
                      value={prefs.outputDeviceId}
                      onChange={(e) => setPrefs((p) => ({ ...p, outputDeviceId: e.target.value }))}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-white/10 dark:bg-[#101c16]"
                    >
                      <option value="default">پیش‌فرض سیستم</option>
                      {audioOutputs.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || 'خروجی صدا'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => saveChanges()}
                    className="brand-bg rounded-xl px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات صدا'}
                  </button>
                </div>
              </div>
            )}

            {tab === 'appearance' && (
              <div className="space-y-6">
                <div>
                  <p className="text-sm font-semibold">تم پیش‌فرض محیط کار</p>
                  <div className="mt-3 flex gap-3">
                    {[
                      { id: 'dark' as const, label: 'دارک مود (پیش‌فرض)' },
                      { id: 'light' as const, label: 'لایت مود' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          const next = { ...prefs, theme: t.id };
                          setPrefs(next);
                          saveChanges(next);
                        }}
                        className={`flex-1 rounded-xl border px-4 py-3 text-sm font-medium transition-colors ${
                          prefs.theme === t.id
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-white/10'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-semibold">طیف رنگ سبز برند</p>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {ACCENT_OPTIONS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          const next = { ...prefs, accent: a.id };
                          setPrefs(next);
                          saveChanges(next);
                        }}
                        className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-sm font-medium transition-colors ${
                          prefs.accent === a.id
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-white/10'
                        }`}
                      >
                        <span className={`h-4 w-4 rounded-full ${a.swatch}`} aria-hidden="true" />
                        <span>{a.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-sm font-semibold">تراکم پیام‌ها در چت</p>
                  <div className="mt-3 flex gap-3">
                    {[
                      { id: 'cozy' as const, label: 'راحت (Cozy)' },
                      { id: 'compact' as const, label: 'فشرده (Compact)' },
                    ].map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          const next = { ...prefs, density: d.id };
                          setPrefs(next);
                          saveChanges(next);
                        }}
                        className={`flex-1 rounded-xl border px-4 py-3 text-sm font-medium transition-colors ${
                          prefs.density === d.id
                            ? 'border-emerald-500 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-white/10'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'billing' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">اشتراک فعال شما</p>
                    <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                      {currentPlan?.name || 'پایه'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {isPremium && user.planExpiresAt
                        ? `اعتبار تا ${formatDateFa(user.planExpiresAt)}`
                        : 'برای دسترسی به ۱۰۸۰p/۶۰fps و نویز کنسلینگ استودیویی ارتقا دهید.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {plans
                      .filter((p) => p.priceToman > 0)
                      .map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenCheckout(p);
                          }}
                          className="brand-bg rounded-xl px-4 py-2 text-xs font-semibold text-white"
                        >
                          خرید {p.name} ({formatToman(p.priceToman)})
                        </button>
                      ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold">تاریخچه تراکنش‌های شما</h3>
                  {transactions.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">هنوز تراکنشی ثبت نشده است.</p>
                  ) : (
                    <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 text-slate-500 dark:bg-white/[0.03] dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-2.5">سفارش</th>
                            <th className="px-4 py-2.5">پلن</th>
                            <th className="px-4 py-2.5">درگاه</th>
                            <th className="px-4 py-2.5">مبلغ</th>
                            <th className="px-4 py-2.5">وضعیت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                          {transactions.map((t) => (
                            <tr key={t.id}>
                              <td className="px-4 py-2.5 font-mono tabular-nums">{t.orderId}</td>
                              <td className="px-4 py-2.5">{t.planName}</td>
                              <td className="px-4 py-2.5">{t.gateway}</td>
                              <td className="px-4 py-2.5 tabular-nums">{formatToman(t.amountToman)}</td>
                              <td className="px-4 py-2.5">
                                {t.status === 'paid'
                                  ? 'تاییدشده'
                                  : t.status === 'pending'
                                  ? 'در انتظار'
                                  : 'ناموفق'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
