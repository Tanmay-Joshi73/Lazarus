import { useEffect, useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import { apiRequest } from "../api/client";
import {
  AutoHealingModal,
  DEFAULT_AUTO_HEALING_CODES
} from "./AutoHealingModal";
import { ErrorBanner } from "./ui";

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

export const MonitorModal = ({ isOpen, onClose, onSubmit, initialMonitor = null }) => {
  const isEditing = Boolean(initialMonitor);

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState("GET");
  const [interval, setIntervalValue] = useState(60);
  const [timeout, setTimeoutValue] = useState(10000);
  const [expectedCodes, setExpectedCodes] = useState("200");
  const [isActive, setIsActive] = useState(true);

  const [autoHealingEnabled, setAutoHealingEnabled] = useState(false);
  const [autoHealingStatusCodes, setAutoHealingStatusCodes] = useState(DEFAULT_AUTO_HEALING_CODES);
  const [detectedProvider, setDetectedProvider] = useState(null);
  const [renderOwnership, setRenderOwnership] = useState(null);
  const [detecting, setDetecting] = useState(false);
  const [autoHealingOpen, setAutoHealingOpen] = useState(false);
  const [pendingPayload, setPendingPayload] = useState(null);

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialMonitor) {
      setName(initialMonitor.name || "");
      setUrl(initialMonitor.url || "");
      setMethod(initialMonitor.method || "GET");
      setIntervalValue(initialMonitor.interval ?? 60);
      setTimeoutValue(initialMonitor.timeout ?? 10000);
      setExpectedCodes(
        Array.isArray(initialMonitor.expectedStatusCodes)
          ? initialMonitor.expectedStatusCodes.join(", ")
          : "200"
      );
      setIsActive(initialMonitor.isActive ?? true);
      setAutoHealingEnabled(Boolean(initialMonitor.autoHealingEnabled));
      setAutoHealingStatusCodes(
        Array.isArray(initialMonitor.autoHealingStatusCodes) &&
          initialMonitor.autoHealingStatusCodes.length > 0
          ? initialMonitor.autoHealingStatusCodes.map(Number)
          : DEFAULT_AUTO_HEALING_CODES
      );
    } else {
      setName("");
      setUrl("");
      setMethod("GET");
      setIntervalValue(60);
      setTimeoutValue(10000);
      setExpectedCodes("200");
      setIsActive(true);
      setAutoHealingEnabled(false);
      setAutoHealingStatusCodes(DEFAULT_AUTO_HEALING_CODES);
    }
    setDetectedProvider(null);
    setAutoHealingOpen(false);
    setPendingPayload(null);
    setError("");
  }, [initialMonitor, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !autoHealingOpen) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, autoHealingOpen, onClose]);

  if (!isOpen) return null;

  const buildBasePayload = () => {
    const parsedCodes = expectedCodes
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => !Number.isNaN(n));

    if (parsedCodes.length === 0) {
      return { error: "Please enter at least one valid HTTP status code (e.g. 200, 201)." };
    }

    const payload = {
      name: name.trim(),
      url: url.trim(),
      method,
      interval: Number(interval),
      timeout: Number(timeout),
      expectedStatusCodes: parsedCodes
    };
    if (isEditing) {
      payload.isActive = isActive;
    }
    return { payload };
  };

  const submitMonitor = async (basePayload, healingEnabled, healingCodes, ownership = renderOwnership) => {
    setSubmitting(true);
    setError("");
    const canEnableHealing = Boolean(healingEnabled && ownership?.isAuthorized);
    try {
      await onSubmit({
        ...basePayload,
        autoHealingEnabled: canEnableHealing,
        autoHealingStatusCodes: canEnableHealing
          ? healingCodes.map((c) => Number(c)).filter((n) => Number.isInteger(n))
          : [],
        ...(canEnableHealing && ownership?.renderServiceId
          ? {
            renderServiceId: ownership.renderServiceId,
            ...(ownership.integrationKeyId ? { integrationKeyId: ownership.integrationKeyId } : {})
          }
          : {})
      });
      setAutoHealingOpen(false);
      setPendingPayload(null);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save monitor");
      setAutoHealingOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (detecting || submitting) return;

    setError("");
    const { payload, error: validationError } = buildBasePayload();
    if (validationError) {
      setError(validationError);
      return;
    }

    setDetecting(true);
    try {
      const detectRes = await apiRequest("/monitors/detect-provider", {
        method: "POST",
        body: { url: payload.url }
      });

      const detection = detectRes.data;
      setDetectedProvider(detection);

      if (detection?.provider === "RENDER" && detection?.isRenderService) {
        const validateRes = await apiRequest("/monitors/validate-render-service", {
          method: "POST",
          body: { url: payload.url }
        });
        const ownership = validateRes.data;
        setRenderOwnership(ownership);

        if (!ownership?.isAuthorized || ownership?.isSuspended) {
          setAutoHealingEnabled(false);
        }

        setPendingPayload(payload);
        setAutoHealingOpen(true);
        return;
      }

      // Non-Render URL: never allow auto-healing
      setRenderOwnership(null);
      setAutoHealingEnabled(false);
      await submitMonitor(payload, false, [], null);
    } catch (err) {
      setDetectedProvider(null);
      setRenderOwnership(null);
      setAutoHealingEnabled(false);
      setError(err.message || "Failed to detect monitor provider");
    } finally {
      setDetecting(false);
    }
  };

  const handleToggleHealingCode = (code) => {
    const numericCode = Number(code);
    setAutoHealingStatusCodes((prev) =>
      prev.includes(numericCode)
        ? prev.filter((c) => c !== numericCode)
        : [...prev, numericCode]
    );
  };

  const handleSaveAutoHealing = async () => {
    if (!pendingPayload) {
      setAutoHealingOpen(false);
      return;
    }
    await submitMonitor(pendingPayload, autoHealingEnabled, autoHealingStatusCodes);
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="modal-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="monitor-modal-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modal-header">
            <h2 id="monitor-modal-title" className="card-title">
              {isEditing ? "Edit Monitor" : "Create New Monitor"}
            </h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onClose}
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="modal-body">
              <ErrorBanner message={error} />

              <div className="form-group">
                <label className="form-label" htmlFor="mon-name">
                  Monitor Name
                </label>
                <input
                  id="mon-name"
                  type="text"
                  className="form-input"
                  placeholder="Production API"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="mon-url">
                  Target URL
                </label>
                <input
                  id="mon-url"
                  type="url"
                  className="form-input"
                  placeholder="https://my-api.onrender.com/health"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setDetectedProvider(null);
                    setRenderOwnership(null);
                    setAutoHealingEnabled(false);
                  }}
                  required
                />
                {detectedProvider?.isRenderService && (
                  <div
                    style={{
                      marginTop: 8,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      fontSize: "0.88rem"
                    }}
                  >
                    <span className="badge badge-healing">
                      <ShieldCheck size={12} aria-hidden="true" />
                      Render service detected ({autoHealingEnabled ? "Auto-healing On" : "Auto-healing Off"})
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setAutoHealingOpen(true)}
                    >
                      Configure Auto-healing
                    </button>
                  </div>
                )}
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="mon-method">
                    HTTP Method
                  </label>
                  <select
                    id="mon-method"
                    className="form-select"
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                  >
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="mon-codes">
                    Expected Status Codes
                  </label>
                  <input
                    id="mon-codes"
                    type="text"
                    className="form-input"
                    placeholder="200, 201"
                    value={expectedCodes}
                    onChange={(e) => setExpectedCodes(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="mon-interval">
                    Interval (seconds)
                  </label>
                  <input
                    id="mon-interval"
                    type="number"
                    min={10}
                    max={86400}
                    className="form-input"
                    value={interval}
                    onChange={(e) => setIntervalValue(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="mon-timeout">
                    Timeout (ms)
                  </label>
                  <input
                    id="mon-timeout"
                    type="number"
                    min={1000}
                    max={60000}
                    className="form-input"
                    value={timeout}
                    onChange={(e) => setTimeoutValue(e.target.value)}
                    required
                  />
                </div>
              </div>

              {isEditing && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: "0.95rem",
                    color: "var(--text-secondary)",
                    cursor: "pointer"
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  Monitor is active
                </label>
              )}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={detecting || submitting}
              >
                {detecting
                  ? "Checking Provider..."
                  : submitting
                    ? isEditing
                      ? "Saving..."
                      : "Creating & Probing..."
                    : isEditing
                      ? "Save Changes"
                      : "Create Monitor"}
              </button>
            </div>
          </form>
        </div>
      </div>

      <AutoHealingModal
        isOpen={autoHealingOpen}
        hostname={detectedProvider?.hostname || ""}
        ownership={renderOwnership}
        enabled={autoHealingEnabled}
        selectedCodes={autoHealingStatusCodes}
        onToggleEnabled={(val) => setAutoHealingEnabled(val)}
        onToggleCode={handleToggleHealingCode}
        onAuthorizeResume={async () => {
          const monitorId = initialMonitor?.id || initialMonitor?._id;
          const endpoint = monitorId
            ? `/monitors/${monitorId}/auto-healing/authorize-resume`
            : "/monitors/authorize-render-resume";
          const res = await apiRequest(endpoint, {
            method: "POST",
            body: {
              url: pendingPayload?.url || url,
              renderServiceId: renderOwnership?.renderServiceId,
              integrationKeyId: renderOwnership?.integrationKeyId
            }
          });
          setRenderOwnership((prev) => ({
            ...(prev || {}),
            isAuthorized: true,
            isSuspended: false,
            serviceStatus: res.data?.serviceStatus || "not_suspended",
            renderServiceId: res.data?.renderServiceId || prev?.renderServiceId,
            integrationKeyId: res.data?.integrationKeyId || prev?.integrationKeyId
          }));
          setAutoHealingEnabled(true);
        }}
        onSave={handleSaveAutoHealing}
        onCancel={() => setAutoHealingOpen(false)}
        submitting={submitting}
      />
    </>
  );
};
