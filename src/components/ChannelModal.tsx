import { useState, type FormEvent } from 'react';
import { Hash, Lock, Video, Volume2, X } from 'lucide-react';
import type { Channel, ChannelType } from '../types';
import { apiFetch } from '../lib/api';

interface MemberItem {
  id: string;
  displayName: string;
  username: string;
}

interface ChannelModalProps {
  isOpen: boolean;
  isAdmin: boolean;
  members: MemberItem[];
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}

export function ChannelModal({ isOpen, isAdmin, members, onClose, onCreated }: ChannelModalProps) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [type, setType] = useState<ChannelType>('text');
  const [isPrivate, setIsPrivate] = useState(false);
  const [premiumOnly, setPremiumOnly] = useState(false);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  function toggleMember(id: string) {
    setAllowedUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ channel: Channel }>('/api/channels', {
        method: 'POST',
        body: JSON.stringify({
          name,
          topic,
          type,
          isPrivate,
          premiumOnly: isAdmin ? premiumOnly : false,
          allowedUserIds: isPrivate ? allowedUserIds : [],
        }),
      });
      setName('');
      setTopic('');
      setIsPrivate(false);
      setPremiumOnly(false);
      setAllowedUserIds([]);
      onCreated(res.channel);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ساخت چنل ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="ساخت چنل جدید"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-emerald-950/80 dark:bg-[#0d1612] dark:text-[#eef5f0]">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-bold">ساخت چنل جدید</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"
            aria-label="بستن"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium">نوع چنل</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'text' as const, label: 'متنی', icon: Hash },
                { id: 'voice' as const, label: 'صوتی', icon: Volume2 },
                { id: 'video' as const, label: 'ویدئویی', icon: Video },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setType(item.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                      type === item.id
                        ? 'border-emerald-500 bg-emerald-500/10 brand-text'
                        : 'border-slate-200 dark:border-white/10'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">نام چنل</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثلاً: تیم-طراحی"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium">توضیح کوتاه</label>
            <input
              type="text"
              maxLength={140}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="هدف این چنل را بنویسید..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-black/30"
            />
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-3 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 brand-text" />
              <div>
                <p className="text-sm font-medium">چنل خصوصی</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">فقط شما، مدیر و اعضای انتخاب‌شده دسترسی دارند.</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>

          {isPrivate && members.length > 0 && (
            <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-3 dark:border-white/10">
              <p className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">انتخاب اعضای مجاز</p>
              {members.map((m) => (
                <label key={m.id} className="flex cursor-pointer items-center justify-between text-xs">
                  <span>{m.displayName} <span className="text-slate-400">(@{m.username})</span></span>
                  <input
                    type="checkbox"
                    checked={allowedUserIds.includes(m.id)}
                    onChange={() => toggleMember(m.id)}
                    className="accent-emerald-500"
                  />
                </label>
              ))}
            </div>
          )}

          {isAdmin && (
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs dark:border-white/10">
              <span>محدود به اعضای اشتراک پرو (Premium Only)</span>
              <input
                type="checkbox"
                checked={premiumOnly}
                onChange={(e) => setPremiumOnly(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="brand-bg w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'در حال ساخت...' : 'ایجاد چنل'}
          </button>
        </form>
      </div>
    </div>
  );
}
