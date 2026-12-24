import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export function IconRefresh({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.62" />
      <path d="M13.5 2.75v2.5H11" />
    </svg>
  );
}

export function IconSearch({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <circle cx="7.25" cy="7.25" r="4.5" />
      <path d="m10.75 10.75 2.75 2.75" />
    </svg>
  );
}

export function IconCopy({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" />
      <path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" />
    </svg>
  );
}

export function IconCheck({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m3 8.25 3.1 3.1L13 4.5" />
    </svg>
  );
}

export function IconExternal({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M9.5 2.5h4v4" />
      <path d="M13.5 2.5 7 9" />
      <path d="M12.5 9.25v3a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 2.5 12.25v-7.5A1.25 1.25 0 0 1 3.75 3.5h3" />
    </svg>
  );
}

export function IconChevronLeft({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </svg>
  );
}

export function IconChevronRight({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}

export function IconDatabase({ size = 14, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <ellipse cx="8" cy="3.75" rx="5" ry="1.85" />
      <path d="M3 3.75v4.25c0 1.02 2.24 1.85 5 1.85s5-.83 5-1.85V3.75" />
      <path d="M3 8v4.25c0 1.02 2.24 1.85 5 1.85s5-.83 5-1.85V8" />
    </svg>
  );
}

export function IconPaperclip({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10.75 4.75 6.3 9.2a1.75 1.75 0 1 0 2.47 2.47l4.68-4.67a3.25 3.25 0 0 0-4.6-4.6L4.18 7.08a4.75 4.75 0 0 0 6.72 6.72l3.1-3.1" />
    </svg>
  );
}

export function IconMessage({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M2.5 3.75A1.25 1.25 0 0 1 3.75 2.5h8.5a1.25 1.25 0 0 1 1.25 1.25v6a1.25 1.25 0 0 1-1.25 1.25H6.5l-3 2.5v-2.5H3.75A1.25 1.25 0 0 1 2.5 9.75v-6Z" />
    </svg>
  );
}

export function IconSignOut({ size = 13, className }: IconProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M6.25 2.5h-2.5A1.25 1.25 0 0 0 2.5 3.75v8.5a1.25 1.25 0 0 0 1.25 1.25h2.5" />
      <path d="M10.5 11.25 13.75 8 10.5 4.75" />
      <path d="M13.5 8H6.5" />
    </svg>
  );
}

export function IconBrandMark({ size = 18, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="20" height="20" rx="5.5" fill="currentColor" fillOpacity="0.1" />
      <rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1" />
      <path
        d="M7.5 17V7h5.2c2.3 0 3.7 1.2 3.7 3.1 0 1.45-.85 2.5-2.25 2.85L16.75 17h-2.4l-2.3-3.75H9.6V17H7.5Zm2.1-5.45h2.85c1.1 0 1.75-.5 1.75-1.35s-.65-1.3-1.75-1.3H9.6v2.65Z"
        fill="currentColor"
      />
      <circle cx="17.25" cy="6.75" r="2.25" fill="#d97706" />
    </svg>
  );
}
