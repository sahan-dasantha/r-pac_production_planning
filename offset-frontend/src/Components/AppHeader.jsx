import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AccountSettings from "./AccountSettings";
import useTheme from "../useTheme";
import "../pages/Dashboard.css";
import "../pages/Departments.css";

/**
 * The dark bar at the top of every page: title, the department the user is
 * working in, and (only when signed in) the username and the three-line menu
 * (account settings, log out).
 *
 * Props:
 *   department - the department object from config/departments.js, or nothing
 *                on the department selection page
 */
export default function AppHeader({ department }) {
  const { user, logout } = useAuth(); // user is null when nobody is signed in
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuRef = useRef(null);

  // While the menu is open: a click outside it, or Escape, closes it.
  useEffect(() => {
    if (!menuOpen) return;
    function onDown(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    }
    function onKey(e) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  function openSettings() {
    setMenuOpen(false);
    setSettingsOpen(true);
  }

  function handleToggleTheme() {
    toggle();
    setMenuOpen(false);
  }

  // After logging out, go back to the department list.
  function handleLogout() {
    setMenuOpen(false);
    navigate("/departments", { replace: true });
    logout();
  }

  return (
    <>
      <header>
        <div className="brand">
          <h1>Production Planning</h1>
          {department && <span className="dept-pill">{department.name}</span>}
        </div>

        <div className="menu-wrap" ref={menuRef}>
          {department && (
            <Link className="switch-dept" to="/departments">
              All Departments
            </Link>
          )}

          {user && (
            <>
              <span className="who">{user.username}</span>
              {/* The three-line icon is drawn with CSS (.bars), no image needed */}
              <button
                type="button"
                className="menu-btn"
                aria-label="Menu"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="bars" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div className="menu" role="menu">
                  <div className="menu-user">Signed in as {user.username}</div>
                  <button type="button" role="menuitem" onClick={openSettings}>
                    Account settings
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleToggleTheme}
                  >
                    {theme === "dark" ? "Light mode" : "Dark mode"}
                  </button>
                  <button type="button" role="menuitem" onClick={handleLogout}>
                    Log out
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </header>

      {user && settingsOpen && (
        <AccountSettings onClose={() => setSettingsOpen(false)} />
      )}
    </>
  );
}
