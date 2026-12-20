export const LoadingSkeleton = ({ rows = 4, height = 20 }) => (
  <div style={{ padding: "20px", display: "grid", gap: 12 }} aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className="skeleton"
        style={{ height, width: idx % 2 === 0 ? "100%" : "82%" }}
      />
    ))}
  </div>
);

