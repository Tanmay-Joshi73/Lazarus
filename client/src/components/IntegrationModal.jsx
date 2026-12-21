import { useEffect, useState } from "react";
import { CheckCircle2, FlaskConical, X, XCircle } from "lucide-react";
import { apiRequest } from "../api/client";
import { ErrorBanner } from "./ui";

export const IntegrationModal = ({ isOpen, onClose, onSubmit, initialIntegration = null }) => {
  const isEditing = Boolean(initialIntegration);

  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialIntegration) {
      setLabel(initialIntegration.label || "");
      setApiKey("");
    } else {
      setLabel("");
      setApiKey("");
    }
    setError("");
    setTestResult(null);
  }, [initialIntegration, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleTestKey = async () => {
    if (!apiKey.trim()) {
      setError("Enter a Render API key to test.");
      return;
    }
    setError("");
    setTestResult(null);
    setTesting(true);
    try {
      const res = await apiRequest("/integrations/verify", {
        method: "POST",
        body: { provider: "render", apiKey: apiKey.trim() }
      });
      setTestResult(res.data);
    } catch (err) {
      setError(err.message || "Failed to test Render API key");
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const payload = { label: label.trim() };
    if (!isEditing) {
      payload.provider = "render";
      payload.apiKey = apiKey.trim();
    } else if (apiKey.trim()) {
      payload.apiKey = apiKey.trim();
    }

    setSubmitting(true);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save integration");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="integration-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="integration-modal-title" className="card-title">
            {isEditing ? "Update Render Integration" : "Add Render API Key"}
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
              <label className="form-label" htmlFor="int-label">
                Integration Label
              </label>
              <input
                id="int-label"
                type="text"
                className="form-input"
                placeholder="Production Render Account"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="int-apikey">
                {isEditing ? "New Render API Key (optional — leave blank to keep existing)" : "Render API Key"}
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id="int-apikey"
                  type="password"
                  className="form-input mono"
                  placeholder="rnd_..."
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setTestResult(null);
                  }}
                  required={!isEditing}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleTestKey}
                  disabled={testing || !apiKey.trim()}
                  title="Test key against Render API"
                  style={{ whiteSpace: "nowrap" }}
                >
                  <FlaskConical size={15} aria-hidden="true" />
                  {testing ? "Testing..." : "Test"}
                </button>
              </div>
            </div>

            {testResult && (
              <div
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "10px 12px",
                  borderRadius: 8,
                  fontSize: "0.86rem",
                  background: testResult.valid
                    ? "var(--color-status-up-bg)"
                    : "var(--color-status-down-bg)",
                  color: testResult.valid
                    ? "var(--color-status-up)"
                    : "var(--color-status-down)"
                }}
              >
                {testResult.valid ? (
                  <>
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <span>
                      Valid Render API key
                      {testResult.ownerId ? ` (Owner: ${testResult.ownerId})` : ""}
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle size={16} aria-hidden="true" />
                    <span>{testResult.message || "Invalid Render API key"}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting
                ? isEditing
                  ? "Updating..."
                  : "Verifying & Saving..."
                : isEditing
                  ? "Save Changes"
                  : "Save Key"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

