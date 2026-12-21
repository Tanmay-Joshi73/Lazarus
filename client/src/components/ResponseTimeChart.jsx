import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  ReferenceLine
} from "recharts";

import { EmptyState, ErrorBanner, LoadingSkeleton } from "./ui";

const COLORS = {
  avg: "#a855f7",
  max: "#f59e0b",
  min: "#10b981",
  fail: "#f43f5e",
  recovered: "#10b981"
};

// Below this many aggregated buckets a trend line is meaningless (e.g. all
// checks of a new monitor fall into one 15-minute bucket), so plot each check.
const MIN_BUCKETS_FOR_TREND = 6;

const toMs = (iso) => {
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
};

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Rounds up to a "nice" axis maximum (1, 2, 2.5, 5 × 10ⁿ). */
const niceCeil = (value) => {
  if (!isNum(value) || value <= 0) return 100;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const steps = [1, 2, 2.5, 5, 10];
  const step = steps.find((s) => s * base >= value) ?? 10;
  return step * base;
};

const formatTick = (ms, spanMs) => {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  if (spanMs > 2 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  if (spanMs < 15 * 60 * 1000) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

const fmtMs = (v) => (isNum(v) ? `${Math.round(v)} ms` : "—");

const tooltipBox = {
  background: "#0a0a0a",
  border: "1px solid #2a2a2a",
  borderRadius: 6,
  fontFamily: "var(--font-mono)",
  padding: "10px 14px",
  fontSize: "0.85rem",
  color: "#ededed",
  lineHeight: 1.6
};

const ChartTooltip = ({ active, payload, perCheck }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div style={tooltipBox}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{new Date(point.t).toLocaleString()}</div>
      {perCheck ? (
        <>
          <div style={{ color: point.failed ? COLORS.fail : COLORS.min }}>
            {point.failed ? "DOWN" : "UP"}
            {isNum(point.httpStatusCode) ? ` · HTTP ${point.httpStatusCode}` : ""}
          </div>
          <div>Latency: {fmtMs(point.rawLatency)}</div>
          {point.failureCode && (
            <div style={{ color: "#8a8a8a" }}>
              {point.failureCategory} / {point.failureCode}
            </div>
          )}
        </>
      ) : (
        <>
          <div>Avg: {fmtMs(point.avg)}</div>
          <div>Min: {fmtMs(point.min)}</div>
          <div>Max: {fmtMs(point.rawMax)}</div>
          <div>P95: {fmtMs(point.p95)}</div>
          <div style={{ marginTop: 4, color: "#8a8a8a" }}>
            Checks: {point.totalChecks} ({point.successfulChecks} UP / {point.failedChecks} DOWN)
          </div>
        </>
      )}
      <div style={{ marginTop: 4, color: "#6b6b6b" }}>Click to inspect</div>
    </div>
  );
};

const LegendRow = ({ items }) => (
  <div className="legend" style={{ padding: "0 var(--gutter) 4px" }}>
    {items.map((item) => (
      <span key={item.label} className="legend-chip" style={{ "--chip": item.color }}>
        {item.label}
      </span>
    ))}
  </div>
);

export const ResponseTimeChart = ({
  points = [],
  checks = [],
  incidents = [],
  loading,
  error,
  onPointClick
}) => {
  if (loading) {
    return <LoadingSkeleton rows={4} height={28} />;
  }

  if (error) {
    return <ErrorBanner message={error} style={{ margin: 20 }} />;
  }

  const bucketData = (points || [])
    .map((p) => ({
      ...p,
      t: toMs(p.timestamp),
      avg: p.averageResponseTime,
      min: p.minimumResponseTime,
      rawMax: p.maximumResponseTime,
      p95: p.p95ResponseTime
    }))
    .filter((p) => p.t !== null && isNum(p.avg));

  const checkData = (checks || [])
    .map((c) => {
      const failed = String(c.status || "").toUpperCase() !== "UP";
      // A check that got any HTTP response (even a 404) has a real latency.
      // Timeouts / unreachable checks have none worth plotting.
      const responded = isNum(c.httpStatusCode);
      return {
        ...c,
        t: toMs(c.timestamp),
        failed,
        noResponse: failed && !responded,
        rawLatency: c.responseTime,
        latency: (!failed || responded) && isNum(c.responseTime) ? c.responseTime : null
      };
    })
    .filter((c) => c.t !== null)
    .sort((a, b) => a.t - b.t);

  const perCheck = bucketData.length < MIN_BUCKETS_FOR_TREND && checkData.length >= 2;
  const data = perCheck ? checkData : bucketData;

  if (data.length === 0) {
    return (
      <EmptyState
        title="No response-time data yet"
        description="Analytics will appear after monitoring checks have been recorded for this range."
      />
    );
  }

  // ── X domain: real time, padded so single points are not glued to the edge.
  let xMin = data[0].t;
  let xMax = data[data.length - 1].t;
  if (xMax - xMin < 60 * 1000) {
    const pad = Math.max(30 * 1000, (60 * 1000 - (xMax - xMin)) / 2);
    xMin -= pad;
    xMax += pad;
  }
  const span = xMax - xMin;

  // ── Y domain: scale to healthy latency so one timeout cannot flatten the chart.
  let yValues;
  if (perCheck) {
    yValues = checkData.map((c) => c.latency).filter(isNum);
  } else {
    const avgPeak = Math.max(...bucketData.map((p) => p.avg));
    // Clip max spikes (typically timeouts) at 3× the highest average.
    bucketData.forEach((p) => {
      p.max = isNum(p.rawMax) ? Math.min(p.rawMax, avgPeak * 3) : null;
    });
    yValues = bucketData.flatMap((p) => [p.avg, p.max, p.min]).filter(isNum);
  }
  // Scale to typical latency: if a few spikes (cold starts) dwarf the rest,
  // clip them at the top instead of squashing every normal check to the floor.
  const sorted = [...yValues].sort((a, b) => a - b);
  const peak = sorted.length ? sorted[sorted.length - 1] : 100;
  const p90 = sorted.length ? sorted[Math.floor((sorted.length - 1) * 0.9)] : 100;
  const clipSpikes = sorted.length >= 8 && peak > p90 * 5;
  const yMax = niceCeil((clipSpikes ? p90 * 3 : peak) * 1.15);
  const clippedCount = clipSpikes ? sorted.filter((v) => v > yMax).length : 0;

  const failures = perCheck
    ? checkData.filter((c) => c.noResponse).map((c) => ({ ...c, marker: 0 }))
    : [];

  // Per-check dots: red when that check failed (e.g. wrong status), purple when UP.
  const renderCheckDot = ({ cx, cy, payload, index }) => {
    if (!isNum(cx) || !isNum(cy)) return null;
    return (
      <circle
        key={`dot-${index}`}
        cx={cx}
        cy={cy}
        r={payload?.failed ? 3.5 : 2.5}
        fill={payload?.failed ? COLORS.fail : COLORS.avg}
        stroke="none"
      />
    );
  };

  // ── Incidents as shaded bands from start to recovery (or the end of the view).
  const bands = (incidents || [])
    .map((inc) => {
      const start = toMs(inc.startedAt);
      const end = inc.resolvedAt ? toMs(inc.resolvedAt) : xMax;
      if (start === null || end === null || end < xMin || start > xMax) return null;
      return {
        key: inc.id || inc.startedAt,
        x1: Math.max(start, xMin),
        // Give very short incidents a visible minimum width.
        x2: Math.min(Math.max(end, start + span * 0.012), xMax),
        resolved: Boolean(inc.resolvedAt),
        endMs: end
      };
    })
    .filter(Boolean);

  const legend = perCheck
    ? [
        { label: "Latency (per check)", color: COLORS.avg },
        { label: "Failed check", color: COLORS.fail },
        ...(bands.length ? [{ label: "Incident", color: COLORS.fail }] : [])
      ]
    : [
        { label: "Avg", color: COLORS.avg },
        { label: "Max", color: COLORS.max },
        { label: "Min", color: COLORS.min },
        ...(bands.length ? [{ label: "Incident", color: COLORS.fail }] : [])
      ];

  const handleClick = (state) => {
    const payload = state?.activePayload?.[0]?.payload;
    if (payload && onPointClick) {
      onPointClick({ ...payload, timestamp: new Date(payload.t).toISOString() });
    }
  };

  return (
    <div>
      <LegendRow items={legend} />
      {(perCheck || clippedCount > 0) && (
        <div
          style={{
            padding: "2px var(--gutter) 0",
            fontFamily: "var(--font-mono)",
            fontSize: "0.78rem",
            color: "var(--text-muted)"
          }}
        >
          {[
            perCheck ? "Per-check view (too few checks for a trend)" : null,
            clippedCount > 0
              ? `${clippedCount} spike${clippedCount > 1 ? "s" : ""} above ${fmtMs(yMax)} clipped`
              : null
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
      <div style={{ width: "100%", height: 280, padding: "8px 12px 12px 0" }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} onClick={handleClick} margin={{ top: 16, left: 8, right: 0 }}>
            <defs>
              <linearGradient id="avgLatencyFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={COLORS.avg} stopOpacity={0.28} />
                <stop offset="95%" stopColor={COLORS.avg} stopOpacity={0} />
              </linearGradient>
            </defs>

            <CartesianGrid stroke="#1a1a1a" vertical={false} />

            {bands.map((band) => (
              <ReferenceArea
                key={`band-${band.key}`}
                x1={band.x1}
                x2={band.x2}
                fill={COLORS.fail}
                fillOpacity={0.12}
                stroke={COLORS.fail}
                strokeOpacity={0.35}
                strokeDasharray="3 3"
                ifOverflow="hidden"
              />
            ))}
            {bands
              .filter((band) => band.resolved && band.endMs <= xMax)
              .map((band) => (
                <ReferenceLine
                  key={`rec-${band.key}`}
                  x={band.x2}
                  stroke={COLORS.recovered}
                  strokeOpacity={0.6}
                  strokeDasharray="3 3"
                  ifOverflow="hidden"
                />
              ))}

            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={[xMin, xMax]}
              tickFormatter={(ms) => formatTick(ms, span)}
              tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: "#1f1f1f" }}
              minTickGap={40}
              tickCount={6}
            />
            <YAxis
              orientation="right"
              domain={[0, yMax]}
              allowDataOverflow
              tickFormatter={(v) => (v >= 1000 ? `${v / 1000}s` : `${v}`)}
              tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={48}
            />
            <Tooltip
              content={<ChartTooltip perCheck={perCheck} />}
              cursor={{ stroke: "#333" }}
              wrapperStyle={{ outline: "none" }}
            />

            {perCheck ? (
              <>
                <Area
                  type="monotone"
                  dataKey="latency"
                  stroke={COLORS.avg}
                  strokeWidth={2}
                  fill="url(#avgLatencyFill)"
                  connectNulls
                  dot={renderCheckDot}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
                <Scatter
                  data={failures}
                  dataKey="marker"
                  fill={COLORS.fail}
                  shape="diamond"
                  isAnimationActive={false}
                />
              </>
            ) : (
              <>
                <Area
                  type="monotone"
                  dataKey="avg"
                  stroke={COLORS.avg}
                  strokeWidth={2}
                  fill="url(#avgLatencyFill)"
                  connectNulls={false}
                  dot={bucketData.length < 20 ? { r: 2.5, fill: COLORS.avg, strokeWidth: 0 } : false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="max"
                  stroke={COLORS.max}
                  strokeWidth={1.5}
                  dot={false}
                  strokeDasharray="4 4"
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="min"
                  stroke={COLORS.min}
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
