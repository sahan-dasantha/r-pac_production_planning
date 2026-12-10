import { Fragment, useEffect, useRef, useState } from "react";
import {
  addSheetRow,
  deleteSheetRow,
  deleteSheetRows,
  getBatchReport,
  updateSheetRow,
} from "../api/jobs";
import { errorMessage } from "../utils/errors";
import { isoToDisplay } from "../utils/dates";
import "./SheetTable.css";

const PAGE_SIZE = 50; // rows shown at a time
const UNDO_SECONDS = 20; // Undo delete option timeout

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

// "+ Add new work ticket": the form never asks for these columns (the server
// fills the Department in), and always asks for FG Description, which the table
// itself hides, because an order cannot be planned without it.
const ADD_SKIP = new Set(["department"]);
const ADD_REQUIRED = new Set(["so_number", "reference_name", "quantity"]);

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
 *  - After a delete, an Undo bar is shown for UNDO_SECONDS seconds. The rows
 *    are hidden at once, but the real delete on the server only runs when
 *    the time is over. Undo cancels it.
 *
 * Props:
 *   batchId   - the sheet to show (an upload batch id). Nothing is shown for null.
 *   refreshKey - optional. Change it to load the table again (after an upload).
 *                The table then jumps to its last page, where new rows are added.
 *   onChanged - optional. Called after orders were edited or deleted, so the
 *               page can refresh its sheet list (planned / pending counts).
 */
export default function SheetTable({ batchId, onChanged, refreshKey = 0 }) {
  const [report, setReport] = useState(null); // { batch, total, columns, rows }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null); // the highlighted row

  // Rows ticked with the checkboxes (a Set of order ids)
  const [checked, setChecked] = useState(() => new Set());

  // Edit / delete one order
  const [notice, setNotice] = useState(""); // "saved" / "deleted" message
  const [rowError, setRowError] = useState(""); // a delete that failed
  const [editRow, setEditRow] = useState(null); // the row in the edit form
  const [draft, setDraft] = useState({}); // what is typed in the form
  const [fieldErrors, setFieldErrors] = useState({}); // {column key: message}
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  // The Balance box of the edit form: Quantity - FG. It is not saved on its own:
  // typing a Balance changes the FG (FG = Quantity - Balance), and the other way round.
  const [balanceDraft, setBalanceDraft] = useState("");

  // ---------- Add a new work ticket (a new row) ----------
  const [addOpen, setAddOpen] = useState(false);
  const [addDraft, setAddDraft] = useState({}); // what is typed in the form
  const [addErrors, setAddErrors] = useState({}); // {column key: message}
  const [addFormError, setAddFormError] = useState("");
  const [addSaving, setAddSaving] = useState(false);

  // ---------- Undo the last delete ----------
  // The rows are hidden at once, but the server delete only runs after
  // UNDO_SECONDS. Undo cancels it. { rows: [...] } or null
  const [undo, setUndo] = useState(null);
  const pendingRef = useRef(null); // { batchId, rows, timer }
  const batchIdRef = useRef(batchId);
  batchIdRef.current = batchId;

  // ---------- Load the sheet whenever the chosen sheet changes ----------
  useEffect(() => {
    if (batchId === null || batchId === undefined) return;
    let cancelled = false; // ignore a late answer if the user already moved on
    setLoading(true);
    setError("");
    setSearch("");
    // After an upload (refreshKey > 0) show the LAST page: the new rows are at the bottom.
    setPage(refreshKey > 0 ? Number.MAX_SAFE_INTEGER : 1);
    setSelectedId(null); // a different sheet starts with nothing highlighted
    setChecked(new Set()); // ... and nothing ticked
    setNotice("");
    setUndo(null);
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
  }, [batchId, refreshKey]);

  // The Escape key closes the edit form
  useEffect(() => {
    if (!editRow) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !saving) setEditRow(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editRow, saving]);

  // The Escape key closes the "add new work ticket" form
  useEffect(() => {
    if (!addOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape" && !addSaving) setAddOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen, addSaving]);

  // If the planner switches sheet or leaves the page while an Undo is still
  // waiting, finish that delete now (quietly) so it is not lost.
  useEffect(() => {
    return () => {
      commitPending(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchId]);

  if (batchId === null || batchId === undefined) return null;

  const allRows = report?.rows ?? [];

  // The "No." column counts the rows that are in the table now: 1, 2, 3 ...
  // So after a delete (or an undo) the numbers are always in order, with no gaps.
  // A search keeps each row's number from the whole sheet.
  const rowNumber = new Map(allRows.map((r, i) => [r.id, i + 1]));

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
  // Calculated columns (Balance) are marked readonly by the server.
  const editable = columns.filter(
    (c) => c.kind !== "status" && c.key !== "so_number" && !c.readonly,
  );

  // ---------- Edit one order ----------
  function startEdit(row) {
    const values = {};
    editable.forEach((c) => {
      values[c.key] = String(row[c.key] ?? "");
    });
    setDraft(values);
    setBalanceDraft(balanceOf(values));
    setFieldErrors({});
    setFormError("");
    setNotice("");
    setRowError("");
    setEditRow(row);
  }

  // Balance = Quantity - FG (empty while the FG or the quantity is not filled in).
  function balanceOf(values) {
    const qty = Number(values.quantity);
    if (values.fg === "" || values.fg === undefined) return "";
    if (values.quantity === "" || !Number.isFinite(qty)) return "";
    return String(qty - Number(values.fg));
  }

  // A box of the edit form was changed. FG and Quantity also update the Balance box.
  function changeDraft(key, value) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    if (key === "fg" || key === "quantity") setBalanceDraft(balanceOf(next));
  }

  // The Balance box was changed: the FG becomes Quantity - Balance.
  function changeBalance(text) {
    setBalanceDraft(text);
    const trimmed = text.trim();
    if (trimmed === "") {
      setDraft((prev) => ({ ...prev, fg: "" })); // no balance = FG unknown
      return;
    }
    const qty = Number(draft.quantity);
    if (
      /^-?\d+$/.test(trimmed) &&
      draft.quantity !== "" &&
      Number.isFinite(qty)
    ) {
      setDraft((prev) => ({ ...prev, fg: String(qty - Number(trimmed)) }));
    }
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

  // ---------- Add one new work ticket ----------
  // Only on the table of ALL sheets (the Home tab). The server lists every
  // column of the Planning Report in report.all_columns.
  const canAdd = batchId === "all" && Boolean(report?.all_columns);
  const addColumns = (report?.all_columns ?? []).filter(
    (c) =>
      !ADD_SKIP.has(c.key) &&
      (!HIDDEN_COLUMNS.has(c.key) || c.key === "reference_name"),
  );

  function openAdd() {
    const values = {};
    addColumns.forEach((c) => {
      values[c.key] = "";
    });
    setAddDraft(values);
    setAddErrors({});
    setAddFormError("");
    setNotice("");
    setRowError("");
    setAddOpen(true);
  }

  async function saveAdd(e) {
    e.preventDefault();
    if (addSaving) return;
    setAddSaving(true);
    setAddErrors({});
    setAddFormError("");
    try {
      const data = await addSheetRow(addDraft);
      // Load the table again (a column with no data before may have to appear).
      try {
        setReport(await getBatchReport(batchId));
      } catch {
        setReport((prev) =>
          prev
            ? { ...prev, total: prev.total + 1, rows: [...prev.rows, data.row] }
            : prev,
        );
      }
      setAddOpen(false);
      setSearch("");
      setPage(Number.MAX_SAFE_INTEGER); // the last page: the new row is at the bottom
      setSelectedId(data.row.id); // highlight it
      setNotice(
        `Work ticket ${data.row.so_number} added at the bottom of the table. It is also in the Sales orders of the Job Plans tab.`,
      );
      onChanged?.();
    } catch (err) {
      const body = err.response?.data;
      if (body?.errors) setAddErrors(body.errors);
      setAddFormError(
        body?.detail ?? errorMessage(err, "Could not add the work ticket"),
      );
    } finally {
      setAddSaving(false);
    }
  }

  // ---------- Delete with Undo ----------

  // Put hidden rows back into the table in their original order.
  function restoreRows(rowsBack) {
    setReport((prev) =>
      prev
        ? {
            ...prev,
            total: prev.total + rowsBack.length,
            rows: [...prev.rows, ...rowsBack].sort(
              (a, b) => a.position - b.position,
            ),
          }
        : prev,
    );
  }

  // Really delete the pending rows on the server.
  // `quiet` = the user already left this sheet: no messages, no restoring.
  async function commitPending(quiet = false) {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current = null;
    setUndo(null);

    const ids = p.rows.map((r) => r.id);
    try {
      const data =
        ids.length === 1
          ? await deleteSheetRow(p.batchId, ids[0])
          : await deleteSheetRows(p.batchId, ids);
      if (!quiet) {
        const kept =
          ids.length === 1
            ? data?.kept_plan
              ? 1
              : 0
            : (data?.kept_plans ?? 0);
        setNotice(
          ids.length === 1
            ? kept
              ? `${p.rows[0].so_number} deleted. Its saved job plan was kept: find it on the Job plans tab under "Plans of deleted sheets".`
              : `${p.rows[0].so_number} deleted from the table.`
            : `${count(ids.length)} orders deleted from the table.` +
                (kept > 0
                  ? ` ${count(kept)} saved job plan${kept === 1 ? "" : "s"} kept: find ${kept === 1 ? "it" : "them"} on the Job plans tab under "Plans of deleted sheets".`
                  : ""),
        );
      }
      onChanged?.();
    } catch (err) {
      if (!quiet && p.batchId === batchIdRef.current) {
        restoreRows(p.rows); // the server refused: show the rows again
        setRowError(errorMessage(err, "Could not delete the order(s)"));
      }
    }
  }

  // Hide the rows now, delete them for real after UNDO_SECONDS.
  function scheduleDelete(rowsToDelete) {
    commitPending(); // an earlier pending delete is finished first
    const gone = new Set(rowsToDelete.map((r) => r.id));

    setReport((prev) =>
      prev
        ? {
            ...prev,
            total: prev.total - rowsToDelete.length,
            rows: prev.rows.filter((r) => !gone.has(r.id)),
          }
        : prev,
    );
    if (gone.has(selectedId)) setSelectedId(null);
    setChecked((prev) => {
      const next = new Set(prev);
      gone.forEach((id) => next.delete(id));
      return next;
    });
    setNotice("");
    setRowError("");

    pendingRef.current = {
      batchId,
      rows: rowsToDelete,
      timer: setTimeout(() => commitPending(), UNDO_SECONDS * 1000),
    };
    setUndo({ rows: rowsToDelete });
  }

  function handleUndo() {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current = null;
    setUndo(null);
    restoreRows(p.rows);
    setNotice(
      `${count(p.rows.length)} order${p.rows.length === 1 ? "" : "s"} restored.`,
    );
  }

  // ---------- Delete one order from this sheet ----------
  function removeRow(row) {
    const ok = window.confirm(
      `Delete order ${row.so_number} from "${report.batch.filename}"?\n\nThe order is removed from the table. You can undo for ${UNDO_SECONDS} seconds.`,
    );
    if (!ok) return;
    scheduleDelete([row]);
  }

  // ---------- Delete all the ticked orders ----------
  function removeChecked() {
    if (checked.size === 0) return;
    const ok = window.confirm(
      `Delete ${count(checked.size)} selected order${checked.size === 1 ? "" : "s"} from "${report.batch.filename}"?\n\nThe orders are removed from the table. You can undo for ${UNDO_SECONDS} seconds.`,
    );
    if (!ok) return;
    scheduleDelete(allRows.filter((r) => checked.has(r.id)));
  }

  // ---------- Search, then cut out the current page ----------
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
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
      <div className="sheet-table-head" style={{ display: "block" }}>
        {/* 1. The title, with the search box right next to it */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <h2 style={{ margin: 0 }}>Sheet contents</h2>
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

        {/* 2. The sheet name and counts on the left, the "add" button on the right */}
        {report && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 16,
              flexWrap: "wrap",
            }}
          >
            <p className="sheet-table-sub">
              {report.batch.filename} · {count(report.total)} orders ·{" "}
              {columns.length - 1} columns
            </p>
            {canAdd && (
              <button type="button" onClick={openAdd}>
                + Add new work ticket
              </button>
            )}
          </div>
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
      {/* Floating Undo bar: fixed to the screen so it is visible wherever
          the page is scrolled */}
      {undo && (
        <div
          role="status"
          style={{
            position: "fixed",
            left: "50%",
            bottom: 24,
            transform: "translateX(-50%)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "12px 18px",
            background: "#222",
            color: "#fff",
            borderRadius: 8,
            boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          }}
        >
          <span>
            {undo.rows.length === 1
              ? `Order ${undo.rows[0].so_number} deleted.`
              : `${count(undo.rows.length)} orders deleted.`}
          </span>
          <button
            type="button"
            onClick={handleUndo}
            style={{
              background: "#fff",
              color: "#222",
              border: "none",
              borderRadius: 6,
              padding: "6px 14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Undo
          </button>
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
                    className="sheet-link-btn"
                    onClick={selectAllRows}
                  >
                    Select all {count(rows.length)} rows
                  </button>
                )}
              <span className="sheet-selbar-spacer" />
              <button
                type="button"
                className="secondary"
                onClick={() => setChecked(new Set())}
              >
                Clear selection
              </button>
              <button
                type="button"
                className="sheet-selbar-delete"
                onClick={removeChecked}
              >
                Delete selected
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
                      <label className="sheet-rownum">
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
                    <th className="sheet-actions-col">Actions</th>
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
                            className="sheet-rownum"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isTicked}
                              onChange={() => toggleChecked(row.id)}
                              aria-label={`Select order ${row.so_number}`}
                            />
                            <span>{rowNumber.get(row.id)}</span>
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
                        <td className="sheet-actions-col">
                          <button
                            type="button"
                            className="secondary sheet-row-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEdit(row);
                            }}
                            aria-label={`Edit order ${row.so_number}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="secondary sheet-row-btn sheet-row-btn-danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeRow(row);
                            }}
                            aria-label={`Delete order ${row.so_number}`}
                          >
                            Delete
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
              {report.batch.filename} · row {rowNumber.get(editRow.id)}
            </p>

            <div className="sheet-modal-grid">
              {editable.map((c, i) => (
                <Fragment key={c.key}>
                  <label className="sheet-field">
                    <span>{c.label}</span>
                    {c.key === "hold_status" ? (
                      // Hold/Unhold is a drop-down, so it cannot be mistyped.
                      <select
                        value={draft[c.key] ?? ""}
                        onChange={(e) => changeDraft(c.key, e.target.value)}
                        disabled={saving}
                      >
                        <option value=""></option>
                        <option value="Hold">Hold</option>
                        <option value="Unhold">Unhold</option>
                        {/* an older value that is neither: keep it selectable */}
                        {draft[c.key] &&
                          !["Hold", "Unhold"].includes(draft[c.key]) && (
                            <option value={draft[c.key]}>{draft[c.key]}</option>
                          )}
                      </select>
                    ) : (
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
                        onChange={(e) => changeDraft(c.key, e.target.value)}
                        autoFocus={i === 0}
                        disabled={saving}
                      />
                    )}
                    {fieldErrors[c.key] && (
                      <span className="sheet-field-error">
                        {fieldErrors[c.key]}
                      </span>
                    )}
                  </label>

                  {/* Balance = Quantity - FG. Editing it changes the FG. */}
                  {c.key === "fg" && (
                    <label className="sheet-field">
                      <span>Balance</span>
                      <input
                        type="number"
                        step="1"
                        value={balanceDraft}
                        onChange={(e) => changeBalance(e.target.value)}
                        disabled={saving}
                      />
                      {fieldErrors.fg && (
                        <span className="sheet-field-error">
                          {fieldErrors.fg}
                        </span>
                      )}
                    </label>
                  )}
                </Fragment>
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

      {/* The "Add new work ticket" form (a dialog over the page) */}
      {addOpen && (
        <div
          className="sheet-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !addSaving) setAddOpen(false);
          }}
        >
          <form
            className="sheet-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Add new work ticket"
            onSubmit={saveAdd}
          >
            <h3>Add new work ticket</h3>
            <p className="sheet-modal-sub">
              The new row is added at the bottom of the table and to the Sales
              orders of the Job Plans tab. Fields marked * are needed.
            </p>

            <div className="sheet-modal-grid">
              {addColumns.map((c, i) => (
                <label key={c.key} className="sheet-field">
                  <span>
                    {c.label}
                    {ADD_REQUIRED.has(c.key) ? " *" : ""}
                  </span>
                  {c.key === "hold_status" ? (
                    <select
                      value={addDraft[c.key] ?? ""}
                      onChange={(e) =>
                        setAddDraft((prev) => ({
                          ...prev,
                          [c.key]: e.target.value,
                        }))
                      }
                      disabled={addSaving}
                    >
                      <option value=""></option>
                      <option value="Hold">Hold</option>
                      <option value="Unhold">Unhold</option>
                    </select>
                  ) : (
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
                      value={addDraft[c.key] ?? ""}
                      onChange={(e) =>
                        setAddDraft((prev) => ({
                          ...prev,
                          [c.key]: e.target.value,
                        }))
                      }
                      autoFocus={i === 0}
                      disabled={addSaving}
                    />
                  )}
                  {addErrors[c.key] && (
                    <span className="sheet-field-error">
                      {addErrors[c.key]}
                    </span>
                  )}
                </label>
              ))}
            </div>

            {addFormError && (
              <div className="error" role="alert">
                {addFormError}
              </div>
            )}

            <div className="sheet-modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setAddOpen(false)}
                disabled={addSaving}
              >
                Cancel
              </button>
              <button type="submit" disabled={addSaving}>
                {addSaving ? "Adding..." : "Add work ticket"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
