import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { groupByMachine } from "../api/plannerApi"
import { usePlanner } from "../context/PlannerContext"
import PlannerBlock from "../components/PlannerBlock"
import { formatDate } from "../utils/scheduleHelpers"
import "./PlannerBlocks.css"
import "./Tidy.css"
import "./PlannerJob.css"

const PAGE_SIZE = 50

// "uncoded" becomes "Uncoded"
function titleCase(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

// "2026-11-26T12:42:11" becomes "26 Nov 2026, 12:42"
function formatMade(text) {
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return text ?? ""
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function PlannerPage() {
  const navigate = useNavigate()
  const {
    plan,
    running,
    seconds,
    error,
    helperUp,
    source,
    lastMaterial,
    setLastMaterial,
    startDate,
    setStartDate,
    removed,
    removeJobs,
    restoreJobs,
    run,
    clearAll,
  } = usePlanner()

  const [pages, setPages] = useState({}) // the page number of each machine block
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [confirm, setConfirm] = useState(null)
  const [notice, setNotice] = useState(null)
  const dialogRef = useRef(null)
  const fileInputRef = useRef(null)

  const meta = plan?.meta ?? {}
  const warnings = plan?.warnings ?? []
  const planDays = plan?.days ?? []
  const proven = Boolean(meta.search_finished)

  // Is there no sheet in the helper yet? (false only when the helper says so)
  const needsFile = source?.has_file === false

  // The jobs that are shown: the deleted ones are left out
  const removedSet = useMemo(() => new Set(removed), [removed])
  const visibleJobs = useMemo(
    () => (plan?.jobs ?? []).filter((job) => !removedSet.has(job.so)),
    [plan, removedSet]
  )
  const groups = useMemo(() => groupByMachine(visibleJobs), [visibleJobs])

  // The deleted jobs that belong to the plan that is shown (for the "Removed jobs" list)
  const removedJobs = useMemo(() => {
    const byNumber = new Map((plan?.jobs ?? []).map((job) => [job.so, job]))
    return removed.map((so) => byNumber.get(so) ?? { so })
  }, [plan, removed])

  const allSelected = visibleJobs.length > 0 && visibleJobs.every((job) => selected.has(job.so))

  // Opens or closes the "Are you sure?" window
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (confirm && !dialog.open) dialog.showModal()
    if (!confirm && dialog.open) dialog.close()
  }, [confirm])

  // The message with Undo disappears after 15 seconds
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 15000)
    return () => clearTimeout(timer)
  }, [notice])

  // ---- Excel upload ----

  function openFilePicker() {
    if (fileInputRef.current) fileInputRef.current.click()
  }

  // The planner picked a sheet: upload it and run the plan straight away
  function handleFileChosen(event) {
    const file = event.target.files?.[0]
    event.target.value = "" // so the same file can be picked again later
    if (file) run(file)
  }

  // Asks first, then deletes the sheet, the plan and the chances
  function handleDeleteSheet() {
    if (window.confirm("Delete the uploaded Excel sheet and the plan? Your References table is not changed.")) {
      clearAll()
    }
  }

  // "Run planner" reuses the last sheet. If there is no sheet yet, it asks for one.
  function handleRun() {
    if (needsFile) openFilePicker()
    else run()
  }

  // ---- Selecting ----

  function stopSelecting() {
    setSelectMode(false)
    setSelected(new Set())
  }

  function toggleOne(so) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(so)) next.delete(so)
      else next.add(so)
      return next
    })
  }

  function togglePage(sos, all) {
    setSelected((current) => {
      const next = new Set(current)
      sos.forEach((so) => (all ? next.delete(so) : next.add(so)))
      return next
    })
  }

  // A click on a row: in select mode it ticks the row, otherwise it opens the job
  function clickRow(so) {
    if (selectMode) toggleOne(so)
    else navigate(`/planner/jobs/${encodeURIComponent(so)}`)
  }

  // ---- Deleting ----

  function askDelete(sos) {
    if (sos.length === 0) return

    setConfirm({
      sos,
      title: sos.length === 1 ? `Delete SO ${sos[0]}?` : `Delete ${sos.length.toLocaleString()} jobs?`,
      message:
        "They disappear from this list now, and the planner leaves them out the next time you run it. You can undo it right after.",
    })
  }

  function runDelete() {
    const sos = confirm.sos
    removeJobs(sos)
    setSelected((current) => {
      const next = new Set(current)
      sos.forEach((so) => next.delete(so))
      return next
    })
    setConfirm(null)
    setNotice({
      text: `Removed ${sos.length.toLocaleString()} job${sos.length === 1 ? "" : "s"}. Run the planner again to make a plan without ${sos.length === 1 ? "it" : "them"}.`,
      undo: () => restoreJobs(sos),
    })
  }

  function undoDelete() {
    notice.undo()
    setNotice({ text: "Undone. The jobs are back." })
  }

  const skipped = Number(meta.rows_skipped_other_machines)

  return (
    <div className="page">
      <h1>Planner</h1>
      <p className="subtitle">The real 7-K plan, made by the planner helper</p>

      <section className="card planner-card">
        <div className="planner-head">
          <div>
            <h2>Run the planner</h2>
            <p className="planner-help">Makes the print plan with the planner helper on this laptop.</p>
          </div>
          <div className="planner-controls">
            <label className="planner-field">
              <span>Last material on the 7-K</span>
              <select value={lastMaterial} onChange={(event) => setLastMaterial(event.target.value)}>
                <option value="uncoated">Uncoated</option>
                <option value="coated">Coated</option>
              </select>
            </label>
            <label className="planner-field">
              <span>Start date</span>
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              hidden
              onChange={handleFileChosen}
              aria-label="Choose the planner's Excel sheet"
            />
            <button
              className="btn-secondary"
              type="button"
              onClick={openFilePicker}
              disabled={running}
              title="Choose a new Excel sheet. The plan runs right after."
            >
              Upload Excel
            </button>
            {(source?.has_file || plan) && (
              <button
                className="btn-secondary"
                type="button"
                onClick={handleDeleteSheet}
                disabled={running}
                title="Delete the uploaded sheet and the plan"
              >
                Delete sheet
              </button>
            )}
            <button className="btn-primary" type="button" onClick={handleRun} disabled={running}>
              {running ? "Planning..." : "Run planner"}
            </button>
          </div>
        </div>

        <p className="helper-line">
          <span
            className={
              helperUp === true
                ? "helper-dot helper-dot-up"
                : helperUp === false
                  ? "helper-dot helper-dot-down"
                  : "helper-dot"
            }
          />
          {helperUp === null && "Checking the planner helper..."}
          {helperUp === true && "The planner helper is running."}
          {helperUp === false && "The planner helper is not running. Start it with: py planner_api.py"}
        </p>

        {/* Which sheet is in use */}
        {helperUp !== false && (
          <p className="planner-source">
            {needsFile ? (
              "Upload the planner's Excel sheet to start."
            ) : source?.has_file ? (
              <>
                Sheet in use: <b>{source.filename || "uploaded sheet"}</b>
                {source.uploaded_at && <> (uploaded {formatMade(source.uploaded_at)})</>}
              </>
            ) : null}
          </p>
        )}

        {running && (
          <div className="planner-running" role="status">
            Planning... please wait ({seconds} s). This can take up to a minute.
          </div>
        )}

        {error && (
          <div className="problems" role="alert">
            {error}
          </div>
        )}

        {!plan && !running && !error && !needsFile && (
          <p className="planner-empty">There is no plan yet. Press Run planner.</p>
        )}

        {plan && (
          <div className="planner-result">
            <div className="planner-status">
              <span
                className={
                  proven ? "planner-badge planner-badge-proven" : "planner-badge planner-badge-partial"
                }
              >
                {proven ? "Proven best" : "Best found so far"}
              </span>
              <span>{meta.label}</span>
            </div>

            <p className="planner-made">
              Made {formatMade(meta.generated_at)}. Start date{" "}
              {meta.start_date ? formatDate(meta.start_date) : ""}. Last material on the 7-K:{" "}
              {titleCase(meta.last_material)}.
            </p>

            {Number.isFinite(skipped) && (
              <p className="planner-made">
                {skipped.toLocaleString()} row{skipped === 1 ? "" : "s"} of other machines{" "}
                {skipped === 1 ? "was" : "were"} skipped. Only the 7-K rows are planned.
              </p>
            )}

            <div className="planner-facts">
              <div className="planner-fact">
                <span>Jobs planned</span>
                <b>{Number(meta.jobs_planned ?? 0).toLocaleString()}</b>
              </div>
              <div className="planner-fact">
                <span>Waiting</span>
                <b>{Number(meta.jobs_waiting ?? 0).toLocaleString()}</b>
              </div>
              <div className="planner-fact">
                <span>Need a decision</span>
                <b>{Number(meta.jobs_need_decision ?? 0).toLocaleString()}</b>
              </div>
              <div className="planner-fact">
                <span>Clicks planned (per day: {Number(meta.capacity_per_day ?? 0).toLocaleString()})</span>
                <b>{Number(meta.total_clicks_planned ?? 0).toLocaleString()}</b>
              </div>
              <div className="planner-fact">
                <span>Blanket changes</span>
                <b>{Number(meta.blanket_changes ?? 0).toLocaleString()}</b>
              </div>
            </div>

            {warnings.map((warning) => (
              <p className="planner-warning" key={warning} role="alert">
                {warning}
              </p>
            ))}

            {planDays.length > 0 && (
              <div className="planner-days">
                {planDays.slice(0, 14).map((day) => (
                  <div className="planner-day" key={day.date}>
                    <b>{formatDate(day.date)}</b>
                    <span>{Number(day.jobs).toLocaleString()} jobs</span>
                    <span>{Number(day.clicks_planned).toLocaleString()} clicks</span>
                    <span className="planner-day-unused">
                      {Number(day.clicks_unused).toLocaleString()} unused
                    </span>
                  </div>
                ))}
                {planDays.length > 14 && (
                  <div className="planner-day">
                    <span>and {planDays.length - 14} more days</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {removed.length > 0 && (
        <details className="removed-jobs">
          <summary>
            Removed jobs ({removed.length.toLocaleString()}). The planner leaves them out when you run it.
          </summary>
          <ul>
            {removedJobs.map((job) => (
              <li key={job.so}>
                <span className="so-text">SO {job.so}</span>
                {job.customer && <span>{job.customer}</span>}
                <button type="button" className="link-button" onClick={() => restoreJobs([job.so])}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {notice && (
        <div className="orders-notice" role="status">
          <span>{notice.text}</span>
          <span className="orders-notice-actions">
            {notice.undo && (
              <button type="button" className="orders-notice-button" onClick={undoDelete}>
                Undo
              </button>
            )}
            <button type="button" className="orders-notice-button" onClick={() => setNotice(null)}>
              Close
            </button>
          </span>
        </div>
      )}

      {plan && visibleJobs.length > 0 && (
        <div className="planner-toolbar">
          <span className="orders-count">{visibleJobs.length.toLocaleString()} jobs</span>
          <button
            type="button"
            className={selectMode ? "btn-secondary select-toggle select-toggle-on" : "btn-secondary select-toggle"}
            aria-pressed={selectMode}
            onClick={selectMode ? stopSelecting : () => setSelectMode(true)}
          >
            {selectMode ? "Done" : "Select"}
          </button>
        </div>
      )}

      {selectMode && (
        <div className="bulk-bar">
          <span>
            {selected.size === 0 ? (
              "Tick the jobs you want to delete."
            ) : (
              <>
                <b>{selected.size.toLocaleString()}</b> selected
              </>
            )}
          </span>
          {selected.size > 0 && !allSelected && (
            <button
              type="button"
              className="link-button"
              onClick={() => setSelected(new Set(visibleJobs.map((job) => job.so)))}
            >
              Select all {visibleJobs.length.toLocaleString()} jobs
            </button>
          )}
          <span className="bulk-actions">
            <button
              type="button"
              className="btn-danger"
              disabled={selected.size === 0}
              onClick={() => askDelete([...selected])}
            >
              Delete selected
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={selected.size === 0}
              onClick={() => setSelected(new Set())}
            >
              Clear selection
            </button>
          </span>
        </div>
      )}

      {groups.map((group) => (
        <PlannerBlock
          key={group.machine}
          machine={group.machine}
          jobs={group.jobs}
          days={planDays}
          page={pages[group.machine] ?? 1}
          pageSize={PAGE_SIZE}
          onPageChange={(value) => setPages((current) => ({ ...current, [group.machine]: value }))}
          selectMode={selectMode}
          selected={selected}
          onToggleOne={toggleOne}
          onTogglePage={togglePage}
          onRowClick={clickRow}
          onAskDelete={askDelete}
        />
      ))}

      <dialog ref={dialogRef} className="confirm-dialog" onClose={() => setConfirm(null)}>
        {confirm && (
          <>
            <h2>{confirm.title}</h2>
            <p>{confirm.message}</p>
            <div className="confirm-actions">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button type="button" className="btn-danger" onClick={runDelete}>
                Delete
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  )
}

export default PlannerPage