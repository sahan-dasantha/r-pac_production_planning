// src/api/plannerApi.js
// Talks to the planner helper (planner_api.py) running on the same laptop.

const BASE_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:5001";

// Today's date as YYYY-MM-DD in the planner's own (local) time
function todayIso() {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

// Is the helper program running? (true / false)
export async function isHelperRunning() {
  try {
    const response = await fetch(`${BASE_URL}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

// Runs the planner. It can take up to about a minute.
//   file         : a NEW Excel file chosen by the planner (optional).
//                  Without it, the helper reuses the last uploaded sheet.
//   lastMaterial : "coated" or "uncoated" = what the 7-K printed last
//                  (the older words "coded" / "uncoded" are still accepted)
//   startDate    : "YYYY-MM-DD" (default: today)
//   excludeSo    : SO numbers the planner deleted. The helper leaves them out of the plan.
export async function runPlanner({
  file = null,
  lastMaterial = "uncoated",
  startDate = null,
  excludeSo = [],
} = {}) {
  const form = new FormData();
  if (file) form.append("file", file);
  form.append("last_material", lastMaterial);
  form.append("start_date", startDate || todayIso());
  form.append("exclude_so", JSON.stringify(excludeSo));

  let response;
  try {
    response = await fetch(`${BASE_URL}/api/plan`, {
      method: "POST",
      body: form,
    });
  } catch {
    throw new Error(
      "The planner helper is not running. Start it with: py planner_api.py",
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // the answer has no text
  }
  if (!response.ok)
    throw new Error(data?.error || "The planner could not make a plan.");
  return data;
}

// The last plan that was made (no new run). Returns null if there is none yet.
export async function getLatestPlan() {
  try {
    const response = await fetch(`${BASE_URL}/api/plan/latest`);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// Which Excel sheet the planner is using (the last one uploaded).
// Returns { has_file: false } or { has_file: true, filename, uploaded_at }.
export async function getPlanSource() {
  try {
    const response = await fetch(`${BASE_URL}/api/plan/source`);
    if (!response.ok) return { has_file: false };
    return await response.json();
  } catch {
    return { has_file: false };
  }
}

// Order inside one machine: by date, then by order in the day.
// Jobs without a date (waiting, needs decision) go to the end.
export function sortByDate(a, b) {
  const aHasDate = a.plan_date ? 0 : 1;
  const bHasDate = b.plan_date ? 0 : 1;
  if (aHasDate !== bHasDate) return aHasDate - bHasDate;
  if (a.plan_date !== b.plan_date) return a.plan_date < b.plan_date ? -1 : 1;
  return (a.order_in_day || 0) - (b.order_in_day || 0);
}

// Splits the list of jobs into one group per machine, each group sorted by date.
// Returns:  [ { machine: "7-K", jobs: [ ... ] }, ... ]
export function groupByMachine(jobs) {
  const groups = {};
  for (const job of jobs) {
    if (!groups[job.machine]) groups[job.machine] = [];
    groups[job.machine].push(job);
  }
  return Object.keys(groups)
    .sort()
    .map((machine) => ({ machine, jobs: groups[machine].sort(sortByDate) }));
}

// ---------- Reference table (reference number + machine -> coated / uncoated) ----------
// A row looks like: { reference, machine: "7-K", material: "coated" | "uncoated" | null, updated_at }
// The same reference can have a row for two machines (for example SM-52 and 7-K).

// All references. Give a machine name (for example "SM-52") to get only that machine.
export async function getReferences(machine = null) {
  const query = machine ? `?machine=${encodeURIComponent(machine)}` : "";
  const response = await fetch(`${BASE_URL}/api/references${query}`);
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Could not load the references.");
  return data.references;
}

// Adds a reference for a machine, or changes its material.
// material is required for the 7-K and can be null for other machines.
export async function saveReference(
  reference,
  material = null,
  machine = "7-K",
) {
  const response = await fetch(`${BASE_URL}/api/references`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reference, machine, material }),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Could not save the reference.");
  return data;
}

// Deletes one reference of one machine.
export async function deleteReference(reference, machine = "7-K") {
  const response = await fetch(`${BASE_URL}/api/references`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reference, machine }),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "Could not delete the reference.");
  return data;
}

// ---------- SM-52: the table (its columns come from the uploaded Excel sheet) ----------

// The one SM machine
export const SM_MACHINE = "SM-52";

// Sends the request. If the helper is not running, the planner gets a clear message.
async function smFetch(path, options) {
  try {
    return await fetch(`${BASE_URL}${path}`, options);
  } catch {
    throw new Error(
      "The planner helper is not running. Start it with: py planner_api.py",
    );
  }
}

async function readJson(response, fallbackMessage) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    // the answer has no text
  }
  if (!response.ok) {
    const error = new Error(data?.error || fallbackMessage);
    error.data = data || {}; // the full answer (for example the list of problems)
    throw error;
  }
  return data;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

// The columns of the SM table: [ { key, label, data_type: "number" | "text", sort_order } ]
// There are no fixed columns. The list is empty until an Excel sheet has been uploaded.
export async function getSmFields() {
  const data = await readJson(
    await smFetch("/api/sm-fields"),
    "Could not load the columns.",
  );
  return data.fields;
}

// Returns { fields: [...], details: [ { reference, machine, values: { key: value }, updated_at } ] }
export async function getSmDetails() {
  return readJson(
    await smFetch("/api/sm-details"),
    "Could not load the SM details.",
  );
}

// Adds a row, or changes only the values that are sent. Send null to clear a value.
// Example: saveSmDetails("FG_LEVIS_X", { pantone_number: "P-123" })
export async function saveSmDetails(reference, values) {
  return readJson(
    await smFetch("/api/sm-details", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ reference, values }),
    }),
    "Could not save the SM details.",
  );
}

// Upload an Excel sheet to the SM table.
//   mode "preview" saves nothing; mode "save" stores it (after the planner confirms).
//   options (all optional):
//     columns    : list of sheet column titles to keep, e.g. ["UP Plan", "No of Colours"]
//     machines   : list of machine names (from machines_in_sheet) whose rows are used
//     duplicates : "error" (default) | "first" | "last"
//     keyColumn  : title of the reference column, if it is not found automatically
export async function importSmSheet(
  file,
  machine = null,
  mode = "preview",
  options = {},
) {
  const form = new FormData();
  form.append("file", file);
  form.append("mode", mode);
  if (options.columns) form.append("columns", JSON.stringify(options.columns));
  if (options.machines)
    form.append("machines", JSON.stringify(options.machines));
  if (options.duplicates) form.append("duplicates", options.duplicates);
  if (options.keyColumn) form.append("key_column", options.keyColumn);
  return readJson(
    await fetch(`${BASE_URL}/api/references/import`, {
      method: "POST",
      body: form,
    }),
    "Could not read the Excel file.",
  );
}
// The Monte Carlo result (chance of finishing for each job). Returns null if there is none yet.
export async function getMonteCarlo() {
  try {
    const response = await fetch(`${BASE_URL}/api/monte-carlo`);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
// Deletes the kept Excel sheet, the last plan and the Monte Carlo result in the helper.
export async function clearPlanData() {
  let response;
  try {
    response = await fetch(`${BASE_URL}/api/plan/clear`, { method: "POST" });
  } catch {
    throw new Error(
      "The planner helper is not running. Start it with: py planner_api.py",
    );
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // the answer has no text
  }
  if (!response.ok)
    throw new Error(data?.error || "Could not delete the sheet.");
  return data;
}
