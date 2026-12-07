import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

/**
 * Lets a signed-in user through. Anyone else is sent to the login page of the
 * department they were trying to open (or to the department list when no
 * department is given).
 *
 * Props:
 *   department - the department object from Config/Departments.js (optional)
 */
export default function ProtectedRoute({ children, department }) {
  const { user } = useAuth();
  if (user) return children;
  return (
    <Navigate
      to={department ? `/login/${department.slug}` : "/departments"}
      replace
    />
  );
}
