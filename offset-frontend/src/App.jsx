import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import AppLayout from "./Components/AppLayout";
import ProtectedRoute from "./Components/ProtectedRoute"; // capital C, matches the folder name
import { OFFSET, getDepartment } from "./Config/Departments";
import ComingSoon from "./pages/ComingSoon";
import DepartmentSelect from "./pages/DepartmentSelect";
import DailyJobPlan from "./pages/DailyJobPlan";
import Home from "./pages/Home";
import MainSheet from "./pages/MainSheet";
import Login from "./pages/Login";
import References from "./pages/References";
import JobPlans from "./pages/JobPlans";

const offset = getDepartment("offset");

// ---- Always start at the department list ----
// sessionStorage is emptied when the browser tab is closed, so a missing flag
// means "the planner was just opened". Read once, when the page loads.
const STARTED_KEY = "planner.session-started";
const FIRST_LOAD = (() => {
  try {
    const first = !sessionStorage.getItem(STARTED_KEY);
    sessionStorage.setItem(STARTED_KEY, "1");
    return first;
  } catch {
    return false; // storage is blocked: just open the address as it is
  }
})();

/**
 * On the first page of a browser session, whatever address was opened
 * (a bookmark, the last page used, /offset ...) goes to the department list.
 * After that, pages and refreshes work as normal.
 */
function StartAtDepartments({ children }) {
  const { pathname } = useLocation();
  const [pending, setPending] = useState(FIRST_LOAD);

  // Once the department list is on screen, the start-up redirect is finished.
  useEffect(() => {
    if (pending && pathname === "/departments") setPending(false);
  }, [pending, pathname]);

  if (pending && pathname !== "/departments") {
    return <Navigate to="/departments" replace />;
  }
  return children;
}

export default function App() {
  return (
    <StartAtDepartments>
      <Routes>
        {/* 1. The first page: choose a department (no login needed) */}
        <Route path="/departments" element={<DepartmentSelect />} />
        <Route path="/d/:slug" element={<ComingSoon />} />

        {/* 2. The login page of one department, e.g. /login/offset */}
        <Route path="/login/:slug" element={<Login />} />
        {/* The old address (also used when a session expires) goes to the list */}
        <Route path="/login" element={<Navigate to="/departments" replace />} />

        {/* 3. OFF SET department: needs a login. Without one, the user is sent
             to the OFFSET login page, and comes back here after signing in. */}
        <Route
          path="/offset"
          element={
            <ProtectedRoute department={offset}>
              <AppLayout department={offset} />
            </ProtectedRoute>
          }
        >
          <Route index element={<Home />} />
          {/* Plan orders: step through a sheet and plan each order */}
          <Route path="job-plan" element={<JobPlans />} />
          {/* Job plans: the table of saved plans (edit, delete, Excel) */}
          <Route path="main-sheet" element={<MainSheet />} />
          {/* NEW: the planned jobs of each day (view, download) */}
          <Route path="daily-job-plan" element={<DailyJobPlan />} />
          <Route path="references" element={<References />} />
          {/* The old address of the Job plans table still works */}
          <Route
            path="main-sheet"
            element={<Navigate to={`${OFFSET}/job-plans`} replace />}
          />
        </Route>

        {/* Anything else (including "/") goes to the department list */}
        <Route path="*" element={<Navigate to="/departments" replace />} />
      </Routes>
    </StartAtDepartments>
  );
}
