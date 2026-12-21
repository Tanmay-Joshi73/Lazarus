import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownCircle,
  CheckCircle2,
  Edit2,
  Radio,
  SearchX,
  Siren,
  ExternalLink,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2
} from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { MonitorModal } from "../components/MonitorModal";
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
import { useSystemStatus } from "../context/SystemStatusContext";
import { formatDateTime, formatRelativeTime } from "../utils/format";

const MONITOR_COLUMNS = [
  { key: "monitor", label: "Monitor" },
  { key: "status", label: "Status" },
  { key: "uptime", label: "Uptime (24h)" },
  { key: "latency", label: "Latency" },
  { key: "interval", label: "Interval" },
  { key: "strategy", label: "Strategy" },
  { key: "incidents", label: "Open incidents" },
  { key: "checked", label: "Last checked" },
  { key: "actions", label: "Actions", align: "right" }
];

const UptimeCell = ({ value }) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return <span className="mono" style={{ color: "var(--text-muted)" }}>—</span>;
  }
  const pct = Math.max(0, Math.min(100, Number(value)));
  const tone = pct >= 99 ? "uptime-good" : pct >= 95 ? "uptime-warn" : "uptime-bad";
  const label = pct === 100 || pct === 0 ? `${pct}%` : `${pct.toFixed(2)}%`;

  return (
    <span className={`uptime-cell ${tone}`} title={`${label} of checks succeeded in the last 24 hours`}>
      {label}
      <span className="uptime-meter" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
};

const getEffectiveStatus = (monitor) => {
  if (monitor.isActive === false && monitor.currentStatus !== "NEEDS_ATTENTION") {
    return "PAUSED";
  }
  return (monitor.currentStatus || "PENDING").toUpperCase();
};

const getStrategyBadge = (monitor) => {
  const mode = (monitor.retryStrategy || monitor.strategy || "NORMAL").toUpperCase();
  if (mode === "MANUAL") {
    return { label: "Manual", className: "badge badge-needs-attention" };
  }
  if (mode === "AUTO_HEAL" || mode === "AUTO-HEAL") {
    return { label: "Auto-heal", className: "badge badge-healing" };
  }
  if (mode === "DRY_RUN" || mode === "DRY-RUN") {
    return { label: "Dry-run", className: "badge badge-cold-start" };
  }
  if (mode === "BACKOFF") {
    return { label: "Backoff", className: "badge badge-degraded" };
  }
  return { label: "Auto-heal", className: "badge badge-muted" };
};

const isMonitorStale = (monitor) => {
  if (monitor.isActive === false || !monitor.lastCheckedAt) return false;
  const intervalMs = (monitor.interval || 60) * 1000;
  const ageMs = Date.now() - new Date(monitor.lastCheckedAt).getTime();
  return ageMs > 3 * intervalMs;
};

export const DashboardPage = () => {
  const { addToast } = useToast();
  const { reportMonitors } = useSystemStatus();

  const [monitors, setMonitors] = useState([]);
  const [uptimeById, setUptimeById] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [checkingId, setCheckingId] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // Sidebar "+" links to /?new=1 to open the create dialog from anywhere.
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setEditingMonitor(null);
      setModalOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadMonitors = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest("/monitors?page=1&limit=100");
      const list = res.data || [];
      setMonitors(list);
      reportMonitors(list);

      // The list endpoint carries no uptime figure, so fill the column from each
      // monitor's 24h analytics summary. Failures just leave that cell as "—".
      const entries = await Promise.all(
        list.map(async (monitor) => {
          try {
            const summary = await apiRequest(`/monitors/${monitor.id}/analytics/summary?range=24h`);
            return [monitor.id, summary?.data?.uptimePercentage ?? null];
          } catch {
            return [monitor.id, null];
          }
        })
      );
      setUptimeById(Object.fromEntries(entries));
    } catch (err) {
      setError(err.message || "Failed to load monitors");
    } finally {
      setLoading(false);
    }
  }, [reportMonitors]);

  useEffect(() => {
    loadMonitors();
  }, [loadMonitors]);

  const handleCreateOrUpdate = async (payload) => {
    if (editingMonitor) {
      await apiRequest(`/monitors/${editingMonitor.id}`, {
        method: "PATCH",
        body: payload
      });
      addToast("Monitor updated", { type: "success" });
    } else {
      await apiRequest("/monitors", {
        method: "POST",
        body: payload
      });
      addToast("Monitor created and initial probe completed", { type: "success" });
    }
    await loadMonitors();
  };

  const handleCheckNow = async (monitor) => {
    setCheckingId(monitor.id);
    try {
      await apiRequest(`/monitors/${monitor.id}/diagnostics`);
      await loadMonitors();
      addToast(`Refreshed status for "${monitor.name}"`, { type: "info" });
    } catch (err) {
      addToast(err.message || "Failed to refresh monitor", { type: "error" });
    } finally {
      setCheckingId(null);
    }
  };

  const handleDelete = async (monitor) => {
    try {
      await apiRequest(`/monitors/${monitor.id}`, { method: "DELETE" });
      setConfirmDelete(null);
      addToast(`Deleted monitor "${monitor.name}"`, { type: "info" });
      await loadMonitors();
    } catch (err) {
      setError(err.message || "Failed to delete monitor");
      setConfirmDelete(null);
    }
  };

  // Compute totals from the full monitor list so Up + Needs attention + Down + other = Total
  const stats = useMemo(() => {
    let up = 0;
    let needsAttention = 0;
    let down = 0;
    let openIncidents = 0;

    for (const m of monitors) {
      const effective = getEffectiveStatus(m);
      if (effective === "UP") up++;
      else if (effective === "NEEDS_ATTENTION" || effective === "DEGRADED") needsAttention++;
      else if (effective === "DOWN" || effective === "FAILED") down++;
      openIncidents += m.openIncidentCount || 0;
    }

    return {
      total: monitors.length,
      up,
      needsAttention,
      down,
      openIncidents
    };
  }, [monitors]);

  const filteredMonitors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monitors.filter((m) => {
      const effective = getEffectiveStatus(m);
      if (statusFilter !== "ALL" && effective !== statusFilter) {
        return false;
      }
      if (q) {
        const matchName = (m.name || "").toLowerCase().includes(q);
        const matchUrl = (m.url || "").toLowerCase().includes(q);
        return matchName || matchUrl;
      }
      return true;
    });
  }, [monitors, searchQuery, statusFilter]);

  return (
    <div>
      <PageHeader
        title="Monitors"
        subtitle="Real-time endpoint availability, latency, and auto-healing status"
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadMonitors}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingMonitor(null);
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              New Monitor
            </button>
          </>
        }
      />

      <div className="stats-grid">
        <StatCard label="Total monitors" value={stats.total} icon={Radio} tone="#3b82f6" />
        <StatCard label="Operational" value={stats.up} icon={CheckCircle2} tone="var(--color-status-up)" />
        <StatCard
          label="Needs attention"
          value={stats.needsAttention}
          icon={AlertTriangle}
          tone="var(--color-status-needs-attention)"
        />
        <StatCard
          label="Down"
          value={stats.down}
          icon={ArrowDownCircle}
          tone="var(--color-status-down)"
        />
        <StatCard
          label="Open incidents"
          value={stats.openIncidents}
          icon={Siren}
          tone="var(--color-status-down)"
        />
      </div>

      <ErrorBanner
        message={error}
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadMonitors}>
            Retry
          </button>
        }
      />

      <Card>
        <CardHeader
          title="Endpoints"
          
          subtitle={`${filteredMonitors.length} of ${monitors.length} shown`}
          action={
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ position: "relative" }}>
                <label
                  htmlFor="monitor-search"
                  style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
                >
                  Search monitors by name or URL
                </label>
                <Search
                  size={14}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-muted)"
                  }}
                />
                <input
                  id="monitor-search"
                  type="search"
                  className="form-input"
                  style={{ paddingLeft: 30, width: 220 }}
                  placeholder="Search name or URL..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="monitor-status-filter"
                  style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
                >
                  Filter by status
                </label>
                <select
                  id="monitor-status-filter"
                  className="form-select"
                  style={{ width: 165 }}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">All statuses</option>
                  <option value="UP">Up</option>
                  <option value="NEEDS_ATTENTION">Needs attention</option>
                  <option value="DOWN">Down</option>
                  <option value="DEGRADED">Degraded</option>
                  <option value="PAUSED">Paused</option>
                  <option value="PENDING">Pending</option>
                </select>
              </div>
            </div>
          }
        />

        {loading ? (
          <LoadingSkeleton rows={5} height={24} />
        ) : monitors.length === 0 ? (
          <EmptyState
            icon={Radio}
            title="No monitors yet"
            description="Create your first monitor to start tracking availability, latency, and incidents."
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setEditingMonitor(null);
                  setModalOpen(true);
                }}
              >
                <Plus size={16} aria-hidden="true" />
                Add your first monitor
              </button>
            }
          />
        ) : filteredMonitors.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="No matching monitors"
            description="Try clearing your search query or changing the status filter."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("ALL");
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <DataTable
            columns={MONITOR_COLUMNS}
            rows={filteredMonitors}
            renderRow={(monitor) => {
              const effectiveStatus = getEffectiveStatus(monitor);
              const strategy = getStrategyBadge(monitor);
              const stale = isMonitorStale(monitor);
              const exactTime = formatDateTime(monitor.lastCheckedAt);

              return (
                <>
                  <td>
                    <Link
                      to={`/monitors/${monitor.id}`}
                      style={{ fontWeight: 600, display: "block" }}
                    >
                      {monitor.name}
                    </Link>
                    <div className="url-cell mono" title={monitor.url}>
                      {monitor.url}
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={effectiveStatus} />
                  </td>
                  <td>
                    <UptimeCell value={uptimeById[monitor.id] ?? monitor.uptime24h} />
                  </td>
                  <td className="mono cell-nowrap">
                    {monitor.lastResponseTime !== null ? `${monitor.lastResponseTime} ms` : "—"}
                  </td>
                  <td className="mono">{monitor.interval}s</td>
                  <td>
                    <span className={strategy.className}>{strategy.label}</span>
                  </td>
                  <td>
                    {monitor.openIncidentCount > 0 ? (
                      <span className="badge badge-open">{monitor.openIncidentCount} Open</span>
                    ) : (
                      <span className="badge badge-muted">0</span>
                    )}
                  </td>
                  <td style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span title={exactTime}>{formatRelativeTime(monitor.lastCheckedAt)}</span>
                      {stale && (
                        <span
                          className="badge badge-pending"
                          title={`Not checked for more than 3x its ${monitor.interval}s interval`}
                        >
                          Stale
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Check ${monitor.name} now`}
                        title="Check now"
                        disabled={checkingId === monitor.id}
                        onClick={() => handleCheckNow(monitor)}
                      >
                        <Play size={13} aria-hidden="true" />
                      </button>
                      <Link
                        to={`/monitors/${monitor.id}`}
                        className="btn btn-secondary btn-sm"
                        aria-label={`Open ${monitor.name}`}
                        title="Open"
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        aria-label={`Edit ${monitor.name}`}
                        title="Edit"
                        onClick={() => {
                          setEditingMonitor(monitor);
                          setModalOpen(true);
                        }}
                      >
                        <Edit2 size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        aria-label={`Delete ${monitor.name}`}
                        title="Delete"
                        onClick={() => setConfirmDelete(monitor)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </>
              );
            }}
          />
        )}
      </Card>

      <MonitorModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSubmit={handleCreateOrUpdate}
        initialMonitor={editingMonitor}
      />

      <ConfirmDialog
        isOpen={Boolean(confirmDelete)}
        title="Delete Monitor"
        message={`Delete monitor "${confirmDelete?.name}" and its incident history? This action cannot be undone.`}
        confirmLabel="Delete Monitor"
        onConfirm={() => handleDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
