import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { finishingGroups, printMachines, stepNames } from "../data/machines"
import { lockedPrinting } from "../data/boardData"
import { useSchedule } from "../context/ScheduleContext"
import { usePlanner } from "../context/PlannerContext"
import { buildBoard } from "../utils/boardHelpers"
import { addDays, pointFromSlot } from "../utils/calendarHelpers"
import { planJobMove } from "../utils/moveHelpers"
import { plannedJobsToBoard } from "../utils/plannedToBoard"
import { formatDate, todayIso } from "../utils/scheduleHelpers"
import "./SchedulePage.css"
import "./BoardControls.css"

// How many days the board shows at a time
const WINDOW_DAYS = 14
// One shift holds 40,000 clicks (80,000 a day)
const CLICKS_PER_SHIFT = 40000

// ---- How the planned jobs look on the 7-K. Change these numbers to adjust them. ----
// Width of one day on the board, in pixels (a shift is half of it).
// 288 makes a shift fit exactly 4 small boxes in a row, with a comfortable space around them.
// (Make it bigger for more space, smaller for a tighter fit. One more small box per row needs about +62.)
const DAY_MIN_WIDTH = 288
// Every planned job is a box in one of THREE sizes, so no job is lost and none is huge:
//   small  (under MEDIUM_CLICKS)         : a small coloured box
//   medium (MEDIUM_CLICKS or more)       : a wider box that shows the clicks, like "12k"
//   large  (LARGE_CLICKS or more)        : the widest box, that also shows the clicks, like "62k"
const MEDIUM_CLICKS = 8000
const LARGE_CLICKS = 25000
const CHIP_WIDTH_SMALL = 26
const CHIP_WIDTH_MEDIUM = 46
const CHIP_WIDTH_LARGE = 88

function chipTier(clicks) {
  const value = Number(clicks) || 0
  if (value >= LARGE_CLICKS) return "large"
  if (value >= MEDIUM_CLICKS) return "medium"
  return "small"
}

function chipWidthOf(tier) {
  if (tier === "large") return CHIP_WIDTH_LARGE
  if (tier === "medium") return CHIP_WIDTH_MEDIUM
  return CHIP_WIDTH_SMALL
}

// 12,400 becomes "12k"
function shortClicks(clicks) {
  const value = Number(clicks) || 0
  return value >= 1000 ? `${Math.round(value / 1000)}k` : String(value)
}

// Splits a planned job into one part for each shift it touches (one part, or two when it runs from A into B)
function chipParts(block) {
  const spills = block.endSlot > block.startSlot
  const total = Number(block.clicks) || 0
  // How many of the job's clicks fall in the first shift, and how many in the next one
  const firstClicks = spills
    ? Math.min(total, Math.max(CLICKS_PER_SHIFT - Number(block.startClicksInDay || 0), 1))
    : total
  const parts = [
    { key: block.id, slot: block.startSlot, part: spills ? "first" : "single", clicks: firstClicks },
  ]
  if (spills) {
    // The second part sits in the next shift, because the job runs from the start of that shift
    parts.push({
      key: `${block.id}-next-shift`,
      slot: block.endSlot,
      part: "second",
      clicks: Math.max(total - firstClicks, 1),
    })
  }
  return parts
}

// The same reference always gets the same colour: a "hue" (0 to 359 on the colour wheel) and a "light" (lightness in %).
// Each new reference jumps about 137 degrees around the wheel, and every second one is darker,
// so references next to each other look clearly different.
const DEFAULT_CHIP_COLOR = { hue: 210, light: 84 }

function makeReferenceColors(jobs) {
  const references = [...new Set(jobs.map((job) => job.customer).filter(Boolean))].sort()
  return new Map(
    references.map((reference, index) => [
      reference,
      { hue: Math.round((index * 137.508) % 360), light: index % 2 === 0 ? 84 : 70 },
    ])
  )
}

// Format the ISO date without adding a timezone shift.
function formatPlannedDate(isoDate) {
  if (!isoDate) return ""
  const [year, month, day] = isoDate.split("-").map(Number)
  if (!year || !month || !day) return isoDate

  const date = new Date(year, month - 1, day)
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(date)
  const monthName = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(date)
  return `${weekday} ${day} ${monthName} ${year}`
}

function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
      <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}

// Chooses the look of a box: its colour comes from the kind of step
function barClassName(block, hasClash) {
  let name = "job-bar"
  if (block.kind === "downtime") {
    name += " job-bar-down"
  } else {
    name += ` job-bar-${block.stepType}`
    if (block.planned) name += " job-bar-planned"
    if (block.locked) name += " job-bar-locked"
  }
  if (hasClash) name += " job-bar-clash"
  return name
}

function PlannedInfoPopover({ block, anchorRef, onClose, onToggleLock }) {
  const popoverRef = useRef(null)
  const [placement, setPlacement] = useState({ visibility: "hidden" })
  const details = [
    ["SO", block.soNumber],
    ["Reference", block.reference],
    ["Customer", block.customer],
    ["Order type", block.orderType],
    ["Material", block.material],
    ["Clicks", Number(block.clicks || 0).toLocaleString()],
    ["Machine", block.machine],
    ["Plan date", formatPlannedDate(block.planDate)],
    block.acceptedDate && block.acceptedDate !== block.planDate
      ? ["Accepted date", formatPlannedDate(block.acceptedDate)]
      : null,
    ["Status", block.status],
    ["Shift", block.shift],
    ["Locked", block.locked ? "Yes" : "No"],
  ]

  useLayoutEffect(() => {
    const popover = popoverRef.current
    const anchor = anchorRef.current
    if (!popover || !anchor) return undefined

    function placePopover() {
      const board = popover.closest(".board-card")
      const scrollArea = popover.closest(".board-scroll")
      if (!board || !scrollArea) return

      const boardRect = board.getBoundingClientRect()
      const scrollRect = scrollArea.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      const topEdge = Math.max(boardRect.top, scrollRect.top, 8)
      const bottomEdge = Math.min(boardRect.bottom, scrollRect.bottom, window.innerHeight - 8)
      const leftEdge = Math.max(boardRect.left, scrollRect.left, 8)
      const rightEdge = Math.min(boardRect.right, scrollRect.right, window.innerWidth - 8)
      const width = Math.max(0, Math.min(320, rightEdge - leftEdge))
      const wantedHeight = Math.min(popover.scrollHeight, window.innerHeight * 0.55, 380)
      const roomAbove = Math.max(0, anchorRect.top - topEdge - 8)
      const roomBelow = Math.max(0, bottomEdge - anchorRect.bottom - 8)
      const openAbove = roomBelow < wantedHeight && roomAbove > roomBelow
      const room = openAbove ? roomAbove : roomBelow
      const height = Math.min(wantedHeight, room)
      const left = Math.min(Math.max(anchorRect.left, leftEdge), rightEdge - width)
      const requestedTop = openAbove
        ? anchorRect.top - height - 8
        : anchorRect.bottom + 8
      const top = Math.min(Math.max(requestedTop, topEdge), bottomEdge - height)

      setPlacement({ position: "fixed", left, top, width, maxHeight: height, visibility: "visible" })
    }

    placePopover()
    window.addEventListener("resize", placePopover)
    window.addEventListener("scroll", placePopover, true)
    return () => {
      window.removeEventListener("resize", placePopover)
      window.removeEventListener("scroll", placePopover, true)
    }
  }, [anchorRef, block.soNumber])

  return (
    <div
      ref={popoverRef}
      className="planned-popover planned-info-popover"
      style={placement}
      role="dialog"
      aria-label={`Planned job ${block.soNumber} details`}
    >
      <button className="planned-popover-close" type="button" onClick={onClose} aria-label="Close job details">
        ×
      </button>
      <b>Planned job details</b>
      <dl className="planned-detail-list">
        {details.filter(Boolean).map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </Fragment>
        ))}
      </dl>
      {onToggleLock && (
        <button
          type="button"
          className="planned-lock-button"
          onClick={() => onToggleLock(block.soNumber, !block.locked)}
        >
          <LockIcon />
          {block.locked ? "Unlock this job" : "Lock this job"}
        </button>
      )}
      <Link className="planned-profile-link" to={`/planner/jobs/${encodeURIComponent(block.soNumber)}`}>
        Open job profile
      </Link>
    </div>
  )
}

// One small coloured box for a planned job. It sits inside the shift where the job starts.
// Small box: just the colour. Medium and large boxes: the clicks. The SO number is only in the bubble and the details.
// Mouse over it: a small bubble shows the SO number and customer. Click it: all the details.
function PlannedChip({ block, part = "single", partClicks, color, flip, hasClash, onToggleLock, onDragStart, onDragEnd }) {
  const [hover, setHover] = useState(false)
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)

  // A click anywhere else closes the details
  useEffect(() => {
    if (!open) return undefined
    function closeOnOutsideClick(event) {
      if (anchorRef.current && !anchorRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown", closeOnOutsideClick)
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick)
  }, [open])

  const events = {
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") setHover(true)
    },
    onPointerLeave: (event) => {
      if (event.pointerType === "mouse") setHover(false)
    },
    onFocus: () => setHover(true),
    onBlur: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setHover(false)
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        setHover(false)
        setOpen(false)
      }
    },
  }

  const tier = chipTier(partClicks ?? block.clicks)
  const label = tier === "small" ? "" : shortClicks(partClicks ?? block.clicks)

  return (
    <div
      ref={anchorRef}
      className={`planned-chip-wrap${block.locked ? " planned-chip-wrap-locked" : ""}`}
      style={{ width: `${chipWidthOf(tier)}px` }}
      draggable={!block.locked}
      onDragStart={
        block.locked
          ? undefined
          : (event) => {
              setHover(false)
              setOpen(false)
              onDragStart(block, event)
            }
      }
      onDragEnd={block.locked ? undefined : onDragEnd}
      {...events}
    >
      <button
        type="button"
        className={`job-bar planned-chip${block.locked ? " planned-chip-locked" : ""}${hasClash ? " job-bar-clash" : ""}`}
        style={{ "--chip-hue": color.hue, "--chip-light": `${color.light}%` }}
        aria-label={`Planned job SO ${block.soNumber}${block.customer ? `, ${block.customer}` : ""}${part !== "single" ? ", runs from shift A into shift B" : ""}${block.locked ? ", locked" : ""}. Press for details.`}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {part === "second" && <span className="chip-arrow">←</span>}
        {block.locked && <LockIcon />}
        {label && <span className="chip-text">{label}</span>}
        {part === "first" && <span className="chip-arrow">→</span>}
      </button>
      {hover && !open && (
        <span className={flip ? "chip-bubble chip-bubble-left" : "chip-bubble"} role="tooltip">
          <b>{block.soNumber}</b>
          <span>{block.customer || "—"}</span>
          <span className="chip-note">{Number(block.clicks || 0).toLocaleString()} clicks</span>
          {part !== "single" && <span className="chip-note">Runs from shift A into shift B</span>}
        </span>
      )}
      {open && (
        <PlannedInfoPopover
          block={block}
          anchorRef={anchorRef}
          onClose={() => setOpen(false)}
          onToggleLock={onToggleLock}
        />
      )}
    </div>
  )
}

// A small bar under the boxes of a shift: how full the shift is (40,000 clicks = full)
function ShiftMeter({ clicks }) {
  const percent = Math.round((clicks / CLICKS_PER_SHIFT) * 100)
  const level = percent > 100 ? "over" : percent >= 85 ? "high" : "ok"

  return (
    <div
      className="shift-meter"
      title={`${Math.round(clicks).toLocaleString()} of ${CLICKS_PER_SHIFT.toLocaleString()} clicks`}
    >
      <span className="shift-meter-bar">
        <span className={`shift-meter-fill shift-meter-${level}`} style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
      <span className="shift-meter-label">{percent}%</span>
    </div>
  )
}

// One box on the board: a job (a link to its SO profile) or a machine breakdown
function Bar({ block, hasClash, slotCount, onDragStart, onDragEnd }) {
  const position = {
    left: `${(block.positionStart / slotCount) * 100}%`,
    width: `${(block.durationSlots / slotCount) * 100}%`,
  }
  const className = barClassName(block, hasClash)

  if (block.kind === "downtime") {
    return (
      <div className={className} style={position} title={`${block.label} (fixed, cannot be moved)`}>
        <span className="bar-text">{block.label}</span>
      </div>
    )
  }

  const canDrag = !block.locked && !block.planned
  const profilePath = block.planned ? `/planner/jobs/${block.soNumber}` : `/orders/${block.soNumber}`
  const title = block.planned
    ? `Planned · ${block.clicks.toLocaleString()} clicks · ${block.label} · ${block.stepName}`
    : `${block.label} · ${block.stepName}${canDrag ? " (drag to move)" : " (locked)"}`

  return (
    <Link
      to={profilePath}
      className={className}
      style={position}
      title={title}
      draggable={canDrag}
      onDragStart={canDrag ? (event) => onDragStart(block, event) : undefined}
      onDragEnd={canDrag ? onDragEnd : undefined}
    >
      {block.locked && <LockIcon />}
      <span className="bar-text">{block.label}</span>
    </Link>
  )
}

// The row with the days and shifts, shown at the top of each schedule
function DayHeader({ days }) {
  return (
    <div className="board-row board-head">
      <div className="machine-cell" />
      <div className="day-row" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
        {days.map((day) => (
          <div className="day-cell" key={day}>
            {formatDate(day)}
            <div className="shift-row">
              <span>Shift A</span>
              <span>Shift B</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// A small heading row inside a schedule, for example "Varnish"
function GroupHeading({ title }) {
  return (
    <div className="board-row group-row">
      <div className="machine-cell group-label">{title}</div>
      <div />
    </div>
  )
}

// One machine with its boxes. Boxes can be dropped on its track.
function MachineRow({
  target,
  boxes,
  conflictIds,
  slotCount,
  referenceColors,
  preview,
  onToggleLock,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}) {
  const rowKey = target.outsideId ?? target.machine
  // On the 7-K, every planned job is a small box inside the shift where it starts.
  const plannedCards =
    target.machine === "7-K" ? boxes.filter((block) => block.planned && block.kind === "job") : []
  const barBoxes = boxes.filter((block) => !plannedCards.includes(block))
  const cardsByShift = Array.from({ length: slotCount }, () => [])
  plannedCards.forEach((block) => {
    chipParts(block).forEach((p) => {
      if (cardsByShift[p.slot]) cardsByShift[p.slot].push({ ...p, block, order: block.clashStart })
    })
  })
  cardsByShift.forEach((list) => list.sort((a, b) => a.order - b.order))

  return (
    <div className="board-row">
      <div className="machine-cell machine-name">{target.machine}</div>
      <div
        className={plannedCards.length > 0 ? "board-track board-track-stacked" : "board-track"}
        style={{ backgroundSize: `${100 / slotCount}% 100%` }}
        onDragOver={(event) => onDragOver(target, event)}
        onDrop={(event) => onDrop(target, event)}
      >
        {plannedCards.length > 0 && (
          <div className="shift-stacks" style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}>
            {cardsByShift.map((list, slot) => (
              <div className="shift-cell" key={slot}>
                <div className="shift-chips">
                  {list.map((item) => (
                    <PlannedChip
                      key={item.key}
                      block={item.block}
                      part={item.part}
                      partClicks={item.clicks}
                     color={referenceColors?.get(item.block.customer) ?? DEFAULT_CHIP_COLOR}
                      flip={slot >= slotCount - 3}
                      hasClash={conflictIds.has(item.block.id)}
                      onToggleLock={onToggleLock}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                    />
                  ))}
                </div>
                <ShiftMeter clicks={list.reduce((total, item) => total + item.clicks, 0)} />
              </div>
            ))}
          </div>
        )}

        {barBoxes.map((block) => (
          <Bar
            key={block.id}
            block={block}
            hasClash={conflictIds.has(block.id)}
            slotCount={slotCount}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          />
        ))}

        {preview && preview.rowKey === rowKey && (
          <div
            className={preview.ok ? "drop-preview drop-preview-ok" : "drop-preview drop-preview-bad"}
            style={{
              left: `${(preview.startSlot / slotCount) * 100}%`,
              width: `${(preview.length / slotCount) * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  )
}

function SchedulePage() {
  const { details, orders, downtime, saveSteps } = useSchedule()
  const { plan, removed = [], edits = {}, saveEdit, clearEdit } = usePlanner()
  const hasSevenKPlan = plan?.meta?.machine === "7-K" && Array.isArray(plan.jobs)
  const removedSet = useMemo(() => new Set(removed), [removed])
  const planJobs = useMemo(
    () => (plan?.jobs ?? []).filter((job) => !removedSet.has(job.so)),
    [plan, removedSet]
  )
  const plannedJobBySo = useMemo(
    () => new Map(planJobs.map((job) => [String(job.so), job])),
    [planJobs]
  )
  const plannedBoard = useMemo(() => plannedJobsToBoard(planJobs, edits), [planJobs, edits])
  const referenceColors = useMemo(() => makeReferenceColors(planJobs), [planJobs])
  const waitingCount = planJobs.filter((job) => job.status === "waiting").length
  const needsDecisionCount = planJobs.filter((job) => job.status === "needs_decision").length
  const pendingSummary = [
    waitingCount > 0 ? `${waitingCount} waiting` : "",
    needsDecisionCount > 0 ? `${needsDecisionCount} needs decision` : "",
  ].filter(Boolean).join(", ")
  const boardData = useMemo(() => {
    if (!hasSevenKPlan) return { orders, details }

    // Keep every sample step except printing on the machine with a real plan.
    const sampleDetails = Object.fromEntries(
      Object.entries(details).map(([so, order]) => [
        so,
        {
          ...order,
          steps: (order.steps ?? []).filter(
            (step) => !(step.type === "printing" && step.machine === "7-K")
          ),
        },
      ])
    )

    return {
      orders: [...orders, ...plannedBoard.orders],
      details: { ...sampleDetails, ...plannedBoard.details },
    }
  }, [details, hasSevenKPlan, orders, plannedBoard])

  // dragRef remembers which box is being dragged and where it was grabbed
  const dragRef = useRef(null)
  // preview: the place under the mouse while dragging (green = allowed, red = not allowed)
  const [preview, setPreview] = useState(null)
  // notice: the message shown after a drop
  const [notice, setNotice] = useState(null)
  // The first day of the window. "" means: start at the first planned job.
  const [windowStart, setWindowStart] = useState("")

  // With a real plan, start the board at its first planned day.
  const boardWindowStart = windowStart || (hasSevenKPlan ? plannedBoard.firstDate : "")

  // The board is rebuilt only when the data or the window changes (not while dragging)
  const board = useMemo(
    () =>
      buildBoard({
        orders: boardData.orders,
        details: boardData.details,
        lockedPrinting,
        machineDowntime: downtime,
        windowStart: boardWindowStart,
        windowDays: WINDOW_DAYS,
      }),
    [boardData, downtime, boardWindowStart]
  )
  const { days, blocks, allBlocks, conflictIds, messages } = board

  if (days.length === 0) {
    return (
      <div className="page">
        <h1>Schedule board</h1>
        <p className="subtitle">There are no jobs to show.</p>
      </div>
    )
  }

  const slotCount = days.length * 2

  // The jobs that are printed outside the factory
  const outsideBlocks = blocks.filter((block) => block.outside)

  // The boxes of one machine (jobs and breakdowns), not counting jobs printed outside
  function boxesOf(machine) {
    return blocks
      .filter((block) => block.machine === machine && !block.outside)
      .map((block) => {
        const job = block.planned ? plannedJobBySo.get(block.soNumber) : null
        if (!job) return block

        return {
          ...block,
          reference: job.reference ?? block.reference,
          orderType: job.order_type ?? "",
          customer: job.customer ?? "",
          material: job.material ?? "",
          planDate: job.plan_date ?? "",
          acceptedDate: edits?.[block.soNumber]?.acceptedDate ?? "",
          status: job.status ?? "",
          shift: block.shift ?? job.shift,
        }
      })
  }

  // A normal machine row accepts boxes for that machine
  function machineTarget(machine) {
    return { machine, outsideId: null }
  }

  // ---- Moving the window ----

  function moveWindow(dayCount) {
    setWindowStart(addDays(board.windowStart, dayCount))
  }

  // ---- Drag and drop ----

  // Locks or unlocks a planned job (kept with the planner's other edits)
  function toggleLock(so, locked) {
    saveEdit(so, { locked })
  }

  function startDrag(block, event) {
    // A planned job moves to another DAY. Its shift follows from the clicks.
    if (block.planned) {
      dragRef.current = { block, planned: true }
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setData("text/plain", block.id)
      setNotice(null)
      return
    }

    // Where inside the box did the planner take hold? (counted in shifts)
    const boxRect = event.currentTarget.getBoundingClientRect()
    const trackRect = event.currentTarget.parentElement.getBoundingClientRect()
    const slotWidth = trackRect.width / slotCount
    const length = block.endSlot - block.startSlot + 1
    const grabSlots = Math.min(Math.max(Math.floor((event.clientX - boxRect.left) / slotWidth), 0), length - 1)

    dragRef.current = { block, grabSlots }
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", block.id)
    setNotice(null)
  }

  function endDrag() {
    dragRef.current = null
    setPreview(null)
  }

  // Works out what would happen if a PLANNED job were dropped under the mouse now.
  // Too many clicks on the day, or a machine breakdown, gives a warning but the move is still allowed.
  function planPlannedMove(block, target, event) {
    const trackRect = event.currentTarget.getBoundingClientRect()
    const slotWidth = trackRect.width / slotCount
    const cursorSlot = Math.floor((event.clientX - trackRect.left) / slotWidth)
    const dayIndex = Math.min(Math.max(Math.floor(cursorSlot / 2), 0), days.length - 1)
    const date = days[Math.floor(cursorSlot / 2)]
    // The shadow covers the whole day (both shifts)
    const shadow = { shownStart: dayIndex * 2, length: 2 }

    if (target.machine !== "7-K") {
      return { plan: { ok: false, reason: "A planned job can only be on the 7-K." }, ...shadow }
    }
    if (!date) {
      return { plan: { ok: false, reason: "That is outside the days shown on the board." }, ...shadow }
    }
    if (date < todayIso()) {
      return { plan: { ok: false, reason: "That day is already past." }, ...shadow }
    }
    if (date === block.start.date) {
      return { plan: { ok: true, unchanged: true }, ...shadow }
    }

    const notes = []
    const capacity = Number(plan?.meta?.capacity_per_day) || 80000
    const clicksThatDay = allBlocks
      .filter(
        (item) =>
          item.planned &&
          item.kind === "job" &&
          item.machine === "7-K" &&
          item.start.date === date &&
          item.id !== block.id
      )
      .reduce((total, item) => total + Number(item.clicks || 0), 0)
    const afterMove = clicksThatDay + Number(block.clicks || 0)
    if (afterMove > capacity) {
      notes.push(`${formatDate(date)} will have ${afterMove.toLocaleString()} clicks (the limit is ${capacity.toLocaleString()}).`)
    }
    const breakdown = allBlocks.find(
      (item) =>
        item.kind === "downtime" &&
        item.machine === "7-K" &&
        item.start.date <= date &&
        item.end.date >= date
    )
    if (breakdown) notes.push(`The 7-K is marked "${breakdown.label}" on that day.`)

    return {
      plan: { ok: true, kind: "planned", soNumber: block.soNumber, date, note: notes.join(" ") },
      ...shadow,
    }
  }

  // Works out what would happen if the box were dropped under the mouse now
  function planFor(target, event) {
    const drag = dragRef.current
    if (!drag) return null
    if (drag.planned) return planPlannedMove(drag.block, target, event)

    const { block, grabSlots } = drag
    const length = block.endSlot - block.startSlot + 1
    const trackRect = event.currentTarget.getBoundingClientRect()
    const slotWidth = trackRect.width / slotCount
    const cursorSlot = Math.floor((event.clientX - trackRect.left) / slotWidth)
    const startSlot = cursorSlot - grabSlots
    const shownStart = Math.min(Math.max(startSlot, 0), Math.max(slotCount - length, 0))

    if (startSlot < 0 || startSlot + length > slotCount) {
      return {
        plan: { ok: false, reason: "That is outside the days shown on the board." },
        shownStart,
        length,
      }
    }

    const newStart = pointFromSlot(days, startSlot)

    // The move is checked against ALL boxes, also the ones outside the days shown
    const plan = planJobMove({
      block,
      target,
      newStart,
      days,
      orderSteps: details[block.soNumber].steps,
      blocks: allBlocks.filter((item) => !item.planned),
    })

    return { plan, shownStart, length }
  }

  function handleDragOver(target, event) {
    if (!dragRef.current) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"

    const result = planFor(target, event)
    const next = {
      rowKey: target.outsideId ?? target.machine,
      startSlot: result.shownStart,
      length: result.length,
      ok: result.plan.ok,
      reason: result.plan.ok ? "" : result.plan.reason,
      note: result.plan.ok ? (result.plan.note ?? "") : "",
    }

    // Only update when something changed, so the page does not redraw for nothing
    setPreview((current) =>
      current &&
      current.rowKey === next.rowKey &&
      current.startSlot === next.startSlot &&
      current.ok === next.ok &&
      current.reason === next.reason &&
      current.note === next.note
        ? current
        : next
    )
  }

  function handleDrop(target, event) {
    if (!dragRef.current) return
    event.preventDefault()

    const result = planFor(target, event)
    dragRef.current = null
    setPreview(null)

    if (!result) return
    const { plan } = result

    // Not allowed: nothing changes, and the box stays where it was
    if (!plan.ok) {
      setNotice({ kind: "error", text: plan.reason })
      return
    }
    if (plan.unchanged) return

    if (plan.kind === "planned") {
      // The new day is saved as the planner's accepted date for this job
      const before = edits[plan.soNumber]
      saveEdit(plan.soNumber, { acceptedDate: plan.date })
      setNotice({
        kind: plan.note ? "warn" : "ok",
        text: `SO ${plan.soNumber} moved to ${formatDate(plan.date)}.${plan.note ? ` Warning: ${plan.note}` : ""}`,
        undo: () => {
          clearEdit(plan.soNumber)
          if (before) saveEdit(plan.soNumber, before)
        },
      })
      return
    }

    if (plan.kind === "job") {
      const before = details[plan.soNumber]
      saveSteps(plan.soNumber, plan.newSteps)
      setNotice({
        kind: "ok",
        text: plan.summary,
        undo: () => saveSteps(plan.soNumber, before.steps, before.editedByPlanner ?? false),
      })
    }
  }

  function undoLastMove() {
    notice.undo()
    setNotice({ kind: "ok", text: "The move was undone." })
  }

  // The properties every row needs for dragging and dropping
  const dragProps = {
    conflictIds,
    slotCount,
    referenceColors,
    preview,
    onToggleLock: toggleLock,
    onDragStart: startDrag,
    onDragEnd: endDrag,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
  }

  const shownMessages = messages.slice(0, 8)

  return (
    <div className="page">
      <h1>Schedule board</h1>
      <p className="subtitle">
        {hasSevenKPlan ? "7-K planned · Other machines sample data" : "Printing and finishing · Sample data"}
      </p>

      <div className="board-controls">
        <button className="btn-secondary" type="button" onClick={() => moveWindow(-7)}>
          Previous week
        </button>
        <button className="btn-secondary" type="button" onClick={() => moveWindow(7)}>
          Next week
        </button>
        <button className="btn-secondary" type="button" onClick={() => setWindowStart(todayIso())}>
          Today
        </button>
        <button className="btn-secondary" type="button" onClick={() => setWindowStart("")}>
          First job
        </button>
        <label className="board-goto">
          <span>Go to</span>
          <input
            type="date"
            value={board.windowStart}
            onChange={(event) => {
              if (event.target.value) setWindowStart(event.target.value)
            }}
          />
        </label>
        <span className="board-range">
          Showing {formatDate(days[0])} to {formatDate(days[days.length - 1])}
        </span>
      </div>

      <div className="legend">
        {Object.entries(stepNames).map(([type, name]) => (
          <span className="legend-item" key={type}>
            <span className={`swatch swatch-${type}`} />
            {name}
          </span>
        ))}
        <span className="legend-item">
          <span className="swatch swatch-locked" />
          Locked (already running)
        </span>
        <span className="legend-item">
          <span className="swatch swatch-down" />
          Machine down
        </span>
      </div>

      {pendingSummary && <div className="planned-count" role="status">{pendingSummary}</div>}

      <div className="move-bar-wrap">
        {preview ? (
          <div
            className={
              preview.ok ? (preview.note ? "move-bar move-bar-warn" : "move-bar move-bar-ok") : "move-bar move-bar-bad"
            }
            role="status"
          >
            {preview.ok
              ? preview.note
                ? `Warning: ${preview.note} You can still release to move it.`
                : "Release to move the box here."
              : preview.reason}
          </div>
        ) : notice ? (
          <div
            className={
              notice.kind === "ok"
                ? "move-bar move-bar-ok"
                : notice.kind === "warn"
                  ? "move-bar move-bar-warn"
                  : "move-bar move-bar-bad"
            }
            role={notice.kind === "ok" || notice.kind === "warn" ? "status" : "alert"}
          >
            <span>{notice.text}</span>
            <span className="move-bar-actions">
              {notice.undo && (
                <button type="button" className="move-bar-button" onClick={undoLastMove}>
                  Undo
                </button>
              )}
              <button type="button" className="move-bar-button" onClick={() => setNotice(null)}>
                Close
              </button>
            </span>
          </div>
        ) : (
          <div className="move-bar move-bar-idle">
            Drag a sample box to another slot or machine. Drag a planned 7-K box to another day. Click a box to open it.
          </div>
        )}
      </div>

      {messages.length > 0 && (
        <div className="clash-box" role="alert">
          <b>Machine clashes found (red rings):</b>
          <ul>
            {shownMessages.map((message) => (
              <li key={message}>{message}</li>
            ))}
            {messages.length > shownMessages.length && (
              <li>and {messages.length - shownMessages.length} more</li>
            )}
          </ul>
          <span>Open the order and change its machine, date or shift.</span>
        </div>
      )}

      <div className="board-scroll">
        <div className="board-wide" style={{ minWidth: 130 + days.length * DAY_MIN_WIDTH }}>
          <section className="board-section">
            <h2 className="board-title">Printing schedule</h2>
            <div className="card board-card">
              <DayHeader days={days} />

              {printMachines.map((machine) => (
                <MachineRow
                  key={machine}
                  target={machineTarget(machine)}
                  boxes={boxesOf(machine)}
                  {...dragProps}
                />
              ))}

              {outsideBlocks.length > 0 && (
                <>
                  <GroupHeading title="Printed outside" />
                  {outsideBlocks.map((block) => (
                    <MachineRow
                      key={block.id}
                      target={{ machine: block.machine, outsideId: block.id }}
                      boxes={[block]}
                      {...dragProps}
                    />
                  ))}
                </>
              )}
            </div>
          </section>

          <section className="board-section">
            <h2 className="board-title">Finishing schedule</h2>
            <div className="card board-card">
              <DayHeader days={days} />

              {finishingGroups.map((group) => (
                <Fragment key={group.step}>
                  {group.machines.length > 1 && <GroupHeading title={group.title} />}
                  {group.machines.map((machine) => (
                    <MachineRow
                      key={machine}
                      target={machineTarget(machine)}
                      boxes={boxesOf(machine)}
                      {...dragProps}
                    />
                  ))}
                </Fragment>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

export default SchedulePage