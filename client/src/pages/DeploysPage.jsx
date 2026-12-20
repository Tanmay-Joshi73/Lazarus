import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ExternalLink, KeyRound, Pause, Play, RefreshCw, Rocket } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import {
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader,
  useToast
} from "../components/ui";
import { formatDateTime, formatRelativeTime } from "../utils/format";

const SERVICE_COLUMNS = [
  { key: "name", label: "Service" },
  { key: "status", label: "Status" },
  { key: "type", label: "Type" },
  { key: "url", label: "URL" },
  { key: "updated", label: "Last Updated" },
  { key: "actions", label: "Actions", align: "right" }
];

export const DeploysPage = () => {
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [missingKey, setMissingKey] = useState(false);
  const [togglingId, setTogglingId] = useState(null);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError("");
    setMissingKey(false);
    try {
      const res = await apiRequest("/deploys/services");
      setServices(res.data || []);
    } catch (err) {
      if (err.code === "RENDER_KEY_MISSING") {
        setMissingKey(true);
      } else {
        setError(err.message || "Failed to load Render services");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadServices();
  }, [loadServices]);

  const handleToggleSuspend = async (svc) => {
    const isSuspended = svc.suspended === "suspended";
    const action = isSuspended ? "resume" : "suspend";
    setTogglingId(svc.id);
    try {
      await apiRequest(`/deploys/services/${encodeURIComponent(svc.id)}/${action}`, {
        method: "POST"
      });
      addToast(
        isSuspended ? `Resumed "${svc.name}"` : `Suspended "${svc.name}"`,
        { type: "success" }
      );
      await loadServices();
    } catch (err) {
      addToast(err.message || `Failed to ${action} service`, { type: "error" });
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Deploys"
        subtitle="Select a Render service to inspect its commits, retrieve deploy details, and trigger deployments"
        actions={
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadServices}
            disabled={loading}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
        }
      />

      <ErrorBanner
        message={error}
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadServices}>
            Retry
          </button>
        }
      />

      {loading ? (
        <Card>
          <LoadingSkeleton rows={5} height={24} />
        </Card>
      ) : missingKey ? (
        <Card>
          <EmptyState
            icon={KeyRound}
            title="No Render API key configured"
            description="Add and verify your Render API key in Integrations to view and trigger deployments."
            action={
              <Link to="/integrations" className="btn btn-primary">
                <KeyRound size={15} aria-hidden="true" />
                Go to Integrations
              </Link>
            }
          />
        </Card>
      ) : services.length === 0 ? (
        <Card>
          <EmptyState
            icon={Rocket}
            title="No Render services found"
            description="Your connected Render account does not have any services yet."
          />
        </Card>
      ) : (
        <Card>
          <CardHeader
            title="Render Services"
            subtitle={`${services.length} service(s) connected`}
          />
          <DataTable
            columns={SERVICE_COLUMNS}
            rows={services}
            renderRow={(svc) => (
              <>
                <td>
                  <Link
                    to={`/deploys/${encodeURIComponent(svc.id)}`}
                    style={{ fontWeight: 600, display: "block" }}
                  >
                    {svc.name}
                  </Link>
                  <div className="mono" style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                    {svc.id}
                  </div>
                </td>
                <td>
                  <StatusBadge status={svc.suspended === "suspended" ? "SUSPENDED" : "LIVE"} />
                </td>
                <td>
                  <span className="badge badge-muted">{svc.type || "service"}</span>
                </td>
                <td>
                  {svc.url ? (
                    <a
                      href={svc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mono"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        color: "#818cf8",
                        fontSize: "0.82rem"
                      }}
                    >
                      {svc.url}
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                  {svc.updatedAt ? (
                    <span title={formatDateTime(svc.updatedAt)}>
                      {formatRelativeTime(svc.updatedAt)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={togglingId === svc.id}
                      onClick={() => handleToggleSuspend(svc)}
                      title={
                        svc.suspended === "suspended"
                          ? "Resume suspended service before deploying"
                          : "Suspend this service"
                      }
                    >
                      {svc.suspended === "suspended" ? (
                        <>
                          <Play size={13} aria-hidden="true" />
                          <span>{togglingId === svc.id ? "Resuming..." : "Resume"}</span>
                        </>
                      ) : (
                        <>
                          <Pause size={13} aria-hidden="true" />
                          <span>{togglingId === svc.id ? "Suspending..." : "Suspend"}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => navigate(`/deploys/${encodeURIComponent(svc.id)}`)}
                    >
                      <span>View Deploys</span>
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </>
            )}
          />
        </Card>
      )}
    </div>
  );
};
