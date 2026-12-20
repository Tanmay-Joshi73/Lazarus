import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { Activity, AlertTriangle, LogOut, Radio, User } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export const AppLayout = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <NavLink to="/" className="brand">
            <span className="brand-icon">
              <Activity size={18} />
            </span>
            <span>Lazarus Monitor</span>
          </NavLink>

          <nav className="nav-links">
            <NavLink
              to="/"
              end
              className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
            >
              <Radio size={16} />
              <span>Monitors</span>
            </NavLink>
            <NavLink
              to="/incidents"
              className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}
            >
              <AlertTriangle size={16} />
              <span>Incidents</span>
            </NavLink>
          </nav>
        </div>

        <div className="topbar-right">
          <div className="user-pill">
            <User size={15} />
            <span>{user?.name || user?.email}</span>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            <LogOut size={14} />
            <span>Logout</span>
          </button>
        </div>
      </header>

      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
};

