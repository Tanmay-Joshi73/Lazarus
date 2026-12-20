import { AlertCircle } from "lucide-react";

export const ErrorBanner = ({ message, action, style }) => {
  if (!message) return null;

  return (
    <div
      className="alert-error"
      role="alert"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
        ...style
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
        <span>{message}</span>
      </div>
      {action}
    </div>
  );
};
