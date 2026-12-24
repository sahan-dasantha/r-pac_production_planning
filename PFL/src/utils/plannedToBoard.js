import { stepNames } from "../data/machines"

// One board shift holds 40,000 clicks.
const CLICKS_PER_SHIFT = 40000

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// Turn planned jobs into the order and step shape used by the board.
//   edits = the planner's own changes, kept in PlannerProvider: { "SO": { acceptedDate, locked, ... } }
//   A job with an accepted date is shown on that day. A job that was moved goes to the END of its new day.
export function plannedJobsToBoard(jobs = [], edits = {}, machine = "7-K") {
  const clicksByDate = new Map()
  const orders = []
  const details = {}

  const plannedJobs = jobs
    .filter((job) =>
      job.status === "planned" &&
      job.machine === machine &&
      ISO_DATE.test(job.plan_date ?? "") &&
      String(job.so ?? "").trim() !== "" &&
      Number.isFinite(Number(job.clicks)) &&
      Number(job.clicks) > 0
    )
    .map((job) => {
      const accepted = edits?.[String(job.so)]?.acceptedDate
      const date = ISO_DATE.test(accepted ?? "") ? accepted : job.plan_date
      return { job, date, moved: date !== job.plan_date }
    })
    .sort((a, b) =>
      a.date.localeCompare(b.date) ||
      Number(a.moved) - Number(b.moved) ||
      Number(a.job.order_in_day ?? 0) - Number(b.job.order_in_day ?? 0) ||
      String(a.job.so).localeCompare(String(b.job.so))
    )

  plannedJobs.forEach(({ job, date, moved }) => {
    const soNumber = String(job.so)
    const clicks = Number(job.clicks)
    const startClicks = clicksByDate.get(date) ?? 0
    const endClicks = startClicks + clicks
    clicksByDate.set(date, endClicks)

    // The planner's own shift only fits the day it planned. A moved job gets its shift from the clicks.
    const plannerShift = moved ? "" : job.shift
    const startShift = plannerShift === "B" ? "B" : startClicks >= CLICKS_PER_SHIFT ? "B" : "A"
    const endShift =
      plannerShift === "A to B" || startShift === "B" || endClicks > CLICKS_PER_SHIFT ? "B" : "A"
    const shiftText = moved
      ? startShift === "B"
        ? "B"
        : endShift === "B"
          ? "A to B"
          : "A"
      : job.shift

    orders.push({
      soNumber,
      reference: job.reference,
      customer: job.customer ?? "",
      type: job.order_type,
      material: job.material,
      planned: true,
      planDate: date,
      originalPlanDate: job.plan_date,
    })

    details[soNumber] = {
      steps: [
        {
          id: "printing",
          type: "printing",
          name: stepNames.printing,
          machine: job.machine,
          outside: false,
          planned: true,
          locked: Boolean(edits?.[soNumber]?.locked),
          reference: job.reference,
          clicks,
          orderInDay: job.order_in_day,
          shift: shiftText,
          startClicksInDay: startClicks,
          endClicksInDay: endClicks,
          startOffsetSlots: startClicks / CLICKS_PER_SHIFT,
          durationSlots: clicks / CLICKS_PER_SHIFT,
          start: { date, shift: startShift },
          end: { date, shift: endShift },
        },
      ],
    }
  })

  return {
    orders,
    details,
    firstDate: orders[0]?.planDate ?? "",
  }
}