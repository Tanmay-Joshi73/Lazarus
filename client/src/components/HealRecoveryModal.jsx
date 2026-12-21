import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Play, RefreshCw, X, Zap } from "lucide-react";
import { apiRequest } from "../api/client";

const PING_INTERVAL_MS = 4000;
const MAX_PING_ATTEMPTS = 45;

export const HealRecoveryModal = ({
  isOpen,
  monitorId,
  monitorName,
  monitorUrl,
  onClose,
  onCompleted
}) => {
  const [phase, setPhase] = useState("INSPECTING");
  const [serviceInfo, setServiceInfo] = useState(null);
  const [deployInfo, setDeployInfo] = useState(null);
  const [pingAttempt, setPingAttempt] = useState(0);
  const [lastPingStatus, setLastPingStatus] = useState(null);
  const [deployStatus, setDeployStatus] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");
  const cancelledRef = useRef(false);
  const timerRef = useRef(null);

  const cleanupTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (!isOpen) {
      cancelledRef.current = true;
      cleanupTimer();
      return;
    }

    cancelledRef.current = false;
    setPhase("INSPECTING");
    setServiceInfo(null);
    setDeployInfo(null);
    setPingAttempt(0);
    setLastPingStatus(null);
    setDeployStatus(null);
    setErrorMsg("");

    const inspectService = async () => {
      try {
        const res = await apiRequest(`/monitors/${monitorId}/auto-healing/inspect`, {
          method: "POST"
        });
        if (cancelledRef.current) return;

        const data = res.data;
        setServiceInfo(data.service);

        if (data.isSuspended) {
          setPhase("SUSPENDED_CONFIRM");
        } else {
          await runHealAndWait();
        }
      } catch (err) {
        if (cancelledRef.current) return;
        setErrorMsg(err.message || "Failed to inspect Render service status");
        setPhase("ERROR");
      }
    };

    inspectService();

    return () => {
      cancelledRef.current = true;
      cleanupTimer();
    };
  }, [isOpen, monitorId]);

  const pollPingUntilUp = async ({ deploymentId, renderDeploymentId, attempt = 1 }) => {
    if (cancelledRef.current) return;

    setPingAttempt(attempt);

    try {
      const res = await apiRequest(`/monitors/${monitorId}/auto-healing/verify-ping`, {
        method: "POST",
        body: { deploymentId, renderDeploymentId }
      });

      if (cancelledRef.current) return;

      const data = res.data;
      if (data.deployStatus) {
        setDeployStatus(data.deployStatus);
      }

      if (data.isUp) {
        setLastPingStatus({
          statusCode: data.statusCode,
          responseTime: data.responseTime
        });
        setPhase("COMPLETED");
        if (onCompleted) {
          onCompleted(data);
        }
        return;
      }

      setLastPingStatus({
        statusCode: data.statusCode,
        error: data.error
      });

      if (attempt >= MAX_PING_ATTEMPTS) {
        setErrorMsg(
          "Service did not respond UP within the wait window. Please check Render logs and try again."
        );
        setPhase("ERROR");
        return;
      }

      timerRef.current = setTimeout(() => {
        pollPingUntilUp({ deploymentId, renderDeploymentId, attempt: attempt + 1 });
      }, PING_INTERVAL_MS);
    } catch (err) {
      if (cancelledRef.current) return;
      if (attempt >= MAX_PING_ATTEMPTS) {
        setErrorMsg(err.message || "Failed while pinging service");
        setPhase("ERROR");
        return;
      }
      timerRef.current = setTimeout(() => {
        pollPingUntilUp({ deploymentId, renderDeploymentId, attempt: attempt + 1 });
      }, PING_INTERVAL_MS);
    }
  };

  const runHealAndWait = async () => {
    if (cancelledRef.current) return;
    setPhase("EXECUTING");
    setErrorMsg("");

    try {
      const res = await apiRequest(`/monitors/${monitorId}/auto-healing/heal`, {
        method: "POST"
      });
      if (cancelledRef.current) return;

      const data = res.data;
      setDeployInfo(data);
      setPhase("PINGING");

      await pollPingUntilUp({
        deploymentId: data.deployment?._id || data.deployment?.id || null,
        renderDeploymentId:
          data.deployment?.renderDeploymentId || data.deploy?.id || null,
        attempt: 1
      });
    } catch (err) {
      if (cancelledRef.current) return;
      setErrorMsg(err.message || "Failed to resume or redeploy Render service");
      setPhase("ERROR");
    }
  };

  if (!isOpen) return null;

  const isBusy = phase === "INSPECTING" || phase === "EXECUTING" || phase === "PINGING";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="heal-recovery-modal-title"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ maxWidth: 600 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Zap size={18} style={{ color: "var(--color-status-healing)" }} aria-hidden="true" />
            <h2 id="heal-recovery-modal-title" style={{ fontSize: "1.1rem", fontWeight: 600 }}>
              Render Service Recovery
            </h2>
          </div>
          {!isBusy && (
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="modal-body" style={{ display: "grid", gap: 14 }}>
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 8,
              background: "var(--bg-input)",
              border: "1px solid var(--border)"
            }}
          >
            <div style={{ fontWeight: 600 }}>{monitorName}</div>
            <div className="mono" style={{ color: "var(--text-secondary)", marginTop: 2 }}>
              {monitorUrl}
            </div>
            {serviceInfo && (
              <div className="mono" style={{ color: "var(--text-muted)", marginTop: 4 }}>
                Render service: {serviceInfo.name} ({serviceInfo.id})
              </div>
            )}
          </div>

          {phase === "INSPECTING" && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
              <Loader2 size={18} className="spin" aria-hidden="true" />
              <span>Checking Render service status...</span>
            </div>
          )}

          {phase === "SUSPENDED_CONFIRM" && (
            <div
              role="alert"
              style={{
                padding: "14px 16px",
                borderRadius: 8,
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                display: "grid",
                gap: 8
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: "var(--color-status-needs-attention)" }}>
                <AlertTriangle size={18} aria-hidden="true" />
                Render Service is Suspended
              </div>
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                This Render service is currently suspended and cannot be redeployed until it is resumed.
                Click <strong>Resume &amp; Redeploy Service</strong> to start the service, trigger a
                redeploy, wait for wake-up ping verification, and automatically resume probe monitoring.
              </p>
            </div>
          )}

          {phase === "EXECUTING" && (
            <div style={{ display: "grid", gap: 10, padding: "6px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Loader2 size={18} className="spin" aria-hidden="true" />
                <span>
                  {serviceInfo?.suspended === "suspended"
                    ? "Resuming suspended Render service and triggering redeploy..."
                    : "Triggering Render redeploy..."}
                </span>
              </div>
              <p style={{ margin: 0, color: "var(--text-muted)" }}>
                Please keep this dialog open while Render starts the service.
              </p>
            </div>
          )}

          {phase === "PINGING" && (
            <div
              style={{
                padding: "14px 16px",
                borderRadius: 8,
                background: "rgba(59, 130, 246, 0.1)",
                border: "1px solid rgba(59, 130, 246, 0.3)",
                display: "grid",
                gap: 8
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 600 }}>
                <RefreshCw size={17} className="spin" aria-hidden="true" />
                Waking up &amp; pinging service until UP (Attempt {pingAttempt}/{MAX_PING_ATTEMPTS})
              </div>
              {deployInfo?.resumed && (
                <div style={{ color: "var(--color-status-up)" }}>
                  ✓ Suspended service resumed &amp; redeploy triggered
                </div>
              )}
              {deployStatus && (
                <div className="mono" style={{ color: "var(--text-secondary)" }}>
                  Render deploy status: {deployStatus}
                </div>
              )}
              {lastPingStatus && (
                <div className="mono" style={{ color: "var(--text-secondary)" }}>
                  Last ping:{" "}
                  {lastPingStatus.statusCode
                    ? `HTTP ${lastPingStatus.statusCode}`
                    : lastPingStatus.error || "Waiting for response..."}
                </div>
              )}
              <p style={{ margin: 0, color: "var(--text-muted)" }}>
                Waiting for the service to finish starting. Monitoring will resume automatically once
                the ping succeeds.
              </p>
            </div>
          )}

          {phase === "COMPLETED" && (
            <div
              role="status"
              style={{
                padding: "14px 16px",
                borderRadius: 8,
                background: "rgba(16, 185, 129, 0.12)",
                border: "1px solid rgba(16, 185, 129, 0.35)",
                display: "grid",
                gap: 6
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: "var(--color-status-up)" }}>
                <CheckCircle2 size={18} aria-hidden="true" />
                Service is Live &amp; Monitoring Resumed
              </div>
              <div style={{ color: "var(--text-secondary)" }}>
                Endpoint responded with HTTP {lastPingStatus?.statusCode || 200}
                {lastPingStatus?.responseTime != null ? ` in ${lastPingStatus.responseTime} ms` : ""}.
                Scheduled probe checking is now active again.
              </div>
            </div>
          )}

          {phase === "ERROR" && (
            <div className="alert-error" style={{ marginBottom: 0 }}>
              {errorMsg}
            </div>
          )}
        </div>

        <div className="modal-footer">
          {phase === "SUSPENDED_CONFIRM" && (
            <>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={runHealAndWait}>
                <Play size={14} aria-hidden="true" />
                Resume &amp; Redeploy Service
              </button>
            </>
          )}

          {(phase === "COMPLETED" || phase === "ERROR") && (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          )}

          {isBusy && (
            <span className="mono" style={{ color: "var(--text-muted)" }}>
              Recovery in progress — please wait...
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

