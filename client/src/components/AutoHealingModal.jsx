import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Play, ShieldCheck, X } from "lucide-react";

export const AUTO_HEALING_STATUS_OPTIONS = [
  {
    code: 401,
    description: "Authorization information is missing or invalid",
    explanation: "Triggers if the service unexpectedly rejects valid requests with 401."
  },
  {
    code: 404,
    description: "Unable to find the requested resource",
    explanation: "Useful when a broken deploy causes routes to return 404."
  },
  {
    code: 406,
    description: "Unable to generate preferred media types",
    explanation: "Indicates content-negotiation failures from the application."
  },
  {
    code: 410,
    description: "The requested resource is no longer available",
    explanation: "Detects endpoints unexpectedly reporting permanent removal."
  },
  {
    code: 429,
    description: "Rate limit has been surpassed",
    explanation: "Flags persistent 429 throttling from the monitored Render service."
  },
  {
    code: 500,
    description: "Unexpected server error",
    explanation: "Captures unhandled application crashes or internal 500 failures."
  },
  {
    code: 503,
    description: "Service currently unavailable",
    explanation: "Detects overloaded, crashed, or unresponsive Render instances."
  }
];

export const DEFAULT_AUTO_HEALING_CODES = [500, 503];

export const AutoHealingModal = ({
  isOpen,
  hostname,
  ownership = null,
  enabled,
  selectedCodes,
  onToggleEnabled,
  onToggleCode,
  onAuthorizeResume,
  onSave,
  onCancel,
  submitting = false
}) => {
  const [resumeState, setResumeState] = useState("IDLE");
  const [resumeError, setResumeError] = useState("");

  useEffect(() => {
    if (isOpen) {
      setResumeState("IDLE");
      setResumeError("");
    }
  }, [isOpen, hostname]);

  const handleAuthorizeResumeClick = async () => {
    if (!onAuthorizeResume || resumeState === "RESUMING") return;
    setResumeState("RESUMING");
    setResumeError("");
    try {
      await onAuthorizeResume();
      setResumeState("ACTIVE");
    } catch (err) {
      setResumeState("ERROR");
      setResumeError(err.message || "Failed to resume Render service");
    }
  };
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") onCancel?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={onCancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auto-healing-modal-title"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 640 }}
      >
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 id="auto-healing-modal-title" className="card-title">
              Enable Auto-healing?
            </h2>
            <span className="badge badge-healing">
              <ShieldCheck size={12} aria-hidden="true" />
              RENDER
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onCancel}
            aria-label="Close auto-healing modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: "72vh", overflowY: "auto" }}>
          {(() => {
            const isAuthorized = Boolean(ownership?.isAuthorized);
            const reason = ownership?.reason || null;
            const isNoKey = !isAuthorized && reason === "RENDER_KEY_NOT_CONNECTED";
            const isSuspended =
              isAuthorized &&
              (ownership?.isSuspended || ownership?.serviceStatus === "suspended") &&
              resumeState !== "ACTIVE";
            const canEnableToggle = isAuthorized && !isSuspended;
            const effectiveEnabled = canEnableToggle && enabled;

            return (
              <>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "var(--bg-input)",
                    border: "1px solid var(--border)",
                    fontSize: "0.92rem",
                    marginBottom: 14
                  }}
                >
                  <div style={{ color: "var(--text-secondary)", marginBottom: 4 }}>
                    Detected Render service:{" "}
                    <strong className="mono" style={{ color: "var(--text-primary)" }}>
                      {hostname}
                    </strong>
                  </div>
                  <p style={{ color: "var(--text-secondary)", margin: 0 }}>
                    Lazarus can monitor this Render service and initiate recovery when selected failure
                    conditions persist.
                  </p>
                </div>

                {/* Render Ownership Verification Status */}
                {isAuthorized ? (
                  <div
                    role="status"
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(34, 197, 94, 0.1)",
                      border: "1px solid rgba(34, 197, 94, 0.35)",
                      marginBottom: 14,
                      fontSize: "0.92rem"
                    }}
                  >
                    <CheckCircle2 size={17} style={{ color: "var(--status-up)", flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <div style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                        Render service successfully verified with your connected Render account. Auto-healing is available.
                      </div>
                      {(ownership?.serviceName || ownership?.renderServiceId) && (
                        <div style={{ color: "var(--text-secondary)", fontSize: "0.86rem", marginTop: 4 }}>
                          Matched service:{" "}
                          <strong style={{ color: "var(--text-primary)" }}>
                            {ownership.serviceName || ownership.renderServiceId}
                          </strong>
                          {ownership.renderServiceId && (
                            <span className="mono"> ({ownership.renderServiceId})</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : isNoKey ? (
                  <div
                    role="alert"
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(245, 158, 11, 0.1)",
                      border: "1px solid rgba(245, 158, 11, 0.35)",
                      marginBottom: 14,
                      fontSize: "0.92rem"
                    }}
                  >
                    <KeyRound size={17} style={{ color: "var(--status-warning)", flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <div style={{ color: "var(--text-primary)", marginBottom: 8 }}>
                        Render service detected, but you haven&apos;t connected a Render API key. Connect your Render account to enable Auto-healing.
                      </div>
                      <Link
                        to="/integrations"
                        className="btn btn-sm btn-secondary"
                        onClick={onCancel}
                      >
                        Connect Render API Key
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div
                    role="alert"
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(239, 68, 68, 0.1)",
                      border: "1px solid rgba(239, 68, 68, 0.35)",
                      marginBottom: 14,
                      fontSize: "0.92rem"
                    }}
                  >
                    <AlertTriangle size={17} style={{ color: "var(--status-down)", flexShrink: 0, marginTop: 2 }} />
                    <div style={{ color: "var(--text-primary)" }}>
                      Render service detected, but this service is not available through your connected Render account. Auto-healing cannot be enabled.
                    </div>
                  </div>
                )}

                {/* Suspended service one-time resume authorization */}
                {isAuthorized && isSuspended && (
                  <div
                    role="alert"
                    style={{
                      padding: "12px 14px",
                      borderRadius: 8,
                      background: "rgba(245, 158, 11, 0.1)",
                      border: "1px solid rgba(245, 158, 11, 0.35)",
                      marginBottom: 14,
                      display: "grid",
                      gap: 10
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: "var(--color-status-needs-attention)" }}>
                      <AlertTriangle size={17} aria-hidden="true" />
                      {resumeState === "RESUMING"
                        ? "Resuming Render service & waiting for activation..."
                        : "Render service suspended · Waiting for user authorization"}
                    </div>
                    <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: "0.92rem" }}>
                      Your Render service is currently suspended. To enable Auto-Healing, Lazarus needs
                      permission to resume this service. Once authorized, Lazarus can automatically resume
                      it during future recovery operations without asking you again.
                    </p>
                    {resumeError && (
                      <div className="alert-error" style={{ marginBottom: 0 }}>
                        {resumeError}
                      </div>
                    )}
                    <div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleAuthorizeResumeClick}
                        disabled={resumeState === "RESUMING"}
                      >
                        {resumeState === "RESUMING" ? (
                          <>
                            <Loader2 size={14} className="spin" aria-hidden="true" />
                            Resuming service...
                          </>
                        ) : (
                          <>
                            <Play size={14} aria-hidden="true" />
                            Resume service and enable Auto-Healing
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {isAuthorized && resumeState === "ACTIVE" && (
                  <div
                    role="status"
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(16, 185, 129, 0.12)",
                      border: "1px solid rgba(16, 185, 129, 0.35)",
                      marginBottom: 14,
                      color: "var(--color-status-up)",
                      fontWeight: 600
                    }}
                  >
                    Render service resumed successfully. Auto-Healing is now enabled.
                  </div>
                )}

                {/* Enabled / Disabled Toggle */}
                <div className="form-group">
                  <span className="form-label">Auto-healing</span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${effectiveEnabled ? "btn-primary" : "btn-secondary"}`}
                      aria-pressed={effectiveEnabled}
                      disabled={!canEnableToggle}
                      title={
                        !isAuthorized
                          ? "Verify Render service ownership to enable Auto-healing"
                          : isSuspended
                            ? "Resume the suspended Render service above to enable Auto-healing"
                            : undefined
                      }
                      onClick={() => canEnableToggle && onToggleEnabled(true)}
                      style={{ flex: 1, opacity: !canEnableToggle ? 0.5 : 1, cursor: !canEnableToggle ? "not-allowed" : "pointer" }}
                    >
                      Enabled
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${!effectiveEnabled ? "btn-primary" : "btn-secondary"}`}
                      aria-pressed={!effectiveEnabled}
                      onClick={() => onToggleEnabled(false)}
                      style={{ flex: 1 }}
                    >
                      Disabled
                    </button>
                  </div>
                </div>

                {effectiveEnabled && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 8
                }}
              >
                <span className="form-label" style={{ marginBottom: 0 }}>
                  HTTP Status Codes for Future Healing Decisions
                </span>
                <span className="badge badge-muted">{selectedCodes.length} selected</span>
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                {AUTO_HEALING_STATUS_OPTIONS.map((opt) => {
                  const checked = selectedCodes.includes(opt.code);
                  return (
                    <label
                      key={opt.code}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 10,
                        padding: "10px 12px",
                        borderRadius: 8,
                        border: checked
                          ? "1px solid rgba(124, 107, 255, 0.45)"
                          : "1px solid var(--border)",
                        background: checked ? "rgba(109, 94, 252, 0.1)" : "var(--bg-input)",
                        cursor: "pointer"
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCode(opt.code)}
                        style={{ marginTop: 3 }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                          <span className="mono">{opt.code}</span> — {opt.description}
                        </div>
                        <div style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                          {opt.explanation}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
                )}
              </>
            );
          })()}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={submitting}>
            {submitting ? "Saving..." : "Save & Continue"}
          </button>
        </div>
      </div>
    </div>
  );
};

