export const EmptyState = ({ title, description, action, icon: Icon }) => (
  <div className="empty-state">
    {Icon && (
      <div className="empty-state-icon" aria-hidden="true">
        <Icon size={22} />
      </div>
    )}
    {title && <h3>{title}</h3>}
    {description && <p style={{ marginBottom: action ? 18 : 0 }}>{description}</p>}
    {action}
  </div>
);
