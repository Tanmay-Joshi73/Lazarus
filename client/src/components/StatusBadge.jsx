import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  PauseCircle,
  RefreshCw,
  Snowflake,
  XCircle
} from "lucide-react";

const STATUS_META = {
  UP: {
    label: "Up",
    className: "badge badge-up",
    tooltip: "Endpoint is healthy and responding as expected",
    Icon: CheckCircle2
  },
  COLD_START: {
    label: "Cold start",
    className: "badge badge-cold-start",
    tooltip: "Service is warming up from a cold start",
    Icon: Snowflake
  },
  DEGRADED: {
    label: "Degraded",
    className: "badge badge-degraded",
    tooltip: "Endpoint is reachable but experiencing elevated latency or partial errors",
    Icon: AlertTriangle
  },
  NEEDS_ATTENTION: {
    label: "Needs attention",
    className: "badge badge-needs-attention",
    tooltip: "Monitor paused or flagged due to repeated persistent failures",
    Icon: AlertTriangle
  },
  DOWN: {
    label: "Down",
    className: "badge badge-down",
    tooltip: "Endpoint is unreachable or failing expected checks",
    Icon: XCircle
  },
  HEALING: {
    label: "Healing",
    className: "badge badge-healing",
    tooltip: "Auto-healing or recovery verification is in progress",
    Icon: RefreshCw
  },
  FAILED: {
    label: "Failed",
    className: "badge badge-failed",
    tooltip: "Check or recovery attempt failed",
    Icon: XCircle
  },
  PAUSED: {
    label: "Paused",
    className: "badge badge-paused",
    tooltip: "Monitoring is paused by user or policy",
    Icon: PauseCircle
  },
  PENDING: {
    label: "Pending",
    className: "badge badge-pending",
    tooltip: "Initial probe has not completed yet",
    Icon: Clock
  },
  OPEN: {
    label: "Open",
    className: "badge badge-open",
    tooltip: "Incident is currently ongoing",
    Icon: AlertTriangle
  },
  RESOLVED: {
    label: "Resolved",
    className: "badge badge-resolved",
    tooltip: "Incident has recovered and is closed",
    Icon: CheckCircle2
  },
  VALID: {
    label: "Valid",
    className: "badge badge-up",
    tooltip: "API key verified against provider",
    Icon: CheckCircle2
  },
  INVALID: {
    label: "Invalid",
    className: "badge badge-down",
    tooltip: "API key failed provider verification",
    Icon: XCircle
  },
  UNCHECKED: {
    label: "Unchecked",
    className: "badge badge-pending",
    tooltip: "API key has not been verified yet",
    Icon: Clock
  }
};

export const StatusBadge = ({ status, tooltip }) => {
  const key = String(status || "PENDING").toUpperCase();
  const meta = STATUS_META[key] || {
    label: key.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
    className: "badge badge-muted",
    tooltip: `Status: ${key}`,
    Icon: Clock
  };

  const IconComponent = meta.Icon;
  const resolvedTooltip = tooltip || meta.tooltip;

  return (
    <span
      className={meta.className}
      title={resolvedTooltip}
      aria-label={`${meta.label}: ${resolvedTooltip}`}
    >
      <span className="dot" aria-hidden="true" />
      <IconComponent size={12} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
};
