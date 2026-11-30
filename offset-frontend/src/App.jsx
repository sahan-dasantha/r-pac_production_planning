import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import AppLayout from "./Components/AppLayout";
import ProtectedRoute from "./Components/ProtectedRoute"; // capital C, matches the folder name
import { getDepartment } from "./Config/Departments";
import ComingSoon from "./pages/ComingSoon";
import DepartmentSelect from "./pages/DepartmentSelect";
import Home from "./pages/Home";
import JobPlans from "./pages/JobPlans";
import Login from "./pages/Login";
import MainSheet from "./pages/MainSheet";
import PlanOrders from "./pages/PlanOrders";

const offset = getDepartment("offset");

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      {/* Everything below needs a login */}
      <Route
        element={
          <ProtectedRoute>
            <Outlet />
          </ProtectedRoute>
        }
      >
        {/* After login the user lands here and picks a department */}
        <Route path="/departments" element={<DepartmentSelect />} />
        <Route path="/d/:slug" element={<ComingSoon />} />

        {/* OFF SET department: everything built so far */}
        <Route path="/offset" element={<AppLayout department={offset} />}>
          <Route index element={<Home />} />
          <Route path="plan" element={<PlanOrders />} />
          <Route path="job-plans" element={<JobPlans />} />
          <Route path="main-sheet" element={<MainSheet />} />
        </Route>

        {/* Old addresses (from before the departments) still work */}
        <Route path="/plan" element={<Navigate to="/offset/plan" replace />} />
        <Route
          path="/job-plans"
          element={<Navigate to="/offset/job-plans" replace />}
        />
        <Route
          path="/main-sheet"
          element={<Navigate to="/offset/main-sheet" replace />}
        />
      </Route>

      {/* The login page sends people to "/" : forward them to the department list */}
      <Route path="*" element={<Navigate to="/departments" replace />} />
    </Routes>
  );
}
