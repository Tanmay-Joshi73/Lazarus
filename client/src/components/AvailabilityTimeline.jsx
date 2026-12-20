import { EmptyState, LoadingSkeleton } from "./ui";

const OUTCOME_COLORS = {
  success: "#10b981",
  wrong_status: "#f59e0b",
  unreachable: "#ef4444",
  cold_start: "#3b82f6"
};

const getBarOutcome = (item) => {
  const status = String(item.status || "").toUpperCase();
  if (status === "COLD_START") return "cold_start";
  if (status === "UP") return "success";
  if (item.errorType === "wrong_status" || item.httpStatusCode !== null) return "wrong_status";
  return "unreachable";
};

export const AvailabilityTimeline = ({ timeline, loading, onSelectProbe }) => {
  if (loading) {
    return <LoadingSkeleton rows={2} height={24} />;
  }

  if (!timeline || timeline.length === 0) {
    return (
      <EmptyState
        title="No availability checks yet"
        description="Status bars will appear after monitoring checks have been recorded."
      />
    );
  }

  return (
    <div style={{ padding: "16px 20px" }}>
      <div
        style={{
          display: "flex",
          gap: 3,
          alignItems: "stretch",
          height: 36,
          width: "100%"
        }}
      >
        {timeline.map((item) => {
          const outcome = getBarOutcome(item);
          const bg = OUTCOME_COLORS[outcome] || "#374151";
          const titleLines = [
            new Date(item.timestamp).toLocaleString(),
            `Status: ${item.status}`,
            `HTTP Status: ${item.httpStatusCode !== null && item.httpStatusCode !== undefined ? item.httpStatusCode : "None"}`,
            `Latency: ${item.responseTime !== null && item.responseTime !== undefined ? `${item.responseTime} ms` : "—"}`,
            item.failureCode ? `Classification: ${item.failureCategory} (${item.failureCode})` : null
          ].filter(Boolean);

          return (
            <button
              key={item.id || item.timestamp}
              type="button"
              title={titleLines.join("\n")}
              aria-label={titleLines.join(", ")}
              onClick={() => onSelectProbe && onSelectProbe(item)}
              style={{
                flex: 1,
                minWidth: 4,
                background: bg,
                border: "none",
                borderRadius: 3,
                opacity: 0.9,
                transition: "transform 0.1s ease, opacity 0.1s ease"
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.opacity = "1";
                e.currentTarget.style.transform = "scaleY(1.1)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.opacity = "0.9";
                e.currentTarget.style.transform = "scaleY(1)";
              }}
            />
          );
        })}
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginTop: 12,
          fontSize: "0.78rem",
          color: "var(--text-secondary)"
        }}
      >
        <span>{new Date(timeline[0].timestamp).toLocaleString()}</span>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span className="dot" style={{ background: OUTCOME_COLORS.success }} /> Success
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span className="dot" style={{ background: OUTCOME_COLORS.wrong_status }} /> Wrong status
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span className="dot" style={{ background: OUTCOME_COLORS.unreachable }} /> Unreachable
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span className="dot" style={{ background: OUTCOME_COLORS.cold_start }} /> Cold start
          </span>
        </div>
        <span>{new Date(timeline[timeline.length - 1].timestamp).toLocaleString()}</span>
      </div>
    </div>
  );
};
