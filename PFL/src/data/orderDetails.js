import { outsourcePrinters, stepNames } from "./machines"

// The schedule board still takes the printing machine list from this file, so we pass it on
export { printMachines } from "./machines"

// Sample data only. Later this will come from the ASP and Monte Carlo results.
// Each step has a start and an end. A point is a date (year-month-day) plus a shift (A or B).
// A step uses every shift from its start to its end, including both.
// PFL has two steps: printing (R1 to R7), then cutting (C1 to C6).

// A small helper that builds one step, so the lists below stay short and readable
function makeStep(type, machine, startDate, startShift, endDate, endShift) {
  return {
    id: type,
    type,
    name: stepNames[type],
    machine,
    outside: outsourcePrinters.includes(machine),
    start: { date: startDate, shift: startShift },
    end: { date: endDate, shift: endShift },
  }
}

export const orderDetails = {
  2001: {
    steps: [
      makeStep("printing", "R1", "2026-12-21", "A", "2026-12-21", "A"),
      makeStep("cutting", "C1", "2026-12-21", "B", "2026-12-21", "B"),
    ],
    chances: [
      { date: "Mon 21 Dec", chance: 63 },
      { date: "Tue 22 Dec", chance: 91 },
      { date: "Wed 23 Dec", chance: 98 },
    ],
  },
  2002: {
    steps: [
      makeStep("printing", "R2", "2026-12-21", "A", "2026-12-21", "B"),
      makeStep("cutting", "C2", "2026-12-22", "A", "2026-12-22", "A"),
    ],
    chances: [
      { date: "Tue 22 Dec", chance: 58 },
      { date: "Wed 23 Dec", chance: 94 },
      { date: "Thu 24 Dec", chance: 99 },
    ],
  },
  2003: {
    steps: [
      makeStep("printing", "R1", "2026-12-21", "B", "2026-12-21", "B"),
      makeStep("cutting", "C1", "2026-12-22", "A", "2026-12-22", "A"),
    ],
    chances: [
      { date: "Tue 22 Dec", chance: 54 },
      { date: "Wed 23 Dec", chance: 88 },
      { date: "Thu 24 Dec", chance: 96 },
    ],
  },
  2004: {
    steps: [
      makeStep("printing", "R3", "2026-12-22", "A", "2026-12-22", "B"),
      makeStep("cutting", "C3", "2026-12-23", "A", "2026-12-23", "B"),
    ],
    chances: [
      { date: "Wed 23 Dec", chance: 47 },
      { date: "Thu 24 Dec", chance: 82 },
      { date: "Fri 25 Dec", chance: 95 },
    ],
  },
  2005: {
    steps: [
      makeStep("printing", "R4", "2026-12-22", "B", "2026-12-23", "A"),
      makeStep("cutting", "C4", "2026-12-23", "B", "2026-12-24", "A"),
    ],
    chances: [
      { date: "Thu 24 Dec", chance: 44 },
      { date: "Fri 25 Dec", chance: 71 },
      { date: "Sat 26 Dec", chance: 90 },
    ],
  },
  2006: {
    steps: [
      makeStep("printing", "R5", "2026-12-21", "A", "2026-12-21", "B"),
      makeStep("cutting", "C5", "2026-12-28", "A", "2026-12-28", "A"),
    ],
    chances: [
      { date: "Mon 28 Dec", chance: 66 },
      { date: "Tue 29 Dec", chance: 90 },
      { date: "Wed 30 Dec", chance: 97 },
    ],
  },
  2007: {
    steps: [
      makeStep("printing", "R6", "2026-12-22", "A", "2026-12-22", "A"),
      makeStep("cutting", "C6", "2026-12-22", "B", "2026-12-22", "B"),
    ],
    chances: [
      { date: "Wed 23 Dec", chance: 60 },
      { date: "Thu 24 Dec", chance: 85 },
      { date: "Fri 25 Dec", chance: 96 },
    ],
  },
  2008: {
    steps: [
      makeStep("printing", "R7", "2026-12-22", "B", "2026-12-23", "A"),
      makeStep("cutting", "C2", "2026-12-23", "B", "2026-12-23", "B"),
    ],
    chances: [
      { date: "Wed 23 Dec", chance: 52 },
      { date: "Thu 24 Dec", chance: 78 },
      { date: "Fri 25 Dec", chance: 93 },
    ],
  },
}