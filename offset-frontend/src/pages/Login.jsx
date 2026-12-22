import { useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { departmentPath, getDepartment } from "../Config/Departments";
import "./Login.css";

export default function Login() {
  const { slug } = useParams(); // e.g. "offset" from /login/offset
  const department = getDepartment(slug);

  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Not a department that has pages: back to the list.
  if (!department || !department.ready) {
    return <Navigate to="/departments" replace />;
  }
  // Redirect only if the user belongs to this department.
  if (user?.departments?.includes(department.name)) {
    return <Navigate to={departmentPath(department)} replace />;
  }
  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(username, password, slug.toUpperCase());
      navigate(departmentPath(department), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      {/* Glowing shimmering backgrounds using your gold colors */}
      <div className="glow-blob blob-1"></div>
      <div className="glow-blob blob-2"></div>

      <div className="login-card">
        <div className="brand-header">
          <h1>Production Planning Department</h1>
          {/* The department this login opens */}
          <span className="login-dept">{department.name}</span>
        </div>

        <p className="subtitle">Enter your planner account details.</p>

        <form className="login-form" onSubmit={handleSubmit}>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}

          <div className="input-group">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              placeholder="Enter your username"
              autoFocus
              required
            />
          </div>

          <div className="input-group">
            <label htmlFor="password">Password</label>
            <div className="pw-field">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="••••••••"
                required
              />
              <button
                type="button"
                className="pw-toggle"
                onClick={() => setShowPassword((s) => !s)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <button type="submit" className="submit" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <Link className="login-back" to="/departments">
          ← All Departments
        </Link>
      </div>
    </div>
  );
}
