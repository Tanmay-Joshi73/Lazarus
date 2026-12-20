import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import {
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader
} from "../components/ui";
import { formatDateTime, formatDuration } from "../utils/format";

const INCIDENT_COLUMNS = [
  { key: "status", label: "Status" },
  { key: "monitor", label: "Monitor" },
  { key: "cause", label: "Cause" },
  { key: "started", label: "Started" },
  { key: "resolved", label: "Resolved" },
  { key: "duration", label: "Duration" }
];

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
      <PageHeader
        title="Incidents"
        subtitle="Downtime events across all of your monitors"
        actions={
          <>
            <label
              htmlFor="incident-status-filter"
              style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
            >
              Filter incidents by status
            </label>
            <select
              id="incident-status-filter"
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
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
          </>
        }
      />

      <ErrorBanner message={error} />

      <Card>
        <CardHeader title="Incident Log" subtitle={`${pagination.total} total`} />

        {loading ? (
          <LoadingSkeleton rows={5} height={24} />
        ) : incidents.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No incidents found"
            description="All monitored endpoints are operating without recorded incidents."
          />
        ) : (
          <>
            <DataTable
              columns={INCIDENT_COLUMNS}
              rows={incidents}
              renderRow={(inc) => (
                <>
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
                </>
              )}
            />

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
      </Card>
    </div>
  );
};
