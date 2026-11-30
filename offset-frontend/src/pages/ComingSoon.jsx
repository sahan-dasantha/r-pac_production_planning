import { Link, Navigate, useParams } from "react-router-dom";
import AppHeader from "../Components/AppHeader";
import { departmentPath, getDepartment } from "../Config/Departments";
import "./Dashboard.css";
import "./Departments.css";

/** The page behind a department card that has no pages of its own yet. */
export default function ComingSoon() {
  const { slug } = useParams();
  const department = getDepartment(slug);

  // An address that is not a department goes back to the list; a department
  // that IS ready goes to its own pages.
  if (!department) return <Navigate to="/departments" replace />;
  if (department.ready)
    return <Navigate to={departmentPath(department)} replace />;

  return (
    <div className="dash">
      <AppHeader department={department} />

      <main className="dept-page">
        <div className="soon-box">
          <h2>{department.name}</h2>
          <p>This department is not set up in the planner yet.</p>
          <Link className="soon-back" to="/departments">
            Back to departments
          </Link>
        </div>
      </main>
    </div>
  );
}
