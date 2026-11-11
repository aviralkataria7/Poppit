'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Check, Loader2, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { dangerButton, primaryButton, secondaryButton, settingsCard, settingsInput } from './settings-nav';

// Settings → Profile: name, photo and time zone, plus deleting the account.

/** Resizes an image file to a square JPEG data URL (center crop). */
async function squarePhoto(file: File, size = 256): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('That image could not be read.'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ProfileForm({ initial }: { initial: { name: string; email: string | null; photo: string | null; timeZone: string | null } }) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [photo, setPhoto] = useState(initial.photo);
  const [timeZone, setTimeZone] = useState(initial.timeZone ?? '');
  const [zones, setZones] = useState<string[]>([]);
  const [browserZone, setBrowserZone] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setBrowserZone(tz);
    setZones(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [tz]);
  }, []);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const res = await fetch('/api/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), photo, timeZone: timeZone || null }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (!res?.ok) return setMessage({ ok: false, text: typeof data?.error === 'string' ? data.error : 'Could not save. Please try again.' });
    setMessage({ ok: true, text: 'Saved.' });
    router.refresh();
  };

  const changed = name.trim() !== initial.name || photo !== initial.photo || (timeZone || null) !== initial.timeZone;

  return (
    <div className="grid gap-6">
      <section className={settingsCard} aria-labelledby="profile-title">
        <h2 id="profile-title" className="font-semibold text-[#20212A]">Profile</h2>
        <p className="mt-0.5 text-sm text-[#20212A]/50">How you appear in Poppit, and the time zone your agents plan in.</p>

        <div className="mt-5 flex flex-wrap items-center gap-4">
          <span className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-3xl bg-[#A98BFF] text-2xl font-bold text-white">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL or provider photo
              <img src={photo} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              (name.trim() || initial.email || 'P').charAt(0).toUpperCase()
            )}
          </span>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => fileRef.current?.click()} className={secondaryButton}>
              <Camera className="size-4" /> {photo ? 'Change photo' : 'Add photo'}
            </button>
            {photo && (
              <button type="button" onClick={() => setPhoto(null)} className={secondaryButton}>
                Remove
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  setPhoto(await squarePhoto(file));
                } catch (err) {
                  setMessage({ ok: false, text: err instanceof Error ? err.message : 'That image could not be used.' });
                }
              }}
            />
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1.5">
            <span className="text-sm font-semibold text-[#20212A]">Name</span>
            <input id="profile-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={cn(settingsInput, 'h-11')} />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-semibold text-[#20212A]">Email</span>
            <input id="profile-email" value={initial.email ?? ''} disabled className={cn(settingsInput, 'h-11')} />
            <span className="text-xs text-[#20212A]/45">Managed by how you sign in.</span>
          </label>
          <label className="grid gap-1.5 sm:col-span-2">
            <span className="text-sm font-semibold text-[#20212A]">Time zone</span>
            <select id="profile-timezone" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className={cn(settingsInput, 'h-11')}>
              <option value="">Use this device’s time zone{browserZone ? ` (${browserZone.replace(/_/g, ' ')})` : ''}</option>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <span className="text-xs text-[#20212A]/45">The Master Agent schedules work in this time zone.</span>
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button type="button" onClick={save} disabled={saving || !changed || !name.trim()} className={primaryButton}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save changes
          </button>
          {message && (
            <span role="status" className={cn('text-sm', message.ok ? 'text-[#1FA97A]' : 'text-[#B42318]')}>
              {message.text}
            </span>
          )}
        </div>
      </section>

      <DeleteAccount />
    </div>
  );
}

function DeleteAccount() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/me', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) {
      setBusy(false);
      return setError(typeof data?.error === 'string' ? data.error : 'Could not delete the account.');
    }
    router.replace('/sign-up');
    router.refresh();
  };

  return (
    <section className={cn(settingsCard, 'ring-[#B42318]/15')} aria-labelledby="danger-title">
      <h2 id="danger-title" className="font-semibold text-[#B42318]">Delete account</h2>
      <p className="mt-0.5 max-w-2xl text-sm text-[#20212A]/55">
        Deletes your account and everything in it: every campaign, post, AI draft, chat and setting. Scheduled posts won’t be published. This can’t be undone.
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={cn(secondaryButton, 'mt-4 text-[#B42318]')}>
          <Trash2 className="size-4" /> Delete my account
        </button>
      ) : (
        <div className="mt-4 grid max-w-md gap-2">
          <label htmlFor="delete-confirm" className="text-sm text-[#20212A]">
            Type <strong>DELETE</strong> to confirm
          </label>
          <input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" className={cn(settingsInput, 'h-11')} />
          {error && (
            <p role="alert" className="text-sm text-[#B42318]">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={remove} disabled={confirm !== 'DELETE' || busy} className={dangerButton}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Delete everything
            </button>
            <button type="button" onClick={() => (setOpen(false), setConfirm(''))} className={secondaryButton}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
