'use client';

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

// Shared building blocks for the auth screens.

export function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex w-full max-w-[26rem] flex-col justify-center rounded-3xl border border-white/80 bg-white/70 p-6 shadow-[0_20px_60px_-30px_rgba(32,33,42,0.25)] backdrop-blur-xl sm:px-8 sm:py-7">
      <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight text-[#20212A] sm:text-3xl">{title}</h1>
      <p className="mt-1.5 text-[#20212A]/60">{subtitle}</p>
      <div className="mt-6">{children}</div>
    </div>
  );
}

const inputClass =
  'h-11 w-full rounded-xl border border-[#20212A]/12 bg-white/85 px-4 text-[15px] text-[#20212A] outline-none transition placeholder:text-[#20212A]/35 hover:border-[#20212A]/25 focus:border-[#A98BFF] focus:ring-4 focus:ring-[#A98BFF]/20 disabled:opacity-60';

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string };

export function Field({ label, id, className, ...props }: InputProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-[#20212A]">{label}</label>
      <input id={id} className={cn(inputClass, className)} {...props} />
    </div>
  );
}

export function PasswordField({ label, id, ...props }: Omit<InputProps, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-[#20212A]">{label}</label>
      <div className="relative">
        <input id={id} type={visible ? 'text' : 'password'} className={cn(inputClass, 'pr-11')} {...props} />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-[#20212A]/40 transition hover:text-[#20212A]/80 focus-visible:text-[#20212A] focus-visible:outline-none"
        >
          {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
    </div>
  );
}

export function PrimaryButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        'h-11 w-full rounded-xl bg-[#20212A] text-[15px] font-semibold text-white shadow-[0_12px_24px_-10px_rgba(32,33,42,0.6)] transition hover:bg-[#33343f] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A98BFF]/40 active:translate-y-px disabled:pointer-events-none disabled:opacity-60',
        className
      )}
      {...props}
    />
  );
}

export function SecondaryButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        'flex h-11 w-full items-center justify-center gap-3 rounded-xl border border-[#20212A]/12 bg-white/85 text-[15px] font-medium text-[#20212A] transition hover:border-[#20212A]/25 hover:bg-white focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#A98BFF]/30 active:translate-y-px disabled:pointer-events-none disabled:opacity-60',
        className
      )}
      {...props}
    />
  );
}

export function FormError({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl bg-[#FF7777]/12 px-4 py-3 text-sm text-[#c2410c]">
      {children}
    </p>
  );
}

export function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38z" />
    </svg>
  );
}
