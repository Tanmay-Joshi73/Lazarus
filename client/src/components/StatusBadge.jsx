export const StatusBadge = ({ status }) => {
  const normalized = (status || "PENDING").toUpperCase();
  const classMap = {
    UP: "badge badge-up",
    DOWN: "badge badge-down",
    PENDING: "badge badge-pending",
    OPEN: "badge badge-open",
    RESOLVED: "badge badge-resolved"
  };

  return (
    <span className={classMap[normalized] || "badge badge-muted"}>
      <span className="dot" />
      {normalized}
    </span>
  );
};

