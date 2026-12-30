import { Link } from "react-router-dom";
import AppHeader from "../Components/AppHeader";
import { useAuth } from "../context/AuthContext";
import {
  DEPARTMENTS,
  departmentPath,
  getLastDepartment,
  saveLastDepartment,
} from "../Config/Departments";
import "./Dashboard.css";
import "./Departments.css";

/**
 * The first page of the planner: one card per department. No login is needed
 * to see it. A ready department sends the user to its login page (or straight
 * in when already signed in). Departments that are not set up yet open a
 * "Coming soon" page.
 */
export default function DepartmentSelect() {
  const { user } = useAuth(); // null when nobody is signed in
  const last = getLastDepartment(); // the department this computer opened last

  return (
    <div className="dash dept-bg">
      <AppHeader />

      <main className="dept-page">
        <h2>Choose your Department</h2>
        <p className="dept-sub">
          {user ? (
            <>
              Signed in as <strong>{user.username}</strong>. Pick the Department
              you want to work in.
            </>
          ) : (
            "Pick the Department you want to work in."
          )}
        </p>

        <div className="dept-grid">
          {DEPARTMENTS.map((d) => (
            <Link
              key={d.slug}
              to={departmentPath(d)}
              className={`dept-card${d.ready ? "" : " soon"}`}
              onClick={() => saveLastDepartment(d.slug)}
            >
              <span className="dept-name">{d.name}</span>
              <span className="dept-desc">
                {d.ready ? d.description : "This Department is not set up yet."}
              </span>
              <span className="dept-foot">
                <span className={`dept-tag ${d.ready ? "open" : "later"}`}>
                  {d.ready ? "Open" : "Coming soon"}
                </span>
                {last === d.slug && (
                  <span className="dept-last">Last used</span>
                )}
              </span>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
