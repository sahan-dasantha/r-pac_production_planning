import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { downloadMonthExcel } from "../api/files";
import { deleteJob, listJobs, restoreJobs } from "../api/jobs";
import ConfirmDeleteDialog from "../Components/ConfirmDeleteDialog";
import JobEditModal from "../Components/JobEditModal";
import { PflCells, PflHeadings } from "../Components/PflColumns";
import { isoToDisplay } from "../utils/dates";
import { errorMessage } from "../utils/errors";
import "./MainSheet.css";
import { basePath, currentSlug } from "../Config/Departments";

const PAGE_SIZE = 50; // the same number as JobPagination in the backend

// 1563 -> "1,563"
const fmt = (n) => n.toLocaleString("en-US");

// Same as fmt, but shows an empty cell when the value does not exist (yet).
// Used for FG and Balance, which are empty when the sheet has no FG column.
const fmtOrBlank = (n) =>
  n === null || n === undefined || n === ""
    ? ""
    : Number(n).toLocaleString("en-US");

// "2026-08-04" -> { year: 2026, month: 8 }, or null when there is no date.
// Also tolerates a full ISO string such as "2026-08-04T00:00:00Z" or "2026-08-04 10:00:00".
const parseMonth = (iso) => {
  if (!iso) return null;
  const datePart = String(iso).split("T")[0].split(" ")[0];
  const [year, month] = datePart.split("-").map(Number);
  return year && month ? { year, month } : null;
};

// The id of a month group, also sent to the backend: "2026-08", or "none".
const monthId = (iso) => {
  const p = parseMonth(iso);
  return p ? `${p.year}-${String(p.month).padStart(2, "0")}` : "none";
};

// The heading of a month group: "2026-08" -> "August 2026", "none" -> "No Date Provided".
const monthLabel = (id) =>
  id === "none"
    ? "No Date Provided"
    : new Date(
        Number(id.slice(0, 4)),
        Number(id.slice(5, 7)) - 1,
        1,
      ).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// Month groups, newest month first; the jobs without a date go last.
const compareMonthIds = (a, b) =>
  a === "none" ? 1 : b === "none" ? -1 : b.localeCompare(a);

// Today's date, e.g. "Monday, 23 November 2026" (read from the computer's clock).
const todayText = () =>
  new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

// A job is on hold when the sheet says "Hold" in the Hold/Unhold column.
const isHeld = (job) => (job.hold_status ?? "").trim().toLowerCase() === "hold";

/**
 * The Job plans tab.
 *
 * It lists EVERY saved job plan, together with the order details (SO number,
 * customer, FG ...) of the Home tab table. It is not tied to one Excel sheet:
 * removing a sheet from the Planning batch list on the Home tab never removes
 * anything from this list. The jobs are shown in one table per order place month.
 */
export default function Mainsheet() {
  // PFL has its own columns (the details of its Job breakdown panel)
  const isPfl = currentSlug() === "pfl";

  // ---------- Which jobs to show ----------
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState({
    count: 0,
    results: [],
    next: null,
    previous: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // The month being prepared for download, such as "2026-08" (null when none).
  const [downloadingMonth, setDownloadingMonth] = useState(null);

  // ---------- Edit / delete state ----------
  const [reload, setReload] = useState(0); // change it to re-fetch the list
  const [editing, setEditing] = useState(null); // the job open in the edit popup
  const [deleting, setDeleting] = useState(null); // the job in the delete popup
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [flash, setFlash] = useState(""); // "Job plan updated." message
  // ---------- Today's date (changes by itself when midnight passes) ----------
  const [today, setToday] = useState(todayText);
  useEffect(() => {
    const timer = setInterval(() => setToday(todayText()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // ---------- Undo the last delete ----------
  const [undo, setUndo] = useState(null); // { ids: [deleted job ids], message }
  const [undoBusy, setUndoBusy] = useState(false);

  // ---------- Multi-select + bulk delete ----------
  const [selectedIds, setSelectedIds] = useState(() => new Set()); // ticked job ids
  const [bulkOpen, setBulkOpen] = useState(false); // the "delete selected" popup
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState("");

  // ---------- Load the jobs whenever search or page changes ----------
  // No sheet is chosen: every job plan is listed.
  useEffect(() => {
    let cancelled = false; // ignore a late answer if the user already moved on
    setLoading(true);

    // Wait a moment while the planner is typing in the search box.
    const timer = setTimeout(
      () => {
        listJobs({ page, search: searchText.trim() })
          .then((d) => {
            if (!cancelled) {
              setData(d);
              setError("");
            }
          })
          .catch(() => {
            if (!cancelled) setError("Could not load the job plans");
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      },
      searchText ? 300 : 0,
    );

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchText, page, reload]);

  // Ticks only make sense for the rows on screen: clear them when the list changes.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [searchText, page]);

  // Hide the green message after 4 seconds.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(""), 4000);
    return () => clearTimeout(timer);
  }, [flash]);

  // ---------- after the edit popup saved successfully ----------
  function handleEdited(updated) {
    // Replace that one row right away, then fetch again so it matches the database.
    setData((d) => ({
      ...d,
      results: d.results.map((j) => (j.id === updated.id ? updated : j)),
    }));
    setEditing(null);
    setFlash("Job plan updated.");
    setReload((n) => n + 1);
  }

  // ---------- the user confirmed the delete ----------
  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await deleteJob(deleting.id);
    } catch (err) {
      // 404 means someone else already deleted it: the goal is reached anyway.
      if (err.response?.status !== 404) {
        setDeleteError(errorMessage(err, "Could not delete the job plan"));
        setDeleteBusy(false);
        return; // keep the popup open so the user can retry
      }
    }
    setDeleteBusy(false);
    setDeleting(null);
    setUndo({
      ids: [deleting.id],
      message:
        "Job plan deleted. The order is pending again on Plan Order  tab.",
    });

    // If that was the only job on this page, step back one page.
    if (data.results.length === 1 && page > 1) setPage(page - 1);
    else setReload((n) => n + 1);
  }

  // ---------- Tick rows and delete them together ----------
  // Only rows that are on the page right now count as selected.
  const selectedJobs = data.results.filter((j) => selectedIds.has(j.id));

  function toggleRow(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Toggle all rows within a specific month group
  function toggleGroup(jobs) {
    const allGroupSelected = jobs.every((j) => selectedIds.has(j.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allGroupSelected) {
        jobs.forEach((j) => next.delete(j.id));
      } else {
        jobs.forEach((j) => next.add(j.id));
      }
      return next;
    });
  }

  async function confirmBulkDelete() {
    const ids = selectedJobs.map((j) => j.id);
    setBulkBusy(true);
    setBulkError("");

    // One after another (not all at once), so the database is never overloaded.
    const failed = [];
    for (const id of ids) {
      try {
        await deleteJob(id);
      } catch (err) {
        // 404 = already deleted by someone else: the goal is reached anyway.
        if (err.response?.status !== 404) failed.push(id);
      }
    }
    setBulkBusy(false);

    const deletedIds = ids.filter((id) => !failed.includes(id));
    if (deletedIds.length > 0) {
      setUndo({
        ids: deletedIds,
        message: `${deletedIds.length} job plan${deletedIds.length === 1 ? "" : "s"} deleted. The orders are pending again on the Home tab.`,
      });
    }

    if (failed.length > 0) {
      // Keep the popup open with only the rows that could not be deleted.
      setSelectedIds(new Set(failed));
      setBulkError(
        `${failed.length} of ${ids.length} job plans could not be deleted. You can try again.`,
      );
      setReload((n) => n + 1);
      return;
    }

    setBulkOpen(false);
    setSelectedIds(new Set());
    // If the whole page was deleted, step back one page.
    if (ids.length === data.results.length && page > 1) setPage(page - 1);
    else setReload((n) => n + 1);
  }

  // ---------- Undo: bring the deleted job plans back ----------
  async function handleUndo() {
    if (!undo || undoBusy) return;
    setUndoBusy(true);
    setError("");
    try {
      const res = await restoreJobs(undo.ids);
      const n = res.restored.length;
      const skipped = res.skipped.length;
      setUndo(null);
      setFlash(
        skipped > 0
          ? `${n} restored, ${skipped} could not be restored: ${res.skipped[0].reason}`
          : `${n} job plan${n === 1 ? "" : "s"} restored.`,
      );
      setReload((x) => x + 1);
    } catch (err) {
      setError(errorMessage(err, "Could not restore the job plans"));
    } finally {
      setUndoBusy(false);
    }
  }

  // ---------- Download the Excel file of ONE month ----------
  // id = "2026-08", or "none" for the jobs without an order place date.
  async function handleDownload(id) {
    setDownloadingMonth(id);
    setError("");
    try {
      // 1. Ask the backend for the file (the login token is attached for us).
      const { blob, filename } = await downloadMonthExcel(id);

      // 2. Turn the file into a temporary link and click it,
      //    which makes the browser save the file.
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();

      // 3. Free the temporary link a moment later.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not download the file. Please try again.");
    } finally {
      setDownloadingMonth(null);
    }
  }

  // Group the jobs of this page by order place month: { "2026-08": [job, ...], ... }
  const groupedJobs = data.results.reduce((acc, job) => {
    const id = monthId(job.order_place_date);
    if (!acc[id]) acc[id] = [];
    acc[id].push(job);
    return acc;
  }, {});
  // Newest month first, "No Date Provided" last.
  const monthGroups = Object.entries(groupedJobs).sort(([a], [b]) =>
    compareMonthIds(a, b),
  );

  const pages = Math.max(1, Math.ceil(data.count / PAGE_SIZE));
  const searching = searchText.trim() !== "";
  const noJobs = !loading && !error && data.count === 0;

  return (
    <>
      {/* Title and job count */}
      <div className="page-head">
        <div>
          <h2>Main Sheet</h2>
          <p className="page-sub" style={{ fontWeight: 600 }}>
            {today}
          </p>
          <p className="page-sub">
            {loading && data.count === 0
              ? "Loading..."
              : `${fmt(data.count)} planned ${data.count === 1 ? "job" : "jobs"}`}
          </p>
        </div>
      </div>

      {/* Search box */}
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search SO, reference, customer or machine..."
          aria-label="Search job plans"
          autoComplete="off"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {error && <div className="error">{error}</div>}
      {flash && (
        <div className="flash" role="status">
          {flash}
        </div>
      )}
      {undo && (
        <div
          className="flash"
          role="status"
          style={{ display: "flex", alignItems: "center", gap: 12 }}
        >
          <span>{undo.message}</span>
          <button
            type="button"
            className="secondary"
            onClick={handleUndo}
            disabled={undoBusy}
          >
            {undoBusy ? "Restoring..." : "Undo"}
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Dismiss"
            onClick={() => setUndo(null)}
            disabled={undoBusy}
          >
            ✕
          </button>
        </div>
      )}

      {/* Empty state */}
      {noJobs && (
        <div className="empty-jobs">
          {searching ? (
            "No job plans match your search."
          ) : (
            <>
              No job plans yet.{" "}
              <Link to={`${basePath()}/job-plan`}>Plan the orders.</Link>
            </>
          )}
        </div>
      )}

      {/* Shown while at least one row is ticked */}
      {selectedJobs.length > 0 && (
        <div
          className="selection-bar"
          role="status"
          style={{ display: "flex", alignItems: "center", gap: "10px" }}
        >
          <strong>{fmt(selectedJobs.length)} selected</strong>
          <span style={{ flex: 1 }}></span>
          <button
            type="button"
            className="secondary"
            onClick={() => setSelectedIds(new Set())}
          >
            Clear selection
          </button>
          <button
            type="button"
            className="secondary danger"
            onClick={() => {
              setBulkError("");
              setBulkOpen(true);
            }}
          >
            Delete selected
          </button>
        </div>
      )}

      {/* Render a separate table for each month */}
      {monthGroups.map(([id, jobs]) => {
        const label = monthLabel(id); // "August 2026"
        // Check if all jobs in this specific month group are selected
        const allGroupSelected =
          jobs.length > 0 && jobs.every((j) => selectedIds.has(j.id));

        return (
          <div key={id} style={{ marginBottom: "32px" }}>
            {/* The month label. Its look (theme colours) is .month-label in MainSheet.css */}
            <h3 className="month-label">{label}</h3>

            <div className="table-scroll">
              <table className="jobs-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label={`Select all rows for ${label}`}
                        checked={allGroupSelected}
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              jobs.some((j) => selectedIds.has(j.id)) &&
                              !allGroupSelected;
                        }}
                        onChange={() => toggleGroup(jobs)}
                        style={{
                          width: 18,
                          height: 18,
                          padding: 0,
                          margin: 0,
                          cursor: "pointer",
                        }}
                      />
                    </th>
                    {isPfl ? (
                      <PflHeadings />
                    ) : (
                      <>
                        <th>Last updated date</th>
                        <th>Current Stage</th>
                        <th>Docket Stage</th>
                        <th>SO Number</th>
                        <th>Order Type</th>
                        <th className="num">Quantity</th>
                        <th className="num">FG</th>
                        <th className="num">Balance</th>
                        <th className="num">NOC</th>
                        <th>References</th>
                        <th>Customer</th>
                        <th>Order place date</th>
                        <th className="num">Value</th>
                        <th className="num">Impression</th>
                        <th className="num">Total Impression</th>
                        <th className="num">UP Plan</th>
                        <th className="num">No of Colours</th>
                        <th className="num">No of Sides</th>
                        <th className="num">Total Clicks</th>
                        <th>Machine</th>
                        <th>Hold/Unhold</th>
                      </>
                    )}
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr
                      key={job.id}
                      className={
                        [
                          isHeld(job) ? "on-hold" : "",
                          selectedIds.has(job.id) ? "ticked" : "",
                        ]
                          .join(" ")
                          .trim() || undefined
                      }
                    >
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${job.so_number}`}
                          checked={selectedIds.has(job.id)}
                          onChange={() => toggleRow(job.id)}
                          style={{
                            width: 18,
                            height: 18,
                            padding: 0,
                            margin: 0,
                            cursor: "pointer",
                          }}
                        />
                      </td>
                      {isPfl ? (
                        <PflCells job={job} />
                      ) : (
                        <>
                          {/* Changes whenever the plan is saved: edited, held/unheld, restored.
                              Hovering shows the exact date and time. */}
                          <td title={new Date(job.updated_at).toLocaleString()}>
                            {job.updated_at
                              ? new Date(job.updated_at).toLocaleDateString(
                                  "en-GB",
                                )
                              : ""}
                          </td>
                          <td>{job.current_stage ?? ""}</td>
                          <td>{job.docket_stage ?? ""}</td>
                          {/* Hovering the SO number shows who planned it and when */}
                          <td
                            title={`Planned by ${job.created_by} on ${new Date(
                              job.created_at,
                            ).toLocaleString()}`}
                          >
                            {job.so_number}
                          </td>
                          <td>{job.order_type}</td>
                          <td className="num">{fmt(job.quantity)}</td>
                          <td className="num">{fmtOrBlank(job.fg)}</td>
                          <td className="num">{fmtOrBlank(job.balance)}</td>
                          <td className="num">{fmt(job.noc)}</td>
                          <td className="ref">{job.reference_name}</td>
                          <td>{job.customer}</td>
                          <td>
                            {job.order_place_date
                              ? isoToDisplay(job.order_place_date)
                              : ""}
                          </td>
                          <td className="num">
                            {job.value.toLocaleString("en-US", {
                              maximumFractionDigits: 2,
                            })}
                          </td>
                          <td className="num">{fmt(job.impressions)}</td>
                          <td className="num">{fmt(job.total_impressions)}</td>
                          <td className="num">{fmt(job.ups)}</td>
                          <td className="num">{fmt(job.colours)}</td>
                          <td className="num">{fmt(job.sides)}</td>
                          <td className="num total">{fmt(job.total_clicks)}</td>
                          <td>{job.machine}</td>
                          <td>{job.hold_status ?? ""}</td>
                        </>
                      )}
                      <td className="row-actions">
                        <button
                          className="secondary"
                          onClick={() => setEditing(job)}
                        >
                          Edit
                        </button>
                        <button
                          className="secondary danger-text"
                          onClick={() => {
                            if (
                              selectedIds.has(job.id) &&
                              selectedJobs.length > 1
                            ) {
                              // this row is ticked together with others: delete all ticked rows
                              setBulkError("");
                              setBulkOpen(true);
                            } else {
                              setDeleteError("");
                              setDeleting(job);
                            }
                          }}
                        >
                          {selectedIds.has(job.id) && selectedJobs.length > 1
                            ? `Delete (${fmt(selectedJobs.length)})`
                            : "Delete"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="month-foot">
              <button
                type="button"
                onClick={() => handleDownload(id)}
                disabled={downloadingMonth !== null || searching}
                title={
                  searching
                    ? "Clear the search to download this month"
                    : undefined
                }
              >
                {downloadingMonth === id
                  ? "Preparing..."
                  : `Download Excel: ${label}`}
              </button>
            </div>
          </div>
        );
      })}

      {/* Paging (50 job plans per page) */}
      {data.count > 0 && (
        <div className="pager">
          <button
            className="secondary"
            disabled={!data.previous || loading}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span>{loading ? "Loading..." : `Page ${page} of ${pages}`}</span>
          <button
            className="secondary"
            disabled={!data.next || loading}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
      )}

      {/* The two popups */}
      {editing && (
        <JobEditModal
          job={editing}
          onClose={() => setEditing(null)}
          onSaved={handleEdited}
        />
      )}
      {deleting && (
        <ConfirmDeleteDialog
          title="Delete this job plan?"
          note="It disappears from the Job plans table and the Excel download. The order becomes pending again, so it can be planned again. The deletion is recorded in the log."
          busy={deleteBusy}
          error={deleteError}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        >
          <span className="saved-ref">{deleting.so_number}</span>
          <br />
          {deleting.reference_name} · {deleting.machine} · Total clicks{" "}
          {fmt(deleting.total_clicks)}
        </ConfirmDeleteDialog>
      )}
      {bulkOpen && selectedJobs.length > 0 && (
        <ConfirmDeleteDialog
          title={`Delete ${fmt(selectedJobs.length)} job plan${selectedJobs.length === 1 ? "" : "s"}?`}
          note="They disappear from the Job plans table and the Excel download. The orders become pending again, so they can be planned again. Every deletion is recorded in the log."
          busy={bulkBusy}
          error={bulkError}
          onCancel={() => setBulkOpen(false)}
          onConfirm={confirmBulkDelete}
        >
          {selectedJobs.slice(0, 5).map((j) => (
            <div key={j.id}>
              <span className="saved-ref">{j.so_number}</span> ·{" "}
              {j.reference_name}
            </div>
          ))}
          {selectedJobs.length > 5 && (
            <div>and {fmt(selectedJobs.length - 5)} more</div>
          )}
        </ConfirmDeleteDialog>
      )}
    </>
  );
}
