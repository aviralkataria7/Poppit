import { useId } from 'react';
import { cn } from '@/lib/utils';

const INK = '#20212A';
const MOUTH = 'M262 248Q304 236 346 240Q342 310 302 312Q268 312 262 248Z';

// Animated Poppit mascot for loading states: the face bobs, the arm waves
// and the sparks pop in turn. Animations live in app/globals.css.
export function PoppitLoader({
  size = 96,
  label = 'Loading…',
  showLabel = false,
  className,
}: {
  size?: number;
  label?: string;
  showLabel?: boolean;
  className?: string;
}) {
  const id = useId().replace(/:/g, '');

  return (
    <div role="status" aria-live="polite" className={cn('flex flex-col items-center gap-3', className)}>
      <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden="true" className="poppit-loader">
        <defs>
          <clipPath id={`${id}-face`}><circle cx="290" cy="236" r="124" /></clipPath>
          <clipPath id={`${id}-mouth`}><path d={MOUTH} /></clipPath>
        </defs>
        <g strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M112 280H292A64 64 0 0 1 356 344V396A64 64 0 0 1 292 460H164L98 494L106 460A56 56 0 0 1 48 404V344A64 64 0 0 1 112 280Z"
            fill="#A98BFF" stroke={INK} strokeWidth="20"
          />
          <path d="M100 428Q104 398 126 380M132 436Q136 412 154 398" fill="none" stroke={INK} strokeWidth="12" />
          <g className="poppit-loader-body">
            <g clipPath={`url(#${id}-face)`}>
              <rect x="160" y="100" width="260" height="270" fill="#F6A93B" />
              <circle cx="276" cy="220" r="120" fill="#FFCB69" />
            </g>
            <circle cx="290" cy="236" r="124" fill="none" stroke={INK} strokeWidth="20" />
            <ellipse cx="226" cy="166" rx="30" ry="15" transform="rotate(-38 226 166)" fill="#fff" opacity=".9" />
            <circle cx="198" cy="200" r="7" fill="#fff" opacity=".9" />
            <path d="M228 226Q248 198 268 226M312 218Q332 190 352 218" fill="none" stroke={INK} strokeWidth="16" />
            <path d={MOUTH} fill={INK} stroke={INK} strokeWidth="6" />
            <ellipse cx="308" cy="306" rx="28" ry="20" fill="#FF7777" clipPath={`url(#${id}-mouth)`} />
            <ellipse cx="182" cy="318" rx="25" ry="19" transform="rotate(-25 182 318)" fill={INK} />
            <g className="poppit-loader-arm">
              <path d="M400 224Q448 206 454 150" fill="none" stroke={INK} strokeWidth="38" />
              <circle cx="456" cy="134" r="30" fill={INK} />
            </g>
          </g>
          <path className="poppit-loader-spark" d="M206 86L190 48" stroke="#FF7777" strokeWidth="22" />
          <path className="poppit-loader-spark" style={{ animationDelay: '0.15s' }} d="M252 74L262 32" stroke="#A98BFF" strokeWidth="22" />
          <path className="poppit-loader-spark" style={{ animationDelay: '0.3s' }} d="M304 82L340 56" stroke="#FFCB69" strokeWidth="22" />
        </g>
      </svg>
      <span className={showLabel ? 'text-sm text-muted-foreground' : 'sr-only'}>{label}</span>
    </div>
  );
}
