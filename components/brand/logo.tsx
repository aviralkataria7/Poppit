import Image from 'next/image';

// Horizontal Poppit logo. `variant="dark"` is for dark backgrounds.
// Source files live in public/brand/ (logo.svg is 1461×512).
export function Logo({
  height = 40,
  variant = 'light',
  priority,
  className,
}: {
  height?: number;
  variant?: 'light' | 'dark';
  priority?: boolean;
  className?: string;
}) {
  return (
    <Image
      src={variant === 'dark' ? '/brand/logo-dark.svg' : '/brand/logo.svg'}
      alt="Poppit"
      width={Math.round((height * 1461) / 512)}
      height={height}
      priority={priority}
      unoptimized
      className={className}
    />
  );
}
