import type { GatewayStatusInfo, PaymentGatewayId, PaymentTransaction } from '../src/types';
import { verifyHmacSignature } from './security';

const ABAN_BASE_URL = 'https://api.abangateway.ir/api/v1';
const ZARINPAL_PROD_BASE = 'https://api.zarinpal.com/pg/v4/payment';
const ZARINPAL_SANDBOX_BASE = 'https://sandbox.zarinpal.com/pg/v4/payment';
const ZIBAL_BASE_URL = 'https://gateway.zibal.ir/v1';

export function getGatewayStatuses(baseUrl: string): GatewayStatusInfo[] {
  const abanKey = process.env.ABANGATEWAY_API_KEY?.trim() || '';
  const abanIsLive = abanKey.startsWith('ag_live_');
  const abanIsTest = abanKey.startsWith('ag_test_');
  const zpMerchant = process.env.ZARINPAL_MERCHANT_ID?.trim() || '';
  const zpSandbox = (process.env.ZARINPAL_SANDBOX || 'true').toLowerCase() !== 'false';
  const zibalMerchant = process.env.ZIBAL_MERCHANT?.trim() || '';

  return [
    {
      id: 'abangateway',
      name: 'آبان گیت‌وی (AbanGateway)',
      description: 'درگاه کارت‌به‌کارت هوشمند با تطبیق خودکار پیامک بانکی، مبلغ یکتا (payable_rial) و وب‌هوک امضاشده HMAC-SHA256.',
      configured: Boolean(abanKey),
      mode: abanIsLive ? 'live' : 'sandbox',
      endpoint: `${ABAN_BASE_URL}/invoices`,
      webhookUrl: `${baseUrl}/api/payments/webhook/abangateway`,
      envVars: ['ABANGATEWAY_API_KEY', 'ABANGATEWAY_WEBHOOK_SECRET'],
      notes: [
        abanIsTest ? 'کلید تست (ag_test_) متصل است؛ امکان شبیه‌سازی پرداخت فعال است.' : abanIsLive ? 'کلید عملیاتی (ag_live_) متصل است.' : 'کلید در متغیر محیطی تنظیم نشده؛ حالت سندباکس محلی فعال است.',
        'مطابق مستندات رسمی آبان گیت‌وی، همیشه payable_rial به کاربر نمایش داده می‌شود نه amount_rial.',
        'امضای وب‌هوک با HMAC-SHA256 روی بدنه خام (Raw Body) و مقایسه زمان‌ثابت بررسی می‌شود.',
        'پاسخ already_verified به عنوان موفقیت (Idempotent) مدیریت می‌شود.',
      ],
    },
    {
      id: 'zarinpal',
      name: 'زرین‌پال (ZarinPal v4)',
      description: 'درگاه شاپرکی زرین‌پال نسخه ۴ با درخواست Authority و تایید سمت سرور در بازگشت از درگاه.',
      configured: Boolean(zpMerchant),
      mode: zpMerchant && !zpSandbox ? 'live' : 'sandbox',
      endpoint: `${zpSandbox ? ZARINPAL_SANDBOX_BASE : ZARINPAL_PROD_BASE}/request.json`,
      webhookUrl: `${baseUrl}/api/payments/callback/zarinpal`,
      envVars: ['ZARINPAL_MERCHANT_ID', 'ZARINPAL_SANDBOX'],
      notes: [
        zpMerchant ? (zpSandbox ? 'مرچنت متصل است (محیط سندباکس).' : 'مرچنت در محیط عملیاتی متصل است.') : 'مرچنت‌کد در متغیر محیطی تنظیم نشده؛ حالت سندباکس محلی فعال است.',
        'مبلغ تراکنش به ریال و مستقیماً از رکورد پلن در سرور خوانده می‌شود.',
      ],
    },
    {
      id: 'zibal',
      name: 'زیبال (Zibal v1)',
      description: 'درگاه پرداخت اینترنتی زیبال نسخه ۱ با صدور trackId و تایید نهایی تراکنش از طریق سرور.',
      configured: Boolean(zibalMerchant),
      mode: zibalMerchant && zibalMerchant !== 'zibal' ? 'live' : 'sandbox',
      endpoint: `${ZIBAL_BASE_URL}/request`,
      webhookUrl: `${baseUrl}/api/payments/callback/zibal`,
      envVars: ['ZIBAL_MERCHANT'],
      notes: [
        zibalMerchant ? `مرچنت زیبال تنظیم شده (${zibalMerchant === 'zibal' ? 'سندباکس تست' : 'عملیاتی'}).` : 'مرچنت زیبال تنظیم نشده؛ حالت سندباکس محلی فعال است.',
        'پس از بازگشت کاربر از بانک، verify فقط از سرور انجام می‌شود.',
      ],
    },
  ];
}

export interface CreatePaymentResult {
  mode: 'live' | 'sandbox';
  paymentUrl: string | null;
  invoiceId: string | null;
  gatewayRef: string | null;
  payableRial: number;
  note: string;
}

export async function initiateGatewayPayment(params: {
  gateway: PaymentGatewayId;
  transaction: PaymentTransaction;
  userEmail: string;
  baseUrl: string;
}): Promise<CreatePaymentResult> {
  const { gateway, transaction, userEmail, baseUrl } = params;
  const amountRial = Math.round(transaction.amountToman * 10);

  if (gateway === 'abangateway') {
    const apiKey = process.env.ABANGATEWAY_API_KEY?.trim() || '';
    if (!apiKey) {
      // Unique small Rial delta mimicking AbanGateway collision-avoidance formula
      const uniqueDelta = ((Date.now() % 490) + 11) * 1;
      return {
        mode: 'sandbox',
        paymentUrl: null,
        invoiceId: `inv_sbx_${transaction.orderId}`,
        gatewayRef: `ABAN-SBX-${transaction.orderId}`,
        payableRial: amountRial + uniqueDelta,
        note: 'حالت آزمایشی (Sandbox): کلید ABANGATEWAY_API_KEY تنظیم نشده است. مبلغ یکتای payable_rial برای آزمایش محاسبه شد.',
      };
    }

    const callbackUrl = `${baseUrl}/?payment_result=abangateway&order_id=${encodeURIComponent(transaction.orderId)}`;
    const response = await fetch(`${ABAN_BASE_URL}/invoices`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        amount_rial: amountRial,
        amount_toman: transaction.amountToman,
        order_id: transaction.orderId,
        callback_url: callbackUrl,
        description: `خرید اشتراک ${transaction.planName} در پژواک`,
        customer_email: userEmail,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    if (!response.ok) {
      throw new Error(data?.message || data?.error || 'خطا در ایجاد فاکتور در آبان گیت‌وی.');
    }

    const invoice = data.data || data;
    const payableRial = Number(invoice.payable_rial ?? invoice.amount_rial ?? amountRial);
    return {
      mode: apiKey.startsWith('ag_live_') ? 'live' : 'sandbox',
      paymentUrl: typeof invoice.payment_url === 'string' ? invoice.payment_url : typeof invoice.checkout_url === 'string' ? invoice.checkout_url : null,
      invoiceId: invoice.id != null ? String(invoice.id) : null,
      gatewayRef: invoice.id != null ? String(invoice.id) : transaction.orderId,
      payableRial: Number.isFinite(payableRial) && payableRial > 0 ? payableRial : amountRial,
      note: apiKey.startsWith('ag_test_')
        ? 'فاکتور در محیط تست آبان گیت‌وی (ag_test_) صادر شد. همیشه مبلغ دقیق payable_rial را پرداخت کنید.'
        : 'فاکتور آبان گیت‌وی صادر شد. برای تایید خودکار، دقیقاً مبلغ payable_rial را واریز کنید.',
    };
  }

  if (gateway === 'zarinpal') {
    const merchantId = process.env.ZARINPAL_MERCHANT_ID?.trim() || '';
    const isSandbox = (process.env.ZARINPAL_SANDBOX || 'true').toLowerCase() !== 'false';
    if (!merchantId) {
      return {
        mode: 'sandbox',
        paymentUrl: null,
        invoiceId: `zp_sbx_${transaction.orderId}`,
        gatewayRef: `A000000000000000000000000000${String(Date.now()).slice(-8)}`,
        payableRial: amountRial,
        note: 'حالت آزمایشی (Sandbox): متغیر ZARINPAL_MERCHANT_ID تنظیم نشده است.',
      };
    }

    const apiBase = isSandbox ? ZARINPAL_SANDBOX_BASE : ZARINPAL_PROD_BASE;
    const payHost = isSandbox ? 'https://sandbox.zarinpal.com/pg/StartPay' : 'https://www.zarinpal.com/pg/StartPay';
    const callbackUrl = `${baseUrl}/api/payments/callback/zarinpal?order_id=${encodeURIComponent(transaction.orderId)}`;

    const response = await fetch(`${apiBase}/request.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: merchantId,
        amount: amountRial,
        callback_url: callbackUrl,
        description: `خرید اشتراک ${transaction.planName} در پژواک`,
        metadata: { email: userEmail, order_id: transaction.orderId },
      }),
    });

    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    const authority = data?.data?.authority;
    if (!response.ok || !authority || data?.data?.code !== 100) {
      throw new Error(data?.errors?.message || 'خطا در اتصال به درگاه زرین‌پال.');
    }

    return {
      mode: isSandbox ? 'sandbox' : 'live',
      paymentUrl: `${payHost}/${encodeURIComponent(String(authority))}`,
      invoiceId: String(authority),
      gatewayRef: String(authority),
      payableRial: amountRial,
      note: 'در حال انتقال به درگاه امن زرین‌پال.',
    };
  }

  // Zibal v1
  const merchant = process.env.ZIBAL_MERCHANT?.trim() || '';
  if (!merchant) {
    return {
      mode: 'sandbox',
      paymentUrl: null,
      invoiceId: `zb_sbx_${transaction.orderId}`,
      gatewayRef: String(Math.floor(1000000000 + Math.random() * 8999999999)),
      payableRial: amountRial,
      note: 'حالت آزمایشی (Sandbox): متغیر ZIBAL_MERCHANT تنظیم نشده است.',
    };
  }

  const callbackUrl = `${baseUrl}/api/payments/callback/zibal?order_id=${encodeURIComponent(transaction.orderId)}`;
  const response = await fetch(`${ZIBAL_BASE_URL}/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      merchant,
      amount: amountRial,
      callbackUrl,
      orderId: transaction.orderId,
      description: `خرید اشتراک ${transaction.planName} در پژواک`,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || data?.result !== 100 || !data?.trackId) {
    throw new Error(data?.message || 'خطا در اتصال به درگاه زیبال.');
  }

  return {
    mode: merchant === 'zibal' ? 'sandbox' : 'live',
    paymentUrl: `https://gateway.zibal.ir/start/${encodeURIComponent(String(data.trackId))}`,
    invoiceId: String(data.trackId),
    gatewayRef: String(data.trackId),
    payableRial: amountRial,
    note: 'در حال انتقال به درگاه زیبال.',
  };
}

export async function verifyZarinpal(amountRial: number, authority: string): Promise<{ ok: boolean; refId?: string; message: string }> {
  const merchantId = process.env.ZARINPAL_MERCHANT_ID?.trim() || '';
  const isSandbox = (process.env.ZARINPAL_SANDBOX || 'true').toLowerCase() !== 'false';
  if (!merchantId) return { ok: false, message: 'مرچنت زرین‌پال تنظیم نشده است.' };

  const apiBase = isSandbox ? ZARINPAL_SANDBOX_BASE : ZARINPAL_PROD_BASE;
  const response = await fetch(`${apiBase}/verify.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ merchant_id: merchantId, amount: amountRial, authority }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  const code = Number(data?.data?.code);
  if (code === 100 || code === 101) {
    return { ok: true, refId: String(data?.data?.ref_id || authority), message: code === 101 ? 'تراکنش قبلاً تایید شده بود.' : 'پرداخت زرین‌پال تایید شد.' };
  }
  return { ok: false, message: data?.errors?.message || 'پرداخت زرین‌پال تایید نشد.' };
}

export async function verifyZibal(trackId: string): Promise<{ ok: boolean; refId?: string; message: string }> {
  const merchant = process.env.ZIBAL_MERCHANT?.trim() || '';
  if (!merchant) return { ok: false, message: 'مرچنت زیبال تنظیم نشده است.' };

  const response = await fetch(`${ZIBAL_BASE_URL}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ merchant, trackId: Number(trackId) }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  const result = Number(data?.result);
  if (result === 100 || result === 201) {
    return { ok: true, refId: String(data?.refNumber || trackId), message: result === 201 ? 'تراکنش قبلاً تایید شده بود.' : 'پرداخت زیبال تایید شد.' };
  }
  return { ok: false, message: data?.message || 'پرداخت زیبال تایید نشد.' };
}

export async function simulateAbanTestPayment(invoiceId: string): Promise<{ ok: boolean; message: string }> {
  const apiKey = process.env.ABANGATEWAY_API_KEY?.trim() || '';
  if (!apiKey.startsWith('ag_test_')) {
    return { ok: false, message: 'شبیه‌سازی فقط با کلید ag_test_ مجاز است.' };
  }
  const response = await fetch(`${ABAN_BASE_URL}/invoices/${encodeURIComponent(invoiceId)}/simulate-payment`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    return { ok: false, message: data?.message || 'خطا در شبیه‌سازی پرداخت تست آبان گیت‌وی.' };
  }
  return { ok: true, message: 'پرداخت تست آبان گیت‌وی شبیه‌سازی شد.' };
}

export async function fetchAbanInvoice(invoiceId: string): Promise<Record<string, any> | null> {
  const apiKey = process.env.ABANGATEWAY_API_KEY?.trim() || '';
  if (!apiKey) return null;
  try {
    const response = await fetch(`${ABAN_BASE_URL}/invoices/${encodeURIComponent(invoiceId)}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
    if (!response.ok) return null;
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    return data.data || data;
  } catch {
    return null;
  }
}

export function verifyAbanWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  const secret = process.env.ABANGATEWAY_WEBHOOK_SECRET?.trim() || '';
  if (!secret) return false;
  return verifyHmacSignature(rawBody, signatureHeader, secret);
}
