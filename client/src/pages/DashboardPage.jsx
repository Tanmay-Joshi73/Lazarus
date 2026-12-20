import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, RefreshCw, Trash2, Edit2, ExternalLink } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { MonitorModal } from "../components/MonitorModal";
import { formatDateTime } from "../utils/format";

export const DashboardPage = () => {
  const [monitors, setMonitors] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState(null);

  const loadMonitors = useCallback(async (page = 1) => {
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest(`/monitors?page=${page}&limit=10`);
      setMonitors(res.data || []);
      setPagination(res.pagination || { page: 1, limit: 10, total: 0, totalPages: 1 });
    } catch (err) {
      setError(err.message || "Failed to load monitors");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMonitors(1);
  }, [loadMonitors]);

  const handleCreateOrUpdate = async (payload) => {
    if (editingMonitor) {
      await apiRequest(`/monitors/${editingMonitor.id}`, {
        method: "PATCH",
        body: payload
      });
    } else {
      await apiRequest("/monitors", {
        method: "POST",
        body: payload
      });
    }
    await loadMonitors(pagination.page);
  };

  const handleDelete = async (monitor) => {
    if (!window.confirm(`Delete monitor "${monitor.name}" and its incident history?`)) {
      return;
    }
    try {
      await apiRequest(`/monitors/${monitor.id}`, { method: "DELETE" });
      await loadMonitors(pagination.page);
    } catch (err) {
      setError(err.message || "Failed to delete monitor");
    }
  };

  const upCount = monitors.filter((m) => m.currentStatus === "UP").length;
  const downCount = monitors.filter((m) => m.currentStatus === "DOWN").length;
  const openIncidents = monitors.reduce((sum, m) => sum + (m.openIncidentCount || 0), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Monitors</h1>
          <p className="page-subtitle">Real-time endpoint availability and response metrics</p>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => loadMonitors(pagination.page)}
            disabled={loading}
          >
            <RefreshCw size={15} />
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
            <Plus size={16} />
            New Monitor
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Monitors</div>
          <div className="stat-value">{pagination.total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Up (Page)</div>
          <div className="stat-value" style={{ color: "var(--up)" }}>
            {upCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Down (Page)</div>
          <div className="stat-value" style={{ color: "var(--down)" }}>
            {downCount}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Open Incidents (Page)</div>
          <div className="stat-value" style={{ color: openIncidents > 0 ? "var(--down)" : "var(--text-primary)" }}>
            {openIncidents}
          </div>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Configured Endpoints</h2>
          <span style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
            {pagination.total} total
          </span>
        </div>

        {loading ? (
          <div className="empty-state">Loading monitors...</div>
        ) : monitors.length === 0 ? (
          <div className="empty-state">
            <h3>No monitors yet</h3>
            <p style={{ marginBottom: 16 }}>
              Create your first monitor to run an immediate availability probe.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingMonitor(null);
                setModalOpen(true);
              }}
            >
              <Plus size={16} />
              Add Monitor
            </button>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Monitor</th>
                    <th>Status</th>
                    <th>Interval</th>
                    <th>Latency</th>
                    <th>Open Incidents</th>
                    <th>Last Checked</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {monitors.map((monitor) => (
                    <tr key={monitor.id}>
                      <td>
                        <Link
                          to={`/monitors/${monitor.id}`}
                          style={{ fontWeight: 600, display: "block" }}
                        >
                          {monitor.name}
                        </Link>
                        <div className="url-cell mono">{monitor.url}</div>
                      </td>
                      <td>
                        <StatusBadge status={monitor.currentStatus} />
                      </td>
                      <td>{monitor.interval}s</td>
                      <td className="mono">
                        {monitor.lastResponseTime !== null
                          ? `${monitor.lastResponseTime} ms`
                          : "—"}
                      </td>
                      <td>
                        {monitor.openIncidentCount > 0 ? (
                          <span className="badge badge-open">{monitor.openIncidentCount} Open</span>
                        ) : (
                          <span className="badge badge-muted">0</span>
                        )}
                      </td>
                      <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                        {formatDateTime(monitor.lastCheckedAt)}
                      </td>
                      <td>
                        <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                          <Link
                            to={`/monitors/${monitor.id}`}
                            className="btn btn-secondary btn-sm"
                            title="View Details"
                          >
                            <ExternalLink size={14} />
                          </Link>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Edit Monitor"
                            onClick={() => {
                              setEditingMonitor(monitor);
                              setModalOpen(true);
                            }}
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            title="Delete Monitor"
                            onClick={() => handleDelete(monitor)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pagination.totalPages > 1 && (
              <div className="pagination">
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="pagination-controls">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={pagination.page <= 1}
                    onClick={() => loadMonitors(pagination.page - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => loadMonitors(pagination.page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <MonitorModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSubmit={handleCreateOrUpdate}
        initialMonitor={editingMonitor}
      />
    </div>
  );
};

