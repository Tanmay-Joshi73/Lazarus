import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Bell,
  ChevronRight,
  History,
  LayoutGrid,
  LogOut,
  Menu,
  Plug,
  Plus,
  Rocket,
  X
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useSystemStatus } from "../context/SystemStatusContext";

const NAV_ITEMS = [
  { to: "/", label: "Overview", Icon: LayoutGrid, end: true },
  { to: "/incidents", label: "Incidents", Icon: AlertTriangle },
  { to: "/deploys", label: "Deploys", Icon: Rocket },
  { to: "/integrations", label: "Integrations", Icon: Plug },
  { to: "/activity", label: "Activity", Icon: History }
];

const SECTION_LABELS = {
  incidents: { label: "Incidents", Icon: AlertTriangle },
  deploys: { label: "Deploys", Icon: Rocket },
  integrations: { label: "Integrations", Icon: Plug },
  activity: { label: "Activity", Icon: History },
  monitors: { label: "Monitors", Icon: Activity }
};

const STATUS_TONE = {
  UP: "up",
  COLD_START: "info",
  DEGRADED: "warn",
  NEEDS_ATTENTION: "warn",
  PENDING: "warn",
  DOWN: "down",
  FAILED: "down",
  HEALING: "heal"
};

const monitorTone = (monitor) => {
  if (monitor.isActive === false && monitor.currentStatus !== "NEEDS_ATTENTION") return "muted";
  return STATUS_TONE[String(monitor.currentStatus || "").toUpperCase()] || "muted";
};

const getInitials = (user) =>
  (user?.name || user?.email || "?")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

export const AppLayout = () => {
  const { user, logout } = useAuth();
  const { attentionCount, monitors, reportMonitors } = useSystemStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const loadMonitors = useCallback(async () => {
    try {
      const res = await apiRequest("/monitors?page=1&limit=100");
      reportMonitors(res.data || []);
    } catch {
      // Sidebar list is best-effort; pages surface their own errors.
    }
  }, [reportMonitors]);

  // Refresh on navigation (catches creates/deletes) and every 30s for live status dots.
  useEffect(() => {
    loadMonitors();
  }, [loadMonitors, location.pathname]);

  useEffect(() => {
    const timer = setInterval(loadMonitors, 30000);
    return () => clearInterval(timer);
  }, [loadMonitors]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  const breadcrumbs = useMemo(() => {
    const parts = location.pathname.split("/").filter(Boolean);
    if (parts.length === 0) {
      return [{ label: "Monitors", Icon: Activity, to: "/" }, { label: "Overview" }];
    }
    const section = SECTION_LABELS[parts[0]] || { label: parts[0], Icon: LayoutGrid };
    const crumbs = [
      {
        label: section.label,
        Icon: section.Icon,
        to: parts[0] === "monitors" ? "/" : `/${parts[0]}`
      }
    ];
    if (parts[1]) {
      if (parts[0] === "monitors") {
        const monitor = monitors.find((m) => m.id === parts[1]);
        crumbs.push({
          label: monitor?.name || "Monitor",
          tone: monitor ? monitorTone(monitor) : undefined
        });
        crumbs.push({ label: "Overview" });
      } else {
        crumbs.push({ label: decodeURIComponent(parts[1]) });
      }
    }
    return crumbs;
  }, [location.pathname, monitors]);

  const statusText =
    attentionCount === 0
      ? "All systems operational"
      : `${attentionCount} ${attentionCount === 1 ? "monitor needs" : "monitors need"} attention`;

  return (
    <div className="app-shell">
      {mobileOpen && (
        <div className="sidebar-backdrop" aria-hidden="true" onClick={() => setMobileOpen(false)} />
      )}

      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="Primary sidebar">
        <div className="sidebar-brand">
          <NavLink to="/" className="brand">
            <span className="brand-icon">
              <Activity size={15} aria-hidden="true" />
            </span>
            <span>Lazarus</span>
          </NavLink>
          {mobileOpen && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMobileOpen(false)}
              aria-label="Close sidebar"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="sidebar-scroll">
          <nav aria-label="Main navigation" className="sidebar-group">
            <div className="sidebar-section-label">Workspace</div>
            {NAV_ITEMS.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `sidebar-link ${isActive ? "active" : ""}`}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{label}</span>
                {to === "/incidents" && attentionCount > 0 && (
                  <span className="sidebar-count">{attentionCount}</span>
                )}
              </NavLink>
            ))}
          </nav>

          <div className="sidebar-group">
            <div className="sidebar-section-label">
              <span>Monitors</span>
              <Link to="/?new=1" className="icon-btn icon-btn-xs" aria-label="Create monitor" title="Create monitor">
                <Plus size={13} />
              </Link>
            </div>
            {monitors.length === 0 ? (
              <div className="sidebar-empty">No monitors yet</div>
            ) : (
              monitors.map((m) => (
                <NavLink
                  key={m.id}
                  to={`/monitors/${m.id}`}
                  className={({ isActive }) => `sidebar-link sidebar-monitor ${isActive ? "active" : ""}`}
                  title={`${m.name} — ${m.currentStatus || "PENDING"}`}
                >
                  <span className={`status-dot tone-${monitorTone(m)}`} aria-hidden="true" />
                  <span className="sidebar-monitor-name">{m.name}</span>
                </NavLink>
              ))
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="sidebar-user-card">
            <span className="avatar" aria-hidden="true">
              {getInitials(user)}
            </span>
            <div className="sidebar-user-info">
              <div className="sidebar-user-name">{user?.name || "Account"}</div>
              {user?.email && <div className="sidebar-user-email">{user.email}</div>}
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={handleLogout}
              title="Log out"
              aria-label="Log out"
            >
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      <div className="app-main-wrap">
        <header className="app-header">
          <div className="app-header-left">
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-label="Open navigation menu"
            >
              <Menu size={16} />
            </button>

            <nav className="breadcrumbs" aria-label="Breadcrumb">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                const content = (
                  <>
                    {crumb.Icon && <crumb.Icon size={14} aria-hidden="true" />}
                    {crumb.tone && (
                      <span className={`status-dot tone-${crumb.tone}`} aria-hidden="true" />
                    )}
                    <span>{crumb.label}</span>
                  </>
                );
                return (
                  <span key={`${crumb.label}-${idx}`} className="breadcrumb-item">
                    {crumb.to && !isLast ? (
                      <Link to={crumb.to} className="breadcrumb-link">
                        {content}
                      </Link>
                    ) : (
                      <span className={`breadcrumb-link ${isLast ? "current" : ""}`} aria-current={isLast ? "page" : undefined}>
                        {content}
                      </span>
                    )}
                    {!isLast && <ChevronRight size={14} className="breadcrumb-sep" aria-hidden="true" />}
                  </span>
                );
              })}
            </nav>
          </div>

          <div className="app-header-right">
            <div
              className={`header-status ${attentionCount === 0 ? "is-ok" : "is-alert"}`}
              role="status"
              title={statusText}
            >
              <span className="status-dot" aria-hidden="true" />
              <span className="header-status-text">{statusText}</span>
            </div>
            <Link to="/incidents" className="icon-btn" aria-label="Incidents" title="Incidents">
              <Bell size={15} />
              {attentionCount > 0 && <span className="icon-btn-badge" aria-hidden="true" />}
            </Link>
            <span className="avatar avatar-sm" title={user?.email || ""} aria-hidden="true">
              {getInitials(user)}
            </span>
          </div>
        </header>

        <main className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
