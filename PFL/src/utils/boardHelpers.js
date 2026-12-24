import { addDays, daysBetween, isSunday } from "./calendarHelpers"

const CLICKS_PER_SHIFT = 40000

function nameOf(block) {
  return block.kind === "job" ? `SO ${block.soNumber}` : block.label.toLowerCase()
}

// Prepares everything the board needs for a window of days (for example 14 days):
// the days, the boxes inside the window, and any clashes.
// "allBlocks" holds every box of every order. It is used to check moves against all the other jobs.
export function buildBoard({ orders, details, lockedPrinting, machineDowntime, windowStart, windowDays }) {
  const lockedSet = new Set(lockedPrinting)
  const allBlocks = []
  let firstDate = ""

  // 1. One box for every step of every order and one box for every machine breakdown
  orders.forEach((order) => {
    const steps = details[order.soNumber]?.steps ?? []

    steps.forEach((step) => {
      allBlocks.push({
        id: `${order.planned ? "planned" : "job"}-${order.soNumber}-${step.id}`,
        kind: "job",
        soNumber: order.soNumber,
        stepId: step.id,
        stepType: step.type,
        stepName: step.name,
        machine: step.machine,
        outside: step.outside,
        planned: Boolean(order.planned || step.planned),
        reference: step.reference ?? order.reference,
        clicks: step.clicks,
        shift: step.shift,
        orderInDay: step.orderInDay,
        startClicksInDay: step.startClicksInDay,
        endClicksInDay: step.endClicksInDay,
        startOffsetSlots: step.startOffsetSlots,
        durationSlots: step.durationSlots,
        label: `${order.soNumber} ${order.customer}`,
        locked: (step.type === "printing" && lockedSet.has(order.soNumber)) || Boolean(step.locked),
        start: step.start,
        end: step.end,
      })
    })
  })

  machineDowntime.forEach((item, index) => {
    allBlocks.push({
      id: `down-${index}`,
      kind: "downtime",
      downtimeIndex: index,
      machine: item.machine,
      outside: false,
      label: item.label,
      locked: false,
      start: item.start,
      end: item.end,
    })
  })

  const empty = {
    days: [],
    blocks: [],
    allBlocks,
    conflictIds: new Set(),
    messages: [],
    windowStart: "",
    firstDate: "",
  }

  if (allBlocks.length === 0) return empty

  allBlocks.forEach((block) => {
    if (firstDate === "" || block.start.date < firstDate) firstDate = block.start.date
  })

  // 2. Start on the chosen day (or first planned day) and show the requested number of days.
  const start = windowStart || firstDate
  const end = addDays(start, windowDays - 1)

  // Only draw boxes that touch this window.
  const inWindow = allBlocks.filter((block) => block.start.date <= end && block.end.date >= start)

  // 3. Find the days to show. Sundays are hidden unless a box uses one.
  const usedDates = new Set()
  inWindow.forEach((block) => {
    usedDates.add(block.start.date)
    usedDates.add(block.end.date)
  })
  const sortedUsed = [...usedDates].sort()

  const rangeStart = sortedUsed.length > 0 && sortedUsed[0] < start ? sortedUsed[0] : start
  const rangeEnd =
    sortedUsed.length > 0 && sortedUsed[sortedUsed.length - 1] > end
      ? sortedUsed[sortedUsed.length - 1]
      : end

  const days = daysBetween(rangeStart, rangeEnd).filter((day) => !isSunday(day) || usedDates.has(day))
  const dayIndex = new Map(days.map((day, index) => [day, index]))

  // 4. Calculate display positions and exact times used for clash checks.
  const blocks = inWindow.map((block) => {
    const dayStartSlot = dayIndex.get(block.start.date) * 2
    const startSlot = dayStartSlot + (block.start.shift === "A" ? 0 : 1)
    const endSlot = dayIndex.get(block.end.date) * 2 + (block.end.shift === "A" ? 0 : 1)
    const hasExactLength =
      block.planned &&
      Number.isFinite(block.startOffsetSlots) &&
      Number.isFinite(block.durationSlots)
    const hasExactClicks =
      block.planned &&
      Number.isFinite(block.startClicksInDay) &&
      Number.isFinite(block.endClicksInDay)
    const positionStart = hasExactLength ? dayStartSlot + block.startOffsetSlots : startSlot
    const durationSlots = hasExactLength ? block.durationSlots : endSlot - startSlot + 1
    const clashStart = hasExactClicks
      ? dayStartSlot * CLICKS_PER_SHIFT + block.startClicksInDay
      : startSlot * CLICKS_PER_SHIFT
    const clashEnd = hasExactClicks
      ? dayStartSlot * CLICKS_PER_SHIFT + block.endClicksInDay
      : (endSlot + 1) * CLICKS_PER_SHIFT

    return {
      ...block,
      startSlot,
      endSlot,
      positionStart,
      durationSlots,
      clashStart,
      clashEnd,
    }
  })

  // 5. Find boxes that overlap on the same machine.
  //    Jobs printed outside do not use one of our machines.
  const byMachine = new Map()
  blocks.forEach((block) => {
    if (block.outside) return
    if (!byMachine.has(block.machine)) byMachine.set(block.machine, [])
    byMachine.get(block.machine).push(block)
  })

  const conflictIds = new Set()
  const messages = []

  byMachine.forEach((list, machine) => {
    list.sort((a, b) => a.clashStart - b.clashStart)

    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        // The list is sorted, so later boxes cannot overlap after this end time.
        if (list[j].clashStart >= list[i].clashEnd) break

        conflictIds.add(list[i].id)
        conflictIds.add(list[j].id)
        messages.push(`${machine}: ${nameOf(list[i])} and ${nameOf(list[j])} overlap.`)
      }
    }
  })

  return { days, blocks, allBlocks, conflictIds, messages, windowStart: start, firstDate }
}