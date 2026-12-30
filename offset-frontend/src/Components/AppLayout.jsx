import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import AppHeader from "./AppHeader";
import "../pages/Dashboard.css";
import "./AppLayout.css";

/**
 * The frame around every page of ONE department: the header, a left side
 * panel, the department's top tabs, and the page itself (<Outlet />).
 *
 * Tabs marked `side: true` go in the side panel, the rest go along the top.
 *
 * Props:
 *   department - the department object from config/departments.js
 */
export default function AppLayout({ department }) {
  const [sideOpen, setSideOpen] = useState(false);

  const topTabs = department.tabs.filter((tab) => !tab.side);
  const sideTabs = department.tabs.filter((tab) => tab.side);

  // Turns a list of tabs into links. NavLink adds "active" to the open one.
  const renderLinks = (tabs) =>
    tabs.map((tab) => (
      <NavLink key={tab.to} to={tab.to} end={tab.end}>
        {tab.label}
      </NavLink>
    ));

  return (
    <div className="dash app-bg">
      <AppHeader department={department} />

      <div className="layout-body">
        <aside className={sideOpen ? "sidebar" : "sidebar closed"}>
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={sideOpen ? "Hide side panel" : "Show side panel"}
            aria-expanded={sideOpen}
            onClick={() => setSideOpen((open) => !open)}
          >
            {sideOpen ? "«" : "»"}
          </button>

          {sideOpen && <nav>{renderLinks(sideTabs)}</nav>}
        </aside>

        <div className="layout-main">
          <nav className="tabs">{renderLinks(topTabs)}</nav>
          <Outlet />
        </div>
      </div>
    </div>
  );
}
