import { useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router"
import { machinesByStep, printMachines, stepNames } from "../data/machines"
import { usePlanner } from "../context/PlannerContext"
import { getMonteCarlo } from "../api/plannerApi"
import { nextSlot } from "../utils/calendarHelpers"
import { formatDate, todayIso, validateSteps } from "../utils/scheduleHelpers"
import "./OrderDetailPage.css"
import "./OrderDetailChooseDate.css"
import "./OrderDetailSteps.css"
import "./PlannerJob.css"

const DEFAULT_GAP = 12 // hours, same default as in the sample order profile
const GAP_CHOICES = [24, 12, 0] // 0 means "None"

function gapText(hours) {
  return hours === 0 ? "None" : `${hours} hours`
}
const STEP_ORDER = Object.keys(stepNames) // printing, varnish, softTouch, pasting, doubleTape, dieCutting

const STATUS_INFO = {
  planned: { label: "Planned", className: "tag-met" },
  waiting: { label: "Waiting", className: "tag-risk" },
  needs_decision: { label: "Needs decision", className: "tag-not-met" },
}

// "CUSTOMER URGENT" becomes "Customer Urgent"
function titleCase(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

// The planner writes the shift as "A", "B" or "A to B". This gives the start shift and the end shift.
function shiftEnds(shift) {
  if (!shift) return ["A", "A"]
  if (shift === "A to B") return ["A", "B"]
  return [shift, shift]
}

function machinesFor(type) {
  return type === "printing" ? printMachines : machinesByStep[type]
}

function makeStep(type, machine, start, end) {
  return { id: type, type, name: stepNames[type], machine, outside: false, start, end }
}

// The printing step comes from the real plan
function printingFromPlan(job) {
  const [startShift, endShift] = shiftEnds(job.shift)
  const date = job.plan_date ?? ""
  return makeStep(
    "printing",
    job.machine,
    { date, shift: startShift },
    { date, shift: endShift }
  )
}

// A new step starts in the shift after the step before it. The planner can change it.
function newStep(steps, type) {
  const position = STEP_ORDER.indexOf(type)
  const before = steps.filter((step) => STEP_ORDER.indexOf(step.type) < position).pop()
  const point = before?.end?.date ? nextSlot(before.end, new Set()) : { date: todayIso(), shift: "A" }
  return makeStep(type, machinesFor(type)[0], point, point)
}

function MachineSelect({ step, onChange }) {
  return (
    <label className="field">
      <span>Machine</span>
      <select value={step.machine} onChange={(event) => onChange(event.target.value)}>
        {machinesFor(step.type).map((machine) => (
          <option key={machine} value={machine}>
            {machine}
          </option>
        ))}
      </select>
    </label>
  )
}

// One line of inputs: a date and a shift. Used for both "From" and "To".
function TimeFields({ label, stepName, point, onChange }) {
  return (
    <div className="time-fields">
      <span className="time-label">{label}</span>
      <input
        type="date"
        value={point.date}
        onChange={(event) => onChange("date", event.target.value)}
        aria-label={`${stepName} ${label} date`}
      />
      <select
        value={point.shift}
        onChange={(event) => onChange("shift", event.target.value)}
        aria-label={`${stepName} ${label} shift`}
      >
        <option value="A">Shift A</option>
        <option value="B">Shift B</option>
      </select>
    </div>
  )
}

// The profile of one job of the planner
function PlannerJobPage() {
  const { so } = useParams()
  const { plan, edits, saveEdit, clearEdit } = usePlanner()

  const [choosing, setChoosing] = useState(false) // the calendar panel is open
  const [pickedDate, setPickedDate] = useState("") // date in the calendar box
  const [chosenDate, setChosenDate] = useState("") // date picked but not accepted yet
  const [draft, setDraft] = useState(null) // the steps being edited (null = not editing)
  const [problems, setProblems] = useState([])
  const [draftGap, setDraftGap] = useState(DEFAULT_GAP)
  const dateInputRef = useRef(null)

  // When the panel opens, put the cursor in the box and show the calendar
  useEffect(() => {
    if (!choosing) return
    const input = dateInputRef.current
    if (!input) return
    input.focus()
    try {
      input.showPicker()
    } catch {
      // Some browsers do not allow this. The planner can click the box instead.
    }
  }, [choosing])

  const job = (plan?.jobs ?? []).find((item) => item.so === so)
    const [monte, setMonte] = useState(null) // the Monte Carlo result

  // Load the Monte Carlo result (again after each new plan)
  useEffect(() => {
    let cancelled = false
    getMonteCarlo().then((data) => {
      if (!cancelled) setMonte(data)
    })
    return () => {
      cancelled = true
    }
  }, [plan])
  if (!job) {
    return (
      <div className="page">
        <h1>Job not found</h1>
        <p className="subtitle">
          There is no job SO {so} in the plan. It may have been removed, or the plan was not loaded.
        </p>
        <p>
          <Link to="/planner" className="back-link">Go to the Planner</Link>
        </p>
      </div>
    )
  }

  const edit = edits?.[so] ?? {}
  const info = STATUS_INFO[job.status] ?? { label: job.status, className: "tag-risk" }
    // The result of this job. It is used only if it belongs to the plan that is shown now.
  const found = monte?.jobs?.find((item) => item.so === job.so)
  const chanceInfo = found && found.planned_date === job.plan_date ? found : null

  // ---- Dates ----
  const shownIso = edit.acceptedDate || job.plan_date || ""
  const shownText = shownIso ? formatDate(shownIso) : "No date yet"
  const chosenText = chosenDate ? formatDate(chosenDate) : ""
  const pickedIsValid = pickedDate !== "" && pickedDate >= todayIso()
  const acceptedAlready = Boolean(edit.acceptedDate) && chosenDate === ""

  function openCalendar() {
    setPickedDate(chosenDate || shownIso || todayIso())
    setChoosing(true)
  }

  function applyChosenDate() {
    setChosenDate(pickedDate)
    setChoosing(false)
  }

  function acceptDate() {
    saveEdit(so, { acceptedDate: chosenDate || shownIso })
    setChosenDate("")
    setChoosing(false)
  }

  // ---- Steps ----
  const steps = edit.steps ?? [printingFromPlan(job)]
  const savedGap = edit.gap ?? DEFAULT_GAP
  const missingTypes = STEP_ORDER.filter((type) => !(draft ?? steps).some((step) => step.type === type))

  function startEditing() {
    setDraft(structuredClone(steps))
    setDraftGap(savedGap)
    setProblems([])
  }

  function cancelEditing() {
    setDraft(null)
    setProblems([])
  }

  function saveEditing() {
    const found = validateSteps(draft)
    if (found.length > 0) {
      setProblems(found)
      return
    }
    saveEdit(so, { steps: draft, gap: draftGap })
    setDraft(null)
    setProblems([])
  }
  function changeMachine(index, machine) {
    setDraft((current) => current.map((step, i) => (i === index ? { ...step, machine } : step)))
  }

  function changePoint(index, which, field, value) {
    setDraft((current) =>
      current.map((step, i) =>
        i === index ? { ...step, [which]: { ...step[which], [field]: value } } : step
      )
    )
  }

  function addStep(type) {
    if (!type) return
    setDraft((current) =>
      [...current, newStep(current, type)].sort(
        (a, b) => STEP_ORDER.indexOf(a.type) - STEP_ORDER.indexOf(b.type)
      )
    )
  }

  function removeStep(index) {
    setDraft((current) => current.filter((_, i) => i !== index))
  }

  return (
    <div className="page">
      <h1>
        SO {job.so} · {job.customer || "No customer"} · {titleCase(job.order_type)}
      </h1>

      <div className="detail-grid">
        <div className="detail-column">
          {/* Card 1: the date */}
          <div className="card detail-card">
            <h2>Print date</h2>
            <div className="date-row">
              <span className="big-date">{shownText}</span>
              <span className={`tag ${info.className}`}>{info.label}</span>
            </div>
            <p className="note">
              The date the planner prints this job on the {job.machine}. The delivery date is not
              calculated yet.
            </p>

            {acceptedAlready && !choosing && (
              <div className="accepted-note">Date accepted by the planner.</div>
            )}

            {chosenDate !== "" && !choosing && (
              <div className="choose-result">
                <p className="choose-line">
                  <span>
                    Your chosen date: <b>{chosenText}</b>
                  </span>
                  <button type="button" className="choose-link" onClick={() => setChosenDate("")}>
                    Back to {edit.acceptedDate ? "accepted" : "planned"} date
                  </button>
                </p>
              </div>
            )}

            <div className="button-row">
              <button
                className="btn-primary"
                type="button"
                onClick={acceptDate}
                disabled={acceptedAlready || (!shownIso && !chosenDate)}
              >
                {acceptedAlready ? "Date accepted" : `Accept ${chosenText || shownText}`}
              </button>
              <button className="btn-secondary" type="button" onClick={openCalendar}>
                Choose another date
              </button>
            </div>

            {choosing && (
              <div className="choose-panel">
                <label className="choose-label" htmlFor="chosen-date">
                  Pick a date from the calendar
                </label>
                <input
                  id="chosen-date"
                  ref={dateInputRef}
                  type="date"
                  min={todayIso()}
                  value={pickedDate}
                  onChange={(event) => setPickedDate(event.target.value)}
                />
                <div className="choose-actions">
                  <button className="btn-secondary" type="button" onClick={() => setChoosing(false)}>
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    type="button"
                    onClick={applyChosenDate}
                    disabled={!pickedIsValid}
                  >
                    Use this date
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Card 2: the steps */}
          <div className="card detail-card">
            <div className="card-head">
              <h2>Steps in the schedule</h2>
              <div className="card-actions">
                {draft === null ? (
                  <button className="btn-secondary" type="button" onClick={startEditing}>
                    Edit steps
                  </button>
                ) : (
                  <>
                    <button className="btn-secondary" type="button" onClick={cancelEditing}>
                      Cancel
                    </button>
                    <button className="btn-primary" type="button" onClick={saveEditing}>
                      Save changes
                    </button>
                  </>
                )}
              </div>
            </div>

            {draft === null ? (
              <div className="steps-scroll">
                <table className="steps-table">
                  <thead>
                    <tr>
                      <th>Step</th>
                      <th>Machine</th>
                      <th>From</th>
                      <th className="steps-shift">Shift</th>
                      <th>To</th>
                      <th className="steps-shift">Shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {steps.map((step) => (
                      <tr key={step.id}>
                        <td>{step.name}</td>
                        <td>{step.machine}</td>
                        <td className="steps-date">{step.start.date ? formatDate(step.start.date) : "—"}</td>
                        <td className="steps-shift">{step.start.date ? step.start.shift : ""}</td>
                        <td className="steps-date">{step.end.date ? formatDate(step.end.date) : "—"}</td>
                        <td className="steps-shift">{step.end.date ? step.end.shift : ""}</td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan={4}>Safety gap before dispatch</td>
                      <td colSpan={2} className="steps-gap-value">
                        {gapText(savedGap)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="step-list">
                {draft.map((step, index) => (
                  <div className="edit-step" key={step.id}>
                    <div className="edit-step-head">
                      <b>{step.name}</b>
                      <MachineSelect step={step} onChange={(machine) => changeMachine(index, machine)} />
                      {step.type !== "printing" && (
                        <button
                          type="button"
                          className="btn-secondary step-remove"
                          onClick={() => removeStep(index)}
                        >
                          Remove step
                        </button>
                      )}
                    </div>
                    <div className="edit-times">
                      <TimeFields
                        label="From"
                        stepName={step.name}
                        point={step.start}
                        onChange={(field, value) => changePoint(index, "start", field, value)}
                      />
                      <TimeFields
                        label="To"
                        stepName={step.name}
                        point={step.end}
                        onChange={(field, value) => changePoint(index, "end", field, value)}
                      />
                    </div>
                  </div>
                ))}

                {missingTypes.length > 0 && (
                  <div className="add-step-row">
                    <label className="field">
                      <span>Add a step</span>
                      <select value="" onChange={(event) => addStep(event.target.value)}>
                        <option value="">Choose a step...</option>
                        {missingTypes.map((type) => (
                          <option key={type} value={type}>
                            {stepNames[type]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="step-row">
                  <span>Safety gap before dispatch</span>
                  <select
                    className="gap-select"
                    value={draftGap}
                    onChange={(event) => setDraftGap(Number(event.target.value))}
                    aria-label="Safety gap before dispatch"
                  >
                    {GAP_CHOICES.map((hours) => (
                      <option key={hours} value={hours}>
                        {gapText(hours)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {problems.length > 0 && (
              <div className="problems" role="alert">
                <b>Please fix this before saving:</b>
                <ul>
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            )}

            {draft === null && edit.steps && (
              <p className="edited-note">
                Steps edited by the planner. The plan itself has not changed.{" "}
                <button
                  type="button"
                  className="choose-link"
                  onClick={() => clearEdit(so)}
                >
                  Go back to the plan
                </button>
              </p>
            )}
          </div>
        </div>

        {/* Dark card on the right: the chance */}
            {/* Dark card on the right: the chance */}
        <div className="card detail-card chance-card-empty">
          <h2>Chance of finishing by each date</h2>
          {chanceInfo ? (
            <>
              <p className="note">
                {Number(monte.settings.runs).toLocaleString()} simulated runs · assumed machine numbers
              </p>
              {chanceInfo.chances.map((item) => (
                <div className="chance-row" key={item.date}>
                  <span className={item.recommended ? "chance-label strong" : "chance-label"}>
                    {formatDate(item.date)}
                    {item.recommended && (
                      <>
                        <br />
                        (recommended)
                      </>
                    )}
                  </span>
                  <div className="chance-track">
                    <div className="chance-fill" style={{ width: `${item.chance}%` }} />
                  </div>
                  <span className="chance-value">{item.chance}%</span>
                </div>
              ))}
            </>
          ) : (
            <p className="note">Not calculated yet. Press Run planner on the Planner tab.</p>
          )}
        </div>
      </div>
    </div>
  )
}

export default PlannerJobPage