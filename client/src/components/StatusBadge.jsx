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
  },
  LIVE: {
    label: "Live",
    className: "badge badge-up",
    tooltip: "Deploy is live and serving traffic",
    Icon: CheckCircle2
  },
  CREATED: {
    label: "Created",
    className: "badge badge-cold-start",
    tooltip: "Deploy has been created",
    Icon: Clock
  },
  QUEUED: {
    label: "Queued",
    className: "badge badge-cold-start",
    tooltip: "Deploy is queued for build",
    Icon: Clock
  },
  BUILD_IN_PROGRESS: {
    label: "Building",
    className: "badge badge-healing",
    tooltip: "Render is building this deploy",
    Icon: RefreshCw
  },
  UPDATE_IN_PROGRESS: {
    label: "Updating",
    className: "badge badge-healing",
    tooltip: "Render is rolling out this deploy",
    Icon: RefreshCw
  },
  PRE_DEPLOY_IN_PROGRESS: {
    label: "Pre-deploy",
    className: "badge badge-healing",
    tooltip: "Pre-deploy command is running",
    Icon: RefreshCw
  },
  BUILD_FAILED: {
    label: "Build failed",
    className: "badge badge-down",
    tooltip: "Build failed during deployment",
    Icon: XCircle
  },
  UPDATE_FAILED: {
    label: "Update failed",
    className: "badge badge-down",
    tooltip: "Service update failed",
    Icon: XCircle
  },
  PRE_DEPLOY_FAILED: {
    label: "Pre-deploy failed",
    className: "badge badge-down",
    tooltip: "Pre-deploy command failed",
    Icon: XCircle
  },
  CANCELED: {
    label: "Canceled",
    className: "badge badge-paused",
    tooltip: "Deploy was canceled",
    Icon: PauseCircle
  },
  DEACTIVATED: {
    label: "Deactivated",
    className: "badge badge-paused",
    tooltip: "Deploy was deactivated",
    Icon: PauseCircle
  },
  SUSPENDED: {
    label: "Suspended",
    className: "badge badge-needs-attention",
    tooltip: "Render service is currently suspended",
    Icon: PauseCircle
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
