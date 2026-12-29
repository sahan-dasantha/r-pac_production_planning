import { useEffect, useState } from "react";
import { api } from "../api/auth";
import * as jobsApi from "../api/jobs";
import JobEditModal from "../Components/JobEditModal";
import PflJobEditModal from "../Components/PflJobEditModal";
import ConfirmDeleteDialog from "../Components/ConfirmDeleteDialog";
import { errorMessage } from "../utils/errors";
import { isoToDisplay } from "../utils/dates";
import { currentSlug } from "../Config/Departments";
import { PFL_COLUMNS } from "../utils/pflColumns";
import "./DailyJobPlan.css";

// ---------------------------------------------------------------------
// Date helpers (all in the computer's LOCAL time, so a job planned at
// 2 AM in Sri Lanka is never moved to the previous day)
// ---------------------------------------------------------------------
const pad2 = (n) => String(n).padStart(2, "0");
const PURE_DATE = /^\d{4}-\d{2}-\d{2}$/;

// "2026-12-15" -> local Date (no timezone shift). Anything else -> new Date(...)
const parseDate = (value) => {
  if (!value) return new Date(NaN);
  const s = String(value).trim();
  if (PURE_DATE.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(s);
};

// Date -> "YYYY-MM-DD" using local time
const localIso = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

const toIsoDate = (value) => {
  if (!value) return "";
  const d = parseDate(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return localIso(d);
};

// Format e.g. "Tuesday, 15 December 2026"
const formatLongDate = (dateStr) => {
  if (!dateStr) return "";
  const d = parseDate(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

const plural = (n, word) =>
  `${Number(n || 0).toLocaleString("en-US")} ${word}${Number(n) === 1 ? "" : "s"}`;

// Matches "Tuesday, 15 December 2026", "15 December 2026", "2026-12-15", "15/12/2026", "Dec"
const matchesDateSearch = (dateStr, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const d = parseDate(dateStr);
  if (Number.isNaN(d.getTime())) {
    return String(dateStr).toLowerCase().includes(q);
  }

  const long = d
    .toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
    .toLowerCase();
  const iso = localIso(d).toLowerCase();
  const dmy = d.toLocaleDateString("en-GB").toLowerCase();

  return long.includes(q) || iso.includes(q) || dmy.includes(q);
};

// The date a job was planned on. created_at is when the job plan was made.
const plannedDateOf = (o) =>
  o?.planned_at ||
  o?.planned_date ||
  o?.planned_on ||
  o?.plan_date ||
  o?.created_at ||
  o?.date ||
  o?.updated_at ||
  "";

// ---------------------------------------------------------------------
// The columns of the View popup (and of the downloaded file).
// Same columns, same order as the Main Sheet table.
// PFL has its own list (utils/pflColumns.js); this one is for OFFSET.
//   get  -> the raw value of the job
//   show -> how it looks in the popup (optional)
//   num  -> right-aligned number column
// ---------------------------------------------------------------------
const isEmpty = (v) => v === null || v === undefined || v === "";
const fmtNum = (v) => (isEmpty(v) ? "" : Number(v).toLocaleString("en-US"));
const fmtMoney = (v) =>
  isEmpty(v)
    ? ""
    : Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtGbDate = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB");
};

const COLUMNS = [
  {
    label: "Last updated date",
    get: (j) => j.updated_at ?? "",
    show: (v) => fmtGbDate(v),
    csv: (v) => fmtGbDate(v),
  },
  { label: "Current Stage", get: (j) => j.current_stage ?? "" },
  { label: "Docket Stage", get: (j) => j.docket_stage ?? "" },
  { label: "SO Number", get: (j) => j.so_number ?? j.so_no ?? j.so ?? "" },
  { label: "Order Type", get: (j) => j.order_type ?? "" },
  {
    label: "Quantity",
    num: true,
    get: (j) => j.quantity ?? j.qty ?? "",
    show: fmtNum,
  },
  { label: "FG", num: true, get: (j) => j.fg ?? "", show: fmtNum },
  { label: "Balance", num: true, get: (j) => j.balance ?? "", show: fmtNum },
  { label: "NOC", num: true, get: (j) => j.noc ?? "", show: fmtNum },
  {
    label: "References",
    ref: true,
    get: (j) => j.reference_name ?? j.reference?.name ?? j.reference ?? "",
  },
  { label: "Customer", get: (j) => j.customer ?? j.customer_name ?? "" },
  {
    label: "Order place date",
    get: (j) => j.order_place_date ?? "",
    show: (v) => (v ? isoToDisplay(v) : ""),
    csv: (v) => (v ? isoToDisplay(v) : ""),
  },
  { label: "Value", num: true, get: (j) => j.value ?? "", show: fmtMoney },
  {
    label: "Impression",
    num: true,
    get: (j) => j.impressions ?? "",
    show: fmtNum,
  },
  {
    label: "Total Impression",
    num: true,
    get: (j) => j.total_impressions ?? "",
    show: fmtNum,
  },
  { label: "UP Plan", num: true, get: (j) => j.ups ?? "", show: fmtNum },
  {
    label: "No of Colours",
    num: true,
    get: (j) => j.colours ?? j.colors ?? "",
    show: fmtNum,
  },
  { label: "No of Sides", num: true, get: (j) => j.sides ?? "", show: fmtNum },
  {
    label: "Total Clicks",
    num: true,
    get: (j) => j.total_clicks ?? "",
    show: fmtNum,
  },
  { label: "Machine", get: (j) => j.machine ?? j.default_machine ?? "" },
  { label: "Hold/Unhold", get: (j) => j.hold_status ?? "" },
];

// What the popup shows for one cell ("-" when empty)
const cellText = (col, job) => {
  const raw = col.get(job);
  const text = col.show ? col.show(raw) : raw;
  return isEmpty(text) ? "-" : text;
};

// Turn whatever the backend returns into [{ date, count, jobs }]
function normalizeDays(payload) {
  const arr = Array.isArray(payload)
    ? payload
    : (payload?.results ??
      payload?.files ??
      payload?.days ??
      payload?.dates ??
      []);

  if (!Array.isArray(arr)) return [];

  return arr
    .map((item) => {
      if (typeof item === "string") {
        return { date: item, count: 0, jobs: [] };
      }
      const date =
        item.date ??
        item.day ??
        item.planned_date ??
        item.plan_date ??
        item.planned_at ??
        item.file_date ??
        item.download_date ??
        "";
      const jobs = item.jobs ?? item.orders ?? item.plans ?? item.items ?? [];
      const count =
        item.count ??
        item.jobs_count ??
        item.total ??
        item.jobs_count ??
        jobs.length ??
        0;
      return { ...item, date, count, jobs };
    })
    .filter((d) => Boolean(d.date));
}

function groupOrdersByDate(orders) {
  const map = new Map();
  for (const o of orders || []) {
    if (o.status && o.status !== "planned") continue;
    const rawDate = plannedDateOf(o);
    if (!rawDate) continue;
    const iso = toIsoDate(rawDate);
    if (!iso) continue;
    if (!map.has(iso)) map.set(iso, []);
    map.get(iso).push(o);
  }
  return Array.from(map.entries())
    .map(([date, jobs]) => ({ date, count: jobs.length, jobs }))
    .sort((a, b) => parseDate(b.date) - parseDate(a.date));
}

function jobsFromResponse(payload) {
  if (Array.isArray(payload)) return payload;
  return (
    payload?.jobs ??
    payload?.orders ??
    payload?.plans ??
    payload?.results ??
    payload?.items ??
    []
  );
}

// Load EVERY job plan with the same call the Main Sheet tab uses (page by page).
async function loadAllJobPlans(isCancelled) {
  const all = [];
  let page = 1;
  while (page <= 200) {
    const d = await jobsApi.listJobs({ page, search: "" });
    if (isCancelled()) return all;
    const list = jobsFromResponse(d);
    if (Array.isArray(list)) all.push(...list);
    if (Array.isArray(d) || !d?.next) break;
    page += 1;
  }
  return all;
}

// Save a Blob as a file in the browser
function saveBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

/**
 * The Files tab: the jobs planned on each day.
 * Search by date, view the jobs of a day, or download the file.
 */
export default function Files() {
  const columns = currentSlug() === "pfl" ? PFL_COLUMNS : COLUMNS;
  // PFL edits only what the table shows
  const EditModal = currentSlug() === "pfl" ? PflJobEditModal : JobEditModal;

  const [days, setDays] = useState([]);
  const [allOrders, setAllOrders] = useState([]);
  const [workingEndpoint, setWorkingEndpoint] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // ---------- Date search ----------
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");

  // ---------- View modal ----------
  const [viewing, setViewing] = useState(null); // { date, jobs }
  const [viewLoading, setViewLoading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [downloadingDate, setDownloadingDate] = useState(null);

  // ---------- Edit / delete one row of the popup ----------
  const [editing, setEditing] = useState(null); // the job open in the edit form
  const [deleting, setDeleting] = useState(null); // the job waiting for "Delete?"
  const [busy, setBusy] = useState(false); // deleting or restoring
  const [deleteError, setDeleteError] = useState("");
  const [undo, setUndo] = useState(null); // id of the job just deleted
  const [notice, setNotice] = useState("");
  const [rowError, setRowError] = useState("");

  // Change the job list everywhere it is held: popup, date table and cache
  function changeJobs(change) {
    setAllOrders((list) => change(list));
    setViewing((v) => v && { ...v, jobs: change(v.jobs) });
    setDays((list) =>
      list
        .map((d) => {
          const before = d.jobs ?? [];
          const jobs = change(before);
          return { ...d, jobs, count: d.count - (before.length - jobs.length) };
        })
        .filter((d) => d.count > 0),
    );
  }

  function handleEdited(saved) {
    changeJobs((list) => list.map((j) => (j.id === saved.id ? saved : j)));
    setEditing(null);
    setRowError("");
    setNotice("Job plan updated.");
  }

  async function confirmDelete() {
    const { id } = deleting;
    setBusy(true);
    setDeleteError("");
    try {
      await jobsApi.deleteJob(id);
    } catch (err) {
      // 404 = already deleted by someone else: the goal is reached anyway
      if (err.response?.status !== 404) {
        setDeleteError(errorMessage(err, "Could not delete the job plan"));
        setBusy(false);
        return;
      }
    }
    changeJobs((list) => list.filter((j) => j.id !== id));
    setBusy(false);
    setDeleting(null);
    setRowError("");
    setNotice("Job plan deleted. The order is pending again.");
    setUndo(id);
  }

  async function handleUndo() {
    setBusy(true);
    setRowError("");
    try {
      const res = await jobsApi.restoreJobs([undo]);
      setUndo(null);
      if (res.skipped.length > 0) {
        setNotice("");
        setRowError(`Could not restore: ${res.skipped[0].reason}`);
        return;
      }
      // the restored plan has a new id, so load the plans again
      const orders = await loadAllJobPlans(() => false);
      const grouped = groupOrdersByDate(orders);
      setAllOrders(orders);
      setDays(grouped);
      setViewing(
        (v) =>
          v && {
            ...v,
            jobs: grouped.find((d) => d.date === toIsoDate(v.date))?.jobs ?? [],
          },
      );
      setNotice("Job plan restored.");
    } catch (err) {
      setRowError(errorMessage(err, "Could not restore the job plan"));
    } finally {
      setBusy(false);
    }
  }

  // ---------- Load planned days ----------
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError("");

      // 0) Most reliable: the same call the Main Sheet tab uses, grouped by day
      if (typeof jobsApi.listJobs === "function") {
        try {
          const orders = await loadAllJobPlans(() => cancelled);
          if (cancelled) return;
          setAllOrders(orders);
          setDays(groupOrdersByDate(orders));
          setWorkingEndpoint(null);
          setLoading(false);
          return;
        } catch {
          // fall through to the older ways below
        }
      }

      // 1) Try any helper exported by ../api/jobs whose name looks like files/days
      const helperNames = Object.keys(jobsApi);
      for (const name of helperNames) {
        const fn = jobsApi[name];
        if (
          typeof fn === "function" &&
          /^(get|list|fetch|search).*(file|day|date|planned)/i.test(name)
        ) {
          try {
            const res = await fn();
            const normalized = normalizeDays(res);
            if (
              Array.isArray(res) ||
              Array.isArray(res?.results) ||
              Array.isArray(res?.files) ||
              Array.isArray(res?.days)
            ) {
              if (!cancelled) {
                setDays(normalized);
                setWorkingEndpoint(null);
                setLoading(false);
              }
              return;
            }
          } catch {
            // try next helper
          }
        }
      }

      // 2) Try common REST endpoints
      const endpoints = [
        "/jobs/files/",
        "/jobs/planned-files/",
        "/jobs/plan-files/",
        "/jobs/files-by-date/",
        "/jobs/files-by-day/",
        "/jobs/planned/",
        "/jobs/planned-by-date/",
        "/jobs/days/",
        "/jobs/daily/",
        "/jobs/dates/",
        "/jobs/file-dates/",
        "/jobs/list-files/",
        "/jobs/file/",
        "/plans/files/",
        "/job-plans/files/",
        "/files/",
      ];

      for (const ep of endpoints) {
        try {
          const res = await api.get(ep);
          const normalized = normalizeDays(res.data);
          if (!cancelled) {
            setDays(normalized);
            setWorkingEndpoint(ep);
            setLoading(false);
          }
          return;
        } catch {
          // try next endpoint
        }
      }

      // 3) Fallback: load all orders and group the planned ones by date
      try {
        let orders = [];
        if (typeof jobsApi.listBatchOrders === "function") {
          orders = await jobsApi.listBatchOrders("all");
        } else {
          const res = await api.get("/jobs/");
          orders = jobsFromResponse(res.data);
        }
        const grouped = groupOrdersByDate(orders);
        if (!cancelled) {
          setAllOrders(orders);
          setDays(grouped);
          setWorkingEndpoint(null);
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setError("Could not load files");
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Get the jobs planned on one date
  async function fetchJobsForDate(dateValue) {
    const iso = toIsoDate(dateValue);

    const onThatDay = (o) =>
      (!o.status || o.status === "planned") &&
      toIsoDate(plannedDateOf(o)) === iso;

    // 1) Jobs we already loaded (fastest and always correct)
    if (allOrders.length > 0) {
      const local = allOrders.filter(onThatDay);
      if (local.length > 0) return local;
    }

    // 2) Try common date-filtered endpoints
    const candidates = [
      workingEndpoint ? { url: workingEndpoint, params: { date: iso } } : null,
      { url: "/jobs/files/", params: { date: iso } },
      { url: "/jobs/planned/", params: { date: iso } },
      { url: "/jobs/planned-files/", params: { date: iso } },
      { url: "/jobs/", params: { planned_date: iso } },
      { url: "/jobs/", params: { date: iso } },
    ].filter(Boolean);

    for (const c of candidates) {
      try {
        const res = await api.get(c.url, { params: c.params });
        const list = jobsFromResponse(res.data);
        if (Array.isArray(list) && list.length > 0) {
          // If the server ignored the date filter, keep only this day's jobs.
          const filtered = list.filter(onThatDay);
          if (filtered.length > 0) return filtered;
          // The server filtered already, but the rows carry no date field.
          if (list.every((o) => !plannedDateOf(o))) return list;
        }
      } catch {
        // try next
      }
    }

    return [];
  }

  const visibleDays = days.filter((d) =>
    matchesDateSearch(d.date, appliedQuery || query),
  );

  function handleSearch(e) {
    e.preventDefault();
    setAppliedQuery(query);
  }

  function handleClear() {
    setQuery("");
    setAppliedQuery("");
  }

  // ---------- View one day ----------
  async function handleView(day) {
    setUndo(null);
    setNotice("");
    setRowError("");
    setViewing({ date: day.date, jobs: day.jobs ?? [] });
    if (day.jobs && day.jobs.length > 0) return;

    setViewLoading(true);
    try {
      const jobs = await fetchJobsForDate(day.date);
      setViewing({ date: day.date, jobs });
    } catch {
      setViewing({ date: day.date, jobs: [] });
    } finally {
      setViewLoading(false);
    }
  }

  // ---------- Download one day ----------
  async function handleDownload(day) {
    setDownloadError("");
    setDownloadingDate(day.date);

    try {
      const dateValue = day.date;
      const iso = toIsoDate(dateValue);

      // 1) Build the file from this day's jobs (always has the right day's data)
      let jobs = day.jobs ?? [];
      if (!jobs.length) jobs = await fetchJobsForDate(dateValue);

      if (jobs.length > 0) {
        const headers = columns.map((c) => c.label);
        const rows = jobs.map((j) =>
          columns.map((c) => {
            const raw = c.get(j);
            return c.csv ? c.csv(raw) : (raw ?? "");
          }),
        );

        const csv = [headers, ...rows]
          .map((r) =>
            r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","),
          )
          .join("\r\n");

        // \uFEFF (BOM) makes Excel read the file as UTF-8
        const blob = new Blob(["\uFEFF" + csv], {
          type: "text/csv;charset=utf-8;",
        });
        saveBlob(blob, `jobs-${iso}.csv`);
        return;
      }

      // 2) No jobs found locally: ask the server for a ready-made file
      const candidates = [
        workingEndpoint
          ? { url: workingEndpoint, params: { date: iso, download: 1 } }
          : null,
        { url: "/jobs/files/download/", params: { date: iso } },
        { url: "/jobs/files/", params: { date: iso, download: 1 } },
        { url: "/jobs/files/", params: { date: iso, format: "xlsx" } },
        { url: "/jobs/download/", params: { date: iso } },
        { url: "/jobs/export/", params: { date: iso } },
        { url: "/jobs/planned/download/", params: { date: iso } },
        { url: `/jobs/files/${iso}/download/`, params: {} },
      ].filter(Boolean);

      for (const c of candidates) {
        try {
          const res = await api.get(c.url, {
            params: c.params,
            responseType: "blob",
          });
          const type = String(res.data?.type || "").toLowerCase();
          // An error page or a JSON list is not a file: skip it
          if (type.includes("json") || type.includes("html")) continue;
          if (res.data && res.data.size > 0) {
            saveBlob(new Blob([res.data]), `jobs-${iso}.xlsx`);
            return;
          }
        } catch {
          // try next
        }
      }

      setDownloadError("There are no jobs to download for this date");
    } catch {
      setDownloadError("Could not download the file");
    } finally {
      setDownloadingDate(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Daily Job Plan</h2>
          <p className="page-sub">The jobs planned on each day.</p>
        </div>
      </div>

      {/* Date search toolbar */}
      <form className="toolbar files-toolbar" onSubmit={handleSearch}>
        <input
          type="search"
          placeholder="Search date (e.g. 15 December 2026 or 2026-12-15)..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search by date"
        />
        <button type="submit">Search</button>
        {(query || appliedQuery) && (
          <button type="button" className="secondary" onClick={handleClear}>
            Clear
          </button>
        )}
      </form>

      {error && <div className="error">{error}</div>}
      {downloadError && <div className="error">{downloadError}</div>}

      <table className="files-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>View</th>
            <th>Download</th>
          </tr>
        </thead>
        <tbody>
          {visibleDays.map((day, i) => (
            <tr key={`${day.date}-${i}`}>
              <td>
                <div className="files-date">{formatLongDate(day.date)}</div>
                <div className="files-count">{plural(day.count, "job")}</div>
              </td>
              <td>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => handleView(day)}
                >
                  View
                </button>
              </td>
              <td>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => handleDownload(day)}
                  disabled={downloadingDate === day.date}
                >
                  {downloadingDate === day.date ? "Preparing..." : "Download"}
                </button>
              </td>
            </tr>
          ))}

          {loading && (
            <tr>
              <td colSpan="3" className="empty">
                Loading...
              </td>
            </tr>
          )}

          {!loading && visibleDays.length === 0 && (
            <tr>
              <td colSpan="3" className="empty">
                {query || appliedQuery
                  ? "No dates match your search."
                  : "No planned jobs yet."}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* View popup */}
      {viewing && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setViewing(null);
          }}
        >
          <div
            className="modal files-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Planned jobs"
          >
            <h2>{formatLongDate(viewing.date)}</h2>
            <p className="page-sub">{plural(viewing.jobs.length, "job")}</p>

            {notice && (
              <div className="flash files-notice" role="status">
                <span>{notice}</span>
                {undo !== null && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={handleUndo}
                    disabled={busy}
                  >
                    {busy ? "Restoring..." : "Undo"}
                  </button>
                )}
              </div>
            )}
            {rowError && <div className="error">{rowError}</div>}

            {/* This box scrolls left/right and up/down; the table inside is wider than the popup */}
            <div className="table-scroll">
              <table className="files-jobs">
                <thead>
                  <tr>
                    {columns.map((c) => (
                      <th key={c.label} className={c.num ? "num" : undefined}>
                        {c.label}
                      </th>
                    ))}
                    <th className="files-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {viewLoading ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="empty">
                        Loading...
                      </td>
                    </tr>
                  ) : viewing.jobs.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="empty">
                        No jobs for this date.
                      </td>
                    </tr>
                  ) : (
                    viewing.jobs.map((j, i) => (
                      <tr key={j.id ?? i}>
                        {columns.map((c) => (
                          <td
                            key={c.label}
                            title={c.title?.(j)}
                            className={
                              [c.num ? "num" : "", c.ref ? "ref" : ""]
                                .join(" ")
                                .trim() || undefined
                            }
                          >
                            {cellText(c, j)}
                          </td>
                        ))}
                        <td className="files-actions row-actions">
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => setEditing(j)}
                            disabled={busy || j.id === undefined}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="secondary danger-text"
                            onClick={() => {
                              setDeleteError("");
                              setDeleting(j);
                            }}
                            disabled={busy || j.id === undefined}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setViewing(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit and Delete popups: they open on top of the View popup */}
      <div className="files-over">
        {editing && (
          <EditModal
            job={editing}
            onClose={() => setEditing(null)}
            onSaved={handleEdited}
          />
        )}
        {deleting && (
          <ConfirmDeleteDialog
            title="Delete this job plan?"
            note="It is removed from the Daily Job Plan and the Main Sheet. The order becomes pending again, so it can be planned again."
            busy={busy}
            error={deleteError}
            onCancel={() => setDeleting(null)}
            onConfirm={confirmDelete}
          >
            <span className="saved-ref">{deleting.so_number}</span>
            <br />
            {deleting.reference_name}
          </ConfirmDeleteDialog>
        )}
      </div>
    </>
  );
}
