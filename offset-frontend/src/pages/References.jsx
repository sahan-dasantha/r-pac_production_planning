import { useEffect, useState } from "react";
import { deleteReference, searchReferences } from "../api/references";
import ConfirmDeleteDialog from "../Components/ConfirmDeleteDialog";
import ReferenceModal from "../Components/ReferenceModal";
import { currentSlug } from "../Config/Departments";
import { errorMessage } from "../utils/errors";
import "./References.css"; // styles that belong to this page only

// How the Machine column is shown. "SM - B" and "SM - C" both appear as
// "SM Machine". Only the display changes: the saved machine, and what the
// Edit popup and the Job Plans tab use, stay "SM - B" / "SM - C".
const machineLabel = (machine) => {
  if (!machine) return "-";
  const key = machine.replace(/[\s-]/g, "").toUpperCase(); // "SM - B" -> "SMB"
  return key === "SMB" || key === "SMC" ? "SM Machine" : machine;
};

/**
 * The References tab: the list of references (UPs, colours, sides) that the
 * planner uses for every order. Search, add, edit and delete.
 * The shared look (table, toolbar, pager, popup) comes from Dashboard.css
 * and theme.css; the extra touches for this table are in References.css.
 */
export default function References() {
  const isPfl = currentSlug() === "pfl"; // PFL has its own columns
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState({
    count: 0,
    results: [],
    next: null,
    previous: null,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // null = closed, {} = new
  const [reload, setReload] = useState(0); // change it to fetch the list again

  // ---------- Delete (a confirmation popup instead of the browser's confirm) ----------
  const [deleting, setDeleting] = useState(null); // the reference in the popup
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [flash, setFlash] = useState(""); // green "Deleted ..." message

  // ---------- Load the list when the search text, page or reload changes ----------
  useEffect(() => {
    let cancelled = false; // ignore a late answer if the user already moved on
    setLoading(true);
    // Wait a moment while the user is still typing in the search box.
    const timer = setTimeout(async () => {
      try {
        const d = await searchReferences(query.trim(), page);
        if (!cancelled) {
          setData(d);
          setError("");
        }
      } catch {
        if (!cancelled) setError("Could not load references");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, page, reload]);

  // Hide the green message after 4 seconds.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(""), 4000);
    return () => clearTimeout(timer);
  }, [flash]);

  // ---------- The user confirmed the delete ----------
  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await deleteReference(deleting.id);
    } catch (err) {
      // 404 = someone else already deleted it: the goal is reached anyway.
      // 409 = saved job plans still use it: the server's message says how many.
      if (err.response?.status !== 404) {
        setDeleteError(errorMessage(err, "Could not delete the reference"));
        setDeleteBusy(false);
        return; // keep the popup open so the user can read the message
      }
    }
    setDeleteBusy(false);
    setFlash(`Deleted "${deleting.name}".`);
    setDeleting(null);

    // If that was the last row on this page, go back one page.
    if (data.results.length === 1 && page > 1) setPage(page - 1);
    else setReload((n) => n + 1);
  }

  return (
    <>
      <div className="toolbar">
        <input
          placeholder="Search reference (e.g. MINI MB 3)..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          autoFocus
        />
        <button onClick={() => setEditing({})}>+ Add new reference</button>
      </div>

      {error && <div className="error">{error}</div>}
      {flash && (
        <div className="flash" role="status">
          {flash}
        </div>
      )}

      {/* references-table: the extra styles for this table are in References.css */}
      <table className="references-table">
        <thead>
          <tr>
            <th>Reference</th>
            <th>UPs</th>
            <th>{isPfl ? "No of Colors" : "Colours"}</th>
            <th>Sides</th>
            {isPfl ? (
              <>
                <th>Length</th>
                <th>Width</th>
              </>
            ) : (
              <>
                <th>Machine</th>
                <th>Last updated</th>
              </>
            )}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data.results.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{r.ups}</td>
              <td>{r.colours}</td>
              <td>{r.sides}</td>
              {isPfl ? (
                <>
                  <td>{r.length ?? "-"}</td>
                  <td>{r.width ?? "-"}</td>
                </>
              ) : (
                <>
                  <td>{machineLabel(r.default_machine)}</td>
                  <td>
                    {new Date(r.updated_at).toLocaleDateString()}
                    {r.updated_by ? ` · ${r.updated_by}` : ""}
                  </td>
                </>
              )}
              <td>
                <button className="secondary" onClick={() => setEditing(r)}>
                  Edit
                </button>
                <button
                  className="secondary delete-btn"
                  onClick={() => {
                    setDeleteError("");
                    setDeleting(r);
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {!loading && data.results.length === 0 && (
            <tr>
              <td colSpan="7" className="empty">
                No references found.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="pager">
        <button
          className="secondary"
          disabled={!data.previous}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </button>
        <span>
          {loading ? "Loading..." : `${data.count} references · page ${page}`}
        </span>
        <button
          className="secondary"
          disabled={!data.next}
          onClick={() => setPage(page + 1)}
        >
          Next
        </button>
      </div>

      {/* Add / edit popup */}
      {editing && (
        <ReferenceModal
          reference={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setReload((n) => n + 1);
          }}
        />
      )}

      {/* Delete confirmation popup */}
      {deleting && (
        <ConfirmDeleteDialog
          title="Delete this reference?"
          note="A reference that saved job plans use cannot be deleted. Orders that use a deleted reference will ask you to add it again."
          busy={deleteBusy}
          error={deleteError}
          onCancel={() => setDeleting(null)}
          onConfirm={confirmDelete}
        >
          <span className="saved-ref">{deleting.name}</span>
          <br />
          UPs {deleting.ups} · Colours {deleting.colours} · Sides{" "}
          {deleting.sides}
        </ConfirmDeleteDialog>
      )}
    </>
  );
}
