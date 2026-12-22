interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="currentColor" fillOpacity="0.14" />
      <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="8.25" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      <rect x="8.5" y="12.5" width="2.8" height="7" rx="1.4" fill="currentColor" />
      <rect x="14.6" y="7.5" width="2.8" height="17" rx="1.4" fill="currentColor" />
      <rect x="20.7" y="11" width="2.8" height="10" rx="1.4" fill="currentColor" />
    </svg>
  );
}
