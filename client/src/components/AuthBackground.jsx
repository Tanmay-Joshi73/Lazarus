import { useMemo } from "react";

/**
 * Decorative backdrop for the auth pages: two "status matrix" clusters
 * (uptime-heatmap cells that thin out away from their corner, with a few
 * lit as live checks) and a faint heartbeat trace behind the card.
 * Purely visual — hidden from assistive tech.
 */

const COLS = 26;
const ROWS = 20;
const STEP = 18; // cell pitch in px
const SIZE = 12; // cell size in px

// Small deterministic PRNG so the pattern is stable across renders.
const mulberry32 = (seed) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const buildCells = (seed) => {
  const rand = mulberry32(seed);
  const cells = [];
  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      // Distance from the cluster's corner, normalised; density falls off with it.
      const d = Math.hypot(c / COLS, r / ROWS);
      const density = Math.max(0, 1 - Math.pow(d / 0.95, 1.6));
      if (rand() > density) continue;

      const roll = rand();
      let tone = "idle";
      if (roll < 0.012) tone = "down";
      else if (roll < 0.03) tone = "warn";
      else if (roll < 0.15 * density + 0.03) tone = "up";

      cells.push({
        key: `${c}-${r}`,
        x: c * STEP,
        y: r * STEP,
        tone,
        pulse: tone !== "idle" && rand() < 0.45,
        delay: (rand() * 6).toFixed(2)
      });
    }
  }
  return cells;
};

const StatusMatrix = ({ seed, className }) => {
  const cells = useMemo(() => buildCells(seed), [seed]);
  const width = COLS * STEP;
  const height = ROWS * STEP;

  return (
    <svg
      className={`auth-matrix ${className}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMinYMin meet"
    >
      {cells.map((cell) => (
        <rect
          key={cell.key}
          x={cell.x}
          y={cell.y}
          width={SIZE}
          height={SIZE}
          rx={2.5}
          className={`auth-cell auth-cell-${cell.tone} ${cell.pulse ? "auth-cell-pulse" : ""}`}
          style={cell.pulse ? { animationDelay: `${cell.delay}s` } : undefined}
        />
      ))}
    </svg>
  );
};

// One heartbeat "beat" repeated across a wide viewBox.
const BEAT = "h70 l8 -10 l8 10 h14 l6 8 l10 -58 l10 76 l8 -26 h20 l10 -8 l10 8 h46";
const HEARTBEAT_PATH = `M0 60 ${Array.from({ length: 8 }, () => BEAT).join(" ")}`;

export const AuthBackground = () => (
  <div className="auth-bg" aria-hidden="true">
    <StatusMatrix seed={7} className="auth-matrix-tr" />
    <StatusMatrix seed={42} className="auth-matrix-bl" />

    <svg className="auth-heartbeat" viewBox="0 0 1760 120" preserveAspectRatio="none">
      <path d={HEARTBEAT_PATH} className="auth-heartbeat-base" />
      <path d={HEARTBEAT_PATH} className="auth-heartbeat-pulse" pathLength="1000" />
    </svg>

    <div className="auth-vignette" />
  </div>
);
