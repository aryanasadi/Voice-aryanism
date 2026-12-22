import { useCallback, useEffect, useState } from 'react';
import type { AccentTheme, BootstrapInfo, SafeUser, SubscriptionPlan } from './types';
import { apiFetch, setAuthToken } from './lib/api';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { Workspace } from './components/Workspace';
import { AdminPanel } from './components/AdminPanel';
import { DeployGuide } from './components/DeployGuide';
import { CheckoutModal } from './components/CheckoutModal';

type ViewMode = 'landing' | 'workspace' | 'admin' | 'deploy';

export default function App() {
  const [view, setView] = useState<ViewMode>('landing');
  const [bootstrap, setBootstrap] = useState<BootstrapInfo | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [isPremium, setIsPremium] = useState(false);
  const [isDark, setIsDark] = useState(true); // Dark mode default
  const [accent, setAccent] = useState<AccentTheme>('emerald');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'claim-admin'>('register');
  const [checkoutPlan, setCheckoutPlan] = useState<SubscriptionPlan | null>(null);
  const [paymentBanner, setPaymentBanner] = useState<{ type: 'success' | 'failed'; text: string } | null>(null);
  const [workspaceRefreshSignal, setWorkspaceRefreshSignal] = useState(0);

  // Sync theme & green brand accent spectrum onto <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.setAttribute('data-accent', accent);
  }, [isDark, accent]);

  const loadPublic = useCallback(async () => {
    try {
      const [boot, planRes] = await Promise.all([
        apiFetch<BootstrapInfo>('/api/bootstrap'),
        apiFetch<{ plans: SubscriptionPlan[] }>('/api/plans'),
      ]);
      setBootstrap(boot);
      setPlans(planRes.plans);
    } catch {}
  }, []);

  useEffect(() => {
    loadPublic();
    const params = new URLSearchParams(window.location.search);
    const result = params.get('payment_result');
    const orderId = params.get('order_id');
    if (result === 'success') {
      setPaymentBanner({
        type: 'success',
        text: `پرداخت سفارش ${orderId || ''} با موفقیت تایید شد و اشتراک شما فعال گردید.`,
      });
      window.history.replaceState({}, '', window.location.pathname);
    } else if (result === 'failed') {
      setPaymentBanner({
        type: 'failed',
        text: `پرداخت سفارش ${orderId || ''} ناموفق بود یا لغو شد.`,
      });
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [loadPublic]);

  function handleOpenAuth(mode: 'login' | 'register' | 'claim-admin') {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }

  function handleAuthenticated(loggedInUser: SafeUser) {
    setUser(loggedInUser);
    setIsDark(loggedInUser.preferences.theme !== 'light');
    setAccent(loggedInUser.preferences.accent || 'emerald');
    setIsPremium(
      loggedInUser.role === 'admin' ||
        Boolean(
          loggedInUser.planId &&
            loggedInUser.planId !== 'plan_free' &&
            loggedInUser.planExpiresAt &&
            new Date(loggedInUser.planExpiresAt).getTime() > Date.now()
        )
    );
    setAuthModalOpen(false);
    setView('workspace');
    loadPublic();
  }

  function handleUserUpdated(updated: SafeUser, premiumFlag: boolean) {
    setUser(updated);
    setIsPremium(premiumFlag);
    setIsDark(updated.preferences.theme !== 'light');
    setAccent(updated.preferences.accent || 'emerald');
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    setAuthToken(null);
    setUser(null);
    setIsPremium(false);
    setView('landing');
  }

  function handleSelectPlan(plan: SubscriptionPlan) {
    if (plan.priceToman === 0) {
      if (user) {
        setView('workspace');
      } else {
        handleOpenAuth('register');
      }
      return;
    }
    if (!user) {
      handleOpenAuth('register');
      return;
    }
    setCheckoutPlan(plan);
  }

  return (
    <div className="min-h-screen">
      {paymentBanner && (
        <div
          className={`fixed bottom-4 left-4 right-4 z-[60] mx-auto max-w-lg rounded-xl border px-4 py-3 text-sm shadow-xl ${
            paymentBanner.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-950 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950 text-rose-200'
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <span>{paymentBanner.text}</span>
            <button
              type="button"
              onClick={() => setPaymentBanner(null)}
              className="text-xs underline underline-offset-4"
            >
              بستن
            </button>
          </div>
        </div>
      )}

      {view === 'deploy' ? (
        <DeployGuide onBack={() => setView(user ? 'workspace' : 'landing')} />
      ) : view === 'admin' && user?.role === 'admin' ? (
        <AdminPanel
          onBack={() => setView('workspace')}
          onWorkspaceRefresh={() => {
            setWorkspaceRefreshSignal((n) => n + 1);
            loadPublic();
          }}
        />
      ) : view === 'workspace' && user ? (
        <Workspace
          user={user}
          isPremium={isPremium}
          plans={plans}
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onUserUpdated={handleUserUpdated}
          onOpenAdmin={() => setView('admin')}
          onOpenDeployGuide={() => setView('deploy')}
          onOpenCheckout={(plan) => setCheckoutPlan(plan)}
          onLogout={handleLogout}
          refreshSignal={workspaceRefreshSignal}
        />
      ) : (
        <LandingPage
          bootstrap={bootstrap}
          plans={plans}
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onOpenAuth={handleOpenAuth}
          onOpenDeployGuide={() => setView('deploy')}
          onSelectPlan={handleSelectPlan}
        />
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authModalMode}
        needsAdminSetup={Boolean(bootstrap?.needsAdminSetup)}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(u) => handleAuthenticated(u)}
      />

      <CheckoutModal
        plan={checkoutPlan}
        onClose={() => setCheckoutPlan(null)}
        onSuccess={(updatedUser) => {
          handleUserUpdated(updatedUser, true);
          setWorkspaceRefreshSignal((n) => n + 1);
          setPaymentBanner({
            type: 'success',
            text: 'پرداخت با موفقیت تایید شد و امکانات پرو فعال گردید.',
          });
        }}
      />
    </div>
  );
}
