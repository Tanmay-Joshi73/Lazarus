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
        background: "#0f1623",
        border: "1px solid #1f2937",
        borderRadius: 8,
        padding: "8px 12px",
        fontSize: "0.82rem",
        color: "#f3f4f6"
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
    <div style={{ width: "100%", height: 185, padding: "12px 16px 6px 4px" }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={distribution}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" />
          <XAxis dataKey="range" stroke="#6b7280" fontSize={12} />
          <YAxis stroke="#6b7280" fontSize={12} allowDecimals={false} />
          <Tooltip content={<DistributionTooltip />} />
          <Bar dataKey="count" fill="#6366f1" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

