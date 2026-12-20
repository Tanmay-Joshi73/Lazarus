const COLOR_MAP = {
  UP: "#10b981",
  DOWN: "#ef4444",
  DEGRADED: "#f59e0b"
};

export const AvailabilityTimeline = ({ timeline, loading, onSelectProbe }) => {
  if (loading) {
    return <div className="empty-state">Loading availability timeline...</div>;
  }

  if (!timeline || timeline.length === 0) {
    return (
      <div className="empty-state">
        <h3>No availability checks yet</h3>
        <p>Status bars will appear after monitoring checks have been recorded.</p>
      </div>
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
          const bg = COLOR_MAP[item.status] || "#374151";
          const titleLines = [
            new Date(item.timestamp).toLocaleString(),
            `Status: ${item.status}`,
            item.httpStatusCode !== null ? `HTTP: ${item.httpStatusCode}` : null,
            item.responseTime !== null ? `Latency: ${item.responseTime} ms` : null,
            item.failureCode ? `Failure: ${item.failureCategory} (${item.failureCode})` : null
          ].filter(Boolean);

          return (
            <button
              key={item.id || item.timestamp}
              type="button"
              title={titleLines.join("\n")}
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
          marginTop: 10,
          fontSize: "0.78rem",
          color: "var(--text-secondary)"
        }}
      >
        <span>{new Date(timeline[0].timestamp).toLocaleString()}</span>
        <span>Click any bar to inspect probe details</span>
        <span>{new Date(timeline[timeline.length - 1].timestamp).toLocaleString()}</span>
      </div>
    </div>
  );
};

