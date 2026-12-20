import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from "recharts";

import { EmptyState, ErrorBanner, LoadingSkeleton } from "./ui";

const formatTick = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

const findClosestTimestamp = (points, targetIso) => {
  if (!points.length || !targetIso) return null;
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) return null;

  let best = points[0].timestamp;
  let bestDiff = Math.abs(new Date(best).getTime() - targetMs);
  for (const p of points) {
    const diff = Math.abs(new Date(p.timestamp).getTime() - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = p.timestamp;
    }
  }
  return best;
};

const CustomTooltip = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div
      style={{
        background: "#0a0a0a",
        border: "1px solid #2a2a2a",
        borderRadius: 6,
        fontFamily: "var(--font-mono)",
        padding: "10px 14px",
        fontSize: "0.82rem",
        color: "#ededed"
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        {new Date(point.timestamp).toLocaleString()}
      </div>
      <div>Avg: {point.averageResponseTime !== null ? `${point.averageResponseTime} ms` : "—"}</div>
      <div>Min: {point.minimumResponseTime !== null ? `${point.minimumResponseTime} ms` : "—"}</div>
      <div>Max: {point.maximumResponseTime !== null ? `${point.maximumResponseTime} ms` : "—"}</div>
      <div>P95: {point.p95ResponseTime !== null ? `${point.p95ResponseTime} ms` : "—"}</div>
      <div style={{ marginTop: 6, color: "#8a8a8a" }}>
        Checks: {point.totalChecks} ({point.successfulChecks} UP / {point.failedChecks} DOWN)
      </div>
    </div>
  );
};

export const ResponseTimeChart = ({
  points = [],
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

  if (!points || points.length === 0) {
    return (
      <EmptyState
        title="No response-time data yet"
        description="Analytics will appear after monitoring checks have been recorded for this range."
      />
    );
  }

  const incidentLines = [];
  for (const inc of incidents) {
    const startTs = findClosestTimestamp(points, inc.startedAt);
    if (startTs) {
      incidentLines.push({ key: `start-${inc.id}`, x: startTs, color: "#f43f5e", label: "Incident start" });
    }
    if (inc.resolvedAt) {
      const endTs = findClosestTimestamp(points, inc.resolvedAt);
      if (endTs) {
        incidentLines.push({ key: `end-${inc.id}`, x: endTs, color: "#10b981", label: "Recovered" });
      }
    }
  }

  return (
    <div style={{ width: "100%", height: 300, padding: "8px 16px 16px 0" }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={points}
          onClick={(state) => {
            if (state?.activePayload?.[0]?.payload && onPointClick) {
              onPointClick(state.activePayload[0].payload);
            }
          }}
        >
          <defs>
            <linearGradient id="avgLatencyFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#a855f7" stopOpacity={0.25} />
              <stop offset="95%" stopColor="#a855f7" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#1a1a1a" vertical={false} />
          <XAxis
            dataKey="timestamp"
            tickFormatter={formatTick}
            stroke="#525252"
            tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#1f1f1f" }}
            minTickGap={32}
          />
          <YAxis
            orientation="right"
            tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={56}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ stroke: "#333" }} />
          {incidentLines.map((line) => (
            <ReferenceLine
              key={line.key}
              x={line.x}
              stroke={line.color}
              strokeDasharray="3 3"
              label={{ value: line.label, position: "insideTopRight", fill: line.color, fontSize: 10 }}
            />
          ))}
          <Area
            type="natural"
            dataKey="averageResponseTime"
            name="Average (ms)"
            stroke="#a855f7"
            strokeWidth={2}
            fill="url(#avgLatencyFill)"
            connectNulls={false}
          />
          <Line
            type="natural"
            dataKey="maximumResponseTime"
            name="Max (ms)"
            stroke="#f59e0b"
            strokeWidth={1.5}
            dot={false}
            strokeDasharray="4 4"
            connectNulls={false}
          />
          <Line
            type="natural"
            dataKey="minimumResponseTime"
            name="Min (ms)"
            stroke="#10b981"
            strokeWidth={1.5}
            dot={false}
            connectNulls={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};
