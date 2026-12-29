// The six departments, in the order they appear on the selection page.
//
// `ready: true`  -> the department has its own pages (a path and tabs).
// `ready: false` -> the card opens a "Coming soon" page.
//
// To open another department later: set ready to true, give it a path, a
// description and tabs, and add its routes in App.jsx (copy the OFF SET block).

// Every page of the OFF SET department lives under this address.
export const OFFSET = "/offset";

// The department of the page that is open: "/pfl/job-plan" -> "pfl"
export const currentSlug = () =>
  window.location.pathname.split("/")[1] === "pfl" ? "pfl" : "offset";

export const basePath = () => `/${currentSlug()}`;

export const DEPARTMENTS = [
  {
    slug: "offset",
    name: "OFFSET",
    ready: true,
    path: OFFSET,
    description:
      "Upload order sheets, plan every order, review the job plans and keep the Main sheet.",
    tabs: [
      { to: OFFSET, label: "Home", end: true },
      { to: `${OFFSET}/job-plan`, label: "Job Plans" },
      { to: `${OFFSET}/main-sheet`, label: "Main Sheet", side: true },
      { to: `${OFFSET}/daily-job-plan`, label: "Daily Job Plan" },
      { to: `${OFFSET}/references`, label: "References", side: true },
    ],
  },
  { slug: "rfid", name: "RFID", ready: false },
  { slug: "flexo", name: "FLEXO", ready: false },
  {
    slug: "pfl",
    name: "PFL",
    ready: true,
    path: "/pfl",
    description:
      "Manage PFL production planning, orders and daily production activities.",
    tabs: [
      { to: "/pfl", label: "Home", end: true },
      { to: "/pfl/job-plan", label: "Job Plans" },
      { to: "/pfl/main-sheet", label: "Main Sheet", side: true },
      { to: "/pfl/daily-job-plan", label: "Daily Job Plan" },
      { to: "/pfl/references", label: "References", side: true },
    ],
  },
  { slug: "heat-transfer", name: "HEAT TRANSFER", ready: false },
  { slug: "thermal", name: "THERMAL", ready: false },
];

export const getDepartment = (slug) => DEPARTMENTS.find((d) => d.slug === slug);

// Where a department's card leads.
export const departmentPath = (d) => (d.ready ? d.path : `/d/${d.slug}`);

// ---- remembers the last department this computer opened ----
const LAST_KEY = "planner.department";

export function getLastDepartment() {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null; // storage is blocked: nothing is remembered
  }
}

export function saveLastDepartment(slug) {
  try {
    localStorage.setItem(LAST_KEY, slug);
  } catch {
    // ignore
  }
}
