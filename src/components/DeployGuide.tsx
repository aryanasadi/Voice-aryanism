import { ArrowRight, Check, Copy, Server, Shield, Terminal } from 'lucide-react';
import { useState } from 'react';
import { copyToClipboard } from '../lib/api';

interface DeployGuideProps {
  onBack: () => void;
  embedded?: boolean;
}

const ENV_SAMPLE = `APP_URL=https://chat.yourdomain.ir
PORT=3000
SESSION_SECRET=یک_رشته_تصادفی_طولانی_حداقل_۳۲_کاراکتر

# تنظیمات اتصال PostgreSQL (روی لیارا، همروش، Render یا Cloud SQL)
SQL_HOST=your-postgres-host
SQL_USER=your-postgres-user
SQL_PASSWORD=your-postgres-password
SQL_DB_NAME=pazhvak_db

# درگاه آبان گیت‌وی (برای تست از ag_test_ و برای واقعی از ag_live_ استفاده کنید)
ABANGATEWAY_API_KEY=ag_live_xxxxxxxxxxxx
ABANGATEWAY_WEBHOOK_SECRET=whsec_xxxxxxxxxxxx

# درگاه زرین‌پال نسخه ۴
ZARINPAL_MERCHANT_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
ZARINPAL_SANDBOX=false

# درگاه زیبال نسخه ۱
ZIBAL_MERCHANT=xxxxxxxxxxxx`;

const VPS_COMMANDS = `# ۱. نصب Node.js 22 روی اوبونتو
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# ۲. دریافت پروژه و نصب پکیج‌ها
npm install

# ۳. ساخت نسخه نهایی (Production)
npm run build

# ۴. اجرای دائم با PM2
sudo npm install -g pm2
pm2 start npm --name "pazhvak" -- start
pm2 save && pm2 startup`;

const DOCKER_COMMANDS = `docker build -t pazhvak .
docker run -d --name pazhvak -p 3000:3000 \\
  -v pazhvak_data:/app/data \\
  --env-file .env \\
  --restart unless-stopped \\
  pazhvak`;

export function DeployGuide({ onBack, embedded = false }: DeployGuideProps) {
  const [platform, setPlatform] = useState<'liara' | 'render' | 'vps' | 'docker'>('liara');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function handleCopy(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'min-h-screen bg-slate-50 px-6 py-10 text-slate-900 dark:bg-[#070d0a] dark:text-[#eef5f0]'}>
      <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6'}>
        {!embedded && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition-colors hover:text-emerald-500 dark:text-slate-300"
          >
            <ArrowRight className="h-4 w-4" />
            <span>بازگشت</span>
          </button>
        )}

        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            راهنمای گام‌به‌گام نصب و بالا آوردن پژواک (مناسب مبتدی)
          </h1>
          <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-400">
            پروژه با فایل‌های آماده PaaS شامل <code className="font-mono">liara.json</code>،{' '}
            <code className="font-mono">render.yaml</code>، <code className="font-mono">Dockerfile</code> و{' '}
            <code className="font-mono">Procfile</code> تحویل داده شده و به دیتابیس خارجی نیازی ندارد.
          </p>
        </div>

        {/* Platform Switcher */}
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-white/[0.04]">
          {[
            { id: 'liara', label: 'لیارا (آسان‌ترین در ایران)' },
            { id: 'render', label: 'Render / Railway' },
            { id: 'docker', label: 'Docker' },
            { id: 'vps', label: 'سرور شخصی (VPS)' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPlatform(item.id as typeof platform)}
              className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                platform === item.id
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-[#17261f] dark:text-emerald-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Step-by-Step Content */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-white/[0.08] dark:bg-[#0c1410]">
          {platform === 'liara' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <Server className="h-5 w-5" />
                <h2 className="text-lg font-bold">استقرار در ۳ دقیقه روی لیارا (Liara)</h2>
              </div>
              <ol className="list-decimal space-y-3 pr-5 text-sm leading-7 text-slate-700 dark:text-slate-300">
                <li>وارد پنل لیارا شوید و از بخش <strong>برنامه‌ها</strong> یک برنامه جدید با پلتفرم <strong>Node.js</strong> بسازید.</li>
                <li>یک دیسک (Disk) به نام <code className="font-mono">pazhvak-data</code> بسازید تا پیام‌ها، چنل‌ها و کاربران با ری‌استارت شدن پاک نشوند (در <code className="font-mono">liara.json</code> مسیر <code className="font-mono">data</code> تنظیم شده است).</li>
                <li>از بخش <strong>متغیرهای محیطی</strong>، کلیدهای درگاه پرداخت (آبان گیت‌وی، زرین‌پال یا زیبال) و <code className="font-mono">APP_URL</code> را وارد کنید.</li>
                <li>فایل‌های پروژه را به گیت‌هاب متصل کنید یا با Liara CLI دستور زیر را بزنید:</li>
              </ol>
              <div className="relative rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs text-emerald-300 dark:border-white/10" dir="ltr">
                <button
                  type="button"
                  onClick={() => handleCopy('liara', 'npm i -g @liara/cli\nliara login\nliara deploy --port 3000')}
                  className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20"
                >
                  {copiedKey === 'liara' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>کپی</span>
                </button>
                <pre className="overflow-x-auto pr-16">{`npm i -g @liara/cli\nliara login\nliara deploy --port 3000`}</pre>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                همین پروژه روی سرویس‌های همروش و آروان‌کلود هم دقیقاً با فایل <code className="font-mono">Dockerfile</code> اجرا می‌شود.
              </p>
            </div>
          )}

          {platform === 'render' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <Server className="h-5 w-5" />
                <h2 className="text-lg font-bold">استقرار روی Render یا Railway</h2>
              </div>
              <ol className="list-decimal space-y-3 pr-5 text-sm leading-7 text-slate-700 dark:text-slate-300">
                <li>پروژه را در یک مخزن (Repository) خصوصی در GitHub قرار دهید.</li>
                <li>در Render گزینه <strong>New → Blueprint</strong> را بزنید؛ فایل <code className="font-mono">render.yaml</code> خودکار خوانده می‌شود و دیسک دائمی و متغیرها را می‌سازد.</li>
                <li>در Railway فقط مخزن را انتخاب کنید؛ فایل <code className="font-mono">Procfile</code> به صورت خودکار اجرا می‌شود و یک Volume به مسیر <code className="font-mono">/app/data</code> متصل کنید.</li>
                <li>پشتیبانی کامل از WebSocket و SSL رایگان (لازم برای میکروفون، دوربین و شیر اسکرین) به صورت پیش‌فرض فعال است.</li>
              </ol>
            </div>
          )}

          {platform === 'docker' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <Terminal className="h-5 w-5" />
                <h2 className="text-lg font-bold">اجرا با Docker روی هر سروری</h2>
              </div>
              <div className="relative rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs text-emerald-300 dark:border-white/10" dir="ltr">
                <button
                  type="button"
                  onClick={() => handleCopy('docker', DOCKER_COMMANDS)}
                  className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20"
                >
                  {copiedKey === 'docker' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>کپی</span>
                </button>
                <pre className="overflow-x-auto pr-16">{DOCKER_COMMANDS}</pre>
              </div>
            </div>
          )}

          {platform === 'vps' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <Terminal className="h-5 w-5" />
                <h2 className="text-lg font-bold">نصب روی سرور شخصی (VPS اوبونتو)</h2>
              </div>
              <div className="relative rounded-xl border border-slate-200 bg-slate-950 p-4 font-mono text-xs text-emerald-300 dark:border-white/10" dir="ltr">
                <button
                  type="button"
                  onClick={() => handleCopy('vps', VPS_COMMANDS)}
                  className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20"
                >
                  {copiedKey === 'vps' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>کپی</span>
                </button>
                <pre className="overflow-x-auto pr-16">{VPS_COMMANDS}</pre>
              </div>
              <p className="text-xs leading-6 text-slate-500 dark:text-slate-400">
                مهم: برای فعال شدن میکروفون، دوربین و شیر اسکرین در مرورگر، حتماً دامنه خود را با Nginx یا Caddy به{' '}
                <strong>HTTPS</strong> متصل کنید.
              </p>
            </div>
          )}
        </div>

        {/* Environment Variables Reference */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-white/[0.08] dark:bg-[#0c1410]">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Shield className="h-5 w-5 brand-text" />
              <h2 className="text-lg font-bold">نمونه متغیرهای محیطی (.env)</h2>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('env', ENV_SAMPLE)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-white/15 dark:hover:bg-white/5"
            >
              {copiedKey === 'env' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'env' ? 'کپی شد' : 'کپی .env'}</span>
            </button>
          </div>
          <pre
            dir="ltr"
            className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-6 text-emerald-200"
          >
            {ENV_SAMPLE}
          </pre>
          <p className="mt-3 text-xs leading-6 text-slate-500 dark:text-slate-400">
            پس از راه‌اندازی سایت، آدرس وب‌هوک آبان گیت‌وی شما می‌شود:{' '}
            <code className="font-mono" dir="ltr">https://YOUR_DOMAIN/api/payments/webhook/abangateway</code>
          </p>
        </div>
      </div>
    </div>
  );
}
