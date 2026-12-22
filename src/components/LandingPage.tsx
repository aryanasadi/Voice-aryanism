import { ArrowLeft, Lock, Mic, Monitor, Shield, Users, Video } from 'lucide-react';
import type { BootstrapInfo, SubscriptionPlan } from '../types';
import { formatToman } from '../lib/api';
import { BrandMark } from './BrandMark';

interface LandingPageProps {
  bootstrap: BootstrapInfo | null;
  plans: SubscriptionPlan[];
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenAuth: (mode: 'login' | 'register' | 'claim-admin') => void;
  onOpenDeployGuide: () => void;
  onSelectPlan: (plan: SubscriptionPlan) => void;
}

export function LandingPage({
  bootstrap,
  plans,
  isDark,
  onToggleTheme,
  onOpenAuth,
  onOpenDeployGuide,
  onSelectPlan,
}: LandingPageProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#070d0a] dark:text-[#eef5f0]">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-white/[0.07] dark:bg-[#070d0a]/85">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#top"
            className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-lg font-extrabold tracking-tight text-slate-900 dark:text-white"
          >
            <BrandMark size={28} className="brand-text" />
            <span>پژواک</span>
          </a>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex dark:text-slate-300">
            <a href="#features" className="shrink-0 whitespace-nowrap transition-colors hover:text-emerald-600 dark:hover:text-emerald-300">
              امکانات
            </a>
            <a href="#security" className="shrink-0 whitespace-nowrap transition-colors hover:text-emerald-600 dark:hover:text-emerald-300">
              امنیت
            </a>
            <a href="#pricing" className="shrink-0 whitespace-nowrap transition-colors hover:text-emerald-600 dark:hover:text-emerald-300">
              اشتراک‌ها
            </a>
            <button
              type="button"
              onClick={onOpenDeployGuide}
              className="shrink-0 whitespace-nowrap transition-colors hover:text-emerald-600 dark:hover:text-emerald-300"
            >
              راهنمای نصب
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="shrink-0 whitespace-nowrap transition-colors hover:text-emerald-600 dark:hover:text-emerald-300"
            >
              ورود
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="brand-bg shrink-0 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold text-white transition-colors"
            >
              ثبت‌نام رایگان
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero Split */}
        <section className="mx-auto max-w-6xl px-6 pb-20 pt-14 md:pt-20">
          <div className="grid items-stretch gap-10 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-6">
              <p className="text-xs font-medium text-slate-500 dark:text-emerald-300/80">
                ارتباط تیمی · صوت و تصویر زنده · میزبانی مستقل روی PaaS
              </p>

              <h1
                className="mt-4 text-4xl font-extrabold leading-[1.2] tracking-tight text-slate-900 sm:text-5xl dark:text-white"
                style={{ textWrap: 'balance' }}
              >
                فضای گفت‌وگوی تیمی شما، سریع، شفاف و کاملاً تحت کنترل
              </h1>

              <p className="mt-5 max-w-xl text-base leading-8 text-slate-600 dark:text-slate-300">
                پژواک جایگزینی امن و بومی برای دیسکورد است؛ با اتاق‌های صوتی کم‌تأخیر، نویز کنسلینگ
                چندمرحله‌ای، ویدئوکال گروهی، شیر اسکرین باکیفیت و درگاه‌های پرداخت آبان گیت‌وی،
                زرین‌پال و زیبال.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="brand-bg inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-6 py-3 text-sm font-semibold text-white transition-colors"
                >
                  <span>شروع رایگان و ساخت حساب</span>
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="inline-flex items-center whitespace-nowrap rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 dark:border-white/15 dark:bg-white/[0.03] dark:text-slate-200 dark:hover:bg-white/[0.07]"
                >
                  ورود به پنل
                </button>
              </div>

              {bootstrap?.needsAdminSetup && (
                <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">
                  اولین اجرای سرور است. می‌توانید با{' '}
                  <button
                    type="button"
                    onClick={() => onOpenAuth('claim-admin')}
                    className="font-semibold underline decoration-emerald-500/60 underline-offset-4 hover:text-emerald-600 dark:hover:text-white"
                  >
                    فرم تنظیم مدیر سرور
                  </button>{' '}
                  حساب ادمین اصلی را همین حالا ثبت کنید.
                </div>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[290px] overflow-hidden rounded-2xl border border-slate-200 bg-[#0c1611] dark:border-emerald-900/40">
                <img
                  src="/src/assets/images/feature_screen_collab_1797980915545.jpg"
                  alt="میز کار تاریک با دو نمایشگر برای ویدئوکال، چت تیمی و اشتراک صفحه در پژواک"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#070d0a]/85 via-[#070d0a]/15 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
                  <p className="text-xs text-emerald-300">اتاق همکاری · شیر اسکرین و تماس تصویری</p>
                  <p className="mt-1 text-base font-semibold">
                    اشتراک صفحه ۱۰۸۰p / ۶۰fps همراه با کنترل دسترسی برای چنل‌های خصوصی
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Grounded numeric summary row below hero split */}
          <div className="mt-14 grid grid-cols-2 gap-6 border-y border-slate-200 py-8 sm:grid-cols-4 dark:border-white/[0.08]">
            <div>
              <p className="tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                {bootstrap?.openChannelCount ?? 6}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">چنل عمومی فعال</p>
            </div>
            <div>
              <p className="tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                {bootstrap?.voiceChannelCount ?? 3}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">اتاق صوتی و تصویری</p>
            </div>
            <div>
              <p className="tabular-nums text-2xl font-bold text-slate-900 dark:text-white">۳ درگاه</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">آبان گیت‌وی، زرین‌پال، زیبال</p>
            </div>
            <div>
              <p className="tabular-nums text-2xl font-bold text-slate-900 dark:text-white">۴ حالت</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">پردازش نویز کنسلینگ زنده</p>
            </div>
          </div>
        </section>

        {/* Capabilities Bento */}
        <section id="features" className="mx-auto max-w-6xl px-6 py-16">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              هر آنچه یک تیم حرفه‌ای نیاز دارد
            </h2>
            <p className="mt-3 text-base text-slate-600 dark:text-slate-400">
              طراحی‌شده برای مکالمات روزمره، کلاس‌های آنلاین، گروه‌های برنامه‌نویسی و استریمرها.
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-12">
            {/* Marquee Voice Studio Card */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-7 dark:border-white/[0.08] dark:bg-[#0c1410]">
              <div className="grid h-full sm:grid-cols-12">
                <div className="flex flex-col justify-between p-7 sm:col-span-6">
                  <div>
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">01. پردازش صدا</p>
                    <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
                      ویس چت شفاف با نویز کنسلینگ زنده
                    </h3>
                    <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-400">
                      موتور Web Audio داخلی با فیلتر فرکانس‌های مزاحم، حذف نویز برق ۵۰ هرتز، کمپرسور صدا،
                      گیت هوشمند و حالت استودیویی برای اعضای پرو.
                    </p>
                  </div>
                  <div className="mt-6 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <Mic className="h-4 w-4 brand-text" />
                    <span>تست زنده میکروفون و نمایشگر دسی‌بل در تنظیمات</span>
                  </div>
                </div>
                <div className="relative min-h-[220px] sm:col-span-6">
                  <img
                    src="/src/assets/images/feature_voice_studio_1797980914059.jpg"
                    alt="میکروفون حرفه‌ای استودیویی با نور سبز زمردی"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </div>

            {/* Video & Screen Share */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#0c1410]">
              <div>
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">02. تصویر و ارائه</p>
                <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
                  ویدئوکال و شیر اسکرین مستقیم
                </h3>
                <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-400">
                  ارتباط مستقیم همتا به همتا (WebRTC) با انتخاب کیفیت اشتراک صفحه: استاندارد ۷۲۰p برای همه
                  و ۱۰۸۰p / ۶۰fps برای پلن‌های پریمیوم.
                </p>
              </div>
              <div className="mt-6 flex items-center gap-5 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Video className="h-4 w-4 brand-text" />
                  نمای شبکه‌ای و تمرکز
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Monitor className="h-4 w-4 brand-text" />
                  اشتراک پنجره یا کل صفحه
                </span>
              </div>
            </div>

            {/* Public & Private Channels */}
            <div className="rounded-2xl border border-slate-200 bg-white p-7 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#0c1410]">
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">03. ساختار سرور</p>
              <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
                چنل‌های عمومی، خصوصی و قفل‌شدنی
              </h3>
              <p className="mt-3 text-sm leading-7 text-slate-600 dark:text-slate-400">
                چنل متنی، صوتی یا تصویری بسازید، اعضا را دعوت کنید و در پنل ادمین هر چنلی را با یک کلیک
                ببندید یا دوباره باز کنید.
              </p>
              <div className="mt-5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Users className="h-4 w-4 brand-text" />
                <span>ریپلای، ری‌اکشن، جست‌وجوی پیام و پین کردن</span>
              </div>
            </div>

            {/* Security & Admin Panel */}
            <div id="security" className="rounded-2xl border border-slate-200 bg-white p-7 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#0c1410]">
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">04. امنیت و حاکمیت داده</p>
              <h3 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
                امنیت چندلایه در احراز هویت و درگاه‌های پرداخت
              </h3>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="border-t border-slate-200 pt-3 dark:border-white/[0.07]">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                    <Lock className="h-4 w-4 brand-text" />
                    هش scrypt و نشست‌های ایمن
                  </p>
                  <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-400">
                    توکن‌ها فقط در حافظه مرورگر نگهداری می‌شوند و محدودیت نرخ درخواست روی ورود و API فعال است.
                  </p>
                </div>
                <div className="border-t border-slate-200 pt-3 dark:border-white/[0.07]">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                    <Shield className="h-4 w-4 brand-text" />
                    تایید امضای HMAC وب‌هوک
                  </p>
                  <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-400">
                    تمام کلیدهای آبان گیت‌وی، زرین‌پال و زیبال فقط در سرور نگهداری می‌شوند و پرداخت سمت سرور تایید می‌گردد.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Subscription Plans */}
        <section id="pricing" className="mx-auto max-w-6xl px-6 py-16">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                پلن‌های اشتراک پژواک
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                پرداخت ایمن از طریق آبان گیت‌وی (کارت‌به‌کارت هوشمند)، زرین‌پال و زیبال.
              </p>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              قابل ویرایش و تعریف پلن جدید از پنل ادمین
            </p>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-7 ${
                  plan.highlighted
                    ? 'border-emerald-500/60 bg-emerald-500/[0.05] dark:bg-[#0d1c15]'
                    : 'border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#0c1410]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{plan.name}</h3>
                    {plan.highlighted && (
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        محبوب‌ترین
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{plan.tagline}</p>

                  <div className="mt-6 border-y border-slate-200 py-4 dark:border-white/[0.07]">
                    <p className="tabular-nums text-3xl font-extrabold text-slate-900 dark:text-white">
                      {formatToman(plan.priceToman)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {plan.priceToman === 0
                        ? 'رایگان همیشگی'
                        : `اعتبار ${plan.durationDays.toLocaleString('fa-IR')} روزه`}
                    </p>
                  </div>

                  <ul className="mt-5 space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
                    {plan.perks.map((perk, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1 text-emerald-600 dark:text-emerald-400" aria-hidden="true">
                          •
                        </span>
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectPlan(plan)}
                  className={`mt-8 w-full whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    plan.highlighted
                      ? 'brand-bg text-white'
                      : 'border border-slate-300 text-slate-800 hover:bg-slate-100 dark:border-white/15 dark:text-white dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {plan.priceToman === 0 ? 'شروع رایگان' : `انتخاب ${plan.name}`}
                </button>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="mt-12 border-t border-slate-200 bg-white dark:border-white/[0.08] dark:bg-[#050a08]">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-8 text-sm text-slate-500 sm:flex-row dark:text-slate-400">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
            <BrandMark size={22} className="brand-text" />
            <span>پژواک</span>
            <span className="font-normal text-slate-400">· پلتفرم ارتباط صوتی و متنی تیمی</span>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs">
            <button type="button" onClick={onOpenDeployGuide} className="hover:text-emerald-500">
              راهنمای استقرار روی PaaS
            </button>
            <button type="button" onClick={onToggleTheme} className="hover:text-emerald-500">
              {isDark ? 'حالت روشن' : 'حالت تاریک'}
            </button>
            <button type="button" onClick={() => onOpenAuth('login')} className="hover:text-emerald-500">
              ورود
            </button>
            <span>© {new Date().getFullYear()} پژواک</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
