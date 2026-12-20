import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  History,
  LogOut,
  Menu,
  Plug,
  Radio,
  Rocket,
  X
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useSystemStatus } from "../context/SystemStatusContext";

const NAV_ITEMS = [
  { to: "/", label: "Monitors", Icon: Radio, end: true },
  { to: "/incidents", label: "Incidents", Icon: AlertTriangle },
  { to: "/deploys", label: "Deploys", Icon: Rocket },
  { to: "/integrations", label: "Integrations", Icon: Plug },
  { to: "/activity", label: "Activity", Icon: History }
];

export const AppLayout = () => {
  const { user, logout } = useAuth();
  const { attentionCount } = useSystemStatus();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const handleLogout = () => {
    setMobileOpen(false);
    logout();
    navigate("/login", { replace: true });
  };

  const statusText =
    attentionCount === 0
      ? "All systems healthy"
      : `${attentionCount} ${attentionCount === 1 ? "monitor needs" : "monitors need"} attention`;

  return (
    <div className="app-shell">
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}
        aria-label="Primary sidebar"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <NavLink to="/" className="brand" onClick={() => setMobileOpen(false)}>
              <span className="brand-icon">
                <Activity size={18} aria-hidden="true" />
              </span>
              <span>Lazarus Monitor</span>
            </NavLink>
            {mobileOpen && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setMobileOpen(false)}
                aria-label="Close sidebar"
              >
                <X size={16} />
              </button>
            )}
          </div>

          <nav aria-label="Main navigation">
            <div className="sidebar-section-label">Monitoring</div>
            <div className="sidebar-nav">
              {NAV_ITEMS.map(({ to, label, Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) => `sidebar-link ${isActive ? "active" : ""}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          </nav>
        </div>

        <div className="sidebar-footer">
          <div
            className={`global-status-pill ${
              attentionCount === 0 ? "global-status-healthy" : "global-status-alert"
            }`}
            role="status"
            title={statusText}
            style={{ width: "100%", justifyContent: "center" }}
          >
            <span className="dot" aria-hidden="true" />
            <span>{statusText}</span>
          </div>

          <div className="sidebar-user-card">
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.name || "Account"}</div>
              {user?.email && <div className="sidebar-user-email">{user.email}</div>}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleLogout}
              title="Logout"
              aria-label="Logout"
            >
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      <div className="app-main-wrap">
        <header className="mobile-topbar">
          <NavLink to="/" className="brand">
            <span className="brand-icon">
              <Activity size={18} aria-hidden="true" />
            </span>
            <span>Lazarus Monitor</span>
          </NavLink>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-label="Open navigation menu"
          >
            <Menu size={18} />
          </button>
        </header>

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
