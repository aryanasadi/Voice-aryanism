import { useState } from 'react';
import { Check, CheckCircle2, Copy, CreditCard, ExternalLink, ShieldCheck, X } from 'lucide-react';
import type { PaymentGatewayId, PaymentTransaction, SafeUser, SubscriptionPlan } from '../types';
import { apiFetch, copyToClipboard, formatRial, formatToman } from '../lib/api';

interface CheckoutModalProps {
  plan: SubscriptionPlan | null;
  onClose: () => void;
  onSuccess: (updatedUser: SafeUser, tx: PaymentTransaction) => void;
}

const GATEWAYS: Array<{ id: PaymentGatewayId; title: string; subtitle: string }> = [
  {
    id: 'abangateway',
    title: 'آبان گیت‌وی',
    subtitle: 'کارت‌به‌کارت هوشمند با تایید خودکار پیامک و payable_rial',
  },
  {
    id: 'zarinpal',
    title: 'زرین‌پال (نسخه ۴)',
    subtitle: 'پرداخت اینترنتی شاپرکی با تایید سمت سرور',
  },
  {
    id: 'zibal',
    title: 'زیبال (نسخه ۱)',
    subtitle: 'درگاه بانکی سریع با کد پیگیری trackId',
  },
];

export function CheckoutModal({ plan, onClose, onSuccess }: CheckoutModalProps) {
  const [gateway, setGateway] = useState<PaymentGatewayId>('abangateway');
  const [tx, setTx] = useState<PaymentTransaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  if (!plan) return null;

  async function handleCreatePayment() {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ transaction: PaymentTransaction }>('/api/payments/create', {
        method: 'POST',
        body: JSON.stringify({ planId: plan!.id, gateway }),
      });
      setTx(res.transaction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ایجاد تراکنش ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmSandbox() {
    if (!tx) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ transaction: PaymentTransaction; user: SafeUser }>(
        '/api/payments/sandbox-confirm',
        {
          method: 'POST',
          body: JSON.stringify({ transactionId: tx.id }),
        }
      );
      setTx(res.transaction);
      onSuccess(res.user, res.transaction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تایید آزمایشی ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyAmount(value: string) {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="پرداخت اشتراک"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-emerald-950/80 dark:bg-[#0d1612] dark:text-[#eef5f0]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">فعال‌سازی اشتراک {plan.name}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              مبلغ قابل پرداخت: <strong className="tabular-nums text-slate-900 dark:text-white">{formatToman(plan.priceToman)}</strong> · اعتبار {plan.durationDays.toLocaleString('fa-IR')} روزه
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-white/5 dark:hover:text-white"
            aria-label="بستن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        {!tx ? (
          <div className="mt-5 space-y-4">
            <div className="space-y-2.5">
              {GATEWAYS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGateway(item.id)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-4 text-right transition-colors ${
                    gateway === item.id
                      ? 'border-emerald-500 bg-emerald-500/[0.08]'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <CreditCard className={`mt-0.5 h-5 w-5 shrink-0 ${gateway === item.id ? 'brand-text' : 'text-slate-400'}`} />
                  <div>
                    <p className="text-sm font-semibold">{item.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.subtitle}</p>
                  </div>
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleCreatePayment}
              className="brand-bg flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition-colors disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{busy ? 'در حال ایجاد فاکتور...' : 'صدور فاکتور امن و ادامه'}</span>
            </button>
          </div>
        ) : tx.status === 'paid' ? (
          <div className="mt-6 space-y-4 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            <h3 className="text-lg font-bold">پرداخت تایید و اشتراک فعال شد</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              شماره سفارش: <span className="font-mono tabular-nums">{tx.orderId}</span>
            </p>
            <button
              type="button"
              onClick={onClose}
              className="brand-bg w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
            >
              بازگشت به پژواک
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-black/30">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>شماره سفارش</span>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">{tx.orderId}</span>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-white/10">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {tx.gateway === 'abangateway'
                      ? 'مبلغ دقیق واریزی (payable_rial)'
                      : 'مبلغ فاکتور (ریال)'}
                  </p>
                  <p className="mt-0.5 tabular-nums text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                    {formatRial(tx.payableRial)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyAmount(String(tx.payableRial))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/10"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copied ? 'کپی شد' : 'کپی مبلغ'}</span>
                </button>
              </div>

              {tx.gateway === 'abangateway' && (
                <p className="mt-2.5 text-xs leading-6 text-amber-700 dark:text-amber-300">
                  مطابق مستندات آبان گیت‌وی، حتماً دقیقاً همین مبلغ یکتای <strong>payable_rial</strong> را واریز کنید تا تطبیق خودکار پیامک بانکی بدون خطا انجام شود.
                </p>
              )}

              {tx.note && (
                <p className="mt-2 text-xs leading-6 text-slate-500 dark:text-slate-400">{tx.note}</p>
              )}
            </div>

            {tx.paymentUrl && /^https?:\/\//i.test(tx.paymentUrl) && (
              <a
                href={tx.paymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="brand-bg flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
              >
                <span>انتقال به صفحه درگاه بانکی</span>
                <ExternalLink className="h-4 w-4" />
              </a>
            )}

            {tx.mode === 'sandbox' && (
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmSandbox}
                className="w-full rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 disabled:opacity-60 dark:text-emerald-300"
              >
                {busy ? 'در حال شبیه‌سازی تایید...' : 'شبیه‌سازی پرداخت موفق (حالت آزمایشی)'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
