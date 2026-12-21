import { useId } from "react";

/**
 * Lazarus mark: an "L" whose baseline becomes a heartbeat — flatline,
 * spike, recovery — ending in a live dot. Same geometry as public/logo.svg.
 */
export const Logo = ({ size = 28, className = "", title }) => {
  const uid = useId().replace(/:/g, "");
  const tileId = `lz-tile-${uid}`;
  const pulseId = `lz-pulse-${uid}`;

  return (
    <svg
      className={`logo ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={tileId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#1a1a1a" />
          <stop offset="1" stopColor="#0a0a0a" />
        </linearGradient>
        <linearGradient id={pulseId} x1="14" y1="14" x2="50" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#34d399" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="62" height="62" rx="15" fill={`url(#${tileId})`} />
      <rect x="1.5" y="1.5" width="61" height="61" rx="14.5" stroke="#2e2e2e" />
      <path
        d="M15.5 14 V43 H24.5 L29 27 L35 50 L39 43 H41.5"
        stroke={`url(#${pulseId})`}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="logo-dot" cx="47.5" cy="43" r="3.4" fill="#22d3ee" />
    </svg>
  );
};
