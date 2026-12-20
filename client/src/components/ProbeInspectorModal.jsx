import { X } from "lucide-react";
import { StatusBadge } from "./StatusBadge";
import { formatDateTime } from "../utils/format";

export const ProbeInspectorModal = ({ probe, method, onClose }) => {
  if (!probe) return null;

  const rows = [
    { label: "Timestamp", value: formatDateTime(probe.timestamp || probe.checkedAt) },
    { label: "Status", value: <StatusBadge status={probe.status} /> },
    method ? { label: "HTTP Method", value: <span className="mono">{method}</span> } : null,
    probe.responseTime !== null && probe.responseTime !== undefined
      ? { label: "Response Time", value: <span className="mono">{probe.responseTime} ms</span> }
      : null,
    probe.httpStatusCode !== null && probe.httpStatusCode !== undefined
      ? { label: "HTTP Status Code", value: <span className="mono">{probe.httpStatusCode}</span> }
      : null,
    probe.errorType ? { label: "Error Type", value: <span className="mono">{probe.errorType}</span> } : null,
    probe.errorMessage ? { label: "Error Message", value: probe.errorMessage } : null,
    probe.failureCategory
      ? { label: "Failure Category", value: <span className="mono">{probe.failureCategory}</span> }
      : null,
    probe.failureCode
      ? { label: "Failure Code", value: <span className="mono">{probe.failureCode}</span> }
      : null,
    probe.confidence ? { label: "Confidence", value: probe.confidence } : null
  ].filter(Boolean);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="card-title">Probe Check Inspection</h2>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: "grid", gap: 12 }}>
            {rows.map((row) => (
              <div
                key={row.label}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 16,
                  paddingBottom: 10,
                  borderBottom: "1px solid var(--border)",
                  fontSize: "0.88rem"
                }}
              >
                <span style={{ color: "var(--text-secondary)" }}>{row.label}</span>
                <span style={{ textAlign: "right", wordBreak: "break-word" }}>{row.value}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProbeInspectorModal;

