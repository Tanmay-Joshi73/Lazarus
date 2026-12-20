import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Zap
} from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import {
  Card,
  CardHeader,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader
} from "../components/ui";
import { formatDateTime, formatDuration } from "../utils/format";

const EVENT_ICON_MAP = {
  detected: { Icon: AlertTriangle, color: "var(--color-status-down)" },
  status_changed: { Icon: Activity, color: "var(--color-status-needs-attention)" },
  wake_attempt: { Icon: RefreshCw, color: "var(--color-status-cold-start)" },
  heal_attempted: { Icon: Zap, color: "var(--color-status-healing)" },
  verified: { Icon: ShieldCheck, color: "var(--color-status-up)" },
  resolved: { Icon: CheckCircle2, color: "var(--color-status-up)" }
};

const buildTimelineEvents = (incident, diagnostic) => {
  if (Array.isArray(incident?.events) && incident.events.length > 0) {
    return incident.events;
  }

  const events = [];
  if (incident?.startedAt) {
    events.push({
      id: "detected",
      type: "detected",
      title: "Incident detected",
      detail: incident.cause || "Monitor transitioned to DOWN",
      timestamp: incident.startedAt
    });
  }

  if (
    diagnostic?.lastAnalyzedAt &&
    incident?.startedAt &&
    new Date(diagnostic.lastAnalyzedAt).getTime() > new Date(incident.startedAt).getTime() + 1000
  ) {
    events.push({
      id: "status_changed",
      type: "status_changed",
      title: "Diagnostics updated",
      detail: diagnostic.title || `${diagnostic.category} / ${diagnostic.code}`,
      timestamp: diagnostic.lastAnalyzedAt
    });
  }

  if (incident?.status === "RESOLVED" && incident?.resolvedAt) {
    events.push({
      id: "resolved",
      type: "resolved",
      title: "Incident resolved",
      detail: `Recovered after ${formatDuration(incident.duration)}`,
      timestamp: incident.resolvedAt
    });
  }

  return events;
};

export const IncidentDetailPage = () => {
  const { incidentId } = useParams();
  const [incident, setIncident] = useState(null);
  const [diagnostic, setDiagnostic] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());

  // TODO: Wire Notes and Mark resolved to backend incident endpoints when available
  const [notes, setNotes] = useState("");

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const [incRes, diagRes] = await Promise.all([
          apiRequest(`/incidents/${incidentId}`),
          apiRequest(`/incidents/${incidentId}/diagnostic`).catch(() => ({ data: null }))
        ]);
        setIncident(incRes.data);
        setDiagnostic(diagRes.data);
      } catch (err) {
        setError(err.message || "Failed to load incident details");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [incidentId]);

  useEffect(() => {
    if (!incident || incident.status !== "OPEN") return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [incident]);

  if (loading) {
    return (
      <Card>
        <LoadingSkeleton rows={6} height={24} />
      </Card>
    );
  }

  if (error && !incident) {
    return (
      <div>
        <Link to="/incidents" className="btn btn-secondary btn-sm" style={{ marginBottom: 16 }}>
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Incidents
        </Link>
        <ErrorBanner message={error} />
      </div>
    );
  }

  const liveDuration =
    incident.status === "OPEN" && incident.startedAt
      ? Math.max(0, nowTick - new Date(incident.startedAt).getTime())
      : incident.duration;

  const classification =
    diagnostic?.category || incident.failureCategory
      ? `${diagnostic?.category || incident.failureCategory} / ${
          diagnostic?.code || incident.failureCode || "UNKNOWN"
        }`
      : "Unclassified";

  const severity = diagnostic?.severity || "HIGH";
  const nextStep =
    diagnostic?.recommendations?.[0] ||
    "Inspect the monitor's probe history and origin server logs.";
  const timelineEvents = buildTimelineEvents(incident, diagnostic);

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/incidents" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Incidents
        </Link>
      </div>

      {/* Header */}
      <PageHeader
        title={incident.monitorName || "Incident Details"}
        subtitle={`Started: ${formatDateTime(incident.startedAt)} · Duration: ${formatDuration(
          liveDuration
        )}`}
        badge={
          <>
            <StatusBadge status={incident.status} />
            <span className="badge badge-muted mono">{classification}</span>
            <span
              className={`badge ${
                severity === "CRITICAL" || severity === "HIGH"
                  ? "badge-down"
                  : severity === "MEDIUM"
                    ? "badge-pending"
                    : "badge-muted"
              }`}
            >
              Severity: {severity}
            </span>
          </>
        }
        actions={
          // TODO: Wire Mark resolved to backend incident endpoint when available
          <button
            type="button"
            className="btn btn-primary"
            disabled={incident.status === "RESOLVED"}
            title="UI placeholder — backend manual resolution endpoint not yet connected"
          >
            <CheckCircle2 size={15} aria-hidden="true" />
            Mark resolved
          </button>
        }
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: 20,
          alignItems: "start"
        }}
      >
        {/* Main left column */}
        <div style={{ display: "grid", gap: 20, gridColumn: "span 1" }}>
          {/* Summary card */}
          <Card>
            <CardHeader title="Incident Summary" subtitle={classification} />
            <div style={{ padding: "18px 20px", display: "grid", gap: 14 }}>
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>
                  Cause
                </div>
                <div style={{ fontWeight: 500 }}>{incident.cause || "Unknown failure"}</div>
              </div>

              <div
                style={{
                  background: "var(--bg-input)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius-base)",
                  padding: "12px 14px"
                }}
              >
                <div className="stat-label" style={{ marginBottom: 4 }}>
                  Recommended next step
                </div>
                <div style={{ fontSize: "0.9rem" }}>{nextStep}</div>
              </div>
            </div>
          </Card>

          {/* Vertical timeline of events */}
          <Card>
            <CardHeader
              title="Event Timeline"
              subtitle={`${timelineEvents.length} recorded event(s)`}
            />
            <div style={{ padding: "18px 20px" }}>
              <ol
                style={{
                  listStyle: "none",
                  display: "grid",
                  gap: 16,
                  borderLeft: "2px solid var(--border)",
                  marginLeft: 10,
                  paddingLeft: 20
                }}
              >
                {timelineEvents.map((ev, idx) => {
                  const meta = EVENT_ICON_MAP[ev.type] || EVENT_ICON_MAP.detected;
                  const IconComp = meta.Icon;
                  return (
                    <li key={ev.id || idx} style={{ position: "relative" }}>
                      <span
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          left: -31,
                          top: 2,
                          width: 20,
                          height: 20,
                          borderRadius: "50%",
                          background: "var(--bg-surface)",
                          border: `2px solid ${meta.color}`,
                          color: meta.color,
                          display: "grid",
                          placeItems: "center"
                        }}
                      >
                        <IconComp size={11} />
                      </span>
                      <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>{ev.title}</div>
                      {ev.detail && (
                        <div style={{ fontSize: "0.84rem", color: "var(--text-secondary)", marginTop: 2 }}>
                          {ev.detail}
                        </div>
                      )}
                      <div style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginTop: 4 }}>
                        {formatDateTime(ev.timestamp)}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </Card>

          {/* Notes (UI-only with TODO) */}
          <Card>
            <CardHeader title="Notes" subtitle="Operator investigation notes (UI only)" />
            <div style={{ padding: "16px 20px" }}>
              {/* TODO: Persist operator notes to backend incident endpoint when available */}
              <label htmlFor="incident-notes" className="form-label">
                Investigation Notes
              </label>
              <textarea
                id="incident-notes"
                rows={4}
                className="form-input"
                placeholder="Record root-cause findings or remediation steps..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{ resize: "vertical" }}
              />
            </div>
          </Card>
        </div>

        {/* Right-hand monitor details card */}
        <Card>
          <CardHeader title="Monitor Details" />
          <div style={{ padding: "18px 20px", display: "grid", gap: 14 }}>
            <div>
              <div className="stat-label" style={{ marginBottom: 4 }}>
                Monitor Name
              </div>
              <div style={{ fontWeight: 600 }}>{incident.monitorName || "—"}</div>
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 4 }}>
                Target URL
              </div>
              <div className="mono" style={{ fontSize: "0.84rem", wordBreak: "break-all", color: "var(--text-secondary)" }}>
                {incident.monitorUrl || "—"}
              </div>
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 4 }}>
                Incident Status
              </div>
              <StatusBadge status={incident.status} />
            </div>

            {incident.monitorId && (
              <Link
                to={`/monitors/${incident.monitorId}`}
                className="btn btn-secondary"
                style={{ width: "100%", marginTop: 6 }}
              >
                <ExternalLink size={14} aria-hidden="true" />
                View Monitor
              </Link>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
