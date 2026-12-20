export const StatCard = ({ label, value, color, icon: Icon, tone }) => {
  const accent = tone || color;
  return (
    <div className="stat-card" style={accent ? { "--tone": accent } : undefined}>
      <div className="stat-card-top">
        <div className="stat-label">{label}</div>
        {Icon && (
          <span className="stat-icon" aria-hidden="true">
            <Icon size={15} />
          </span>
        )}
      </div>
      <div className="stat-value" style={color ? { color } : undefined}>
        {value}
      </div>
    </div>
  );
};
