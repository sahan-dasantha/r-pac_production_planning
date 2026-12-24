import { useEffect, useMemo, useRef, useState } from "react"
import PageControls from "../components/PageControls"
import { deleteReference, getMachines, listReferences, saveReference } from "../api/referencesApi"
import "./References.css"

const PAGE_SIZES = [25, 50, 100]
const CHANGE_HINT = "Run the planner again to use the change."

// How each cut type is shown on the screen
const CUT_LABELS = { hot: "Hot cut", cool: "Cool cut", sonic: "Sonic cut" }

const EMPTY_FORM = {
  reference: "",
  brand: "",
  front_colours: "",
  back_colours: "",
  length_mm: "",
  ups: "1",
  cut_type: "",
  oven_minutes: "",
}

// A saved row becomes the text boxes of the edit row
function formFromItem(item) {
  return {
    reference: item.reference,
    brand: item.brand ?? "",
    front_colours: String(item.front_colours ?? 0),
    back_colours: String(item.back_colours ?? 0),
    length_mm: item.length_mm === null || item.length_mm === undefined ? "" : String(item.length_mm),
    ups: String(item.ups ?? 1),
    cut_type: item.cut_type ?? "",
    oven_minutes: item.oven_minutes === null || item.oven_minutes === undefined ? "" : String(item.oven_minutes),
  }
}

// The printing machines that can print this many front and back colours
function machinesThatFit(machines, front, back) {
  return machines
    .filter((m) => m.active && Number(front) <= m.max_front && Number(back) <= m.max_back)
    .map((m) => m.machine)
}

function PencilIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13 7l4 4" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 14h10l1-14" />
      <path d="M10 10v6" />
      <path d="M14 10v6" />
    </svg>
  )
}

function CutSelect({ value, onChange, options, onKeyDown, label }) {
  return (
    <select className="ref-input" value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown} aria-label={label}>
      <option value="">Not chosen</option>
      {options.map((name) => (
        <option key={name} value={name}>{CUT_LABELS[name] ?? name}</option>
      ))}
    </select>
  )
}

function ReferencesPage() {
  const [all, setAll] = useState([])
  const [machines, setMachines] = useState([])
  const [cutTypes, setCutTypes] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [reloadCount, setReloadCount] = useState(0)

  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)

  const [form, setForm] = useState(EMPTY_FORM)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState("")

  const [editing, setEditing] = useState(null) // the reference being changed (null = none)
  const [editForm, setEditForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState("")

  const [confirm, setConfirm] = useState(null)
  const [notice, setNotice] = useState(null)
  const dialogRef = useRef(null)

  // Loads the references and the machines from the helper
  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      try {
        const [list, machineInfo] = await Promise.all([listReferences(), getMachines()])
        if (cancelled) return
        setAll(list)
        setMachines(machineInfo.machines)
        setCutTypes(machineInfo.cutTypes)
        setLoadError("")
      } catch (problem) {
        if (!cancelled) setLoadError(problem.message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [reloadCount])

  // Opens or closes the "Are you sure?" window
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (confirm && !dialog.open) dialog.showModal()
    if (!confirm && dialog.open) dialog.close()
  }, [confirm])

  // The message disappears after 15 seconds
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 15000)
    return () => clearTimeout(timer)
  }, [notice])

  function reload() {
    setReloadCount((count) => count + 1)
  }

  const brands = useMemo(
    () => [...new Set(all.map((item) => item.brand).filter(Boolean))].sort(),
    [all]
  )
  const noCutType = all.filter((item) => !item.cut_type).length

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return all.filter(
      (item) =>
        !text ||
        item.reference.toLowerCase().includes(text) ||
        (item.brand ?? "").toLowerCase().includes(text)
    )
  }, [all, query])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const firstIndex = (currentPage - 1) * pageSize
  const pageRows = filtered.slice(firstIndex, firstIndex + pageSize)

  function exists(reference) {
    const wanted = reference.trim().toLowerCase()
    return all.some((item) => item.reference.trim().toLowerCase() === wanted)
  }

  function changeQuery(value) {
    setQuery(value)
    setPage(1)
  }

  function changePageSize(value) {
    setPageSize(Number(value))
    setPage(1)
  }

  // ---- Adding ----

  function changeForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  async function handleAdd(event) {
    event.preventDefault()
    if (adding) return

    const reference = form.reference.trim()
    if (!reference) {
      setAddError("Please write the reference.")
      return
    }
    if (exists(reference)) {
      setAddError(`The reference '${reference}' is already in the table. Use Edit to change it.`)
      return
    }

    setAdding(true)
    setAddError("")
    try {
      await saveReference({ ...form, reference })
      setForm({ ...EMPTY_FORM, brand: form.brand }) // the brand stays, to add many of the same brand quickly
      setNotice({ text: `Added ${reference}. ${CHANGE_HINT}` })
      reload()
    } catch (problem) {
      setAddError(problem.message)
    } finally {
      setAdding(false)
    }
  }

  // ---- Editing ----

  function startEdit(item) {
    setEditing(item.reference)
    setEditForm(formFromItem(item))
    setEditError("")
  }

  function cancelEdit() {
    setEditing(null)
    setEditError("")
  }

  function changeEditForm(field, value) {
    setEditForm((current) => ({ ...current, [field]: value }))
  }

  async function saveEdit() {
    if (saving || editing === null) return
    setSaving(true)
    setEditError("")
    try {
      await saveReference(editForm)
      setEditing(null)
      setNotice({ text: `Saved ${editForm.reference}. ${CHANGE_HINT}` })
      reload()
    } catch (problem) {
      setEditError(problem.message)
    } finally {
      setSaving(false)
    }
  }

  // Enter saves, Escape cancels
  function handleEditKey(event) {
    if (event.key === "Enter") saveEdit()
    if (event.key === "Escape") cancelEdit()
  }

  // ---- Deleting ----

  async function runDelete() {
    const item = confirm
    setConfirm(null)
    try {
      await deleteReference(item.reference)
      setNotice({
        text: `Deleted ${item.reference}. ${CHANGE_HINT}`,
        // Undo puts the same row back
        undo: async () => {
          try {
            await saveReference(formFromItem(item))
            setNotice({ text: `${item.reference} is back.` })
            reload()
          } catch (problem) {
            setNotice({ text: `Could not undo: ${problem.message}` })
          }
        },
      })
      reload()
    } catch (problem) {
      setNotice({ text: `Could not delete: ${problem.message}` })
    }
  }

  const previewFits = machinesThatFit(machines, form.front_colours || 0, form.back_colours || 0)
  const hasColours = Number(form.front_colours || 0) + Number(form.back_colours || 0) > 0

  return (
    <div className="page">
      <h1>References</h1>
      <p className="subtitle">Each reference with its brand, colours, length, ups, cut type and oven time</p>

      <div className="summary-cards">
        <div className="card summary-card">
          <span className="summary-label">References</span>
          <span className="summary-value">{all.length.toLocaleString()}</span>
        </div>
        <div className="card summary-card">
          <span className="summary-label">Brands</span>
          <span className="summary-value">{brands.length.toLocaleString()}</span>
        </div>
        <div className="card summary-card">
          <span className="summary-label">No cut type yet</span>
          <span className="summary-value">{noCutType.toLocaleString()}</span>
        </div>
      </div>

      <form className="card ref-add" onSubmit={handleAdd}>
        <h2>Add a reference</h2>
        <div className="ref-add-row">
          <label className="ref-field ref-add-input">
            <span>Reference</span>
            <input type="text" className="ref-input" value={form.reference}
              onChange={(e) => changeForm("reference", e.target.value)}
              placeholder="For example 30 X 60MM LEVIS WOVEN" />
          </label>
          <label className="ref-field">
            <span>Brand</span>
            <input type="text" className="ref-input" list="brand-list" value={form.brand}
              onChange={(e) => changeForm("brand", e.target.value)} placeholder="For example Levi's" />
            <datalist id="brand-list">
              {brands.map((brand) => (
                <option key={brand} value={brand} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="ref-add-row ref-add-sm">
          <label className="ref-field ref-sm-field">
            <span>Front colours</span>
            <input type="number" min="0" className="ref-input" value={form.front_colours}
              onChange={(e) => changeForm("front_colours", e.target.value)} />
          </label>
          <label className="ref-field ref-sm-field">
            <span>Back colours</span>
            <input type="number" min="0" className="ref-input" value={form.back_colours}
              onChange={(e) => changeForm("back_colours", e.target.value)} />
          </label>
          <label className="ref-field ref-sm-field">
            <span>Length (mm)</span>
            <input type="number" min="0" step="any" className="ref-input" value={form.length_mm}
              onChange={(e) => changeForm("length_mm", e.target.value)} />
          </label>
          <label className="ref-field ref-sm-field">
            <span>Ups</span>
            <input type="number" min="1" className="ref-input" value={form.ups}
              onChange={(e) => changeForm("ups", e.target.value)} />
          </label>
          <label className="ref-field ref-sm-field">
            <span>Cut type</span>
            <CutSelect value={form.cut_type} options={cutTypes}
              onChange={(value) => changeForm("cut_type", value)} label="Cut type" />
          </label>
          <label className="ref-field ref-sm-field">
            <span>Oven time (min)</span>
            <input type="number" min="0" step="any" className="ref-input" value={form.oven_minutes}
              onChange={(e) => changeForm("oven_minutes", e.target.value)} />
          </label>
          <button type="submit" className="btn-primary ref-add-button" disabled={adding}>
            {adding ? "Adding..." : "Add"}
          </button>
        </div>
        {hasColours && (
          <p className="ref-view-hint">
            {previewFits.length > 0
              ? `Can be printed on: ${previewFits.join(", ")}`
              : "No printing machine can print these colours. Please check the numbers."}
          </p>
        )}
        {addError && (
          <div className="problems" role="alert">{addError}</div>
        )}
      </form>

      <div className="orders-toolbar">
        <div className="orders-search">
          <input type="text" value={query} onChange={(e) => changeQuery(e.target.value)}
            placeholder="Search reference or brand" aria-label="Search references" />
          {query !== "" && (
            <button type="button" className="icon-button orders-search-clear"
              aria-label="Clear the search" onClick={() => changeQuery("")}>
              ×
            </button>
          )}
        </div>
        <label className="pagination-size">
          <span>Rows per page</span>
          <select value={pageSize} onChange={(e) => changePageSize(e.target.value)}>
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
      </div>

      {notice && (
        <div className="orders-notice" role="status">
          <span>{notice.text}</span>
          <span className="orders-notice-actions">
            {notice.undo && (
              <button type="button" className="orders-notice-button" onClick={notice.undo}>Undo</button>
            )}
            <button type="button" className="orders-notice-button" onClick={() => setNotice(null)}>Close</button>
          </span>
        </div>
      )}

      {loadError && (
        <div className="problems" role="alert">
          {loadError}{" "}
          <button type="button" className="link-button" onClick={reload}>Try again</button>
        </div>
      )}

      {editError && (
        <div className="problems" role="alert">{editError}</div>
      )}

      <div className="card table-card orders-table-card">
        <table className="orders-table ref-table ref-table-pfl">
          <colgroup>
            <col />
            <col className="ref-col-machine" />
            <col className="ref-col-num" />
            <col className="ref-col-num" />
            <col className="ref-col-num" />
            <col className="ref-col-num" />
            <col className="ref-col-fits" />
            <col className="ref-col-num" />
            <col className="ref-col-fits" />
            <col className="ref-col-actions" />
          </colgroup>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Brand</th>
              <th>Front</th>
              <th>Back</th>
              <th>Length</th>
              <th>Ups</th>
              <th>Cut type</th>
              <th>Oven</th>
              <th>Can print on</th>
              <th><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr>
                <td colSpan={10} className="empty-cell">
                  {loading
                    ? "Loading..."
                    : all.length === 0
                      ? "The table has no references yet. Add the first one above."
                      : "No references match your search."}
                </td>
              </tr>
            )}

            {pageRows.map((item) =>
              editing === item.reference ? (
                <tr key={item.reference} className="ref-editing">
                  <td className="reference-cell" title={item.reference}>{item.reference}</td>
                  <td>
                    <input type="text" className="ref-input" list="brand-list" value={editForm.brand}
                      onChange={(e) => changeEditForm("brand", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Brand" autoFocus />
                  </td>
                  <td>
                    <input type="number" min="0" className="ref-input" value={editForm.front_colours}
                      onChange={(e) => changeEditForm("front_colours", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Front colours" />
                  </td>
                  <td>
                    <input type="number" min="0" className="ref-input" value={editForm.back_colours}
                      onChange={(e) => changeEditForm("back_colours", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Back colours" />
                  </td>
                  <td>
                    <input type="number" min="0" step="any" className="ref-input" value={editForm.length_mm}
                      onChange={(e) => changeEditForm("length_mm", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Length in mm" />
                  </td>
                  <td>
                    <input type="number" min="1" className="ref-input" value={editForm.ups}
                      onChange={(e) => changeEditForm("ups", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Ups" />
                  </td>
                  <td>
                    <CutSelect value={editForm.cut_type} options={cutTypes}
                      onChange={(value) => changeEditForm("cut_type", value)}
                      onKeyDown={handleEditKey} label="Cut type" />
                  </td>
                  <td>
                    <input type="number" min="0" step="any" className="ref-input" value={editForm.oven_minutes}
                      onChange={(e) => changeEditForm("oven_minutes", e.target.value)}
                      onKeyDown={handleEditKey} aria-label="Oven time in minutes" />
                  </td>
                  <td />
                  <td className="ref-actions">
                    <button type="button" className="btn-primary ref-small" onClick={saveEdit} disabled={saving}>
                      {saving ? "Saving..." : "Save"}
                    </button>
                    <button type="button" className="btn-secondary ref-small" onClick={cancelEdit}>
                      Cancel
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={item.reference}>
                  <td className="reference-cell" title={item.reference}>{item.reference}</td>
                  <td>{item.brand || "—"}</td>
                  <td>{item.front_colours}</td>
                  <td>{item.back_colours}</td>
                  <td>{item.length_mm ?? "—"}</td>
                  <td>{item.ups}</td>
                  <td>{item.cut_type ? CUT_LABELS[item.cut_type] ?? item.cut_type : "—"}</td>
                  <td>{item.oven_minutes ?? "—"}</td>
                  <td>{machinesThatFit(machines, item.front_colours, item.back_colours).join(", ") || "None"}</td>
                  <td className="ref-actions">
                    <button type="button" className="icon-button" aria-label={`Edit ${item.reference}`}
                      title="Edit" onClick={() => startEdit(item)}>
                      <PencilIcon />
                    </button>
                    <button type="button" className="icon-button" aria-label={`Delete ${item.reference}`}
                      title="Delete" onClick={() => setConfirm(item)}>
                      <TrashIcon />
                    </button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > pageSize && (
        <PageControls page={currentPage} totalPages={totalPages} firstShown={firstIndex + 1}
          lastShown={firstIndex + pageRows.length} total={filtered.length} onPageChange={setPage} />
      )}

      <dialog ref={dialogRef} className="confirm-dialog" onClose={() => setConfirm(null)}>
        {confirm && (
          <>
            <h2>Delete this reference?</h2>
            <p>{confirm.reference} will be removed from the table. You can undo it right after.</p>
            <div className="confirm-actions">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="btn-danger" onClick={runDelete}>Delete</button>
            </div>
          </>
        )}
      </dialog>
    </div>
  )
}

export default ReferencesPage