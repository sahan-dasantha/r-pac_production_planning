import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute({ children, department }) {
  const { user } = useAuth();

  if (!user) {
    return (
      <Navigate
        to={department ? `/login/${department.slug}` : "/departments"}
        replace
      />
    );
  }

  // Check whether the logged-in user belongs to this department.
  const allowed = user.departments?.includes(department?.name);

  if (department && !allowed) {
    return <Navigate to="/departments" replace />;
  }

  return children;
}
