import { NavLink, Outlet } from "react-router-dom";
import AppHeader from "./AppHeader";
import "../pages/Dashboard.css";

/**
 * The frame around every page of ONE department: the header, the department's
 * tabs, and the page itself (<Outlet />).
 *
 * Props:
 *   department - the department object from config/departments.js
 */
export default function AppLayout({ department }) {
  return (
    <div className="dash">
      <AppHeader department={department} />

      <nav className="tabs">
        {department.tabs.map((tab) => (
          <NavLink key={tab.to} to={tab.to} end={tab.end}>
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  );
}
