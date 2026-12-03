import { useEffect, useState } from "react";
import {
  deleteSheetRow,
  deleteSheetRows,
  getBatchReport,
  updateSheetRow,
} from "../api/jobs";
import { errorMessage } from "../utils/errors";
import { isoToDisplay } from "../utils/dates";
import "./SheetTable.css";

const PAGE_SIZE = 50; // rows shown at a time

// Columns that are NOT shown in this table. The keys are the field names
// from SHEET_COLUMNS in excel.py. The data is still saved and used for
// planning: this only hides the columns on the Home tab.
// To show a column again, delete its line. To hide another, add its key.
const HIDDEN_COLUMNS = new Set([
  "cs_person", // CS Person
  "customer_po_no", // Customer PO No
  "delivery_location", // Delivery Location
  "fg_code", // FG Code
  "reference_name", // FG Description
  "planned_delivery_date", // Planned Delivery Date
  "buyer_po", // Buyer PO
  "customer_material_no", // Customer Material No
  "unit_price", // Unit Price ($)
  "discount", // Discount (%)
  "line_total", // Line Total ($)
  "released_to_planning", // Work Ticket Released to Planning
  "received_by_planning", // Work Ticket Received by Planning
]);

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

// Which kind of <input> edits which kind of column.
const inputType = (kind) =>
  kind === "date" ? "date" : isNumber(kind) ? "number" : "text";

// Every typed word must appear somewhere in the row (any order, any case):
// "hirdaramani urgency" finds a Hirdaramani order with type CUSTOMER URGENCY.
// Only the columns that are shown are searched.
function matches(row, columns, words) {
  const text = columns
    .map((c) =>
      formatCell(c.kind, c.key === "status" ? row.status : row[c.key]),
    )
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

const count = (n) => n.toLocaleString("en-US");

/**
 * The uploaded Excel sheet as a table, for the Home page.
 *
 * It shows the columns of the Planning Report that the sheet had, except the
 * ones listed in HIDDEN_COLUMNS above. A column the sheet did not have is not
 * shown either (the server leaves it out).
 *
 *  - Click a row to highlight it (click it again to remove the highlight).
 *  - Tick the checkboxes to select rows, then "Delete selected".
 *  - Every row also has its own Edit and Delete buttons.
 *
 * Props:
 *   batchId   - the sheet to show (an upload batch id). Nothing is shown for null.
 *   onChanged - optional. Called after orders were edited or deleted, so the
 *               page can refresh its sheet list (planned / pending counts).
 */
export default function SheetTable({ batchId, onChanged }) {
  const [report, setReport] = useState(null); // { batch, total, columns, rows }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null); // the highlighted row

  // Rows ticked with the checkboxes (a Set of order ids)
  const [checked, setChecked] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false); // "Delete selected" running

  // Edit / delete one order
  const [notice, setNotice] = useState(""); // "saved" / "deleted" message
  const [rowError, setRowError] = useState(""); // a delete that failed
  const [busyId, setBusyId] = useState(null); // the row being deleted
  const [editRow, setEditRow] = useState(null); // the row in the edit form
  const [draft, setDraft] = useState({}); // what is typed in the form
  const [fieldErrors, setFieldErrors] = useState({}); // {column key: message}
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  // ---------- Load the sheet whenever the chosen sheet changes ----------
  useEffect(() => {
    if (batchId === null || batchId === undefined) return;
    let cancelled = false; // ignore a late answer if the user already moved on
    setLoading(true);
    setError("");
    setSearch("");
    setPage(1);
    setSelectedId(null); // a different sheet starts with nothing highlighted
    setChecked(new Set()); // ... and nothing ticked
    setNotice("");
    setRowError("");
    setEditRow(null);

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

  // The Escape key closes the edit form
  useEffect(() => {
    if (!editRow) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !saving) setEditRow(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editRow, saving]);

  if (batchId === null || batchId === undefined) return null;

  // True while any delete is running: every Edit / Delete button waits.
  const working = busyId !== null || bulkBusy;

  // Click (or Enter / Space) on a row. Clicking the same row again clears it.
  const toggleRow = (id) => setSelectedId((prev) => (prev === id ? null : id));

  // Tick or untick one row's checkbox.
  const toggleChecked = (id) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // The columns to show = the sheet's columns minus the hidden ones, with
  // "Plan status" moved to the front so it is the 2nd column (after "No.").
  const shown = report
    ? report.columns.filter((c) => !HIDDEN_COLUMNS.has(c.key))
    : [];
  const columns = [
    ...shown.filter((c) => c.kind === "status"),
    ...shown.filter((c) => c.kind !== "status"),
  ];

  // The columns the edit form offers. The status is set by planning, and the
  // work ticket number is the order's identity, so neither can be edited here.
  const editable = columns.filter(
    (c) => c.kind !== "status" && c.key !== "so_number",
  );

  // ---------- Edit one order ----------
  function startEdit(row) {
    const values = {};
    editable.forEach((c) => {
      values[c.key] = String(row[c.key] ?? "");
    });
    setDraft(values);
    setFieldErrors({});
    setFormError("");
    setNotice("");
    setRowError("");
    setEditRow(row);
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editRow || saving) return;

    // Send only what was changed.
    const changes = {};
    editable.forEach((c) => {
      const before = String(editRow[c.key] ?? "");
      if (draft[c.key] !== before) changes[c.key] = draft[c.key];
    });
    if (Object.keys(changes).length === 0) {
      setEditRow(null); // nothing changed
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setFormError("");
    try {
      const data = await updateSheetRow(batchId, editRow.id, changes);
      setReport((prev) =>
        prev
          ? {
              ...prev,
              rows: prev.rows.map((r) => (r.id === data.row.id ? data.row : r)),
            }
          : prev,
      );
      setEditRow(null);
      setNotice(
        data.plan_reset
          ? `${data.row.so_number} saved. Its job plan was removed because the quantity or reference changed, so the order is pending again.`
          : `${data.row.so_number} saved.`,
      );
      onChanged?.(); // the planned / pending counts may have changed
    } catch (err) {
      const body = err.response?.data;
      if (body?.errors) setFieldErrors(body.errors);
      setFormError(
        body?.detail ?? errorMessage(err, "Could not save the changes"),
      );
    } finally {
      setSaving(false);
    }
  }

  // ---------- Delete one order from this sheet ----------
  async function removeRow(row) {
    if (working) return;
    const ok = window.confirm(
      `Delete order ${row.so_number} from "${report.batch.filename}"?\n\nThe order is removed from this sheet only. If it has a saved job plan, the plan is kept. This cannot be undone.`,
    );
    if (!ok) return;

    setBusyId(row.id);
    setRowError("");
    setNotice("");
    try {
      const data = await deleteSheetRow(batchId, row.id);
      setReport((prev) =>
        prev
          ? {
              ...prev,
              total: prev.total - 1,
              rows: prev.rows.filter((r) => r.id !== row.id),
            }
          : prev,
      );
      if (selectedId === row.id) setSelectedId(null);
      setChecked((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      setNotice(
        data?.kept_plan
          ? `${row.so_number} deleted. Its saved job plan was kept: find it on the Job plans tab under "Plans of deleted sheets".`
          : `${row.so_number} deleted from this sheet.`,
      );
      onChanged?.();
    } catch (err) {
      setRowError(errorMessage(err, "Could not delete the order"));
    } finally {
      setBusyId(null);
    }
  }

  // ---------- Delete all the ticked orders ----------
  async function removeChecked() {
    if (working || checked.size === 0) return;
    const ids = [...checked];
    const ok = window.confirm(
      `Delete ${count(ids.length)} selected order${ids.length === 1 ? "" : "s"} from "${report.batch.filename}"?\n\nThe orders are removed from this sheet only. Saved job plans are kept. This cannot be undone.`,
    );
    if (!ok) return;

    setBulkBusy(true);
    setRowError("");
    setNotice("");
    try {
      const data = await deleteSheetRows(batchId, ids);
      const gone = new Set(ids);
      setReport((prev) =>
        prev
          ? {
              ...prev,
              total: prev.total - ids.length,
              rows: prev.rows.filter((r) => !gone.has(r.id)),
            }
          : prev,
      );
      if (gone.has(selectedId)) setSelectedId(null);
      setChecked(new Set());
      const kept = data?.kept_plans ?? 0;
      setNotice(
        `${count(ids.length)} order${ids.length === 1 ? "" : "s"} deleted from this sheet.` +
          (kept > 0
            ? ` ${count(kept)} saved job plan${kept === 1 ? "" : "s"} kept: find ${kept === 1 ? "it" : "them"} on the Job plans tab under "Plans of deleted sheets".`
            : ""),
      );
      onChanged?.();
    } catch (err) {
      setRowError(errorMessage(err, "Could not delete the selected orders"));
    } finally {
      setBulkBusy(false);
    }
  }

  // ---------- Search, then cut out the current page ----------
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const allRows = report?.rows ?? [];
  const rows = report
    ? allRows.filter((r) => words.length === 0 || matches(r, columns, words))
    : [];
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const first = (current - 1) * PAGE_SIZE;
  const visible = rows.slice(first, first + PAGE_SIZE);

  // The "select all" box in the heading works on the rows of the current page.
  const pageIds = visible.map((r) => r.id);
  const pageTicked = pageIds.filter((id) => checked.has(id)).length;
  const allPageTicked = pageIds.length > 0 && pageTicked === pageIds.length;
  const togglePage = () =>
    setChecked((prev) => {
      const next = new Set(prev);
      pageIds.forEach((id) => (allPageTicked ? next.delete(id) : next.add(id)));
      return next;
    });
  // Offered in the bar when the whole page is ticked but more rows match.
  const selectAllRows = () => setChecked(new Set(rows.map((r) => r.id)));

  return (
    <section className="sheet-table-card" aria-label="Uploaded sheet">
      <div className="sheet-table-head">
        <div>
          <h2>Sheet contents</h2>
          {report && (
            <p className="sheet-table-sub">
              {report.batch.filename} · {count(report.total)} orders ·{" "}
              {columns.length - 1} columns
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
              // Ticked rows could be hidden by the new search: start again,
              // so "Delete selected" never removes rows you cannot see.
              setChecked(new Set());
            }}
          />
        )}
      </div>

      {error && <div className="error">{error}</div>}
      {rowError && (
        <div className="error" role="alert">
          {rowError}
        </div>
      )}
      {notice && (
        <div className="sheet-table-notice" role="status">
          {notice}
        </div>
      )}
      {loading && <div className="sheet-table-empty">Loading the sheet...</div>}

      {report && !loading && (
        <>
          {/* The bar that appears while rows are ticked */}
          {checked.size > 0 && (
            <div className="sheet-table-selbar" role="status">
              <strong>{count(checked.size)} selected</strong>
              {allPageTicked &&
                rows.length > visible.length &&
                checked.size < rows.length && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={selectAllRows}
                    disabled={working}
                  >
                    Select all {count(rows.length)} rows
                  </button>
                )}
              <span className="spacer" />
              <button
                type="button"
                className="secondary"
                onClick={() => setChecked(new Set())}
                disabled={working}
              >
                Clear selection
              </button>
              <button
                type="button"
                className="selbar-delete"
                onClick={removeChecked}
                disabled={working}
              >
                {bulkBusy ? "Deleting..." : "Delete selected"}
              </button>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="sheet-table-empty">
              {allRows.length === 0
                ? "This sheet has no orders left."
                : "No orders match your search."}
            </div>
          ) : (
            <div className="sheet-table-scroll">
              <table className="sheet-table">
                <thead>
                  <tr>
                    <th className="num">
                      <label className="rownum">
                        <input
                          type="checkbox"
                          checked={allPageTicked}
                          ref={(el) => {
                            // the "some, but not all" dash
                            if (el)
                              el.indeterminate =
                                pageTicked > 0 && !allPageTicked;
                          }}
                          onChange={togglePage}
                          aria-label="Select all rows on this page"
                        />
                        <span>No.</span>
                      </label>
                    </th>
                    {columns.map((c) => (
                      <th
                        key={c.key}
                        className={isNumber(c.kind) ? "num" : undefined}
                      >
                        {c.label}
                      </th>
                    ))}
                    <th className="actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const isSelected = row.id === selectedId;
                    const isTicked = checked.has(row.id);
                    return (
                      <tr
                        key={row.id}
                        className={
                          [
                            isSelected ? "selected" : "",
                            isTicked ? "ticked" : "",
                          ]
                            .join(" ")
                            .trim() || undefined
                        }
                        aria-selected={isSelected}
                        tabIndex={0} // the row can be reached with Tab
                        onClick={() => toggleRow(row.id)}
                        onKeyDown={(e) => {
                          // Only when the row itself has the focus: Space on the
                          // checkbox and Enter on the buttons must work as usual.
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleRow(row.id);
                          }
                        }}
                      >
                        <td className="num">
                          {/* stopPropagation: ticking must not also highlight the row */}
                          <label
                            className="rownum"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isTicked}
                              onChange={() => toggleChecked(row.id)}
                              aria-label={`Select order ${row.so_number}`}
                            />
                            <span>{row.position}</span>
                          </label>
                        </td>
                        {columns.map((c) => {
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
                          // (only visible while the FG Description column is shown)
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
                        {/* Edit and Delete. stopPropagation keeps the click
                            from also highlighting the row. */}
                        <td className="actions">
                          <button
                            type="button"
                            className="secondary row-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEdit(row);
                            }}
                            disabled={working}
                            aria-label={`Edit order ${row.so_number}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="secondary row-btn row-btn-danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRow(row);
                            }}
                            disabled={working}
                            aria-label={`Delete order ${row.so_number}`}
                          >
                            {busyId === row.id ? "Deleting..." : "Delete"}
                          </button>
                        </td>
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
                : `Rows ${count(first + 1)}–${count(first + visible.length)} of ${count(rows.length)}`}
              {words.length > 0 && ` (filtered from ${count(allRows.length)})`}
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

      {/* The edit form (a dialog over the page) */}
      {editRow && (
        <div
          className="sheet-modal-backdrop"
          onMouseDown={(e) => {
            // a click on the dark area closes the form
            if (e.target === e.currentTarget && !saving) setEditRow(null);
          }}
        >
          <form
            className="sheet-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Edit order ${editRow.so_number}`}
            onSubmit={saveEdit}
          >
            <h3>Edit order {editRow.so_number}</h3>
            <p className="sheet-modal-sub">
              {report.batch.filename} · row {editRow.position}
            </p>

            <div className="sheet-modal-grid">
              {editable.map((c, i) => (
                <label key={c.key} className="sheet-field">
                  <span>{c.label}</span>
                  <input
                    type={inputType(c.kind)}
                    step={
                      c.kind === "money2" ||
                      c.kind === "money6" ||
                      c.kind === "percent"
                        ? "any"
                        : undefined
                    }
                    min={isNumber(c.kind) ? "0" : undefined}
                    value={draft[c.key] ?? ""}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [c.key]: e.target.value }))
                    }
                    autoFocus={i === 0}
                    disabled={saving}
                  />
                  {fieldErrors[c.key] && (
                    <span className="field-error">{fieldErrors[c.key]}</span>
                  )}
                </label>
              ))}
            </div>

            {formError && (
              <div className="error" role="alert">
                {formError}
              </div>
            )}

            <div className="sheet-modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setEditRow(null)}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
