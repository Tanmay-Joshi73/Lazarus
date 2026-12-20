import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from "recharts";

const formatTick = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

const CustomTooltip = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div
      style={{
        background: "#0f1623",
        border: "1px solid #1f2937",
        borderRadius: 8,
        padding: "10px 14px",
        fontSize: "0.82rem",
        color: "#f3f4f6"
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        {new Date(point.timestamp).toLocaleString()}
      </div>
      <div>Avg: {point.averageResponseTime !== null ? `${point.averageResponseTime} ms` : "—"}</div>
      <div>Min: {point.minimumResponseTime !== null ? `${point.minimumResponseTime} ms` : "—"}</div>
      <div>Max: {point.maximumResponseTime !== null ? `${point.maximumResponseTime} ms` : "—"}</div>
      <div>P95: {point.p95ResponseTime !== null ? `${point.p95ResponseTime} ms` : "—"}</div>
      <div style={{ marginTop: 6, color: "#9ca3af" }}>
        Checks: {point.totalChecks} ({point.successfulChecks} UP / {point.failedChecks} DOWN)
      </div>
    </div>
  );
};

export const ResponseTimeChart = ({ points, loading, error, onPointClick }) => {
  if (loading) {
    return <div className="empty-state">Loading response-time analytics...</div>;
  }

  if (error) {
    return <div className="alert-error" style={{ margin: 20 }}>{error}</div>;
  }

  if (!points || points.length === 0) {
    return (
      <div className="empty-state">
        <h3>No response-time data yet</h3>
        <p>Analytics will appear after monitoring checks have been recorded for this range.</p>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height: 320, padding: "16px 16px 8px 4px" }}>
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
              <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
              <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" />
          <XAxis
            dataKey="timestamp"
            tickFormatter={formatTick}
            stroke="#6b7280"
            fontSize={12}
            minTickGap={24}
          />
          <YAxis
            stroke="#6b7280"
            fontSize={12}
            unit=" ms"
            width={65}
          />
          <Tooltip content={<CustomTooltip />} />
          <Area
            type="monotone"
            dataKey="averageResponseTime"
            name="Average"
            stroke="#6366f1"
            strokeWidth={2}
            fill="url(#avgLatencyFill)"
            connectNulls={false}
          />
          <Line
            type="monotone"
            dataKey="maximumResponseTime"
            name="Max"
            stroke="#f59e0b"
            strokeWidth={1.5}
            dot={false}
            strokeDasharray="4 4"
            connectNulls={false}
          />
          <Line
            type="monotone"
            dataKey="minimumResponseTime"
            name="Min"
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

