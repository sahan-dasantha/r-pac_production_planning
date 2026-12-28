import { Navigate, Route, Routes } from "react-router-dom";

import AppLayout from "./Components/AppLayout";
import ProtectedRoute from "./Components/ProtectedRoute";

import { OFFSET, getDepartment } from "./Config/Departments";

import ComingSoon from "./pages/ComingSoon";
import DepartmentSelect from "./pages/DepartmentSelect";
import DailyJobPlan from "./pages/DailyJobPlan";
import Home from "./pages/Home";
import MainSheet from "./pages/MainSheet";
import Login from "./pages/Login";
import References from "./pages/References";
import JobPlans from "./pages/JobPlans";
import PflHome from "./pages/PflHome";

const offset = getDepartment("offset");
const pfl = getDepartment("pfl");

export default function App() {
  return (
    <Routes>
      {/* Department selection */}
      <Route path="/departments" element={<DepartmentSelect />} />

      {/* Coming soon */}
      <Route path="/d/:slug" element={<ComingSoon />} />

      {/* Department login */}
      <Route path="/login/:slug" element={<Login />} />
      <Route path="/login" element={<Navigate to="/departments" replace />} />

      {/* OFFSET */}
      <Route
        path="/offset"
        element={
          <ProtectedRoute key="offset" department={offset}>
            <AppLayout department={offset} />
          </ProtectedRoute>
        }
      >
        <Route index element={<Home />} />
        <Route path="job-plan" element={<JobPlans />} />
        <Route path="main-sheet" element={<MainSheet />} />
        <Route path="daily-job-plan" element={<DailyJobPlan />} />
        <Route path="references" element={<References />} />
      </Route>

      {/* PFL */}
      <Route
        path="/pfl"
        element={
          <ProtectedRoute key="pfl" department={pfl}>
            <AppLayout department={pfl} />
          </ProtectedRoute>
        }
      >
        <Route index element={<PflHome />} />
        <Route path="job-plan" element={<JobPlans />} />
        <Route path="main-sheet" element={<MainSheet />} />
        <Route path="daily-job-plan" element={<DailyJobPlan />} />
        <Route path="references" element={<References />} />
      </Route>

      {/* Default route */}
      <Route path="/" element={<Navigate to="/departments" replace />} />
      <Route path="*" element={<Navigate to="/departments" replace />} />
    </Routes>
  );
}
