import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Edit2, Trash2 } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { MonitorModal } from "../components/MonitorModal";
import { formatDateTime, formatDuration } from "../utils/format";

export const MonitorDetailPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [monitor, setMonitor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editOpen, setEditOpen] = useState(false);

  const loadDetails = useCallback(
    async (page = 1) => {
      setLoading(true);
      setError("");
      try {
        const res = await apiRequest(`/monitors/${id}?page=${page}&limit=10`);
        setMonitor(res.data);
      } catch (err) {
        setError(err.message || "Failed to load monitor details");
      } finally {
        setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    loadDetails(1);
  }, [loadDetails]);

  const handleUpdate = async (payload) => {
    await apiRequest(`/monitors/${id}`, {
      method: "PATCH",
      body: payload
    });
    await loadDetails(monitor?.incidents?.pagination?.page || 1);
  };

  const handleDelete = async () => {
    if (!window.confirm(`Delete monitor "${monitor?.name}" and all its incidents?`)) {
      return;
    }
    try {
      await apiRequest(`/monitors/${id}`, { method: "DELETE" });
      navigate("/", { replace: true });
    } catch (err) {
      setError(err.message || "Failed to delete monitor");
    }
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

  const incidents = monitor?.incidents || { total: 0, open: 0, resolved: 0, history: [] };
  const pagination = incidents.pagination || { page: 1, totalPages: 1 };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} />
          Back to Monitors
        </Link>
      </div>

      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <h1 className="page-title">{monitor.name}</h1>
            <StatusBadge status={monitor.currentStatus} />
          </div>
          <p className="page-subtitle mono" style={{ marginTop: 4 }}>
            {monitor.method || "GET"} {monitor.url}
          </p>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setEditOpen(true)}
          >
            <Edit2 size={15} />
            Edit
          </button>
          <button type="button" className="btn btn-danger" onClick={handleDelete}>
            <Trash2 size={15} />
            Delete
          </button>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Last Response Time</div>
          <div className="stat-value">
            {monitor.lastResponseTime !== null ? `${monitor.lastResponseTime} ms` : "—"}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Check Interval</div>
          <div className="stat-value">{monitor.interval}s</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Open Incidents</div>
          <div
            className="stat-value"
            style={{ color: incidents.open > 0 ? "var(--down)" : "var(--text-primary)" }}
          >
            {incidents.open}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Total Incidents</div>
          <div className="stat-value">{incidents.total}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Incident History</h2>
          <span style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
            Last checked: {formatDateTime(monitor.lastCheckedAt)}
          </span>
        </div>

        {incidents.history.length === 0 ? (
          <div className="empty-state">
            <h3>No incidents recorded</h3>
            <p>This monitor has not experienced any downtime incidents.</p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Cause</th>
                    <th>Started</th>
                    <th>Resolved</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {incidents.history.map((inc) => (
                    <tr key={inc.id}>
                      <td>
                        <StatusBadge status={inc.status} />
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
                    onClick={() => loadDetails(pagination.page - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => loadDetails(pagination.page + 1)}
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
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        onSubmit={handleUpdate}
        initialMonitor={monitor}
      />
    </div>
  );
};

