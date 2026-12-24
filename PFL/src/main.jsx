import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "./index.css";
import App from "./App.jsx";
import ScheduleProvider from "./context/ScheduleProvider.jsx";
import PlannerProvider from "./context/PlannerProvider.jsx";
import "./theme.css";
import "./responsive.css";
import "./dark.css";
import "./blue.css";
createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <ScheduleProvider>
        <PlannerProvider>
          <App />
        </PlannerProvider>
      </ScheduleProvider>
    </BrowserRouter>
  </StrictMode>,
);
