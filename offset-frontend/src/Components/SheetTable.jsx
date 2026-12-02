import { useEffect, useState } from "react";
import { getBatchReport } from "../api/jobs";
import { isoToDisplay } from "../utils/dates";
import "./SheetTable.css";

const PAGE_SIZE = 50; // rows shown at a time

const STATUS_LABEL = {
  pending: "Pending",
  planned: "Planned",
  skipped: "Skipped",
};

// How one cell is shown. `kind` comes from the server (see SHEET_COLUMNS in excel.py).
function formatCell(kind, value) {
  if (value === null || value === undefined || value === "") return ""; // empty cell
  switch (kind) {
    case "date": // 2026-08-04 -> 04/08/2026
      return isoToDisplay(value);
    case "int": // 2570 -> 2,570
      return value.toLocaleString("en-US");
    case "money2": // 22.87 -> 22.87, 1500 -> 1,500.00
    case "percent":
      return value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    case "money6": // unit prices are tiny: 0.0089 stays 0.0089
      return value.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      });
    case "status":
      return STATUS_LABEL[value] ?? value;
    default:
      return String(value);
  }
}

// Numbers line up on the right.
const isNumber = (kind) =>
  ["int", "money2", "money6", "percent"].includes(kind);

// Every typed word must appear somewhere in the row (any order, any case):
// "hirdaramani urgency" finds a Hirdaramani order with type CUSTOMER URGENCY.
function matches(row, columns, words) {
  const text = columns
    .map((c) =>
      formatCell(c.kind, c.key === "status" ? row.status : row[c.key]),
    )
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * The uploaded Excel sheet as a table, for the Home page.
 *
 * It shows every column of the Planning Report that the sheet had. A column
 * the sheet did not have is not shown (the server leaves it out), so a sheet
 * with fewer columns gives a narrower table.
 *
 * Click a row to highlight it. Click the same row again to remove the highlight.
 *
 * Props:
 *   batchId - the sheet to show (an upload batch id). Nothing is shown for null.
 */
export default function SheetTable({ batchId }) {
  const [report, setReport] = useState(null); // { batch, total, columns, rows }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null); // NEW: the highlighted row

  // ---------- Load the sheet whenever the chosen sheet changes ----------
  useEffect(() => {
    if (batchId === null || batchId === undefined) return;
    let cancelled = false; // ignore a late answer if the user already moved on
    setLoading(true);
    setError("");
    setSearch("");
    setPage(1);
    setSelectedId(null); // NEW: a different sheet starts with nothing highlighted

    getBatchReport(batchId)
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch(() => {
        if (!cancelled) {
          setReport(null);
          setError("Could not load the sheet.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [batchId]);

  if (batchId === null || batchId === undefined) return null;

  // NEW: click (or Enter / Space) on a row. Clicking the same row again clears it.
  const toggleRow = (id) => setSelectedId((prev) => (prev === id ? null : id));

  // ---------- Search, then cut out the current page ----------
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const allRows = report?.rows ?? [];
  const rows = report
    ? allRows.filter(
        (r) => words.length === 0 || matches(r, report.columns, words),
      )
    : [];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const first = (current - 1) * PAGE_SIZE;
  const visible = rows.slice(first, first + PAGE_SIZE);

  return (
    <section className="sheet-table-card" aria-label="Uploaded sheet">
      <div className="sheet-table-head">
        <div>
          <h2>Sheet contents</h2>
          {report && (
            <p className="sheet-table-sub">
              {report.batch.filename} · {report.total.toLocaleString("en-US")}{" "}
              orders · {report.columns.length - 1} columns
            </p>
          )}
        </div>
        {report && (
          <input
            type="search"
            placeholder="Search the sheet..."
            aria-label="Search the sheet"
            autoComplete="off"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        )}
      </div>

      {error && <div className="error">{error}</div>}
      {loading && <div className="sheet-table-empty">Loading the sheet...</div>}

      {report && !loading && (
        <>
          {rows.length === 0 ? (
            <div className="sheet-table-empty">
              No orders match your search.
            </div>
          ) : (
            <div className="sheet-table-scroll">
              <table className="sheet-table">
                <thead>
                  <tr>
                    <th className="num">No.</th>
                    {report.columns.map((c) => (
                      <th
                        key={c.key}
                        className={isNumber(c.kind) ? "num" : undefined}
                      >
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const selected = row.id === selectedId; // NEW
                    return (
                      <tr
                        key={row.id}
                        className={selected ? "selected" : undefined} // NEW
                        aria-selected={selected} // NEW
                        tabIndex={0} // NEW: the row can be reached with Tab
                        onClick={() => toggleRow(row.id)} // NEW
                        onKeyDown={(e) => {
                          // NEW: Enter or Space does the same as a click
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleRow(row.id);
                          }
                        }}
                      >
                        <td className="num">{row.position}</td>
                        {report.columns.map((c) => {
                          // Plan status: a small coloured word
                          if (c.kind === "status") {
                            return (
                              <td key={c.key}>
                                <span className={`st-tag ${row.status}`}>
                                  {STATUS_LABEL[row.status]}
                                </span>
                              </td>
                            );
                          }
                          // A reference that is not in the Main sheet yet is shown in red
                          const missing =
                            c.key === "reference_name" && row.ref_missing;
                          return (
                            <td
                              key={c.key}
                              className={
                                [
                                  isNumber(c.kind) ? "num" : "",
                                  missing ? "ref-missing" : "",
                                ]
                                  .join(" ")
                                  .trim() || undefined
                              }
                              title={
                                missing
                                  ? "Not in the Main sheet yet"
                                  : undefined
                              }
                            >
                              {formatCell(c.kind, row[c.key])}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="sheet-table-foot">
            <span>
              {rows.length === 0
                ? "0 rows"
                : `Rows ${(first + 1).toLocaleString("en-US")}–${(first + visible.length).toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")}`}
              {words.length > 0 &&
                ` (filtered from ${allRows.length.toLocaleString("en-US")})`}
            </span>
            <span className="sheet-table-note">
              Columns the sheet did not contain are not shown.
            </span>
            <span className="sheet-table-pager">
              <button
                type="button"
                className="secondary"
                disabled={current <= 1}
                onClick={() => setPage(current - 1)}
              >
                Previous
              </button>
              <span>
                Page {current} of {pages}
              </span>
              <button
                type="button"
                className="secondary"
                disabled={current >= pages}
                onClick={() => setPage(current + 1)}
              >
                Next
              </button>
            </span>
          </div>
        </>
      )}
    </section>
  );
}
