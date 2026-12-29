import { useEffect, useRef, useState } from "react"
import { addTicket, deleteBatch, getBatch, listBatches, previewBatch, saveSelected } from "../api/batchesApi"
import { formatLongDate, todayIso } from "../utils/scheduleHelpers"
import "./OrdersTools.css"
import "./PlannerUpload.css"

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

function show(value) {
  if (typeof value === "number") return value.toLocaleString()
  return String(value).replace(ISO, "$3/$2/$1")
}

function PlannerPage() {
  const [batches, setBatches] = useState([])
  const [batch, setBatch] = useState(null)
  const [draft, setDraft] = useState(null) // previewed, not saved yet
  const [undo, setUndo] = useState(null) // what Cancel brings back after a save
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState(() => new Set())
  const [ticket, setTicket] = useState(null) // null = form closed
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const fileRef = useRef(null)
  const working = useRef(false) // stops double clicks without greying buttons

  function resetView() {
    setSelected(new Set())
    setTicket(null)
    setSearch("")
    setUndo(null)
    setError("")
  }

  async function open(id) {
    setBatch(id ? await getBatch(id) : null)
    setDraft(null)
    resetView()
  }

  async function refresh(id) {
    const list = await listBatches()
    setBatches(list)
    await open(id ?? list[0]?.batch_id)
  }

  async function act(work) {
    if (working.current) return
    working.current = true
    setBusy(true)
    setError("")
    try {
      await work()
    } catch (problem) {
      setError(problem.message)
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    act(() => refresh())
  }, [])

  function chooseFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    act(async () => {
      const preview = await previewBatch(file)
      resetView()
      setDraft(preview)
    })
  }

  function saveSheet() {
    const picked = draft.rows.filter((_, i) => selected.has(i))
    if (picked.length === 0) {
      setError("Tick at least one order to save.")
      return
    }
    const before = { draft, selected }
    act(async () => {
      const { batch_id } = await saveSelected(draft.filename, draft.columns, picked)
      await refresh(batch_id)
      setUndo(before)
    })
  }

  function undoSave() {
    const before = undo
    act(async () => {
      await deleteBatch(batch.batch_id)
      await refresh()
      setDraft(before.draft)
      setSelected(before.selected)
    })
  }

  function removeSheet() {
    if (!window.confirm(`Delete ${draft ? draft.filename : batch.filename}?`)) return
    if (draft) {
      setDraft(null)
      resetView()
      return
    }
    act(async () => {
      await deleteBatch(batch.batch_id)
      await refresh()
    })
  }

  const view = draft ?? batch
  const columns = view?.columns ?? []
  const rows = view?.rows ?? []
  const text = search.trim().toLowerCase()
  const shown = rows
    .map((row, index) => ({ ...row, index }))
    .filter((row) => !text || row.cells.map(show).join(" ").toLowerCase().includes(text))
  const count = (status) => rows.filter((row) => row.status === status).length
  const allSelected = shown.length > 0 && shown.every((row) => selected.has(row.index))

  function toggle(indexes, on) {
    const next = new Set(selected)
    indexes.forEach((i) => (on ? next.add(i) : next.delete(i)))
    setSelected(next)
  }

  function inputType(column) {
    const sample = rows.find((row) => row.cells[column] !== "")?.cells[column]
    if (typeof sample === "number") return "number"
    return ISO.test(sample) ? "date" : "text"
  }

  function saveTicket(event) {
    event.preventDefault()
    const cells = columns.map((_, i) => {
      const value = ticket[i] ?? ""
      return inputType(i) === "number" && value !== "" ? Number(value) : value
    })
    if (!cells.some((value) => value !== "")) {
      setError("Fill in the work ticket first.")
      return
    }

    // In a preview, the new ticket is added already ticked
    if (draft) {
      setDraft({ ...draft, rows: [...draft.rows, { status: "Pending", cells }] })
      setSelected(new Set(selected).add(draft.rows.length))
      setTicket(null)
      setError("")
      return
    }

    act(async () => {
      await addTicket(batch.batch_id, cells)
      await refresh(batch.batch_id)
    })
  }

  return (
    <div className="page">
      <p className="up-date">{formatLongDate(todayIso())}</p>

      <section className="card up-card up-upload">
        <h2>Upload sheet</h2>
        <div className="up-buttons">
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={chooseFile} />
          <button type="button" className="btn-primary" onClick={() => fileRef.current.click()}>
            {busy ? "Please wait..." : "Choose Excel file"}
          </button>
          {view && (
            <button type="button" className="btn-danger" onClick={removeSheet}>
              Delete the Excel sheet
            </button>
          )}
        </div>
        <label className="up-batch">
          <span>Planning batch</span>
          <select value={batch?.batch_id ?? ""} onChange={(e) => act(() => open(Number(e.target.value)))}>
            {batches.length === 0 && <option value="">No sheet uploaded yet</option>}
            {batches.map((b) => (
              <option key={b.batch_id} value={b.batch_id}>
                {b.filename} · {new Date(b.uploaded_at).toLocaleDateString("en-GB")} · {b.orders} orders
              </option>
            ))}
          </select>
        </label>
      </section>

      {error && <div className="problems" role="alert">{error}</div>}

      {view && (
        <>
          <section className="card up-card up-plan">
            <div>
              <small>{draft ? "Preview, not saved yet" : "Sheet to plan"}</small>
              <h2>{view.filename}</h2>
              <small>
                {count("Planned")} of {rows.length} planned · {count("Pending")} pending · {count("Skipped")} skipped
              </small>
            </div>
            <div className="up-head">
              {draft && (
                <button type="button" className="btn-primary" onClick={saveSheet}>
                  {busy ? "Saving..." : "Save"}
                </button>
              )}
              {!draft && undo && (
                <button type="button" className="btn-secondary" onClick={undoSave}>
                  Cancel
                </button>
              )}
              {!draft && (
                <button type="button" className="btn-primary"
                  onClick={() => setError("The planning rules are not connected yet.")}>
                  Plan orders
                </button>
              )}
            </div>
          </section>

          <section className="card up-card">
            <div className="up-head">
              <h2>Sheet contents</h2>
              <input type="search" placeholder="Search the sheet..." aria-label="Search the sheet"
                value={search} onChange={(e) => setSearch(e.target.value)} />
              <button type="button" className="btn-primary up-add" onClick={() => setTicket(ticket ? null : {})}>
                {ticket ? "Close" : "+ Add new work ticket"}
              </button>
            </div>
            <small>
              {shown.length} of {rows.length} orders · {columns.length} columns
              {draft && ` · ${selected.size} selected`}
            </small>

            {ticket && (
              <form className="up-form" onSubmit={saveTicket}>
                {columns.map((name, i) => (
                  <label key={i}>
                    <span>{name}</span>
                    <input type={inputType(i)} step="any" value={ticket[i] ?? ""}
                      onChange={(e) => setTicket({ ...ticket, [i]: e.target.value })} />
                  </label>
                ))}
                <button type="submit" className="btn-primary">Save work ticket</button>
              </form>
            )}

            <div className="up-scroll">
              <table className="up-table">
                <thead>
                  <tr>
                    <th>
                      {draft && (
                        <input type="checkbox" aria-label="Select all" checked={allSelected}
                          onChange={() => toggle(shown.map((r) => r.index), !allSelected)} />
                      )} No.
                    </th>
                    <th>Plan status</th>
                    {columns.map((name, i) => <th key={i}>{name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.index}>
                      <td>
                        {draft && (
                          <input type="checkbox" aria-label={`Select row ${row.index + 1}`}
                            checked={selected.has(row.index)}
                            onChange={(e) => toggle([row.index], e.target.checked)} />
                        )} {row.index + 1}
                      </td>
                      <td className="up-status">{row.status}</td>
                      {row.cells.map((value, i) => (
                        <td key={i} className={typeof value === "number" ? "up-num" : ""}>{show(value)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}

export default PlannerPage