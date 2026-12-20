export const Card = ({ children, className = "", style }) => (
  <section className={`card ${className}`.trim()} style={style}>
    {children}
  </section>
);

export const CardHeader = ({ title, subtitle, action, children }) => (
  <div className="card-header">
    <div>
      {title && <h2 className="card-title">{title}</h2>}
      {subtitle && (
<span className="card-subtitle">{subtitle}</span>
      )}
      {children}
    </div>
    {action && <div>{action}</div>}
  </div>
);

