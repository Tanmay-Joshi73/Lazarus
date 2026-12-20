import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Card, LoadingSkeleton } from "./ui";

export const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="auth-page">
        <Card style={{ width: "100%", maxWidth: 420 }}>
          <LoadingSkeleton rows={3} height={20} />
        </Card>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
};
