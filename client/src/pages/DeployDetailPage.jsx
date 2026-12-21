import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Eye, RefreshCw, Rocket, XCircle } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import {
  Card,
  CardHeader,
  DataTable,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader,
  StatCard,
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

export const DeployDetailPage = () => {
  const { serviceId, deployId } = useParams();
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [deploy, setDeploy] = useState(null);
  const [deploys, setDeploys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [triggering, setTriggering] = useState(false);
  const [cancelingId, setCancelingId] = useState(null);

  const handleCancelDeploy = async (targetDeployId) => {
    setCancelingId(targetDeployId);
    try {
      const res = await apiRequest(
        `/deploys/services/${encodeURIComponent(serviceId)}/${encodeURIComponent(targetDeployId)}/cancel`,
        { method: "POST" }
      );
      addToast("Deploy canceled on Render", { type: "info" });
      if (res.data && targetDeployId === deployId) {
        setDeploy(res.data);
      }
      await loadData();
    } catch (err) {
      addToast(err.message || "Failed to cancel deploy", { type: "error" });
    } finally {
      setCancelingId(null);
    }
  };

  const loadData = useCallback(async () => {
    setError("");
    try {
      const [detailRes, listRes] = await Promise.all([
        apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}/${encodeURIComponent(deployId)}`),
        apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}?limit=25`)
      ]);
      setDeploy(detailRes.data);
      setDeploys(listRes.data || []);
    } catch (err) {
      setError(err.message || "Failed to load deploy details");
    } finally {
      setLoading(false);
    }
  }, [serviceId, deployId]);

  useEffect(() => {
    setLoading(true);
    loadData();
  }, [loadData]);

  const activeDeploy = deploys.find((d) =>
    IN_PROGRESS_STATUSES.has(String(d.status || "").toLowerCase())
  );
  const isCurrentInProgress = IN_PROGRESS_STATUSES.has(
    String(deploy?.status || "").toLowerCase()
  );
  const isAnyInProgress = Boolean(activeDeploy) || isCurrentInProgress;

  // Poll every 5 seconds while a deploy is in progress so the lock releases automatically
  useEffect(() => {
    if (!isAnyInProgress) return;
    const timer = setInterval(() => {
      loadData();
    }, 5000);
    return () => clearInterval(timer);
  }, [isAnyInProgress, loadData]);

  const handleTriggerThisDeploy = async () => {
    if (!deploy || isAnyInProgress) return;

    setTriggering(true);
    try {
      const body = {};
      if (deploy.commit?.id) {
        body.commitId = deploy.commit.id;
      } else if (deploy.buildId) {
        body.buildId = deploy.buildId;
      } else if (deploy.image?.ref) {
        body.imageUrl = deploy.image.ref;
      } else {
        body.deployMode = "build_and_deploy";
      }

      const res = await apiRequest(`/deploys/services/${encodeURIComponent(serviceId)}`, {
        method: "POST",
        body
      });

      const created = res.data;
      addToast("Deploy triggered on Render", { type: "success" });

      if (created?.id) {
        navigate(`/deploys/${encodeURIComponent(serviceId)}/${encodeURIComponent(created.id)}`);
      } else {
        await loadData();
      }
    } catch (err) {
      addToast(err.message || "Failed to trigger deploy", { type: "error" });
    } finally {
      setTriggering(false);
    }
  };

  if (loading) {
    return (
      <Card>
        <LoadingSkeleton rows={6} height={24} />
      </Card>
    );
  }

  if (error && !deploy) {
    return (
      <div>
        <Link to="/deploys" className="btn btn-secondary btn-sm" style={{ marginBottom: 16 }}>
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Deploys
        </Link>
        <ErrorBanner message={error} />
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Link to="/deploys" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Deploys
        </Link>
      </div>

      <PageHeader
        title={`Deploy ${deploy.id}`}
        subtitle={`Service: ${serviceId} · Trigger: ${(deploy.trigger || "api").replace(/_/g, " ")}`}
        badge={<StatusBadge status={deploy.status} />}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadData}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            {IN_PROGRESS_STATUSES.has(deploy.status) && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={cancelingId === deploy.id}
                onClick={() => handleCancelDeploy(deploy.id)}
              >
                <XCircle size={15} aria-hidden="true" />
                {cancelingId === deploy.id ? "Canceling..." : "Cancel Deploy"}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={isAnyInProgress || triggering}
              title={
                isAnyInProgress
                  ? "A deploy is currently in progress. Wait until it finishes before triggering another."
                  : "Trigger a new deploy for this commit/build"
              }
              onClick={handleTriggerThisDeploy}
            >
              <Rocket size={15} aria-hidden="true" />
              {triggering
                ? "Triggering..."
                : isAnyInProgress
                  ? "Deploy in progress..."
                  : "Trigger This Deploy"}
            </button>
          </>
        }
      />

      {isAnyInProgress && (
        <div
          className="alert-error"
          role="status"
          style={{
            borderColor: "rgba(59, 130, 246, 0.35)",
            background: "rgba(59, 130, 246, 0.12)",
            color: "var(--color-status-cold-start)"
          }}
        >
          <strong>Deployment in progress:</strong>{" "}
          {activeDeploy ? `Deploy ${activeDeploy.id} is currently ${activeDeploy.status}. ` : ""}
          Triggering a new deploy is locked until the current deployment finishes (auto-refreshing every 5s).
        </div>
      )}

      <ErrorBanner message={error} />

      <div className="stats-grid">
        <StatCard label="Status" value={(deploy.status || "unknown").replace(/_/g, " ")} />
        <StatCard label="Trigger" value={(deploy.trigger || "api").replace(/_/g, " ")} />
        <StatCard
          label="Started"
          value={formatRelativeTime(deploy.startedAt || deploy.createdAt)}
        />
        <StatCard
          label="Finished"
          value={deploy.finishedAt ? formatRelativeTime(deploy.finishedAt) : "In progress"}
        />
      </div>

      {/* Deploy & Commit Details Card */}
      <Card style={{ marginBottom: 24 }}>
        <CardHeader title="Deploy & Commit Details" subtitle={deploy.id} />
        <div style={{ padding: "4px var(--gutter) 22px", display: "grid", gap: 12, fontSize: "0.95rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
            <span style={{ color: "var(--text-secondary)" }}>Deploy ID</span>
            <span className="mono">{deploy.id}</span>
          </div>
          {deploy.buildId && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
              <span style={{ color: "var(--text-secondary)" }}>Build ID</span>
              <span className="mono">{deploy.buildId}</span>
            </div>
          )}
          {deploy.commit && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                <span style={{ color: "var(--text-secondary)" }}>Commit SHA</span>
                <span className="mono">{deploy.commit.id}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                <span style={{ color: "var(--text-secondary)" }}>Commit Message</span>
                <span style={{ textAlign: "right" }}>{deploy.commit.message || "—"}</span>
              </div>
              {deploy.commit.createdAt && (
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                  <span style={{ color: "var(--text-secondary)" }}>Commit Created</span>
                  <span>{formatDateTime(deploy.commit.createdAt)}</span>
                </div>
              )}
            </>
          )}
          {deploy.image?.ref && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
              <span style={{ color: "var(--text-secondary)" }}>Image</span>
              <span className="mono">{deploy.image.ref}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
            <span style={{ color: "var(--text-secondary)" }}>Started At</span>
            <span>{formatDateTime(deploy.startedAt || deploy.createdAt)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
            <span style={{ color: "var(--text-secondary)" }}>Finished At</span>
            <span>{deploy.finishedAt ? formatDateTime(deploy.finishedAt) : "In progress"}</span>
          </div>
        </div>
      </Card>

      {/* Service Deploys List */}
      <Card>
        <CardHeader title="All Commits & Deploys for Service" subtitle={`${deploys.length} deploy(s)`} />
        <DataTable
          columns={DEPLOY_COLUMNS}
          rows={deploys}
          renderRow={(item) => {
            const commitMsg = item.commit?.message || item.image?.ref || "Manual / API deploy";
            const commitSha = item.commit?.id
              ? item.commit.id.slice(0, 7)
              : item.image?.sha?.slice(0, 7) || null;
            const isSelected = item.id === deploy.id;

            return (
              <>
                <td className="mono" style={{ fontSize: "0.88rem", fontWeight: isSelected ? 700 : 400 }}>
                  {item.id}
                </td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td>
                  <span className="badge badge-muted">
                    {(item.trigger || "api").replace(/_/g, " ")}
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
                  <span title={formatDateTime(item.startedAt || item.createdAt)}>
                    {formatRelativeTime(item.startedAt || item.createdAt)}
                  </span>
                </td>
                <td style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                  {item.finishedAt ? (
                    <span title={formatDateTime(item.finishedAt)}>
                      {formatRelativeTime(item.finishedAt)}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    {IN_PROGRESS_STATUSES.has(item.status) && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={cancelingId === item.id}
                        onClick={() => handleCancelDeploy(item.id)}
                      >
                        <XCircle size={14} aria-hidden="true" />
                        <span>{cancelingId === item.id ? "Canceling..." : "Cancel"}</span>
                      </button>
                    )}
                    <Link
                      to={`/deploys/${encodeURIComponent(serviceId)}/${encodeURIComponent(item.id)}`}
                      className={`btn btn-sm ${isSelected ? "btn-primary" : "btn-secondary"}`}
                    >
                      <Eye size={14} aria-hidden="true" />
                      <span>{isSelected ? "Viewing" : "Retrieve"}</span>
                    </Link>
                  </div>
                </td>
              </>
            );
          }}
        />
      </Card>
    </div>
  );
};

