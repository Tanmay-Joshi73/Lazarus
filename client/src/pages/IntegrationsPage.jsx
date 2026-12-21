import { useCallback, useEffect, useState } from "react";
import { Edit2, ExternalLink, FlaskConical, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { apiRequest } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { IntegrationModal } from "../components/IntegrationModal";
import {
  Card,
  CardHeader,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader,
  useToast
} from "../components/ui";
import { formatDateTime, formatRelativeTime } from "../utils/format";

const INTEGRATION_COLUMNS = [
  { key: "label", label: "Label" },
  { key: "provider", label: "Provider" },
  { key: "maskedKey", label: "API Key" },
  { key: "status", label: "Status" },
  { key: "ownerId", label: "Owner ID" },
  { key: "lastUsedAt", label: "Last Verified / Used" },
  { key: "actions", label: "Actions", align: "right" }
];

const formatLast3Mask = (last4) => {
  const digits = String(last4 || "");
  const last3 = digits.slice(-3);
  return last3 ? `••••${last3}` : "••••";
};

export const IntegrationsPage = () => {
  const { addToast } = useToast();

  const [integrations, setIntegrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [testingId, setTestingId] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingIntegration, setEditingIntegration] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiRequest("/integrations");
      setIntegrations(res.data || []);
    } catch (err) {
      setError(err.message || "Failed to load integrations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const handleCreateOrUpdate = async (payload) => {
    if (editingIntegration) {
      await apiRequest(`/integrations/${editingIntegration.id}`, {
        method: "PATCH",
        body: payload
      });
      addToast("Integration updated", { type: "success" });
    } else {
      await apiRequest("/integrations", {
        method: "POST",
        body: payload
      });
      addToast("Render API key verified and saved", { type: "success" });
    }
    await loadIntegrations();
  };

  const handleTestStored = async (item) => {
    setTestingId(item.id);
    try {
      const res = await apiRequest(`/integrations/${item.id}/verify`, {
        method: "POST"
      });
      if (res.data?.valid) {
        addToast(`"${item.label}" is valid`, { type: "success" });
      } else {
        addToast(`"${item.label}" failed verification`, { type: "error" });
      }
      await loadIntegrations();
    } catch (err) {
      addToast(err.message || "Failed to test integration", { type: "error" });
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (item) => {
    try {
      await apiRequest(`/integrations/${item.id}`, { method: "DELETE" });
      setConfirmDelete(null);
      addToast(`Deleted integration "${item.label}"`, { type: "info" });
      await loadIntegrations();
    } catch (err) {
      setError(err.message || "Failed to delete integration");
      setConfirmDelete(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle="Connect and verify your Render API keys for automated service recovery"
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadIntegrations}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingIntegration(null);
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Add Render Key
            </button>
          </>
        }
      />

      <ErrorBanner
        message={error}
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadIntegrations}>
            Retry
          </button>
        }
      />

      <Card style={{ marginBottom: 20 }}>
        <CardHeader
          title="How to Create a Render API Key"
          subtitle="Follow these steps to generate and connect your Render key"
          action={
            <a
              href="https://dashboard.render.com/u/usr-ckqm1785vl2c738dee0g/settings#api-keys"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              <ExternalLink size={14} aria-hidden="true" />
              Open Render API Keys
            </a>
          }
        />
        <ol
          style={{
            padding: "16px 20px 18px 38px",
            display: "grid",
            gap: 6,
            fontSize: "0.88rem",
            color: "var(--text-secondary)"
          }}
        >
          <li>
            Open{" "}
            <a
              href="https://dashboard.render.com/u/usr-ckqm1785vl2c738dee0g/settings#api-keys"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "#818cf8", textDecoration: "underline", textUnderlineOffset: 3 }}
            >
              Render Account Settings → API Keys
            </a>
            .
          </li>
          <li>Click <strong style={{ color: "var(--text-primary)" }}>Create API Key</strong>, give it a recognizable name, and copy the generated key.</li>
          <li>
            Click <strong style={{ color: "var(--text-primary)" }}>Add Render Key</strong> above, paste your key, and click{" "}
            <strong style={{ color: "var(--text-primary)" }}>Test</strong> to verify it before saving.
          </li>
        </ol>
      </Card>

      <Card>
        <CardHeader
          title="Configured API Keys"
          subtitle={`${integrations.length} integration(s)`}
        />

        {loading ? (
          <LoadingSkeleton rows={4} height={24} />
        ) : integrations.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No integrations configured"
            description="Add your Render API key to test connectivity and enable automated healing."
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setEditingIntegration(null);
                  setModalOpen(true);
                }}
              >
                <Plus size={16} aria-hidden="true" />
                Add Render Key
              </button>
            }
          />
        ) : (
          <DataTable
            columns={INTEGRATION_COLUMNS}
            rows={integrations}
            renderRow={(item) => (
              <>
                <td style={{ fontWeight: 600 }}>{item.label}</td>
                <td>
                  <span className="badge badge-cold-start" style={{ textTransform: "capitalize" }}>
                    {item.provider}
                  </span>
                </td>
                <td className="mono">{formatLast3Mask(item.last4)}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="mono" style={{ color: "var(--text-secondary)" }}>
                  {item.ownerId || "—"}
                </td>
                <td style={{ color: "var(--text-secondary)", fontSize: "0.82rem" }}>
                  <span title={formatDateTime(item.lastUsedAt)}>
                    {formatRelativeTime(item.lastUsedAt)}
                  </span>
                </td>
                <td>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={testingId === item.id}
                      onClick={() => handleTestStored(item)}
                      title="Test key against Render API"
                    >
                      <FlaskConical size={13} aria-hidden="true" />
                      <span>{testingId === item.id ? "Testing..." : "Test"}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-label={`Edit ${item.label}`}
                      title="Update API key"
                      onClick={() => {
                        setEditingIntegration(item);
                        setModalOpen(true);
                      }}
                    >
                      <Edit2 size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      aria-label={`Delete ${item.label}`}
                      title="Delete API key"
                      onClick={() => setConfirmDelete(item)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </>
            )}
          />
        )}
      </Card>

      <IntegrationModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSubmit={handleCreateOrUpdate}
        initialIntegration={editingIntegration}
      />

      <ConfirmDialog
        isOpen={Boolean(confirmDelete)}
        title="Delete Integration Key"
        message={`Delete Render integration "${confirmDelete?.label}"? This cannot be undone.`}
        confirmLabel="Delete Key"
        onConfirm={() => handleDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
};
