import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Eye, Pause, Play, RefreshCw, Rocket, XCircle } from "lucide-react";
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

const IN_PROGRESS_STATUSES = new Set([
  "created",
  "queued",
  "build_in_progress",
  "update_in_progress",
  "pre_deploy_in_progress"
]);

const DEPLOY_COLUMNS = [
  { key: "id", label: "Deploy" },
  { key: "status", label: "Status" },
  { key: "trigger", label: "Trigger" },
  { key: "commit", label: "Commit / Image" },
  { key: "started", label: "Started" },
  { key: "finished", label: "Finished" },
  { key: "actions", label: "Actions", align: "right" }
];

const DEPLOY_STATUS_OPTIONS = [
  "ALL",
  "live",
  "build_in_progress",
  "update_in_progress",
  "queued",
  "build_failed",
  "update_failed",
  "canceled"
];

export const ServiceDeploysPage = () => {
  const { serviceId, deployId: routeDeployId } = useParams();
  const { addToast } = useToast();

  const [deploys, setDeploys] = useState([]);
  const [serviceInfo, setServiceInfo] = useState(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedDeploy, setSelectedDeploy] = useState(null);
  const [loadingSelected, setLoadingSelected] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [togglingService, setTogglingService] = useState(false);
  const [cancelingId, setCancelingId] = useState(null);

  const handleCancelDeploy = async (targetDeployId) => {
    setCancelingId(targetDeployId);
    try {
      const res = await apiRequest(
        `/deploys/services/${encodeURIComponent(serviceId)}/${encodeURIComponent(targetDeployId)}/cancel`,
        { method: "POST" }
      );
      addToast("Deploy canceled on Render", { type: "info" });
      if (res.data && selectedDeploy?.id === targetDeployId) {
        setSelectedDeploy(res.data);
      }
      await loadDeploys();
    } catch (err) {
      addToast(err.message || "Failed to cancel deploy", { type: "error" });
    } finally {
      setCancelingId(null);
    }
  };

  const loadDeploys = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ limit: "30" });
      if (statusFilter !== "ALL") {
        params.set("status", statusFilter);
      }
      const [deploysRes, infoRes] = await Promise.all([
        apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}?${params.toString()}`),
        apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}/info`).catch(() => ({
          data: null
        }))
      ]);
      setDeploys(deploysRes.data || []);
      if (infoRes.data) {
        setServiceInfo(infoRes.data);
      }
    } catch (err) {
      setError(err.message || "Failed to load deploys");
    } finally {
      setLoading(false);
    }
  }, [serviceId, statusFilter]);

  const retrieveDeploy = useCallback(
    async (targetDeployId) => {
      if (!targetDeployId) return;
      setLoadingSelected(true);
      try {
        const res = await apiRequest(
          `/deploys/services/${encodeURIComponent(serviceId)}/${encodeURIComponent(targetDeployId)}`
        );
        if (res.data) {
          setSelectedDeploy(res.data);
        }
      } catch (err) {
        addToast(err.message || "Failed to retrieve deploy details", { type: "error" });
      } finally {
        setLoadingSelected(false);
      }
    },
    [serviceId, addToast]
  );

  useEffect(() => {
    setLoading(true);
    loadDeploys();
  }, [loadDeploys]);

  useEffect(() => {
    if (routeDeployId) {
      retrieveDeploy(routeDeployId);
    }
  }, [routeDeployId, retrieveDeploy]);

  const isSuspended = serviceInfo?.suspended === "suspended";
  const activeDeploy = deploys.find((d) =>
    IN_PROGRESS_STATUSES.has(String(d.status || "").toLowerCase())
  );
  const isSelectedInProgress = IN_PROGRESS_STATUSES.has(
    String(selectedDeploy?.status || "").toLowerCase()
  );
  const isAnyInProgress = Boolean(activeDeploy) || isSelectedInProgress;
  const deployBlocked = isAnyInProgress || isSuspended;

  const handleToggleSuspend = async () => {
    if (!serviceInfo) return;
    const action = isSuspended ? "resume" : "suspend";
    setTogglingService(true);
    try {
      await apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}/${action}`, {
        method: "POST"
      });
      addToast(isSuspended ? "Service resumed on Render" : "Service suspended on Render", {
        type: "success"
      });
      await loadDeploys();
    } catch (err) {
      addToast(err.message || `Failed to ${action} service`, { type: "error" });
    } finally {
      setTogglingService(false);
    }
  };

  // Auto-poll every 5 seconds while a deploy is in progress
  useEffect(() => {
    if (!isAnyInProgress) return;
    const timer = setInterval(() => {
      loadDeploys();
      if (selectedDeploy?.id) {
        retrieveDeploy(selectedDeploy.id);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [isAnyInProgress, loadDeploys, retrieveDeploy, selectedDeploy?.id]);

  const handleTriggerSpecificDeploy = async () => {
    if (!selectedDeploy || deployBlocked) return;

    setTriggering(true);
    try {
      const body = {};
      if (selectedDeploy.commit?.id) {
        body.commitId = selectedDeploy.commit.id;
      } else if (selectedDeploy.buildId) {
        body.buildId = selectedDeploy.buildId;
      } else if (selectedDeploy.image?.ref) {
        body.imageUrl = selectedDeploy.image.ref;
      } else {
        body.deployMode = "build_and_deploy";
      }

      const res = await apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}`, {
        method: "POST",
        body
      });

      addToast("Deployment triggered on Render", { type: "success" });
      if (res.data) {
        setSelectedDeploy(res.data);
      }
      await loadDeploys();
    } catch (err) {
      addToast(err.message || "Failed to trigger deployment", { type: "error" });
    } finally {
      setTriggering(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/deploys" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Render Services
        </Link>
      </div>

      <PageHeader
        title={serviceInfo?.name ? `${serviceInfo.name} — Deploys` : "Service Deploys & Commits"}
        subtitle={<span className="mono">{serviceId}</span>}
        badge={
          serviceInfo ? (
            <StatusBadge status={serviceInfo.suspended === "suspended" ? "SUSPENDED" : "LIVE"} />
          ) : null
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                loadDeploys();
                if (selectedDeploy?.id) retrieveDeploy(selectedDeploy.id);
              }}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={togglingService || !serviceInfo}
              onClick={handleToggleSuspend}
            >
              {isSuspended ? (
                <>
                  <Play size={15} aria-hidden="true" />
                  <span>{togglingService ? "Resuming..." : "Resume Service"}</span>
                </>
              ) : (
                <>
                  <Pause size={15} aria-hidden="true" />
                  <span>{togglingService ? "Suspending..." : "Suspend Service"}</span>
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={deployBlocked || triggering}
              title={
                isSuspended
                  ? "Resume this suspended service before triggering a deployment"
                  : isAnyInProgress
                    ? "Wait until the current deploy finishes"
                    : "Trigger latest deploy"
              }
              onClick={async () => {
                setTriggering(true);
                try {
                  const res = await apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}`, {
                    method: "POST",
                    body: { deployMode: "build_and_deploy" }
                  });
                  addToast("Deployment triggered on Render", { type: "success" });
                  if (res.data) setSelectedDeploy(res.data);
                  await loadDeploys();
                } catch (err) {
                  addToast(err.message || "Failed to trigger deployment", { type: "error" });
                } finally {
                  setTriggering(false);
                }
              }}
            >
              <Rocket size={15} aria-hidden="true" />
              {triggering
                ? "Triggering..."
                : isAnyInProgress
                  ? "Deploy in progress..."
                  : "Trigger Latest Deploy"}
            </button>
          </>
        }
      />

      {isSuspended && (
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
            <strong>Service is suspended:</strong> Resume this service before triggering a deployment.
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={togglingService}
            onClick={handleToggleSuspend}
          >
            <Play size={13} aria-hidden="true" />
            {togglingService ? "Resuming..." : "Resume Service"}
          </button>
        </div>
      )}

      {isAnyInProgress && (
        <div
          className="alert-error"
          role="status"
          style={{
            borderColor: "rgba(59, 130, 246, 0.35)",
            background: "rgba(59, 130, 246, 0.12)",
            color: "var(--color-status-cold-start)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap"
          }}
        >
          <span>
            <strong>Deployment in progress:</strong>{" "}
            {activeDeploy ? `Deploy ${activeDeploy.id} is currently ${activeDeploy.status}. ` : ""}
            You cannot trigger a new deployment until the current deploy finishes (auto-refreshing every 5s).
          </span>
          {activeDeploy && serviceInfo?.type !== "cron_job" && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={cancelingId === activeDeploy.id}
              onClick={() => handleCancelDeploy(activeDeploy.id)}
            >
              <XCircle size={13} aria-hidden="true" />
              {cancelingId === activeDeploy.id ? "Canceling..." : "Cancel Deploy"}
            </button>
          )}
        </div>
      )}

      <ErrorBanner message={error} />

      {/* Selected / Retrieved Deploy Panel on the same page */}
      {selectedDeploy && (
        <Card style={{ marginBottom: 24 }}>
          <CardHeader
            title={`Selected Deploy — ${selectedDeploy.id}`}
            subtitle={selectedDeploy.commit?.message || selectedDeploy.image?.ref || "Manual / API deploy"}
            action={
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <StatusBadge status={selectedDeploy.status} />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={deployBlocked || triggering || loadingSelected}
                  title={
                    isSuspended
                      ? "Resume this suspended service before triggering a deployment"
                      : isAnyInProgress
                        ? "Wait until the current deploy finishes before triggering another"
                        : "Trigger this specific commit/deploy"
                  }
                  onClick={handleTriggerSpecificDeploy}
                >
                  <Rocket size={15} aria-hidden="true" />
                  {triggering
                    ? "Triggering..."
                    : isAnyInProgress
                      ? "Deploy in progress..."
                      : "Trigger This Deployment"}
                </button>
              </div>
            }
          />
          {loadingSelected ? (
            <LoadingSkeleton rows={3} height={20} />
          ) : (
            <div
              style={{
                padding: "4px var(--gutter) 22px",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: 14,
                fontSize: "0.94rem"
              }}
            >
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>Trigger</div>
                <span>{(selectedDeploy.trigger || "api").replace(/_/g, " ")}</span>
              </div>
              {selectedDeploy.commit?.id && (
                <div>
                  <div className="stat-label" style={{ marginBottom: 4 }}>Commit SHA</div>
                  <span className="mono">{selectedDeploy.commit.id}</span>
                </div>
              )}
              {selectedDeploy.buildId && (
                <div>
                  <div className="stat-label" style={{ marginBottom: 4 }}>Build ID</div>
                  <span className="mono">{selectedDeploy.buildId}</span>
                </div>
              )}
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>Started</div>
                <span>{formatDateTime(selectedDeploy.startedAt || selectedDeploy.createdAt)}</span>
              </div>
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>Finished</div>
                <span>
                  {selectedDeploy.finishedAt ? formatDateTime(selectedDeploy.finishedAt) : "In progress"}
                </span>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* All Commits & Deploys Table */}
      <Card>
        <CardHeader
          title="All Commits & Deploys"
          subtitle="Click any deploy row to retrieve its details and trigger it"
          action={
            <div>
              <label
                htmlFor="service-deploy-status-filter"
                style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }}
              >
                Filter by deploy status
              </label>
              <select
                id="service-deploy-status-filter"
                className="form-select"
                style={{ width: 170, paddingTop: 7, paddingBottom: 7 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                {DEPLOY_STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === "ALL" ? "All statuses" : opt.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>
          }
        />

        {loading ? (
          <LoadingSkeleton rows={5} height={24} />
        ) : deploys.length === 0 ? (
          <EmptyState
            icon={Rocket}
            title="No deploys found"
            description="No deployments matched the selected status filter for this service."
          />
        ) : (
          <DataTable
            columns={DEPLOY_COLUMNS}
            rows={deploys}
            renderRow={(deploy) => {
              const commitMsg = deploy.commit?.message || deploy.image?.ref || "Manual / API deploy";
              const commitSha = deploy.commit?.id
                ? deploy.commit.id.slice(0, 7)
                : deploy.image?.sha?.slice(0, 7) || null;
              const isSelected = selectedDeploy?.id === deploy.id;

              return (
                <>
                  <td className="mono" style={{ fontSize: "0.88rem", fontWeight: isSelected ? 700 : 400 }}>
                    <button
                      type="button"
                      onClick={() => retrieveDeploy(deploy.id)}
                      style={{
                        background: "none",
                        border: "none",
                        color: isSelected ? "#a5b4fc" : "var(--text-primary)",
                        textDecoration: "underline",
                        textUnderlineOffset: 3,
                        fontFamily: "inherit",
                        fontSize: "inherit"
                      }}
                    >
                      {deploy.id}
                    </button>
                  </td>
                  <td>
                    <StatusBadge status={deploy.status} />
                  </td>
                  <td>
                    <span className="badge badge-muted">
                      {(deploy.trigger || "api").replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>
                    <div
                      style={{
                        maxWidth: 480,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        fontWeight: 500
                      }}
                      title={commitMsg}
                    >
                      {commitMsg}
                    </div>
                    {commitSha && (
                      <div className="mono" style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                        {commitSha}
                      </div>
                    )}
                  </td>
                  <td style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                    <span title={formatDateTime(deploy.startedAt || deploy.createdAt)}>
                      {formatRelativeTime(deploy.startedAt || deploy.createdAt)}
                    </span>
                  </td>
                  <td style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                    {deploy.finishedAt ? (
                      <span title={formatDateTime(deploy.finishedAt)}>
                        {formatRelativeTime(deploy.finishedAt)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                      {IN_PROGRESS_STATUSES.has(deploy.status) && serviceInfo?.type !== "cron_job" && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={cancelingId === deploy.id}
                          onClick={() => handleCancelDeploy(deploy.id)}
                        >
                          <XCircle size={14} aria-hidden="true" />
                          <span>{cancelingId === deploy.id ? "Canceling..." : "Cancel"}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${isSelected ? "btn-primary" : "btn-secondary"}`}
                        onClick={() => retrieveDeploy(deploy.id)}
                      >
                        <Eye size={14} aria-hidden="true" />
                        <span>{isSelected ? "Selected" : "Select"}</span>
                      </button>
                    </div>
                  </td>
                </>
              );
            }}
          />
        )}
      </Card>
    </div>
  );
};

