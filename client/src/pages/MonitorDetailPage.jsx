import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Hash,
  XCircle,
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
import { HealRecoveryModal } from "../components/HealRecoveryModal";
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

const hasValue = (v) => v !== null && v !== undefined;

// Ratio of a tail-latency figure to the average, shown as a tinted chip.
const latencyRatioTag = (value, avg) => {
  if (!hasValue(value) || !hasValue(avg) || avg <= 0) return {};
  const ratio = value / avg;
  const tone =
    ratio >= 4
      ? "var(--color-status-down)"
      : ratio >= 2
        ? "var(--color-status-needs-attention)"
        : "var(--color-status-up)";
  return { tag: `${ratio.toFixed(1)}× avg`, tagTone: tone };
};

const uptimeTone = (pct) => {
  if (!hasValue(pct)) return "var(--text-muted)";
  if (pct < 95) return "var(--color-status-down)";
  if (pct < 99) return "var(--color-status-needs-attention)";
  return "var(--color-status-up)";
};

const AVAILABILITY_LEGEND = [
  { label: "Ok", color: "#10b981" },
  { label: "Wrong status", color: "#f59e0b" },
  { label: "Unreachable", color: "#f43f5e" },
  { label: "Cold start", color: "#3b82f6" }
];

const LATENCY_LEGEND = [
  { label: "Avg", color: "#a855f7" },
  { label: "Max", color: "#f59e0b" },
  { label: "Min", color: "#10b981" }
];

const Legend = ({ items }) => (
  <div className="legend">
    {items.map((item) => (
      <span key={item.label} className="legend-chip" style={{ "--chip": item.color }}>
        {item.label}
      </span>
    ))}
  </div>
);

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
  const [healModalOpen, setHealModalOpen] = useState(false);

  // Recovery panel state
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

  const handleHealNow = () => {
    setHealModalOpen(true);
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
      <div style={{ padding: "20px var(--gutter)" }}>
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
  const isMonitorHealthy = monitor.currentStatus === "UP";

  const avg = summary?.averageResponseTime;
  const uptimePct = summary?.uptimePercentage;

  return (
    <div>
      {/* 1) Header — name, endpoint, range and actions */}
      <PageHeader
        title={monitor.name}
        subtitle={
          <span title={formatDateTime(monitor.lastCheckedAt)}>
            {monitor.method || "GET"} {monitor.url} · every {monitor.interval}s · checked{" "}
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
            <label
              htmlFor="analytics-range-select"
              style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
            >
              Select analytics time range
            </label>
            <select
              id="analytics-range-select"
              className="form-select"
              style={{ width: 165, height: 32, fontSize: "0.86rem" }}
              value={range}
              onChange={(e) => setRange(e.target.value)}
            >
              {RANGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCheckNow}
              disabled={checkingNow || analyticsLoading}
            >
              <RefreshCw size={13} aria-hidden="true" />
              Check now
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleToggleActive}
              disabled={togglingActive}
            >
              {monitor.isActive === false ? (
                <>
                  <Play size={13} aria-hidden="true" />
                  Resume
                </>
              ) : (
                <>
                  <Pause size={13} aria-hidden="true" />
                  Pause
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setEditOpen(true)}
              aria-label="Edit monitor"
              title="Edit monitor"
            >
              <Edit2 size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setConfirmDeleteOpen(true)}
              aria-label="Delete monitor"
              title="Delete monitor"
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </>
        }
      />

      {range === "custom" && (
        <div
          style={{
            padding: "12px var(--gutter)",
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
            Apply range
          </button>
        </div>
      )}

      {monitor.isActive === false && (
        <div
          className="alert-error"
          role="status"
          style={{
            borderColor: "rgba(245, 158, 11, 0.3)",
            background: "rgba(245, 158, 11, 0.08)",
            color: "#fbbf24",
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
            borderColor: "rgba(245, 158, 11, 0.3)",
            background: "rgba(245, 158, 11, 0.08)",
            color: "#fbbf24"
          }}
        >
          <strong>Stale:</strong> This monitor has not been checked for more than 3x its{" "}
          {monitor.interval}s interval.
        </div>
      )}

      <ErrorBanner message={error} />
      <ErrorBanner message={analyticsError} />

      {/* 2) Availability metrics */}
      <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <StatCard
          label="Uptime"
          value={hasValue(uptimePct) ? `${uptimePct}%` : "—"}
          icon={CheckCircle2}
          tone={uptimeTone(uptimePct)}
        />
        <StatCard
          label="Fails"
          value={summary?.failedChecks ?? 0}
          icon={XCircle}
          tone="var(--color-status-down)"
        />
        <StatCard
          label="Downtime"
          value={formatDuration(summary?.totalDowntime ?? 0)}
          icon={Clock}
          tone="var(--color-status-needs-attention)"
        />
        <StatCard label="Total checks" value={summary?.totalChecks ?? 0} icon={Hash} tone="#a1a1a1" />
      </div>

      {/* 3) Latency percentiles */}
      <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        <StatCard label="Min" value={summary?.minimumResponseTime ?? "—"} unit="ms" />
        <StatCard label="Avg" value={avg ?? "—"} unit="ms" />
        <StatCard
          label="P95"
          value={summary?.p95ResponseTime ?? "—"}
          unit="ms"
          {...latencyRatioTag(summary?.p95ResponseTime, avg)}
        />
        <StatCard
          label="P99"
          value={summary?.p99ResponseTime ?? "—"}
          unit="ms"
          {...latencyRatioTag(summary?.p99ResponseTime, avg)}
        />
        <StatCard
          label="Max"
          value={summary?.maximumResponseTime ?? "—"}
          unit="ms"
          {...latencyRatioTag(summary?.maximumResponseTime, avg)}
        />
      </div>

      {/* 4) Uptime bars | latency over time */}
      <div className="section-split">
        <Card>
          <CardHeader
            title="Uptime"
            subtitle={`Last ${availabilityData.length} checks · click a bar to inspect`}
            action={<Legend items={AVAILABILITY_LEGEND} />}
          />
          <AvailabilityTimeline
            timeline={availabilityData}
            loading={analyticsLoading}
            onSelectProbe={setInspectedProbe}
          />
        </Card>
        <Card>
          <CardHeader
            title="Latency"
            subtitle="Response time over the range · click a point to inspect"
            action={<Legend items={LATENCY_LEGEND} />}
          />
          <ResponseTimeChart
            points={responseTimeData}
            incidents={incidentAnalytics.incidents || []}
            loading={analyticsLoading}
            error={analyticsError}
            onPointClick={handleGraphPointClick}
          />
        </Card>
      </div>

      {/* 5) Incidents timeline */}
      <Card>
        <CardHeader
          title="Timeline"
          subtitle={`${incidentAnalytics.summary?.totalIncidents ?? 0} incidents · ${formatDuration(
            incidentAnalytics.summary?.totalDowntime ?? 0
          )} total downtime`}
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
              const category = inc.failureCategory || monitor.currentFailureCategory;
              const code = inc.failureCode || monitor.currentFailureCode || "UNKNOWN";

              const liveDuration =
                inc.status === "OPEN" && inc.startedAt
                  ? Math.max(0, nowTick - new Date(inc.startedAt).getTime())
                  : inc.duration;

              return (
                <>
                  <td>
                    <StatusBadge status={inc.status} />
                  </td>
                  <td>
                    {category ? (
                      <span className="kv-tag">
                        <span className="kv-key">{category}</span>
                        <span className="kv-val">{code}</span>
                      </span>
                    ) : (
                      <span className="badge badge-muted">Unclassified</span>
                    )}
                  </td>
                  <td>
                    <Link
                      to={`/incidents/${inc.id}`}
                      style={{ fontWeight: 500, textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: "#525252" }}
                    >
                      {inc.cause}
                    </Link>
                  </td>
                  <td className="mono" style={{ color: "var(--text-secondary)" }}>
                    {formatDateTime(inc.startedAt)}
                  </td>
                  <td className="mono" style={{ color: "var(--text-secondary)" }}>
                    {inc.resolvedAt ? formatDateTime(inc.resolvedAt) : "Ongoing"}
                  </td>
                  <td className="mono">{formatDuration(liveDuration)}</td>
                </>
              );
            }}
          />
        )}
      </Card>

      {/* 6) Distribution | recovery */}
      <div className="section-split">
        <Card>
          <CardHeader
            title="Latency distribution"
            subtitle={`${distributionData.totalMeasured || 0} measured checks`}
          />
          <LatencyDistributionChart
            distribution={distributionData.distribution}
            totalMeasured={distributionData.totalMeasured}
            loading={analyticsLoading}
          />
        </Card>

        <Card>
          <CardHeader
            title="Auto-healing & recovery"
            subtitle="Automated remediation for persistent origin failures"
            action={
              (() => {
                const attempts = monitor.autoHealingAttemptCount || 0;
                const cooldownMs = monitor.nextCountdownAt
                  ? Math.max(0, new Date(monitor.nextCountdownAt).getTime() - nowTick)
                  : 0;
                const cooldownMins = Math.ceil(cooldownMs / 60000);
                return (
                  <span className="badge badge-muted">
                    <ShieldAlert size={12} aria-hidden="true" />
                    Attempt {attempts} of 3
                    {cooldownMs > 0 ? ` · cooldown ${cooldownMins}m` : " · ready"}
                  </span>
                );
              })()
            }
          />
          <div
            style={{
              padding: "8px var(--gutter) 22px",
              display: "flex",
              alignItems: "end",
              justifyContent: "space-between",
              gap: 16,
              flexWrap: "wrap"
            }}
          >
            <div style={{ minWidth: 220, flex: 1 }}>
              <label className="form-label" htmlFor="recovery-strategy-select">
                Recovery strategy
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
              disabled={!hasRenderService || isMonitorHealthy}
              onClick={handleHealNow}
              title={
                !hasRenderService
                  ? "Disabled: no Render service is linked to this monitor"
                  : isMonitorHealthy
                    ? "Disabled: monitor is currently UP and healthy"
                    : "Inspect Render service, resume if suspended, redeploy, and verify wake-up"
              }
            >
              <Zap size={14} aria-hidden="true" />
              Heal now
            </button>
          </div>
        </Card>
      </div>

      {/* 7) Diagnostics */}
      {report && (
        <Card style={{ marginBottom: 24 }}>
          <CardHeader
            title="Diagnostics"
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

          <div style={{ padding: "4px var(--gutter) 22px", display: "grid", gap: 18 }}>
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
                  fontSize: "0.96rem",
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
                <div style={{ fontSize: "0.94rem", color: "var(--text-secondary)" }}>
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
                      fontSize: "0.94rem",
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
                  <p style={{ fontSize: "0.94rem", color: "var(--text-secondary)" }}>
                    No supporting facts recorded yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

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

      <HealRecoveryModal
        isOpen={healModalOpen}
        monitorId={id}
        monitorName={monitor?.name}
        monitorUrl={monitor?.url}
        onClose={() => {
          setHealModalOpen(false);
          loadMonitor();
          loadAnalytics();
        }}
        onCompleted={() => {
          addToast("Service is UP and probe monitoring has resumed", { type: "success" });
          loadMonitor();
          loadAnalytics();
        }}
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
