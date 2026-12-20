import { useEffect, useState } from "react";
import { X } from "lucide-react";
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
    } else {
      setName("");
      setUrl("");
      setMethod("GET");
      setIntervalValue(60);
      setTimeoutValue(10000);
      setExpectedCodes("200");
      setIsActive(true);
    }
    setError("");
  }, [initialMonitor, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const parsedCodes = expectedCodes
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => !Number.isNaN(n));

    if (parsedCodes.length === 0) {
      setError("Please enter at least one valid HTTP status code (e.g. 200, 201).");
      return;
    }

    setSubmitting(true);
    try {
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
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save monitor");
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
                placeholder="https://api.example.com/health"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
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
                  fontSize: "0.9rem",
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
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting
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
  );
};

