import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Gauge,
  Hash,
  Timer,
  TrendingUp,
  Edit2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Zap
} from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { MonitorModal } from "../components/MonitorModal";
import { ResponseTimeChart } from "../components/ResponseTimeChart";
import { LatencyDistributionChart } from "../components/LatencyDistributionChart";
import { AvailabilityTimeline } from "../components/AvailabilityTimeline";
import { ProbeInspectorModal } from "../components/ProbeInspectorModal";
import {
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader,
  StatCard,
  useToast
} from "../components/ui";
import { formatDateTime, formatDuration, formatRelativeTime } from "../utils/format";

const RANGE_OPTIONS = [
  { value: "1h", label: "Last 1 hour" },
  { value: "6h", label: "Last 6 hours" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom range" }
];

const INCIDENT_COLUMNS = [
  { key: "status", label: "Status" },
  { key: "classification", label: "Classification" },
  { key: "cause", label: "Cause" },
  { key: "started", label: "Started" },
  { key: "recovered", label: "Recovered" },
  { key: "duration", label: "Duration" }
];

const getStrategyLabel = (monitor) => {
  const mode = (monitor?.retryStrategy || "NORMAL").toUpperCase();
  if (mode === "MANUAL") return "Manual";
  if (mode === "BACKOFF") return "Backoff";
  return "Auto-heal";
};

const isMonitorStale = (monitor) => {
  if (!monitor || monitor.isActive === false || !monitor.lastCheckedAt) return false;
  const intervalMs = (monitor.interval || 60) * 1000;
  return Date.now() - new Date(monitor.lastCheckedAt).getTime() > 3 * intervalMs;
};

export const MonitorDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [monitor, setMonitor] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);

  // Recovery panel UI placeholder state
  const [recoveryStrategy, setRecoveryStrategy] = useState("AUTO_HEAL");

  const [range, setRange] = useState("24h");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState("");
  const [summary, setSummary] = useState(null);
  const [responseTimeData, setResponseTimeData] = useState([]);
  const [distributionData, setDistributionData] = useState({ distribution: [], totalMeasured: 0 });
  const [availabilityData, setAvailabilityData] = useState([]);
  const [incidentAnalytics, setIncidentAnalytics] = useState({ summary: {}, incidents: [] });

  const [inspectedProbe, setInspectedProbe] = useState(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Live duration tick for ongoing OPEN incidents
  useEffect(() => {
    const hasOpen = (incidentAnalytics.incidents || []).some((i) => i.status === "OPEN");
    if (!hasOpen) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [incidentAnalytics.incidents]);

  const buildRangeQuery = useCallback(() => {
    if (range === "custom") {
      if (!customFrom || !customTo) return null;
      return `from=${encodeURIComponent(new Date(customFrom).toISOString())}&to=${encodeURIComponent(
        new Date(customTo).toISOString()
      )}`;
    }
    return `range=${encodeURIComponent(range)}`;
  }, [range, customFrom, customTo]);

  const loadMonitor = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [monRes, diagRes] = await Promise.all([
        apiRequest(`/monitors/${id}?page=1&limit=10`),
        apiRequest(`/monitors/${id}/diagnostics`).catch(() => ({ data: null }))
      ]);
      setMonitor(monRes.data);
      setDiagnostics(diagRes.data);
    } catch (err) {
      setError(err.message || "Failed to load monitor details");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadAnalytics = useCallback(async () => {
    const query = buildRangeQuery();
    if (!query) return;

    setAnalyticsLoading(true);
    setAnalyticsError("");
    try {
      const [sumRes, tsRes, distRes, availRes, incRes] = await Promise.all([
        apiRequest(`/monitors/${id}/analytics/summary?${query}`),
        apiRequest(`/monitors/${id}/analytics/response-time?${query}`),
        apiRequest(`/monitors/${id}/analytics/latency-distribution?${query}`),
        apiRequest(`/monitors/${id}/analytics/availability?${query}&limit=100`),
        apiRequest(`/monitors/${id}/analytics/incidents?${query}`)
      ]);

      setSummary(sumRes.data);
      setResponseTimeData(tsRes.data?.points || []);
      setDistributionData(distRes.data || { distribution: [], totalMeasured: 0 });
      setAvailabilityData(availRes.data?.timeline || []);
      setIncidentAnalytics(incRes.data || { summary: {}, incidents: [] });
    } catch (err) {
      setAnalyticsError(err.message || "Failed to load analytics");
    } finally {
      setAnalyticsLoading(false);
    }
  }, [id, buildRangeQuery]);

  useEffect(() => {
    loadMonitor();
  }, [loadMonitor]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleCheckNow = async () => {
    setCheckingNow(true);
    try {
      await Promise.all([loadMonitor(), loadAnalytics()]);
      addToast("Refreshed monitor status and analytics", { type: "info" });
    } finally {
      setCheckingNow(false);
    }
  };

  const handleToggleActive = async () => {
    if (!monitor) return;
    setTogglingActive(true);
    try {
      const nextActive = monitor.isActive === false;
      await apiRequest(`/monitors/${id}`, {
        method: "PATCH",
        body: { isActive: nextActive }
      });
      addToast(nextActive ? "Monitor resumed" : "Monitor paused", { type: "success" });
      await loadMonitor();
    } catch (err) {
      setError(err.message || "Failed to update monitor state");
    } finally {
      setTogglingActive(false);
    }
  };

  const handleUpdate = async (payload) => {
    await apiRequest(`/monitors/${id}`, {
      method: "PATCH",
      body: payload
    });
    addToast("Monitor updated", { type: "success" });
    await Promise.all([loadMonitor(), loadAnalytics()]);
  };

  const handleDelete = async () => {
    try {
      await apiRequest(`/monitors/${id}`, { method: "DELETE" });
      addToast("Monitor deleted", { type: "info" });
      navigate("/", { replace: true });
    } catch (err) {
      setError(err.message || "Failed to delete monitor");
      setConfirmDeleteOpen(false);
    }
  };

  const handleGraphPointClick = (point) => {
    if (!availabilityData || availabilityData.length === 0) return;
    const targetMs = new Date(point.timestamp).getTime();
    let closest = availabilityData[0];
    let minDiff = Math.abs(new Date(closest.timestamp).getTime() - targetMs);

    for (const item of availabilityData) {
      const diff = Math.abs(new Date(item.timestamp).getTime() - targetMs);
      if (diff < minDiff) {
        minDiff = diff;
        closest = item;
      }
    }
    setInspectedProbe(closest);
  };

  if (loading) {
    return (
      <Card>
        <LoadingSkeleton rows={6} height={24} />
      </Card>
    );
  }

  if (error && !monitor) {
    return (
      <div>
        <Link to="/" className="btn btn-secondary btn-sm" style={{ marginBottom: 16 }}>
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Monitors
        </Link>
        <ErrorBanner message={error} />
      </div>
    );
  }

  const effectiveStatus =
    monitor.isActive === false && monitor.currentStatus !== "NEEDS_ATTENTION"
      ? "PAUSED"
      : monitor.currentStatus;
  const stale = isMonitorStale(monitor);
  const report = diagnostics?.diagnosticReport || null;
  const hasRenderService = Boolean(monitor.renderServiceId);

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Monitors
        </Link>
      </div>

      {/* 1) Header */}
      <PageHeader
        title={monitor.name}
        subtitle={
          <span className="mono" title={formatDateTime(monitor.lastCheckedAt)}>
            {monitor.method || "GET"} {monitor.url} · Interval: {monitor.interval}s · Last checked:{" "}
            {formatRelativeTime(monitor.lastCheckedAt)}
          </span>
        }
        badge={
          <>
            <StatusBadge status={effectiveStatus} />
            <span className="badge badge-muted">{getStrategyLabel(monitor)}</span>
          </>
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCheckNow}
              disabled={checkingNow || analyticsLoading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Check now
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleToggleActive}
              disabled={togglingActive}
            >
              {monitor.isActive === false ? (
                <>
                  <Play size={15} aria-hidden="true" />
                  Resume
                </>
              ) : (
                <>
                  <Pause size={15} aria-hidden="true" />
                  Pause
                </>
              )}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
              <Edit2 size={15} aria-hidden="true" />
              Edit
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Trash2 size={15} aria-hidden="true" />
              Delete
            </button>
          </>
        }
      />

      {monitor.isActive === false && (
        <div
          className="alert-error"
          role="status"
          style={{
            borderColor: "rgba(245, 158, 11, 0.35)",
            background: "rgba(245, 158, 11, 0.12)",
            color: "var(--color-status-needs-attention)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap"
          }}
        >
          <span>
            <strong>Probing paused:</strong>{" "}
            {monitor.currentStatus === "NEEDS_ATTENTION"
              ? "Auto-stopped due to repeated identical failures. Review diagnostics and click Resume when ready."
              : "Monitoring is currently paused for this endpoint."}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleToggleActive}
            disabled={togglingActive}
          >
            Resume probing
          </button>
        </div>
      )}

      {stale && (
        <div
          className="alert-error"
          role="status"
          style={{
            borderColor: "rgba(245, 158, 11, 0.35)",
            background: "rgba(245, 158, 11, 0.12)",
            color: "var(--color-status-needs-attention)"
          }}
        >
          <strong>Stale:</strong> This monitor has not been checked for more than 3x its{" "}
          {monitor.interval}s interval.
        </div>
      )}

      <ErrorBanner message={error} />
      <ErrorBanner message={analyticsError} />

      {/* 2) Diagnostics card (leading with "What should I do?") */}
      {report && (
        <Card style={{ marginBottom: 24 }}>
          <CardHeader
            title="Intelligent Diagnostics"
            subtitle={`${report.category} / ${report.code}`}
            action={
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span
                  className={`badge ${
                    report.severity === "CRITICAL" || report.severity === "HIGH"
                      ? "badge-down"
                      : report.severity === "MEDIUM"
                        ? "badge-pending"
                        : "badge-muted"
                  }`}
                >
                  Severity: {report.severity}
                </span>
                <span className="badge badge-muted">
                  Confidence: {Math.round((report.confidence || 0) * 100)}%
                </span>
              </div>
            }
          />

          <div style={{ padding: "18px 20px", display: "grid", gap: 18 }}>
            <div
              style={{
                background: "var(--bg-input)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-base)",
                padding: "14px 16px"
              }}
            >
              <div className="stat-label" style={{ marginBottom: 6 }}>
                What should I do?
              </div>
              <ul
                style={{
                  paddingLeft: 18,
                  fontSize: "0.9rem",
                  color: "var(--text-primary)",
                  display: "grid",
                  gap: 6
                }}
              >
                {(report.recommendations || []).map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ul>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: 16
              }}
            >
              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>
                  What happened
                </div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>{report.title}</div>
                <div style={{ fontSize: "0.88rem", color: "var(--text-secondary)" }}>
                  {report.description}
                </div>
              </div>

              <div>
                <div className="stat-label" style={{ marginBottom: 6 }}>
                  Why we think so
                </div>
                {(report.observedFacts || []).length > 0 ? (
                  <ul
                    style={{
                      paddingLeft: 18,
                      fontSize: "0.87rem",
                      color: "var(--text-primary)",
                      display: "grid",
                      gap: 4
                    }}
                  >
                    {report.observedFacts.map((fact, idx) => (
                      <li key={idx}>{fact}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ fontSize: "0.87rem", color: "var(--text-secondary)" }}>
                    No supporting facts recorded yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* 3) Recovery panel (UI placeholder, no logic) */}
      <Card style={{ marginBottom: 24 }}>
        <CardHeader
          title="Auto-Healing & Recovery"
          subtitle="Configure automated remediation for persistent origin failures"
          action={
            <span className="badge badge-muted">
              <ShieldAlert size={12} aria-hidden="true" />
              Attempt 1 of 3, cooldown 8 min
            </span>
          }
        />
        <div
          style={{
            padding: "16px 20px",
            display: "flex",
            alignItems: "end",
            justifyContent: "space-between",
            gap: 16,
            flexWrap: "wrap"
          }}
        >
          <div style={{ minWidth: 220 }}>
            <label className="form-label" htmlFor="recovery-strategy-select">
              Recovery Strategy
            </label>
            <select
              id="recovery-strategy-select"
              className="form-select"
              value={recoveryStrategy}
              onChange={(e) => setRecoveryStrategy(e.target.value)}
            >
              <option value="AUTO_HEAL">Auto-heal (restart service)</option>
              <option value="DRY_RUN">Dry-run (log only)</option>
              <option value="MANUAL">Manual (notify only)</option>
            </select>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!hasRenderService}
            title={
              hasRenderService
                ? "Trigger immediate recovery action"
                : "Disabled: no Render service is linked to this monitor"
            }
          >
            <Zap size={15} aria-hidden="true" />
            Heal now
          </button>
        </div>
      </Card>

      {/* 4) Metric cards with warning tone when value is bad */}
      <div
        className="stats-grid"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))" }}
      >
        <StatCard
          label="Avg Response"
          icon={Timer}
          value={
            summary?.averageResponseTime !== null && summary?.averageResponseTime !== undefined
              ? `${summary.averageResponseTime} ms`
              : "—"
          }
          color={
            summary?.averageResponseTime >= 1000
              ? "var(--color-status-needs-attention)"
              : undefined
          }
        />
        <StatCard
          label="P95 Latency"
          icon={Gauge}
          value={
            summary?.p95ResponseTime !== null && summary?.p95ResponseTime !== undefined
              ? `${summary.p95ResponseTime} ms`
              : "—"
          }
          color={
            summary?.p95ResponseTime >= 1500 ? "var(--color-status-needs-attention)" : undefined
          }
        />
        <StatCard
          label="P99 Latency"
          icon={Gauge}
          value={
            summary?.p99ResponseTime !== null && summary?.p99ResponseTime !== undefined
              ? `${summary.p99ResponseTime} ms`
              : "—"
          }
          color={summary?.p99ResponseTime >= 2000 ? "var(--color-status-down)" : undefined}
        />
        <StatCard
          label="Max Response"
          icon={TrendingUp}
          value={
            summary?.maximumResponseTime !== null && summary?.maximumResponseTime !== undefined
              ? `${summary.maximumResponseTime} ms`
              : "—"
          }
          color={
            summary?.maximumResponseTime >= 3000 ? "var(--color-status-down)" : undefined
          }
        />
        <StatCard
          label="Uptime"
          icon={CheckCircle2}
          tone="var(--color-status-up)"
          value={
            summary?.uptimePercentage !== null && summary?.uptimePercentage !== undefined
              ? `${summary.uptimePercentage}%`
              : "—"
          }
          color={
            summary?.uptimePercentage === null || summary?.uptimePercentage === undefined
              ? undefined
              : summary.uptimePercentage < 95
                ? "var(--color-status-down)"
                : summary.uptimePercentage < 99
                  ? "var(--color-status-needs-attention)"
                  : "var(--color-status-up)"
          }
        />
        <StatCard label="Total Checks" value={summary?.totalChecks ?? 0} icon={Hash} />
      </div>

      {/* 5) Response time chart with legend, time range selector, tooltip, incident lines */}
      <Card style={{ marginBottom: 24 }}>
        <CardHeader
          title="Response Time Over Time (ms)"
          subtitle="Click a data point to inspect the closest probe check"
          action={
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label
                htmlFor="analytics-range-select"
                style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
              >
                Select analytics time range
              </label>
              <select
                id="analytics-range-select"
                className="form-select"
                style={{ width: 165, paddingTop: 7, paddingBottom: 7 }}
                value={range}
                onChange={(e) => setRange(e.target.value)}
              >
                {RANGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          }
        />

        {range === "custom" && (
          <div
            style={{
              padding: "12px 20px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              gap: 12,
              flexWrap: "wrap",
              alignItems: "end"
            }}
          >
            <div>
              <label className="form-label" htmlFor="custom-from">
                From
              </label>
              <input
                id="custom-from"
                type="datetime-local"
                className="form-input"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
            </div>
            <div>
              <label className="form-label" htmlFor="custom-to">
                To
              </label>
              <input
                id="custom-to"
                type="datetime-local"
                className="form-input"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </div>
            <button type="button" className="btn btn-primary" onClick={loadAnalytics}>
              Apply Range
            </button>
          </div>
        )}

        <ResponseTimeChart
          points={responseTimeData}
          incidents={incidentAnalytics.incidents || []}
          loading={analyticsLoading}
          error={analyticsError}
          onPointClick={handleGraphPointClick}
        />
      </Card>

      {/* 6) Availability timeline */}
      <Card style={{ marginBottom: 24 }}>
        <CardHeader
          title="Availability Timeline"
          subtitle={`Last ${availabilityData.length} checks in range — click any bar to inspect`}
        />
        <AvailabilityTimeline
          timeline={availabilityData}
          loading={analyticsLoading}
          onSelectProbe={setInspectedProbe}
        />
      </Card>

      {/* 7) Latency distribution chart (compact) */}
      <Card style={{ marginBottom: 24 }}>
        <CardHeader
          title="Latency Distribution"
          subtitle={`${distributionData.totalMeasured || 0} measured checks`}
        />
        <LatencyDistributionChart
          distribution={distributionData.distribution}
          totalMeasured={distributionData.totalMeasured}
          loading={analyticsLoading}
        />
      </Card>

      {/* 8) Incident table with Classification, link to incident detail, and live duration */}
      <Card>
        <CardHeader
          title="Incidents"
          subtitle={`Total: ${incidentAnalytics.summary?.totalIncidents ?? 0} · Total Downtime: ${formatDuration(
            incidentAnalytics.summary?.totalDowntime ?? 0
          )}`}
        />

        {analyticsLoading ? (
          <LoadingSkeleton rows={3} height={22} />
        ) : (incidentAnalytics.incidents || []).length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No incidents in this range"
            description="This monitor has not recorded any downtime incidents in the selected window."
          />
        ) : (
          <DataTable
            columns={INCIDENT_COLUMNS}
            rows={incidentAnalytics.incidents}
            renderRow={(inc) => {
              const classificationLabel = inc.failureCategory
                ? `${inc.failureCategory} / ${inc.failureCode || "UNKNOWN"}`
                : monitor.currentFailureCategory
                  ? `${monitor.currentFailureCategory} / ${monitor.currentFailureCode || "UNKNOWN"}`
                  : "Unclassified";

              const liveDuration =
                inc.status === "OPEN" && inc.startedAt
                  ? Math.max(0, nowTick - new Date(inc.startedAt).getTime())
                  : inc.duration;

              return (
                <>
                  <td>
                    <StatusBadge status={inc.status} />
                  </td>
                  <td className="mono">{classificationLabel}</td>
                  <td>
                    <Link
                      to={`/incidents/${inc.id}`}
                      style={{ fontWeight: 500, textDecoration: "underline", textUnderlineOffset: 3 }}
                    >
                      {inc.cause}
                    </Link>
                  </td>
                  <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                    {formatDateTime(inc.startedAt)}
                  </td>
                  <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                    {inc.resolvedAt ? formatDateTime(inc.resolvedAt) : "Ongoing"}
                  </td>
                  <td className="mono">{formatDuration(liveDuration)}</td>
                </>
              );
            }}
          />
        )}
      </Card>

      <MonitorModal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        onSubmit={handleUpdate}
        initialMonitor={monitor}
      />

      <ProbeInspectorModal
        probe={inspectedProbe}
        method={monitor?.method}
        onClose={() => setInspectedProbe(null)}
      />

      <ConfirmDialog
        isOpen={confirmDeleteOpen}
        title="Delete Monitor"
        message={`Delete monitor "${monitor?.name}" and all its history? This action cannot be undone.`}
        confirmLabel="Delete Monitor"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
};
