import { useEffect, useState } from "react";
import { api } from "../api/auth";
import * as jobsApi from "../api/jobs";
import "./Files.css";

// Format e.g. "Tuesday, 15 December 2026"
const formatLongDate = (dateStr) => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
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

const toIsoDate = (dateStr) => {
  if (!dateStr) return "";
  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(String(dateStr))) {
    return String(dateStr).slice(0, 10);
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toISOString().slice(0, 10);
};

// Matches "Tuesday, 15 December 2026", "15 December 2026", "2026-12-15", "15/12/2026", "Dec"
const matchesDateSearch = (dateStr, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const d = new Date(dateStr);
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
  const iso = d.toISOString().slice(0, 10).toLowerCase();
  const dmy = d.toLocaleDateString("en-GB").toLowerCase();

  return long.includes(q) || iso.includes(q) || dmy.includes(q);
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
    const rawDate =
      o.planned_at ||
      o.planned_date ||
      o.planned_on ||
      o.plan_date ||
      o.date ||
      o.updated_at;
    if (!rawDate) continue;
    const iso = toIsoDate(rawDate);
    if (!iso) continue;
    if (!map.has(iso)) map.set(iso, []);
    map.get(iso).push(o);
  }
  return Array.from(map.entries())
    .map(([date, jobs]) => ({ date, count: jobs.length, jobs }))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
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

/**
 * The Files tab: the jobs planned on each day.
 * Search by date, view the jobs of a day, or download the file.
 */
export default function Files() {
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

  // ---------- Load planned days ----------
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError("");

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

  async function fetchJobsForDate(dateValue) {
    const iso = toIsoDate(dateValue);

    // Try common date-filtered endpoints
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
        if (Array.isArray(list) && list.length > 0) return list;
      } catch {
        // try next
      }
    }

    // Fallback: filter already loaded orders
    if (allOrders.length > 0) {
      return allOrders.filter((o) => {
        if (o.status && o.status !== "planned") return false;
        const raw =
          o.planned_at ||
          o.planned_date ||
          o.planned_on ||
          o.plan_date ||
          o.date ||
          o.updated_at;
        return toIsoDate(raw) === iso;
      });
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
    setViewing({ date: day.date, jobs: day.jobs ?? [] });
    if (day.jobs && day.jobs.length > 0) return;

    setViewLoading(true);
    try {
      const jobs = await fetchJobsForDate(day.date);
      setViewing({ date: day.date, jobs });
    } finally {
      setViewLoading(false);
    }
  }

  // ---------- Download one day ----------
  async function handleDownload(day) {
    setDownloadError("");
    const dateValue = day.date;
    const iso = toIsoDate(dateValue);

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
        if (res.data && res.data.size > 0) {
          const url = window.URL.createObjectURL(new Blob([res.data]));
          const a = document.createElement("a");
          a.href = url;
          a.download = `jobs-${iso}.xlsx`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.URL.revokeObjectURL(url);
          return;
        }
      } catch {
        // try next
      }
    }

    // Fallback: generate a CSV from this day's jobs so Download still works
    try {
      let jobs = day.jobs ?? [];
      if (!jobs.length) jobs = await fetchJobsForDate(dateValue);

      const headers = [
        "Reference",
        "SO No",
        "Customer",
        "Machine",
        "UPs",
        "Colours",
        "Sides",
        "Quantity",
      ];
      const rows = jobs.map((j) => [
        j.reference_name ?? j.reference?.name ?? j.reference ?? "",
        j.so_number ?? j.so_no ?? j.so ?? "",
        j.customer ?? j.customer_name ?? "",
        j.machine ?? j.default_machine ?? "",
        j.ups ?? "",
        j.colours ?? j.colors ?? "",
        j.sides ?? "",
        j.quantity ?? j.qty ?? "",
      ]);

      const csv = [headers, ...rows]
        .map((r) =>
          r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","),
        )
        .join("\n");

      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `jobs-${iso}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setDownloadError("Could not download the file");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Files</h2>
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
          {visibleDays.map((day) => (
            <tr key={day.date}>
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
                >
                  Download
                </button>
              </td>
            </tr>
          ))}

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

            <div className="table-scroll">
              <table className="files-jobs">
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>SO No.</th>
                    <th>Customer</th>
                    <th>Machine</th>
                    <th className="num">UPs</th>
                    <th className="num">Colours</th>
                    <th className="num">Sides</th>
                    <th className="num">Quantity</th>
                  </tr>
                </thead>
                <tbody>
                  {viewLoading ? (
                    <tr>
                      <td colSpan="8" className="empty">
                        Loading...
                      </td>
                    </tr>
                  ) : viewing.jobs.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="empty">
                        No jobs for this date.
                      </td>
                    </tr>
                  ) : (
                    viewing.jobs.map((j, i) => (
                      <tr key={j.id ?? i}>
                        <td className="ref">
                          {j.reference_name ??
                            j.reference?.name ??
                            j.reference ??
                            "-"}
                        </td>
                        <td>{j.so_number ?? j.so_no ?? j.so ?? "-"}</td>
                        <td>{j.customer ?? j.customer_name ?? "-"}</td>
                        <td>{j.machine ?? j.default_machine ?? "-"}</td>
                        <td className="num">{j.ups ?? "-"}</td>
                        <td className="num">{j.colours ?? j.colors ?? "-"}</td>
                        <td className="num">{j.sides ?? "-"}</td>
                        <td className="num">{j.quantity ?? j.qty ?? "-"}</td>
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
    </>
  );
}
