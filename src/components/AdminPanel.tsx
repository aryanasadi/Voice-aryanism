import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  CreditCard,
  Lock,
  LockOpen,
  Plus,
  Server,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AdminOverview,
  AuditLogEntry,
  Channel,
  GatewayStatusInfo,
  PaymentTransaction,
  SafeUser,
  SubscriptionPlan,
} from '../types';
import { apiFetch, copyToClipboard, formatDateFa, formatToman } from '../lib/api';
import { DeployGuide } from './DeployGuide';

interface AdminPanelProps {
  onBack: () => void;
  onWorkspaceRefresh: () => void;
}

type AdminTab = 'overview' | 'channels' | 'plans' | 'gateways' | 'users' | 'audit' | 'deploy';

export function AdminPanel({ onBack, onWorkspaceRefresh }: AdminPanelProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransaction[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [gateways, setGateways] = useState<GatewayStatusInfo[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // New Plan Form
  const [planName, setPlanName] = useState('');
  const [planTagline, setPlanTagline] = useState('');
  const [planPrice, setPlanPrice] = useState('199000');
  const [planDays, setPlanDays] = useState('30');
  const [planPerksText, setPlanPerksText] = useState('شیر اسکرین ۱۰۸۰p / ۶۰fps\nنویز کنسلینگ استودیویی\nساخت چنل خصوصی بیشتر');
  const [planScreen1080, setPlanScreen1080] = useState(true);
  const [planStudioNoise, setPlanStudioNoise] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{
        overview: AdminOverview;
        users: SafeUser[];
        channels: Channel[];
        plans: SubscriptionPlan[];
        transactions: PaymentTransaction[];
        auditLogs: AuditLogEntry[];
        gateways: GatewayStatusInfo[];
      }>('/api/admin/overview');
      setOverview(res.overview);
      setUsers(res.users);
      setChannels(res.channels);
      setPlans(res.plans);
      setTransactions(res.transactions);
      setAuditLogs(res.auditLogs);
      setGateways(res.gateways);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت اطلاعات پنل ادمین ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2500);
  }

  async function toggleChannelLock(ch: Channel) {
    try {
      await apiFetch(`/api/channels/${ch.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isLocked: !ch.isLocked }),
      });
      notify(ch.isLocked ? `چنل ${ch.name} بازگشایی شد.` : `چنل ${ch.name} بسته و قفل شد.`);
      await loadData();
      onWorkspaceRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تغییر وضعیت چنل ناموفق بود.');
    }
  }

  async function toggleChannelPrivacy(ch: Channel) {
    try {
      await apiFetch(`/api/channels/${ch.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPrivate: !ch.isPrivate }),
      });
      notify(`وضعیت دسترسی چنل ${ch.name} به‌روزرسانی شد.`);
      await loadData();
      onWorkspaceRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ویرایش چنل.');
    }
  }

  async function deleteChannel(ch: Channel) {
    try {
      await apiFetch(`/api/channels/${ch.id}`, { method: 'DELETE' });
      notify(`چنل ${ch.name} حذف شد.`);
      await loadData();
      onWorkspaceRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف چنل.');
    }
  }

  async function handleCreatePlan(e: FormEvent) {
    e.preventDefault();
    try {
      const perks = planPerksText.split('\n').map((s) => s.trim()).filter(Boolean);
      await apiFetch('/api/admin/plans', {
        method: 'POST',
        body: JSON.stringify({
          name: planName,
          tagline: planTagline,
          priceToman: Number(planPrice),
          durationDays: Number(planDays),
          highlighted: false,
          perks,
          features: {
            screenShare1080p60: planScreen1080,
            studioNoiseCancel: planStudioNoise,
            maxPrivateChannels: 30,
            maxUploadMb: 200,
            voiceBitrateKbps: 256,
            customBadge: true,
          },
        }),
      });
      setPlanName('');
      setPlanTagline('');
      notify('پلن اشتراک جدید با موفقیت تعریف شد.');
      await loadData();
      onWorkspaceRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعریف پلن ناموفق بود.');
    }
  }

  async function handleDeletePlan(planId: string) {
    try {
      await apiFetch(`/api/admin/plans/${planId}`, { method: 'DELETE' });
      notify('پلن اشتراک حذف شد.');
      await loadData();
      onWorkspaceRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حذف پلن ناموفق بود.');
    }
  }

  async function handleUserUpdate(userId: string, body: Record<string, unknown>) {
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      notify('تنظیمات کاربر به‌روزرسانی شد.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ویرایش کاربر.');
    }
  }

  async function handleCopy(id: string, value: string) {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070d0a] dark:text-[#eef5f0]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 px-6 py-4 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#070d0a]/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/[0.05]"
            >
              <ArrowRight className="h-4 w-4" />
              <span>بازگشت به چت</span>
            </button>
            <h1 className="text-lg font-extrabold">پنل مدیریت سرور پژواک</h1>
          </div>

          <nav className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/[0.04]">
            {[
              { id: 'overview', label: 'نمای کلی' },
              { id: 'channels', label: 'چنل‌ها' },
              { id: 'plans', label: 'اشتراک‌ها' },
              { id: 'gateways', label: 'درگاه‌ها' },
              { id: 'users', label: 'کاربران' },
              { id: 'audit', label: 'تراکنش و امنیت' },
              { id: 'deploy', label: 'استقرار PaaS' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as AdminTab)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#17261f] dark:text-emerald-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8">
        {toast && (
          <div className="mb-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            {toast}
          </div>
        )}
        {error && (
          <div className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-20 text-center text-sm text-slate-500">در حال بارگذاری اطلاعات مدیریت...</div>
        ) : (
          <>
            {tab === 'overview' && overview && (
              <div className="space-y-6">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    { label: 'کل کاربران', value: overview.totalUsers.toLocaleString('fa-IR'), sub: `${overview.activePremiumUsers.toLocaleString('fa-IR')} کاربر پرو` },
                    { label: 'چنل‌های سرور', value: overview.totalChannels.toLocaleString('fa-IR'), sub: `${overview.lockedChannels.toLocaleString('fa-IR')} چنل بسته شده` },
                    { label: 'پیام‌های ثبت‌شده', value: overview.totalMessages.toLocaleString('fa-IR'), sub: 'ذخیره‌سازی پایدار در سرور' },
                    { label: 'درآمد تاییدشده', value: formatToman(overview.verifiedRevenueToman), sub: `${overview.paidTransactionsCount.toLocaleString('fa-IR')} پرداخت موفق` },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/[0.08] dark:bg-[#0c1410]"
                    >
                      <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
                      <p className="mt-2 tabular-nums text-2xl font-extrabold text-slate-900 dark:text-white">
                        {kpi.value}
                      </p>
                      <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">{kpi.sub}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-white/[0.08] dark:bg-[#0c1410]">
                  <h2 className="text-base font-bold">وضعیت سریع درگاه‌های پرداخت</h2>
                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    {gateways.map((g) => (
                      <div key={g.id} className="rounded-xl border border-slate-200 p-4 dark:border-white/10">
                        <p className="text-sm font-semibold">{g.name}</p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {g.configured
                            ? g.mode === 'live'
                              ? 'متصل (عملیاتی)'
                              : 'متصل (تست / Sandbox)'
                            : 'کلید تنظیم نشده (حالت آزمایشی محلی)'}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'channels' && (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#0c1410]">
                <table className="w-full text-right text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3.5">نام چنل</th>
                      <th className="px-5 py-3.5">نوع</th>
                      <th className="px-5 py-3.5">دسترسی</th>
                      <th className="px-5 py-3.5">وضعیت</th>
                      <th className="px-5 py-3.5">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                    {channels.map((ch) => (
                      <tr key={ch.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]">
                        <td className="px-5 py-3.5 font-semibold">{ch.name}</td>
                        <td className="px-5 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                          {ch.type === 'text' ? 'متنی' : ch.type === 'voice' ? 'صوتی' : 'ویدئویی'}
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          {ch.isPrivate ? 'خصوصی' : 'عمومی'}
                          {ch.premiumOnly ? ' · ویژه پرو' : ''}
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          {ch.isLocked ? (
                            <span className="inline-flex items-center gap-1 text-rose-500">
                              <Lock className="h-3.5 w-3.5" /> بسته شده
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <LockOpen className="h-3.5 w-3.5" /> باز
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleChannelLock(ch)}
                              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                ch.isLocked
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                  : 'bg-rose-600/15 text-rose-600 hover:bg-rose-600/25 dark:text-rose-300'
                              }`}
                            >
                              {ch.isLocked ? 'باز کردن چنل' : 'بستن چنل'}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleChannelPrivacy(ch)}
                              className="whitespace-nowrap rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/[0.05]"
                            >
                              {ch.isPrivate ? 'عمومی کردن' : 'خصوصی کردن'}
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteChannel(ch)}
                              className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                              aria-label="حذف چنل"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'plans' && (
              <div className="grid gap-6 lg:grid-cols-12">
                <form
                  onSubmit={handleCreatePlan}
                  className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#0c1410]"
                >
                  <h2 className="flex items-center gap-2 text-base font-bold">
                    <Plus className="h-4 w-4 brand-text" />
                    <span>تعریف اشتراک جدید</span>
                  </h2>
                  <div>
                    <label className="mb-1 block text-xs font-medium">نام اشتراک</label>
                    <input
                      type="text"
                      required
                      value={planName}
                      onChange={(e) => setPlanName(e.target.value)}
                      placeholder="مثلاً: الماسی ماهانه"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-black/30"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">توضیح کوتاه</label>
                    <input
                      type="text"
                      value={planTagline}
                      onChange={(e) => setPlanTagline(e.target.value)}
                      placeholder="مناسب تیم‌های رو به رشد"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-black/30"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium">قیمت (تومان)</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={planPrice}
                        onChange={(e) => setPlanPrice(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums dark:border-white/10 dark:bg-black/30"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium">مدت (روز)</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={planDays}
                        onChange={(e) => setPlanDays(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums dark:border-white/10 dark:bg-black/30"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">امکانات (هر خط یک مورد)</label>
                    <textarea
                      rows={3}
                      value={planPerksText}
                      onChange={(e) => setPlanPerksText(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs leading-6 dark:border-white/10 dark:bg-black/30"
                    />
                  </div>
                  <div className="flex flex-col gap-2 text-xs">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={planScreen1080} onChange={(e) => setPlanScreen1080(e.target.checked)} className="accent-emerald-500" />
                      <span>شیر اسکرین ۱۰۸۰p / ۶۰fps</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={planStudioNoise} onChange={(e) => setPlanStudioNoise(e.target.checked)} className="accent-emerald-500" />
                      <span>نویز کنسلینگ استودیویی</span>
                    </label>
                  </div>
                  <button type="submit" className="brand-bg w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white">
                    ثبت پلن اشتراک
                  </button>
                </form>

                <div className="space-y-4 lg:col-span-7">
                  {plans.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/[0.08] dark:bg-[#0c1410]"
                    >
                      <div>
                        <p className="text-base font-bold">{p.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{p.tagline}</p>
                        <p className="mt-2 tabular-nums text-sm font-semibold brand-text">
                          {formatToman(p.priceToman)} · {p.durationDays.toLocaleString('fa-IR')} روز
                        </p>
                      </div>
                      {p.id !== 'plan_free' && (
                        <button
                          type="button"
                          onClick={() => handleDeletePlan(p.id)}
                          className="rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                        >
                          حذف پلن
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'gateways' && (
              <div className="space-y-5">
                {gateways.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-white/[0.08] dark:bg-[#0c1410]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <CreditCard className="h-5 w-5 brand-text" />
                          <h2 className="text-lg font-bold">{g.name}</h2>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{g.description}</p>
                      </div>
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        {g.configured ? (g.mode === 'live' ? 'عملیاتی (Live)' : 'تست (Sandbox)') : 'آماده اتصال کلید در .env'}
                      </span>
                    </div>

                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                      <div className="rounded-xl bg-slate-50 p-3 dark:bg-black/30">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">API Endpoint</p>
                        <p dir="ltr" className="mt-1 truncate font-mono text-xs text-slate-800 dark:text-emerald-300">
                          {g.endpoint}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 dark:bg-black/30">
                        <div className="min-w-0">
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">آدرس Webhook / Callback</p>
                          <p dir="ltr" className="mt-1 truncate font-mono text-xs text-slate-800 dark:text-emerald-300">
                            {g.webhookUrl}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(g.id, g.webhookUrl)}
                          className="shrink-0 rounded-lg border border-slate-300 p-2 hover:bg-slate-200 dark:border-white/15 dark:hover:bg-white/10"
                          aria-label="کپی آدرس وب‌هوک"
                        >
                          {copiedId === g.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    <ul className="mt-4 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      {g.notes.map((n, i) => (
                        <li key={i}>• {n}</li>
                      ))}
                    </ul>
                    <p className="mt-3 text-xs text-slate-500">
                      متغیرهای سرور: <code className="font-mono" dir="ltr">{g.envVars.join(' , ')}</code>
                    </p>
                  </div>
                ))}
              </div>
            )}

            {tab === 'users' && (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#0c1410]">
                <table className="w-full text-right text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3.5">کاربر</th>
                      <th className="px-5 py-3.5">نقش</th>
                      <th className="px-5 py-3.5">اشتراک</th>
                      <th className="px-5 py-3.5">وضعیت</th>
                      <th className="px-5 py-3.5">مدیریت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-5 py-3.5">
                          <p className="font-semibold">{u.displayName}</p>
                          <p className="text-xs text-slate-500" dir="ltr">{u.email}</p>
                        </td>
                        <td className="px-5 py-3.5 text-xs">{u.role === 'admin' ? 'مدیر' : 'کاربر'}</td>
                        <td className="px-5 py-3.5">
                          <select
                            value={u.planId || 'plan_free'}
                            onChange={(e) => handleUserUpdate(u.id, { grantPlanId: e.target.value })}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-white/15 dark:bg-[#101c16]"
                          >
                            {plans.map((p) => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-5 py-3.5 text-xs">
                          {u.banned ? 'مسدود' : 'فعال'}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleUserUpdate(u.id, { role: u.role === 'admin' ? 'user' : 'admin' })}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/[0.05]"
                            >
                              {u.role === 'admin' ? 'تبدیل به کاربر' : 'ارتقا به مدیر'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUserUpdate(u.id, { banned: !u.banned })}
                              className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-500/10"
                            >
                              {u.banned ? 'رفع مسدودیت' : 'مسدود کردن'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'audit' && (
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/[0.08] dark:bg-[#0c1410]">
                  <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
                    <Users className="h-4 w-4 brand-text" />
                    <span>تراکنش‌ها</span>
                  </h2>
                  {transactions.length === 0 ? (
                    <p className="text-sm text-slate-500">تراکنشی ثبت نشده است.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="border-b border-slate-200 text-slate-500 dark:border-white/10">
                          <tr>
                            <th className="py-2">سفارش</th>
                            <th className="py-2">کاربر</th>
                            <th className="py-2">مبلغ</th>
                            <th className="py-2">وضعیت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-white/[0.05]">
                          {transactions.map((t) => (
                            <tr key={t.id}>
                              <td className="py-2 font-mono tabular-nums">{t.orderId}</td>
                              <td className="py-2">{t.userDisplayName}</td>
                              <td className="py-2 tabular-nums">{formatToman(t.amountToman)}</td>
                              <td className="py-2">{t.status === 'paid' ? 'تاییدشده' : t.status === 'pending' ? 'انتظار' : 'ناموفق'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-white/[0.08] dark:bg-[#0c1410]">
                  <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
                    <Shield className="h-4 w-4 brand-text" />
                    <span>گزارش امنیتی و رویدادها</span>
                  </h2>
                  <div className="max-h-[420px] space-y-3 overflow-y-auto">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="border-b border-slate-200 pb-2.5 text-xs dark:border-white/[0.06]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{log.action}</span>
                          <span className="tabular-nums text-slate-400">{formatDateFa(log.createdAt)}</span>
                        </div>
                        <p className="mt-1 text-slate-500 dark:text-slate-400">
                          {log.actorName} · {log.target} · {log.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'deploy' && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-white/[0.08] dark:bg-[#0c1410]">
                <div className="mb-4 flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                  <Server className="h-5 w-5" />
                  <span className="text-sm font-semibold">آماده استقرار سریع روی سرویس‌های PaaS</span>
                </div>
                <DeployGuide onBack={() => setTab('overview')} embedded />
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
