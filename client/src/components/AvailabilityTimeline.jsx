import { EmptyState, LoadingSkeleton } from "./ui";

const OUTCOME_COLORS = {
  success: "#10b981",
  wrong_status: "#f59e0b",
  unreachable: "#f43f5e",
  cold_start: "#3b82f6"
};

const MIN_SLOTS = 40;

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

  // Keep a stable strip of slots: with only a few checks, bars stay slim and
  // sit on the right (newest), and the unused history shows as empty slots.
  const emptySlots = Math.max(0, MIN_SLOTS - timeline.length);

  return (
    <div style={{ padding: "8px var(--gutter) 20px" }}>
      <div className="uptime-strip">
        {Array.from({ length: emptySlots }, (_, i) => (
          <span key={`empty-${i}`} className="uptime-slot is-empty" aria-hidden="true" />
        ))}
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
              className="uptime-slot"
              style={{ background: bg }}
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
          fontFamily: "var(--font-mono)",
          fontSize: "0.82rem",
          color: "var(--text-muted)"
        }}
      >
        {emptySlots > 0 ? (
          <>
            <span>No earlier checks</span>
            <span>
              {new Date(timeline[0].timestamp).toLocaleString()} →{" "}
              {new Date(timeline[timeline.length - 1].timestamp).toLocaleTimeString()}
            </span>
          </>
        ) : (
          <>
            <span>{new Date(timeline[0].timestamp).toLocaleString()}</span>
            <span>{new Date(timeline[timeline.length - 1].timestamp).toLocaleString()}</span>
          </>
        )}
      </div>
    </div>
  );
};
