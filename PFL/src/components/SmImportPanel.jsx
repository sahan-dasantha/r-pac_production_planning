import { useEffect, useRef, useState } from "react"
import { importSmSheet } from "../api/plannerApi"

// How many rows of each list are shown (the rest is counted)
const SHOW_ROWS = 50
const SHOW_CONFLICTS = 10
const SHOW_EXAMPLES = 3

// How long the panel waits after a tick before it asks the helper again
const TICK_DELAY = 300

function showValue(value) {
  return value === null || value === undefined || value === "" ? "—" : String(value)
}

function typeName(type) {
  if (type === "number" || type === "whole_number") return "Number"
  if (type === "text") return "Text"
  return type ? String(type) : ""
}

// The same name the helper makes for a column title (only used if a new column has no key)
function makeKey(label) {
  return String(label).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
}

// A skipped column can come as a plain text or as an object with a title
function skippedName(item) {
  if (typeof item === "string") return item
  return item?.label ?? item?.name ?? item?.heading ?? item?.title ?? JSON.stringify(item)
}

// The examples of a column as one short text: "P-1, P-2, P-3"
function examplesText(examples) {
  const list = Array.isArray(examples) ? examples : examples == null ? [] : [examples]
  const shown = list.filter((item) => item !== null && item !== "").slice(0, SHOW_EXAMPLES)
  return shown.map((item) => String(item)).join(", ")
}

function WarningIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3L2 20h20L12 3z" />
      <path d="M12 10v4" />
      <path d="M12 17.5v.01" />
    </svg>
  )
}

// fields    : the columns of the SM table now (from the helper), used for the titles
// onImported: called after the rows were saved ({ text }), so the page can reload
function SmImportPanel({ fields, onImported }) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState("") // "", "preview" or "save"
  const [error, setError] = useState("")
  const [saveProblems, setSaveProblems] = useState([])

  // What the planner has chosen in steps 2 to 4 (null = the helper's own choice)
  const [columnTicks, setColumnTicks] = useState(null) // the ticked column titles
  const [machineTicks, setMachineTicks] = useState(null) // the ticked machine names
  const [duplicates, setDuplicates] = useState(null) // "first", "last" or null

  const inputRef = useRef(null)
  const requestRef = useRef(0) // number of the newest request; older answers are ignored
  const timerRef = useRef(null)
  const lastOptionsRef = useRef(null) // the options of the preview that is on the screen

  useEffect(() => () => clearTimeout(timerRef.current), [])

  function resetAll() {
    clearTimeout(timerRef.current)
    requestRef.current += 1
    lastOptionsRef.current = null
    setPreview(null)
    setError("")
    setSaveProblems([])
    setColumnTicks(null)
    setMachineTicks(null)
    setDuplicates(null)
    setBusy("")
  }

  function close() {
    setOpen(false)
    setFile(null)
    resetAll()
    if (inputRef.current) inputRef.current.value = ""
  }

  // Asks the helper what the sheet would do with these options. Nothing is saved.
  async function runPreview(chosenFile, options, first = false) {
    const id = ++requestRef.current
    setBusy("preview")
    setError("")
    setSaveProblems([])
    try {
      const result = await importSmSheet(chosenFile, null, "preview", options)
      if (id !== requestRef.current) return // a newer request is on its way
      lastOptionsRef.current = options
      setPreview(result)
      if (first) {
        // Step 2: start with the ticks the helper chose
        setColumnTicks((result.columns_available ?? []).filter((c) => c.selected).map((c) => c.title))
        setMachineTicks((result.machines_in_sheet ?? []).filter((m) => m.selected).map((m) => m.name))
      }
    } catch (problem) {
      if (id !== requestRef.current) return
      if (first) setPreview(null)
      setError(problem.message)
    } finally {
      if (id === requestRef.current) setBusy("")
    }
  }

  // Step 1: the file was chosen, ask for a preview without options
  function chooseFile(event) {
    const chosen = event.target.files?.[0] ?? null
    setFile(chosen)
    resetAll()
    if (chosen) runPreview(chosen, {}, true)
  }

  // Steps 3 and 4: something was changed, ask again (a little later, so several ticks make one request)
  function changeOptions(next) {
    const columns = next.columns ?? columnTicks
    const machines = next.machines ?? machineTicks
    const dups = next.duplicates !== undefined ? next.duplicates : duplicates
    if (next.columns) setColumnTicks(columns)
    if (next.machines) setMachineTicks(machines)
    if (next.duplicates !== undefined) setDuplicates(dups)

    const options = {}
    if (columns) options.columns = columns
    if (machines) options.machines = machines
    if (dups) options.duplicates = dups

    setBusy("preview")
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => runPreview(file, options), TICK_DELAY)
  }

  function toggleColumn(title) {
    const ticked = columnTicks ?? []
    changeOptions({
      columns: ticked.includes(title) ? ticked.filter((t) => t !== title) : [...ticked, title],
    })
  }

  function toggleMachine(name) {
    const ticked = machineTicks ?? []
    changeOptions({
      machines: ticked.includes(name) ? ticked.filter((n) => n !== name) : [...ticked, name],
    })
  }

  // Only after the planner presses Confirm. It uses the options of the preview on the screen.
  async function confirmSave() {
    setBusy("save")
    setError("")
    setSaveProblems([])
    try {
      const result = await importSmSheet(file, null, "save", lastOptionsRef.current ?? {})
      const added = result.counts?.new ?? result.new?.length ?? 0
      const changed = result.counts?.changed ?? result.changed?.length ?? 0
      const columns = (result.new_columns ?? []).length
      const backup = result.backup ? ` A backup was made: ${result.backup}.` : ""
      if (onImported) {
        onImported({
          text:
            `Saved the SM sheet: ${added} new, ${changed} changed` +
            (columns > 0 ? `, ${columns} new column${columns === 1 ? "" : "s"}` : "") +
            `.${backup} Run the planner again to use the change.`,
        })
      }
      close()
    } catch (problem) {
      // The helper saves nothing when the sheet has problems
      setSaveProblems(problem.data?.problems ?? [])
      setError(problem.message)
    } finally {
      setBusy("")
    }
  }

  const available = preview?.columns_available ?? []
  const sheetMachines = preview?.machines_in_sheet ?? []
  const conflicts = preview?.conflicts ?? []
  const newRows = preview?.new ?? []
  const changedRows = preview?.changed ?? []
  const newColumns = preview?.new_columns ?? []
  const skipped = preview?.columns_skipped ?? []
  const problems = preview?.problems ?? []
  const counts = {
    new: preview?.counts?.new ?? newRows.length,
    changed: preview?.counts?.changed ?? changedRows.length,
    unchanged: preview?.counts?.unchanged ?? (preview?.unchanged ?? []).length,
    problems: preview?.counts?.problems ?? problems.length,
  }
  const rowsToSave = counts.new + counts.changed
  const hasWork = rowsToSave > 0 || newColumns.length > 0
  const needsChoice = conflicts.length > 0 && !duplicates
  const showDuplicates = conflicts.length > 0 || Boolean(duplicates)
  const canConfirm =
    Boolean(preview) &&
    !busy &&
    !error &&
    !needsChoice &&
    counts.problems === 0 &&
    problems.length === 0 &&
    hasWork

  // The titles of the new-rows table: the columns that exist now + the new columns of this sheet
  const titles = []
  const seen = new Set()
  const addTitle = (key, label) => {
    if (!key || seen.has(key)) return
    seen.add(key)
    titles.push({ key, label: label || key })
  }
  fields.forEach((field) => addTitle(field.key, field.label))
  newColumns.forEach((column) => addTitle(column.key || makeKey(column.label), column.label))
  newRows.forEach((row) => Object.keys(row.values ?? {}).forEach((key) => addTitle(key, key)))

  const titleOf = (key) => titles.find((item) => item.key === key)?.label ?? key

  if (!open) {
    return (
      <div className="card ref-import ref-import-closed">
        <div>
          <h2>Upload an SM sheet</h2>
          <p className="ref-import-hint">
            Create or update the SM table from an Excel sheet. You choose which columns to use, and you see what
            changes before anything is saved.
          </p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
          Upload Excel sheet
        </button>
      </div>
    )
  }

  return (
    <div className="card ref-import">
      <div className="ref-import-head">
        <h2>Upload an SM sheet</h2>
        <button type="button" className="btn-secondary ref-small" onClick={close} disabled={busy === "save"}>
          Close
        </button>
      </div>

      {/* Step 1: the file */}
      <div className="ref-add-row">
        <label className="ref-field ref-add-input">
          <span>Excel file (.xlsx)</span>
          <input ref={inputRef} type="file" accept=".xlsx" className="ref-input" onChange={chooseFile} />
        </label>
        {busy === "preview" && (
          <span className="ref-import-status" role="status">
            Checking the file...
          </span>
        )}
      </div>

      {error && (
        <div className="problems ref-import-box" role="alert">
          {error}
          {saveProblems.length > 0 && (
            <ul>
              {saveProblems.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {preview && (
        <div className="ref-import-result">
          {(preview.rows_in_sheet !== undefined || preview.rows_used !== undefined) && (
            <p className="ref-import-hint ref-import-rows">
              {preview.rows_in_sheet !== undefined && (
                <>
                  The sheet has <b>{Number(preview.rows_in_sheet).toLocaleString()}</b> rows
                </>
              )}
              {preview.rows_used !== undefined && (
                <>
                  , <b>{Number(preview.rows_used).toLocaleString()}</b> are used
                </>
              )}
              {preview.references_with_several_rows > 0 && (
                <>
                  . <b>{Number(preview.references_with_several_rows).toLocaleString()}</b> references have several
                  rows
                </>
              )}
              .
            </p>
          )}

          {/* Step 2: the columns to use */}
          {available.length > 0 && (
            <fieldset className="ref-pick">
              <legend>Columns to use</legend>
              <ul className="ref-pick-list">
                {available.map((column) => {
                  const checked = (columnTicks ?? []).includes(column.title)
                  const examples = examplesText(column.examples)
                  return (
                    <li key={column.key ?? column.title}>
                      <label className="ref-pick-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleColumn(column.title)}
                        />
                        <span className="ref-pick-title">{column.title}</span>
                        {typeName(column.data_type) && (
                          <span className="ref-pick-type">{typeName(column.data_type)}</span>
                        )}
                        {column.already_in_table && <span className="ref-pick-type">In the table</span>}
                        {column.varies_per_reference && (
                          <span
                            className="ref-pick-warning"
                            title="Different values for the same reference"
                          >
                            <WarningIcon />
                            <span className="visually-hidden">Different values for the same reference</span>
                          </span>
                        )}
                        {examples && (
                          <span className="ref-pick-examples" title={examples}>
                            e.g. {examples}
                          </span>
                        )}
                      </label>
                    </li>
                  )
                })}
              </ul>
              {available.some((column) => column.varies_per_reference) && (
                <p className="ref-import-hint">
                  <span className="ref-pick-warning">
                    <WarningIcon />
                  </span>{" "}
                  Different values for the same reference.
                </p>
              )}
            </fieldset>
          )}

          {/* Step 2: the machines, only if the sheet has more than one */}
          {sheetMachines.length > 1 && (
            <fieldset className="ref-pick">
              <legend>Machines to use</legend>
              <ul className="ref-pick-list">
                {sheetMachines.map((machine) => (
                  <li key={machine.name}>
                    <label className="ref-pick-item">
                      <input
                        type="checkbox"
                        checked={(machineTicks ?? []).includes(machine.name)}
                        onChange={() => toggleMachine(machine.name)}
                      />
                      <span className="ref-pick-title">{machine.name}</span>
                      <span className="ref-pick-type">
                        {Number(machine.rows ?? 0).toLocaleString()} row{machine.rows === 1 ? "" : "s"}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          {/* Step 4: some references have different values on different rows */}
          {showDuplicates && (
            <fieldset className="ref-pick ref-duplicates">
              <legend>Some references have different values on different rows</legend>
              {conflicts.length > 0 && (
                <ul className="ref-conflicts">
                  {conflicts.slice(0, SHOW_CONFLICTS).map((conflict, index) => (
                    <li key={`${conflict.reference}|${conflict.column}|${index}`}>
                      <b>{conflict.reference}</b> — {conflict.column}:{" "}
                      {(Array.isArray(conflict.values) ? conflict.values : [conflict.values])
                        .map(showValue)
                        .join(" / ")}
                    </li>
                  ))}
                </ul>
              )}
              {conflicts.length > SHOW_CONFLICTS && (
                <p className="ref-import-hint">And {conflicts.length - SHOW_CONFLICTS} more.</p>
              )}
              <div className="ref-duplicates-choice" role="radiogroup" aria-label="Which row to use">
                <label className="ref-pick-item">
                  <input
                    type="radio"
                    name="sm-duplicates"
                    checked={duplicates === "first"}
                    onChange={() => changeOptions({ duplicates: "first" })}
                  />
                  <span className="ref-pick-title">Use the first row</span>
                </label>
                <label className="ref-pick-item">
                  <input
                    type="radio"
                    name="sm-duplicates"
                    checked={duplicates === "last"}
                    onChange={() => changeOptions({ duplicates: "last" })}
                  />
                  <span className="ref-pick-title">Use the last row</span>
                </label>
              </div>
              {needsChoice && <p className="ref-import-hint">Please choose one before you save.</p>}
            </fieldset>
          )}

          {/* Step 5: what would change */}
          <div className="ref-machines">
            <span className="ref-machine-chip">
              New rows: <b>{counts.new.toLocaleString()}</b>
            </span>
            <span className="ref-machine-chip">
              Changed rows: <b>{counts.changed.toLocaleString()}</b>
            </span>
            <span className="ref-machine-chip">
              Unchanged: <b>{counts.unchanged.toLocaleString()}</b>
            </span>
            <span className="ref-machine-chip">
              New columns: <b>{newColumns.length.toLocaleString()}</b>
            </span>
            <span className="ref-machine-chip">
              Problems: <b>{counts.problems.toLocaleString()}</b>
            </span>
          </div>

          {problems.length > 0 && (
            <div className="problems ref-import-box" role="alert">
              <strong>Problems in the sheet. Nothing can be saved until they are fixed.</strong>
              <ul>
                {problems.slice(0, SHOW_ROWS).map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
              {problems.length > SHOW_ROWS && <p>And {problems.length - SHOW_ROWS} more.</p>}
            </div>
          )}

          {newColumns.length > 0 && (
            <div className="ref-import-columns">
              <h3>New columns ({newColumns.length.toLocaleString()})</h3>
              <p className="ref-import-hint">These columns of the sheet will be added to the table.</p>
              <div className="ref-machines">
                {newColumns.map((column) => (
                  <span className="ref-machine-chip" key={column.key || column.label}>
                    {column.label}
                    {typeName(column.type ?? column.data_type) && (
                      <i> {typeName(column.type ?? column.data_type)}</i>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {skipped.length > 0 && (
            <div className="ref-import-skipped">
              <h3>Columns left out ({skipped.length.toLocaleString()})</h3>
              <p className="ref-import-hint">These columns of the sheet are not used.</p>
              <div className="ref-machines">
                {skipped.map((item, index) => (
                  <span className="ref-machine-chip" key={`${skippedName(item)}-${index}`}>
                    {skippedName(item)}
                  </span>
                ))}
              </div>
            </div>
          )}

          {newRows.length > 0 && (
            <div className="ref-import-list">
              <h3>New rows ({newRows.length.toLocaleString()})</h3>
              <div className="ref-import-scroll">
                <table className="orders-table ref-import-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      {titles.map((item) => (
                        <th key={item.key}>{item.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {newRows.slice(0, SHOW_ROWS).map((row) => (
                      <tr key={`${row.machine ?? ""}|${row.reference}`}>
                        <td className="reference-cell" title={row.reference}>
                          {row.reference}
                        </td>
                        {titles.map((item) => (
                          <td key={item.key}>{showValue(row.values?.[item.key])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {newRows.length > SHOW_ROWS && (
                <p className="ref-import-hint">
                  Showing the first {SHOW_ROWS} of {newRows.length.toLocaleString()} new rows.
                </p>
              )}
            </div>
          )}

          {changedRows.length > 0 && (
            <div className="ref-import-list">
              <h3>Changed rows ({changedRows.length.toLocaleString()})</h3>
              <div className="ref-import-scroll">
                <table className="orders-table ref-import-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>What changes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changedRows.slice(0, SHOW_ROWS).map((row) => (
                      <tr key={`${row.machine ?? ""}|${row.reference}`}>
                        <td className="reference-cell" title={row.reference}>
                          {row.reference}
                        </td>
                        <td>
                          {(row.changes ?? []).map((change, index) => (
                            <div key={change.field ?? change.label ?? index} className="ref-import-change">
                              <span>{change.label || titleOf(change.field)}:</span> {showValue(change.from)}{" "}
                              <span aria-label="to">→</span> <b>{showValue(change.to)}</b>
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {changedRows.length > SHOW_ROWS && (
                <p className="ref-import-hint">
                  Showing the first {SHOW_ROWS} of {changedRows.length.toLocaleString()} changed rows.
                </p>
              )}
            </div>
          )}

          {!hasWork && problems.length === 0 && !busy && (
            <p className="ref-import-hint">Nothing in this sheet is new or different, so there is nothing to save.</p>
          )}

          <div className="ref-import-actions">
            <button type="button" className="btn-primary" onClick={confirmSave} disabled={!canConfirm}>
              {busy === "save" ? "Saving..." : "Confirm and save"}
            </button>
            <button type="button" className="btn-secondary" onClick={close} disabled={busy === "save"}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default SmImportPanel