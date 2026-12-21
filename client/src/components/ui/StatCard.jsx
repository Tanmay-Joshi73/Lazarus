/**
 * Metric tile for the bordered stats grid.
 * - `icon` renders inside a corner-bracket frame tinted by `tone`.
 * - `tag` renders a small tinted chip (e.g. "slow") in place of the icon.
 * - `unit` renders muted after the value (e.g. "ms").
 */
export const StatCard = ({ label, value, unit, color, icon: Icon, tone, tag, tagTone }) => {
  const accent = tone || color;
  const showUnit = unit && value !== "—" && value !== null && value !== undefined;

  return (
    <div className="stat-card" style={accent ? { "--tone": accent } : undefined}>
      <div className="stat-card-top">
        <div className="stat-label">{label}</div>
        {tag ? (
          <span className="stat-tag" style={tagTone ? { "--tone": tagTone } : undefined}>
            {tag}
          </span>
        ) : (
          Icon && (
            <span className="stat-icon" aria-hidden="true">
              <Icon size={14} />
            </span>
          )
        )}
      </div>
      <div className="stat-value" style={color ? { color } : undefined}>
        {value ?? "—"}
        {showUnit && <span className="stat-unit">{unit}</span>}
      </div>
    </div>
  );
};
