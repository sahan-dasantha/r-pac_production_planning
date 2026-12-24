import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { deleteBatch, listBatches, uploadBatch } from "../api/jobs";
import UploadPanel from "../Components/UploadPanel";
import { errorMessage } from "../utils/errors";
import { basePath, currentSlug, getDepartment } from "../Config/Departments";
import { getSelectedBatch, saveSelectedBatch } from "../utils/selectedBatch";
import SheetTable from "../Components/SheetTable";
import "./Home.css";

import { useAuth } from "../context/AuthContext";

const plural = (n, word) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

// ["A", "B", "C", "D", "E", "F", "G"] -> "A, B, C, D, E and 2 more" (keeps the message short)
const shortList = (items, max = 5) =>
  items.length <= max
    ? items.join(", ")
    : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;

// Today's date, e.g. "Thursday, 26 November 2026" (read from the computer's clock).
const todayText = () =>
  new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/**
 * The Home tab: upload Excel sheets, choose which sheet to work on, remove a
 * sheet from the list. The planning itself happens on the "Plan orders" tab,
 * which opens on the sheet chosen here (the choice is remembered by
 * utils/selectedBatch).
 *
 * Removing a sheet only hides it from the Planning batch list: the sheet, its
 * orders and every edit stay in the database.
 */
export default function Home() {
  const navigate = useNavigate(); // moves to another tab

  const { user } = useAuth();
  const department = getDepartment(currentSlug());
  // Only the users of this department see this department's delivery dates site.
  const deliveryUrl = user?.departments?.includes(department?.name)
    ? department?.deliveryUrl
    : null;

  // ---------- Today's date (changes by itself when midnight passes) ----------
  const [today, setToday] = useState(todayText);
  useEffect(() => {
    const timer = setInterval(() => setToday(todayText()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // ---------- Data ----------
  const [batches, setBatches] = useState([]);
  const [batchId, setBatchId] = useState(null);
  // Changes after every upload, so the table below loads again.
  const [tableVersion, setTableVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // ---------- Upload ----------
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [problems, setProblems] = useState(null);
  const [uploadNote, setUploadNote] = useState("");
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false); // the "what to delete?" question

  // ---------- Load the sheets once ----------
  useEffect(() => {
    let cancelled = false;
    let timer;

    // If the server is not ready yet (or the first request fails), try again
    // a little later instead of staying empty until the next upload.
    function load(attempt) {
      listBatches()
        .then((list) => {
          if (cancelled) return;
          setBatches(list);
          // The sheet chosen last time (here or on Job plans), else the newest upload.
          const saved = getSelectedBatch();
          const start = list.find((b) => String(b.id) === saved) ?? list[0];
          setBatchId(start?.id ?? null);
          setLoadError("");
          setLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setLoadError("Could not load your data. Trying again...");
          timer = setTimeout(
            () => load(attempt + 1),
            Math.min(2000 * (attempt + 1), 10000),
          );
        });
    }
    load(0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // ---------- Upload one or several Excel sheets ----------
  // `input` is one File or a list of Files. They are uploaded one after another,
  // in the order they were chosen (if the same SO number is in two sheets,
  // the sheet uploaded last keeps it).
  async function handleUpload(input) {
    const files = (Array.isArray(input) ? input : [input]).filter(Boolean);
    if (files.length === 0) return;

    setUploading(true);
    setUploadError("");
    setProblems(null);
    setUploadNote("");

    const notes = [];
    const failures = [];
    let firstProblems = null;
    let lastBatchId = null;

    for (const file of files) {
      try {
        const data = await uploadBatch(file);
        lastBatchId = data.batch.id;

        const parts = [`${plural(data.created, "new order")}`];
        if (data.overwritten)
          parts.push(`${data.overwritten.toLocaleString("en-US")} overwritten`);
        if (data.plans_reset)
          parts.push(
            `${plural(data.plans_reset, "plan")} reset (quantity or reference changed)`,
          );
        let note = `${file.name}: ${parts.join(", ")}.`;
        if (data.missing_references) {
          note += ` ${plural(data.missing_references, "reference")} not in the Main sheet yet.`;
        }
        // Say what the sheet had and did not have
        if (data.columns_total) {
          note += ` ${data.columns_found} of ${data.columns_total} report columns found.`;
        }
        if (data.cannot_plan?.length) {
          note += ` Warning: these orders cannot be planned without: ${data.cannot_plan.join(", ")}.`;
        }
        if (data.missing_columns?.length) {
          note += ` Not in this sheet (left empty): ${shortList(data.missing_columns)}.`;
        }
        if (data.ignored_columns?.length) {
          note += ` Ignored: ${shortList(data.ignored_columns)}.`;
        }
        // Say how many rows of other departments were left out (OFFSET filter).
        // Harmless if the server does not send these fields.
        if (data.skipped_other_departments) {
          const names = shortList(
            Object.entries(data.skipped_departments ?? {}).map(
              ([name, n]) => `${name} ${n.toLocaleString("en-US")}`,
            ),
          );
          note += ` ${plural(data.skipped_other_departments, "row")} of other departments left out (${names}).`;
        }
        notes.push(note);
      } catch (err) {
        const body = err.response?.data;
        if (body?.errors && !firstProblems) {
          // The row-by-row problem list is shown for the first sheet that has one.
          firstProblems = {
            detail:
              files.length > 1 ? `${file.name}: ${body.detail}` : body.detail,
            total: body.error_count,
            errors: body.errors,
          };
        } else {
          failures.push(
            `${file.name}: ${body?.detail ?? errorMessage(err, "Upload failed")}`,
          );
        }
      }
    }

    try {
      setBatches(await listBatches());
    } catch {
      setLoadError(
        "The sheets were uploaded, but the list could not be refreshed.",
      );
    }
    // Select the last sheet that was uploaded; "Plan orders" opens on it.
    if (lastBatchId !== null) {
      setBatchId(lastBatchId);
      saveSelectedBatch(lastBatchId);
    }
    // The table shows ALL sheets: load it again, the new rows are at the bottom.
    if (lastBatchId !== null) setTableVersion((v) => v + 1);

    if (files.length > 1) {
      notes.unshift(`${notes.length} of ${files.length} sheets uploaded.`);
    }
    setUploadNote(notes.join(" "));
    setProblems(firstProblems);
    setUploadError(failures.join(" "));
    setUploading(false);
  }

  // ---------- The user picked another sheet in the drop-down ----------
  function handleBatchChange(value) {
    const id =
      value === "" || value === null || value === undefined
        ? null
        : Number(value);
    if (id === batchId) return;
    setBatchId(id);
    if (id !== null) saveSelectedBatch(id); // "Plan orders" follows this choice
    setUploadNote("");
    setUploadError("");
    setProblems(null);
  }

  // ---------- Remove the selected Excel sheet (batch) ----------
  // The "Delete the Excel sheet" button opens a question with two choices:
  //   "sheet" - only the sheet leaves the Planning batch list (its rows stay)
  //   "all"   - the sheet AND its rows in the Home table are deleted
  // Saved job plans are kept in both cases.
  function handleDeleteBatch() {
    if (batchId === null || deletingBatch) return;
    setRemoveOpen(true);
  }

  async function removeSheet(mode) {
    if (batchId === null || deletingBatch) return;

    setDeletingBatch(true);
    setUploadError("");
    setProblems(null);
    setUploadNote("");
    try {
      const res = await deleteBatch(batchId, mode);
      const list = await listBatches();
      setBatches(list);
      if (list.length > 0) {
        setBatchId(list[0].id); // the newest remaining sheet
        saveSelectedBatch(list[0].id);
      } else {
        setBatchId(null);
      }

      if (mode === "all") {
        // The rows are gone: load the table again.
        setTableVersion((v) => v + 1);
        const rows = res?.deleted_rows ?? 0;
        const shared = res?.shared_rows ?? 0;
        const kept = res?.kept_plans ?? 0;
        setUploadNote(
          `Sheet and its ${plural(rows, "table row")} deleted.` +
            (shared > 0
              ? ` ${plural(shared, "row")} stayed because ${shared === 1 ? "it is" : "they are"} also in another uploaded sheet.`
              : "") +
            (kept > 0
              ? ` ${plural(kept, "saved job plan")} kept: find ${kept === 1 ? "it" : "them"} on the Main Sheet tab under "Plans of deleted sheets".`
              : ""),
        );
      } else {
        setUploadNote(
          "Sheet removed from the Planning batch list. Its rows stay in the table below.",
        );
      }
      setRemoveOpen(false);
    } catch (err) {
      setUploadError(errorMessage(err, "Could not remove the sheet"));
      setRemoveOpen(false);
    } finally {
      setDeletingBatch(false);
    }
  }

  // ---------- NEW: an order of the sheet was edited or deleted ----------
  // Called by the table. The "Sheet to plan" counts (planned / pending) may have
  // changed, so load the sheet list again.
  async function handleRowsChanged() {
    try {
      const list = await listBatches();
      setBatches(list);
      if (!list.some((b) => b.id === batchId)) {
        // The sheet has no orders left, so it left the list: open the newest one.
        const next = list[0]?.id ?? null;
        setBatchId(next);
        if (next !== null) saveSelectedBatch(next);
      }
    } catch {
      setLoadError(
        "The change was saved, but the sheet list could not be refreshed.",
      );
    }
  }

  const current = batches.find((b) => b.id === batchId) ?? null;

  return (
    <div className="home">
      <div className="home-top">
        <p style={{ margin: 0, fontWeight: 600 }}>{today}</p>
        {deliveryUrl && (
          <a className="delivery-link" href={deliveryUrl}>
            Manage Delivery Dates
          </a>
        )}
      </div>

      <UploadPanel
        batches={batches}
        batchId={batchId}
        onBatchChange={handleBatchChange}
        onUpload={handleUpload}
        uploading={uploading}
        onDelete={handleDeleteBatch}
        deleting={deletingBatch}
        error={uploadError}
        problems={problems}
        note={uploadNote}
      />

      {loadError && (
        <div className="error" role="alert" style={{ marginBottom: 16 }}>
          {loadError}
        </div>
      )}

      {/* The sheet that "Plan orders" will open, and how far it has got */}
      {current ? (
        <section className="sheet-summary" aria-label="Selected sheet">
          <div>
            <div className="detail-label">Sheet to plan</div>
            <div className="sheet-name">{current.filename}</div>
            <div className="hint">
              {current.planned.toLocaleString("en-US")} of{" "}
              {current.total.toLocaleString("en-US")} planned ·{" "}
              {current.pending.toLocaleString("en-US")} pending ·{" "}
              {current.skipped.toLocaleString("en-US")} skipped
            </div>
          </div>
          {/* Shown only when this department has a Job Plans tab */}
          {getDepartment(currentSlug()).tabs.some(
            (tab) => tab.to === `${basePath()}/job-plan`,
          ) && (
            <button
              type="button"
              onClick={() => navigate(`${basePath()}/job-plan`)}
            >
              Plan orders
            </button>
          )}
        </section>
      ) : (
        !loading && (
          <div className="detail-placeholder">
            No sheet in the list. Choose an Excel file above to begin.
          </div>
        )
      )}

      {/* ALL the uploaded sheets as one table: every new upload is added at
          the bottom. Rows stay when a sheet is removed from the dropdown. */}
      <SheetTable
        batchId="all"
        refreshKey={tableVersion}
        onChanged={handleRowsChanged}
      />

      {/* The question shown by "Delete the Excel sheet" */}
      {removeOpen && (
        <div
          className="sheet-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !deletingBatch)
              setRemoveOpen(false);
          }}
        >
          <div
            className="sheet-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Delete the Excel sheet"
          >
            <h3>Delete the Excel sheet</h3>
            <p className="sheet-modal-sub">
              {current?.filename ?? "This sheet"} · what do you want to delete?
            </p>

            <div style={{ display: "grid", gap: 12, margin: "16px 0" }}>
              <button
                type="button"
                className="secondary"
                style={{ textAlign: "left" }}
                disabled={deletingBatch}
                onClick={() => removeSheet("sheet")}
              >
                <strong>1. Only the Excel sheet</strong>
                <br />
                <span className="hint">
                  It leaves the Planning batch list. The rows stay in the Home
                  table.
                </span>
              </button>
              <button
                type="button"
                className="secondary"
                style={{ textAlign: "left" }}
                disabled={deletingBatch}
                onClick={() => removeSheet("all")}
              >
                <strong>2. The sheet and its table rows</strong>
                <br />
                <span className="hint">
                  Only this sheet and its rows are deleted from the Home table.
                  Other sheets are not touched, and rows that are also in
                  another sheet stay. Saved job plans are kept. This cannot be
                  undone.
                </span>
              </button>
            </div>

            <div className="sheet-modal-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setRemoveOpen(false)}
                disabled={deletingBatch}
              >
                {deletingBatch ? "Working..." : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
