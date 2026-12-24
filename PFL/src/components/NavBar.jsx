import { Link, useLocation } from "react-router";
import { formatLongDate, todayIso } from "../utils/scheduleHelpers";
import PaletteToggle from "./PaletteToggle";
import ThemeToggle from "./ThemeToggle";
import { DEPARTMENT_NAME } from "../config/department";
import "./NavBar.css";

function NavBar() {
  const { pathname } = useLocation();

  // The "Delivery dates" tab stays highlighted on the list and on every SO profile
  const onDeliveryDates = pathname === "/" || pathname.startsWith("/orders");
  const onPlanner = pathname.startsWith("/planner");
  const onSchedule = pathname.startsWith("/schedule");
  const onReferences = pathname.startsWith("/references");

  return (
    <>
      <header className="app-header">
        <span className="app-title">Delivery Dates-{DEPARTMENT_NAME} </span>
        <span className="app-header-right">
          <span className="app-date">{formatLongDate(todayIso())}</span>
          <PaletteToggle />
          <ThemeToggle />
        </span>
      </header>

      <nav className="navbar" aria-label="Main">
        <Link to="/" className={onDeliveryDates ? "nav-tab active" : "nav-tab"}>
          Delivery dates
        </Link>
        <Link
          to="/planner"
          className={onPlanner ? "nav-tab active" : "nav-tab"}
        >
          Planner
        </Link>
        <Link
          to="/schedule"
          className={onSchedule ? "nav-tab active" : "nav-tab"}
        >
          Schedule board
        </Link>
        <Link
          to="/references"
          className={onReferences ? "nav-tab active" : "nav-tab"}
        >
          References
        </Link>

        {/* Back to the Production Planning app (a different site, so a plain <a>) */}
        {import.meta.env.VITE_PLANNING_URL && (
          <a
            className="nav-tab"
            style={{ marginLeft: "auto" }}
            href={import.meta.env.VITE_PLANNING_URL}
          >
            ← Production Planning
          </a>
        )}
      </nav>
    </>
  );
}

export default NavBar;
