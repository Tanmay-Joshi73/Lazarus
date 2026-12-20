import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  History,
  LogOut,
  Menu,
  Plug,
  Radio,
  X
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useSystemStatus } from "../context/SystemStatusContext";

const NAV_ITEMS = [
  { to: "/", label: "Monitors", Icon: Radio, end: true },
  { to: "/incidents", label: "Incidents", Icon: AlertTriangle },
  { to: "/integrations", label: "Integrations", Icon: Plug },
  { to: "/activity", label: "Activity", Icon: History }
];

export const AppLayout = () => {
  const { user, logout } = useAuth();
  const { attentionCount } = useSystemStatus();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const handleLogout = () => {
    setUserMenuOpen(false);
    setMobileMenuOpen(false);
    logout();
    navigate("/login", { replace: true });
  };

  const initials =
    (user?.name || user?.email || "?")
      .split(/[\s@._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";

  const statusText =
    attentionCount === 0
      ? "All systems healthy"
      : `${attentionCount} ${attentionCount === 1 ? "monitor needs" : "monitors need"} attention`;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <NavLink to="/" className="brand">
            <span className="brand-icon">
              <Activity size={18} aria-hidden="true" />
            </span>
            <span>
              Lazarus <span className="brand-accent">Monitor</span>
            </span>
          </NavLink>

          <nav className="nav-links" aria-label="Primary navigation">
            {NAV_ITEMS.map(({ to, label, Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="topbar-right">
          <div
            className={`global-status-pill ${
              attentionCount === 0 ? "global-status-healthy" : "global-status-alert"
            }`}
            role="status"
            title={statusText}
          >
            <span className="dot" aria-hidden="true" />
            <span>{statusText}</span>
          </div>

          <div className="user-menu-wrap" ref={userMenuRef}>
            <button
              type="button"
              className="btn btn-secondary btn-sm user-pill"
              onClick={() => setUserMenuOpen((prev) => !prev)}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              aria-label="User menu"
            >
              <span className="avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="user-pill-name">{user?.name || user?.email}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>

            {userMenuOpen && (
              <div className="user-menu-dropdown" role="menu">
                <div className="user-menu-header">
                  <div className="user-menu-name">{user?.name || "Account"}</div>
                  {user?.email && <div className="user-menu-email">{user.email}</div>}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  className="btn btn-secondary btn-sm user-menu-item"
                  onClick={handleLogout}
                >
                  <LogOut size={14} aria-hidden="true" />
                  <span>Logout</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm mobile-menu-btn"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <nav className="mobile-nav-drawer" aria-label="Mobile navigation">
          {NAV_ITEMS.map(({ to, label, Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
          <div
            className={`global-status-pill ${
              attentionCount === 0 ? "global-status-healthy" : "global-status-alert"
            }`}
          >
            <span className="dot" aria-hidden="true" />
            <span>{statusText}</span>
          </div>
        </nav>
      )}

      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
};
