import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { formatDateTime, formatDuration } from "../utils/format";

export const IncidentsPage = () => {
  const [incidents, setIncidents] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadIncidents = useCallback(
    async (page = 1, filter = statusFilter) => {
      setLoading(true);
      setError("");
      try {
        const query = new URLSearchParams({ page: String(page), limit: "15" });
        if (filter !== "ALL") {
          query.set("status", filter);
        }
        const res = await apiRequest(`/incidents?${query.toString()}`);
        setIncidents(res.data || []);
        setPagination(res.pagination || { page: 1, limit: 15, total: 0, totalPages: 1 });
      } catch (err) {
        setError(err.message || "Failed to load incidents");
      } finally {
        setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    loadIncidents(1, statusFilter);
  }, [loadIncidents, statusFilter]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Incidents</h1>
          <p className="page-subtitle">Downtime events across all of your monitors</p>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <select
            className="form-select"
            style={{ width: 150 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter incidents by status"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open Only</option>
            <option value="RESOLVED">Resolved Only</option>
          </select>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => loadIncidents(pagination.page, statusFilter)}
            disabled={loading}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Incident Log</h2>
          <span style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
            {pagination.total} total
          </span>
        </div>

        {loading ? (
          <div className="empty-state">Loading incidents...</div>
        ) : incidents.length === 0 ? (
          <div className="empty-state">
            <h3>No incidents found</h3>
            <p>All monitored endpoints are operating without recorded incidents.</p>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Monitor</th>
                    <th>Cause</th>
                    <th>Started</th>
                    <th>Resolved</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {incidents.map((inc) => (
                    <tr key={inc.id}>
                      <td>
                        <StatusBadge status={inc.status} />
                      </td>
                      <td>
                        <Link
                          to={`/monitors/${inc.monitorId}`}
                          style={{ fontWeight: 600, display: "block" }}
                        >
                          {inc.monitorName}
                        </Link>
                        <div className="url-cell mono">{inc.monitorUrl}</div>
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
                    onClick={() => loadIncidents(pagination.page - 1, statusFilter)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => loadIncidents(pagination.page + 1, statusFilter)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

