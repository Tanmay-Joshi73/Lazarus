import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, History } from "lucide-react";
import { Card, CardHeader, EmptyState, PageHeader } from "../components/ui";
import { formatDateTime, formatRelativeTime } from "../utils/format";

// Flag for mock audit log data until GET /api/activity backend endpoint exists
const USE_MOCK_ACTIVITY_DATA = true;

const MOCK_ACTIVITY_LOG = [
  {
    id: "act-1",
    timestamp: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    actor: "System",
    action: "AUTO_STOPPED",
    monitorName: "Billing Gateway",
    result: "Success",
    summary: "Stopped monitor after 2 consecutive PAYMENT_REQUIRED checks",
    details: {
      failureCategory: "HOSTING",
      failureCode: "PAYMENT_REQUIRED",
      httpStatusCode: 402,
      previousStrategy: "NORMAL",
      newStrategy: "MANUAL"
    }
  },
  {
    id: "act-2",
    timestamp: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
    actor: "User",
    action: "MONITOR_CREATED",
    monitorName: "Production API",
    result: "Success",
    summary: "Created monitor and executed initial probe",
    details: {
      url: "https://api.example.com/health",
      intervalSeconds: 60,
      expectedStatusCodes: [200, 201]
    }
  },
  {
    id: "act-3",
    timestamp: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    actor: "System",
    action: "HEAL_ATTEMPTED",
    monitorName: "Auth Service",
    result: "Failed",
    summary: "Origin restart skipped: no Render service linked",
    details: {
      attempt: 1,
      maxAttempts: 3,
      reason: "Missing Render service ID"
    }
  },
  {
    id: "act-4",
    timestamp: new Date(Date.now() - 35 * 60 * 1000).toISOString(),
    actor: "System",
    action: "INCIDENT_RESOLVED",
    monitorName: "Marketing Site",
    result: "Success",
    summary: "Endpoint recovered after 180s downtime",
    details: {
      durationMs: 180000,
      recoveredHttpStatus: 200
    }
  },
  {
    id: "act-5",
    timestamp: new Date(Date.now() - 52 * 60 * 1000).toISOString(),
    actor: "System",
    action: "PROBE_SKIPPED",
    monitorName: "Legacy Webhook",
    result: "Skipped",
    summary: "Skipped overlapping scheduled probe while prior check was in-flight",
    details: {
      configuredIntervalSeconds: 30,
      inFlightDurationMs: 31200
    }
  },
  {
    id: "act-6",
    timestamp: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
    actor: "User",
    action: "MONITOR_PAUSED",
    monitorName: "Staging Worker",
    result: "Success",
    summary: "Paused recurring checks during maintenance window",
    details: {
      previousIsActive: true,
      newIsActive: false
    }
  },
  {
    id: "act-7",
    timestamp: new Date(Date.now() - 140 * 60 * 1000).toISOString(),
    actor: "System",
    action: "INCIDENT_OPENED",
    monitorName: "Marketing Site",
    result: "Failed",
    summary: "Transitioned from UP to DOWN (HTTP 503)",
    details: {
      failureCategory: "HTTP",
      failureCode: "SERVICE_UNAVAILABLE",
      httpStatusCode: 503
    }
  }
];

const RESULT_BADGE_MAP = {
  Success: "badge badge-up",
  Failed: "badge badge-down",
  Skipped: "badge badge-pending"
};

const PAGE_SIZE = 5;

export const ActivityPage = () => {
  const [monitorFilter, setMonitorFilter] = useState("ALL");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [resultFilter, setResultFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [expandedIds, setExpandedIds] = useState(() => new Set());

  const sourceData = USE_MOCK_ACTIVITY_DATA ? MOCK_ACTIVITY_LOG : [];

  const monitorOptions = useMemo(
    () => Array.from(new Set(sourceData.map((d) => d.monitorName))),
    [sourceData]
  );
  const actionOptions = useMemo(
    () => Array.from(new Set(sourceData.map((d) => d.action))),
    [sourceData]
  );

  const filtered = useMemo(() => {
    return sourceData.filter((item) => {
      if (monitorFilter !== "ALL" && item.monitorName !== monitorFilter) return false;
      if (actionFilter !== "ALL" && item.action !== actionFilter) return false;
      if (resultFilter !== "ALL" && item.result !== resultFilter) return false;
      return true;
    });
  }, [sourceData, monitorFilter, actionFilter, resultFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div>
      <PageHeader
        title="Activity"
        subtitle="Audit log of monitor updates, state transitions, and user actions"
        badge={
          USE_MOCK_ACTIVITY_DATA ? (
            <span className="badge badge-pending" title="Placeholder mock data until backend API is added">
              Mock data
            </span>
          ) : null
        }
      />

      <Card>
        <CardHeader
          title="Audit Log"
          subtitle={`${filtered.length} event(s)`}
          action={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <label htmlFor="act-monitor-filter" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
                Filter by monitor
              </label>
              <select
                id="act-monitor-filter"
                className="form-select"
                style={{ width: 160, paddingTop: 7, paddingBottom: 7 }}
                value={monitorFilter}
                onChange={(e) => {
                  setMonitorFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All monitors</option>
                {monitorOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <label htmlFor="act-action-filter" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
                Filter by action
              </label>
              <select
                id="act-action-filter"
                className="form-select"
                style={{ width: 165, paddingTop: 7, paddingBottom: 7 }}
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All actions</option>
                {actionOptions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>

              <label htmlFor="act-result-filter" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}>
                Filter by result
              </label>
              <select
                id="act-result-filter"
                className="form-select"
                style={{ width: 130, paddingTop: 7, paddingBottom: 7 }}
                value={resultFilter}
                onChange={(e) => {
                  setResultFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All results</option>
                <option value="Success">Success</option>
                <option value="Failed">Failed</option>
                <option value="Skipped">Skipped</option>
              </select>
            </div>
          }
        />

        {paginated.length === 0 ? (
          <EmptyState
            icon={History}
            title="No activity events found"
            description="No audit log entries match the selected filters."
            action={
              (monitorFilter !== "ALL" || actionFilter !== "ALL" || resultFilter !== "ALL") && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setMonitorFilter("ALL");
                    setActionFilter("ALL");
                    setResultFilter("ALL");
                    setPage(1);
                  }}
                >
                  Clear filters
                </button>
              )
            }
          />
        ) : (
          <>
            <div className="table-wrap" role="region" aria-label="Activity log table" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 36 }} aria-label="Expand" />
                    <th>Time</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Target monitor</th>
                    <th>Result</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {paginated.map((row) => {
                    const isExpanded = expandedIds.has(row.id);
                    return (
                      <Fragment key={row.id}>
                        <tr>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              style={{ padding: 4 }}
                              onClick={() => toggleExpand(row.id)}
                              aria-expanded={isExpanded}
                              aria-label={isExpanded ? "Collapse details" : "Expand details"}
                            >
                              {isExpanded ? (
                                <ChevronDown size={14} aria-hidden="true" />
                              ) : (
                                <ChevronRight size={14} aria-hidden="true" />
                              )}
                            </button>
                          </td>
                          <td style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                            <span title={formatDateTime(row.timestamp)}>
                              {formatRelativeTime(row.timestamp)}
                            </span>
                          </td>
                          <td>
                            <span className="badge badge-muted">{row.actor}</span>
                          </td>
                          <td className="mono">{row.action}</td>
                          <td style={{ fontWeight: 600 }}>{row.monitorName}</td>
                          <td>
                            <span className={RESULT_BADGE_MAP[row.result] || "badge badge-muted"}>
                              {row.result}
                            </span>
                          </td>
                          <td style={{ color: "var(--text-secondary)" }}>{row.summary}</td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={7} style={{ background: "var(--bg-input)", padding: "12px 20px" }}>
                              <pre
                                className="mono"
                                style={{
                                  margin: 0,
                                  fontSize: "0.88rem",
                                  color: "var(--text-secondary)",
                                  whiteSpace: "pre-wrap"
                                }}
                              >
                                {JSON.stringify(row.details, null, 2)}
                              </pre>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="pagination">
                <span>
                  Page {safePage} of {totalPages}
                </span>
                <div className="pagination-controls">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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
