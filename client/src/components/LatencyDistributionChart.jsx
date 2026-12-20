import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from "recharts";

import { EmptyState, LoadingSkeleton } from "./ui";

const DistributionTooltip = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div
      style={{
        background: "#0a0a0a",
        border: "1px solid #2a2a2a",
        borderRadius: 6,
        fontFamily: "var(--font-mono)",
        padding: "8px 12px",
        fontSize: "0.82rem",
        color: "#ededed"
      }}
    >
      <div style={{ fontWeight: 600 }}>{item.range}</div>
      <div>
        {item.count} checks ({item.percentage}%)
      </div>
    </div>
  );
};

export const LatencyDistributionChart = ({ distribution, totalMeasured, loading }) => {
  if (loading) {
    return <LoadingSkeleton rows={3} height={24} />;
  }

  if (!distribution || totalMeasured === 0) {
    return (
      <EmptyState
        title="No latency measurements"
        description="Distribution will appear once probes record response times."
      />
    );
  }

  return (
    <div style={{ width: "100%", height: 200, padding: "8px 16px 16px 0" }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={distribution}>
          <CartesianGrid stroke="#1a1a1a" vertical={false} />
          <XAxis
            dataKey="range"
            tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "#1f1f1f" }}
          />
          <YAxis
            orientation="right"
            allowDecimals={false}
            tick={{ fill: "#8a8a8a", fontFamily: "var(--font-mono)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <Tooltip content={<DistributionTooltip />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
          <Bar dataKey="count" fill="#3b82f6" radius={[2, 2, 0, 0]} maxBarSize={56} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

