import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit2, RefreshCw, Trash2 } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { MonitorModal } from "../components/MonitorModal";
import { ResponseTimeChart } from "../components/ResponseTimeChart";
import { LatencyDistributionChart } from "../components/LatencyDistributionChart";
import { AvailabilityTimeline } from "../components/AvailabilityTimeline";
import { ProbeInspectorModal } from "../components/ProbeInspectorModal";
import { formatDateTime, formatDuration } from "../utils/format";

const RANGE_OPTIONS = [
  { value: "1h", label: "Last 1 hour" },
  { value: "6h", label: "Last 6 hours" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "custom", label: "Custom range" }
];

export const MonitorDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [monitor, setMonitor] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editOpen, setEditOpen] = useState(false);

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

  const handleUpdate = async (payload) => {
    await apiRequest(`/monitors/${id}`, {
      method: "PATCH",
      body: payload
    });
    await Promise.all([loadMonitor(), loadAnalytics()]);
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete monitor "${monitor?.name}" and all its history?`)) {
      return;
    }
    try {
      await apiRequest(`/monitors/${id}`, { method: "DELETE" });
      navigate("/", { replace: true });
    } catch (err) {
      setError(err.message || "Failed to delete monitor");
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
    return <div className="empty-state">Loading monitor details...</div>;
  }

  if (error && !monitor) {
    return (
      <div>
        <Link to="/" className="btn btn-secondary btn-sm" style={{ marginBottom: 16 }}>
          <ArrowLeft size={14} />
          Back to Monitors
        </Link>
        <div className="alert-error">{error}</div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} />
          Back to Monitors
        </Link>
      </div>

      {/* Section A: Monitor Overview */}
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 className="page-title">{monitor.name}</h1>
            <StatusBadge status={monitor.currentStatus} />
            {monitor.retryStrategy && monitor.retryStrategy !== "NORMAL" && (
              <span className="badge badge-pending">Strategy: {monitor.retryStrategy}</span>
            )}
          </div>
          <p className="page-subtitle mono" style={{ marginTop: 4 }}>
            {monitor.method || "GET"} {monitor.url} · Interval: {monitor.interval}s · Last checked:{" "}
            {formatDateTime(monitor.lastCheckedAt)}
          </p>
        </div>

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <select
            className="form-select"
            style={{ width: 170 }}
            value={range}
            onChange={(e) => setRange(e.target.value)}
            aria-label="Analytics time range"
          >
            {RANGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              loadMonitor();
              loadAnalytics();
            }}
            disabled={analyticsLoading}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
            <Edit2 size={15} />
            Edit
          </button>
          <button type="button" className="btn btn-danger" onClick={handleDelete}>
            <Trash2 size={15} />
            Delete
          </button>
        </div>
      </div>

      {range === "custom" && (
        <div
          className="card"
          style={{ padding: 16, marginBottom: 20, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}
        >
          <div>
            <label className="form-label" htmlFor="custom-from">From</label>
            <input
              id="custom-from"
              type="datetime-local"
              className="form-input"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label" htmlFor="custom-to">To</label>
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

      {monitor.currentFailureCode && (
        <div className="alert-error" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <strong>
              {monitor.currentFailureCategory} / {monitor.currentFailureCode}:
            </strong>{" "}
            {monitor.currentFailureMessage}
          </div>
          <div style={{ fontSize: "0.82rem" }}>
            Consecutive failures: {monitor.consecutiveFailures || 0}
            {monitor.confidence ? ` · Confidence: ${monitor.confidence}` : ""}
          </div>
        </div>
      )}

      {error && <div className="alert-error">{error}</div>}
      {analyticsError && <div className="alert-error">{analyticsError}</div>}

      {/* Intelligent Diagnostic Report */}
      {diagnostics?.diagnosticReport && (
        <div className="card" style={{ marginBottom: 24 }}>
          <div className="card-header">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h2 className="card-title">Intelligent Diagnostics</h2>
              <span className="badge badge-muted mono">
                {diagnostics.diagnosticReport.category} / {diagnostics.diagnosticReport.code}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                className={`badge ${
                  diagnostics.diagnosticReport.severity === "CRITICAL" ||
                  diagnostics.diagnosticReport.severity === "HIGH"
                    ? "badge-down"
                    : diagnostics.diagnosticReport.severity === "MEDIUM"
                      ? "badge-pending"
                      : "badge-muted"
                }`}
              >
                Severity: {diagnostics.diagnosticReport.severity}
              </span>
              <span className="badge badge-muted">
                Confidence: {Math.round((diagnostics.diagnosticReport.confidence || 0) * 100)}%
              </span>
            </div>
          </div>

          <div style={{ padding: "18px 20px", display: "grid", gap: 16 }}>
            <div>
              <div style={{ fontSize: "0.78rem", textTransform: "uppercase", color: "var(--text-secondary)", marginBottom: 4 }}>
                What happened?
              </div>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {diagnostics.diagnosticReport.title}
              </div>
              <div style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
                {diagnostics.diagnosticReport.description}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
              <div>
                <div style={{ fontSize: "0.78rem", textTransform: "uppercase", color: "var(--text-secondary)", marginBottom: 6 }}>
                  Why do we think it happened?
                </div>
                {(diagnostics.diagnosticReport.observedFacts || []).length > 0 ? (
                  <ul style={{ paddingLeft: 18, fontSize: "0.87rem", color: "var(--text-primary)", display: "grid", gap: 4 }}>
                    {diagnostics.diagnosticReport.observedFacts.map((fact, idx) => (
                      <li key={idx}>{fact}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ fontSize: "0.87rem", color: "var(--text-secondary)" }}>No supporting facts recorded.</p>
                )}
                {(diagnostics.diagnosticReport.unknowns || []).length > 0 && (
                  <div style={{ marginTop: 8, fontSize: "0.8rem", color: "var(--text-muted)" }}>
                    Unverified: {diagnostics.diagnosticReport.unknowns.join(" ")}
                  </div>
                )}
              </div>

              <div>
                <div style={{ fontSize: "0.78rem", textTransform: "uppercase", color: "var(--text-secondary)", marginBottom: 6 }}>
                  What should I do?
                </div>
                <ul style={{ paddingLeft: 18, fontSize: "0.87rem", color: "var(--text-primary)", display: "grid", gap: 4 }}>
                  {(diagnostics.diagnosticReport.recommendations || []).map((rec, idx) => (
                    <li key={idx}>{rec}</li>
                  ))}
                </ul>
              </div>
            </div>

            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: "0.82rem", color: "var(--text-secondary)", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <span>
                <strong>Has this happened before?</strong>{" "}
                {diagnostics.diagnosticReport.similarPastIncidentsCount > 0
                  ? `Yes (${diagnostics.diagnosticReport.similarPastIncidentsCount} similar past incident(s))`
                  : "No similar past incidents recorded"}
              </span>
              {(diagnostics.diagnosticReport.patterns || []).length > 0 && (
                <span>
                  <strong>Detected patterns:</strong>{" "}
                  <span className="mono">{diagnostics.diagnosticReport.patterns.join(", ")}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Section B: Performance Statistics Cards */}
      <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))" }}>
        <div className="stat-card">
          <div className="stat-label">Avg Response Time</div>
          <div className="stat-value">
            {summary?.averageResponseTime !== null && summary?.averageResponseTime !== undefined
              ? `${summary.averageResponseTime} ms`
              : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">P95 Latency</div>
          <div className="stat-value">
            {summary?.p95ResponseTime !== null && summary?.p95ResponseTime !== undefined
              ? `${summary.p95ResponseTime} ms`
              : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">P99 Latency</div>
          <div className="stat-value">
            {summary?.p99ResponseTime !== null && summary?.p99ResponseTime !== undefined
              ? `${summary.p99ResponseTime} ms`
              : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Max Response Time</div>
          <div className="stat-value">
            {summary?.maximumResponseTime !== null && summary?.maximumResponseTime !== undefined
              ? `${summary.maximumResponseTime} ms`
              : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Uptime</div>
          <div className="stat-value" style={{ color: "var(--up)" }}>
            {summary?.uptimePercentage !== null && summary?.uptimePercentage !== undefined
              ? `${summary.uptimePercentage}%`
              : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Checks</div>
          <div className="stat-value">{summary?.totalChecks ?? 0}</div>
        </div>
      </div>

      {/* Section C: Main Response-Time Graph */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <h2 className="card-title">Response Time Over Time (ms)</h2>
          <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
            Avg (purple) · Max (amber) · Min (green) — Click a point to inspect probe
          </span>
        </div>
        <ResponseTimeChart
          points={responseTimeData}
          loading={analyticsLoading}
          error={analyticsError}
          onPointClick={handleGraphPointClick}
        />
      </div>

      {/* Section D: Availability Timeline */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <h2 className="card-title">Availability Timeline</h2>
          <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
            Last {availabilityData.length} checks in range
          </span>
        </div>
        <AvailabilityTimeline
          timeline={availabilityData}
          loading={analyticsLoading}
          onSelectProbe={setInspectedProbe}
        />
      </div>

      {/* Section E: Latency Distribution Chart */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <h2 className="card-title">Latency Distribution</h2>
          <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
            {distributionData.totalMeasured || 0} measured checks
          </span>
        </div>
        <LatencyDistributionChart
          distribution={distributionData.distribution}
          totalMeasured={distributionData.totalMeasured}
          loading={analyticsLoading}
        />
      </div>

      {/* Section F: Incident Timeline */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Incident Timeline</h2>
          <span style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
            Total: {incidentAnalytics.summary?.totalIncidents ?? 0} · Total Downtime:{" "}
            {formatDuration(incidentAnalytics.summary?.totalDowntime ?? 0)}
          </span>
        </div>

        {analyticsLoading ? (
          <div className="empty-state">Loading incidents...</div>
        ) : (incidentAnalytics.incidents || []).length === 0 ? (
          <div className="empty-state">
            <h3>No incidents in this range</h3>
            <p>This monitor has not recorded any downtime incidents in the selected window.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Classification</th>
                  <th>Cause</th>
                  <th>Started</th>
                  <th>Recovered</th>
                  <th>Duration</th>
                </tr>
              </thead>
              <tbody>
                {incidentAnalytics.incidents.map((inc) => (
                  <tr key={inc.id}>
                    <td>
                      <StatusBadge status={inc.status} />
                    </td>
                    <td className="mono">
                      {inc.failureCategory ? `${inc.failureCategory}/${inc.failureCode}` : "—"}
                    </td>
                    <td>{inc.cause}</td>
                    <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                      {formatDateTime(inc.startedAt)}
                    </td>
                    <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                      {inc.resolvedAt ? formatDateTime(inc.resolvedAt) : "—"}
                    </td>
                    <td className="mono">{formatDuration(inc.duration)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
    </div>
  );
};
