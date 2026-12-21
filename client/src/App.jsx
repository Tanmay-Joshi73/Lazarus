import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { SystemStatusProvider } from "./context/SystemStatusContext";
import { ToastProvider } from "./components/ui";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { DashboardPage } from "./pages/DashboardPage";
import { MonitorDetailPage } from "./pages/MonitorDetailPage";
import { IncidentsPage } from "./pages/IncidentsPage";
import { IncidentDetailPage } from "./pages/IncidentDetailPage";
import { DeploysPage } from "./pages/DeploysPage";
import { ServiceDeploysPage } from "./pages/ServiceDeploysPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { ActivityPage } from "./pages/ActivityPage";

export const App = () => {
  return (
    <AuthProvider>
      <SystemStatusProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />

              <Route
                element={
                  <ProtectedRoute>
                    <AppLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<DashboardPage />} />
                <Route path="/monitors/:id" element={<MonitorDetailPage />} />
                <Route path="/incidents" element={<IncidentsPage />} />
                <Route path="/incidents/:incidentId" element={<IncidentDetailPage />} />
                <Route path="/deploys" element={<DeploysPage />} />
                <Route path="/deploys/:serviceId" element={<ServiceDeploysPage />} />
                <Route path="/deploys/:serviceId/:deployId" element={<ServiceDeploysPage />} />
                <Route path="/integrations" element={<IntegrationsPage />} />
                <Route path="/activity" element={<ActivityPage />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </SystemStatusProvider>
    </AuthProvider>
  );
};

export default App;

