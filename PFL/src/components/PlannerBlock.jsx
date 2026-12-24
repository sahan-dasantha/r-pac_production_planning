import { Fragment, useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import PageControls from "./PageControls"
import { formatDate, formatLongDate } from "../utils/scheduleHelpers"

// The three states a job can have, as your helper writes them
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

function TrashIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 14h10l1-14" />
      <path d="M10 10v6" />
      <path d="M14 10v6" />
    </svg>
  )
}

// Planned jobs first (by date, then order in the day), then waiting, then needs decision
function orderJobs(jobs) {
  const planned = jobs
    .filter((job) => job.status === "planned")
    .sort(
      (a, b) =>
        (a.plan_date ?? "").localeCompare(b.plan_date ?? "") ||
        (a.order_in_day ?? 0) - (b.order_in_day ?? 0)
    )
  const waiting = jobs.filter((job) => job.status === "waiting")
  const needsDecision = jobs.filter((job) => job.status === "needs_decision")
  const others = jobs.filter((job) => !STATUS_INFO[job.status])

  return [...planned, ...waiting, ...needsDecision, ...others]
}

// Jobs of the same day (or of the same state) are shown under one heading
function groupKeyOf(job) {
  return job.status === "planned" ? `day-${job.plan_date}` : `state-${job.status}`
}

function plural(count, word) {
  return `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`
}

function headingText(job, group, days) {
  if (job.status === "planned") {
    const day = days.find((item) => item.date === job.plan_date)
    const jobCount = day ? day.jobs : group.count
    const clicks = day ? day.clicks_planned : group.clicks

    let text = job.plan_day ? `Day ${job.plan_day}, ` : ""
    text += `${formatLongDate(job.plan_date)}: ${plural(jobCount, "job")}, ${clicks.toLocaleString()} clicks planned`
    if (day) text += `, ${day.clicks_unused.toLocaleString()} clicks unused`
    return text
  }

  const label = STATUS_INFO[job.status]?.label ?? job.status
  const title = job.status === "needs_decision" ? "Needs a decision" : label
  return `${title}: ${plural(group.count, "job")}, ${group.clicks.toLocaleString()} clicks`
}

// One machine with the real plan from the planner. Click the name to open or close it.
function PlannerBlock({
  machine,
  jobs,
  days,
  page,
  pageSize,
  onPageChange,
  selectMode,
  selected,
  onToggleOne,
  onTogglePage,
  onRowClick,
  onAskDelete,
}) {
  const [open, setOpen] = useState(true)
  const headerCheckRef = useRef(null)
  const ordered = orderJobs(jobs)

  // How many jobs and clicks are in each group (used in the headings)
  const groups = new Map()
  ordered.forEach((job) => {
    const key = groupKeyOf(job)
    const group = groups.get(key) ?? { count: 0, clicks: 0 }
    group.count += 1
    group.clicks += job.clicks ?? 0
    groups.set(key, group)
  })

  const totalPages = Math.max(1, Math.ceil(ordered.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const firstIndex = (currentPage - 1) * pageSize
  const pageRows = ordered.slice(firstIndex, firstIndex + pageSize)

  const allPageSelected = pageRows.length > 0 && pageRows.every((job) => selected.has(job.so))
  const somePageSelected = pageRows.some((job) => selected.has(job.so))

  // The header checkbox shows a dash when only some rows of the page are selected
  useEffect(() => {
    if (headerCheckRef.current) {
      headerCheckRef.current.indeterminate = somePageSelected && !allPageSelected
    }
  }, [somePageSelected, allPageSelected, selectMode, open])

  const columnCount = selectMode ? 11 : 10

  let previousKey = null

  return (
    <section className="machine-block">
      <h2 className="block-head">
        <button
          type="button"
          className="block-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="block-arrow" aria-hidden="true" />
          <span className="block-name">{machine}</span>
          <span className="block-count">
            {plural(ordered.length, "job")}, real plan from the planner (print dates)
          </span>
        </button>
      </h2>

      {open && (
        <>
          <div className="card table-card orders-table-card">
            <table className="orders-table planner-table">
              <colgroup>
                {selectMode && <col className="pcol-check" />}
                <col className="pcol-order" />
                <col className="pcol-reference" />
                <col className="pcol-customer" />
                <col className="pcol-type" />
                <col className="pcol-material" />
                <col className="pcol-clicks" />
                <col className="pcol-date" />
                <col className="pcol-shift" />
                <col className="pcol-status" />
                <col className="pcol-delete" />
              </colgroup>
              <thead>
                <tr>
                  {selectMode && (
                    <th className="check-cell">
                      <input
                        type="checkbox"
                        ref={headerCheckRef}
                        checked={allPageSelected}
                        onChange={() => onTogglePage(pageRows.map((job) => job.so), allPageSelected)}
                        aria-label={`Select all ${machine} jobs on this page`}
                      />
                    </th>
                  )}
                  <th>Order</th>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Type</th>
                  <th>Material</th>
                  <th className="number-cell">Clicks</th>
                  <th>Print date</th>
                  <th>Shift</th>
                  <th>Status</th>
                  <th className="delete-cell">
                    <span className="visually-hidden">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((job) => {
                  const key = groupKeyOf(job)
                  const showHeading = key !== previousKey
                  previousKey = key

                  const info = STATUS_INFO[job.status] ?? { label: job.status, className: "tag-risk" }

                  return (
                    <Fragment key={job.so}>
                      {showHeading && (
                        <tr className="group-heading-row">
                          <td colSpan={columnCount}>{headingText(job, groups.get(key), days)}</td>
                        </tr>
                      )}
                      <tr
                        className={selected.has(job.so) ? "row-selected planner-row" : "planner-row"}
                        onClick={() => onRowClick(job.so)}
                      >
                        {selectMode && (
                          <td className="check-cell" onClick={(event) => event.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selected.has(job.so)}
                              onChange={() => onToggleOne(job.so)}
                              aria-label={`Select SO ${job.so}`}
                            />
                          </td>
                        )}
                        <td>
                          <Link
                            to={`/planner/jobs/${encodeURIComponent(job.so)}`}
                            className="so-link so-text"
                            onClick={(event) => event.stopPropagation()}
                          >
                            SO {job.so}
                          </Link>
                        </td>
                        <td className="reference-cell" title={job.reference}>{job.reference}</td>
                        <td>{job.customer}</td>
                        <td>{titleCase(job.order_type)}</td>
                        <td>{titleCase(job.material)}</td>
                        <td className="number-cell">{(job.clicks ?? 0).toLocaleString()}</td>
                        <td className="date-cell">
                          {job.plan_date ? formatDate(job.plan_date) : "No date yet"}
                        </td>
                        <td>{job.shift ?? ""}</td>
                        <td>
                          <span className={`tag ${info.className}`}>{info.label}</span>
                        </td>
                        <td className="delete-cell" onClick={(event) => event.stopPropagation()}>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Delete SO ${job.so}`}
                            title="Delete this job"
                            onClick={() => onAskDelete([job.so])}
                          >
                            <TrashIcon />
                          </button>
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <PageControls
              page={currentPage}
              totalPages={totalPages}
              firstShown={firstIndex + 1}
              lastShown={firstIndex + pageRows.length}
              total={ordered.length}
              onPageChange={onPageChange}
            />
          )}
        </>
      )}
    </section>
  )
}

export default PlannerBlock