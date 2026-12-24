// All machines of the PFL department.
// To change a machine name, edit it in the list below.
// To add a machine, add a new name. To remove one, delete its name.

// The kinds of work (steps) an order can go through
export const stepNames = {
  printing: "Printing",
  cutting: "Cutting",
}

// Printing machines inside the factory
export const printMachines = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]

// Printing machines after which the next step can start in the same shift.
// Not known yet for PFL. Confirm with the planner on Monday.
export const sameShiftPrinters = []

// Printing done outside the factory. PFL has none for now.
export const outsourcePrinters = []

// Finishing machines, grouped by the kind of work
export const finishingMachines = {
  cutting: ["C1", "C2", "C3", "C4", "C5", "C6","C7","C8","C9"],
}

// The finishing machines as a list of groups, in the order they are shown on the board
export const finishingGroups = Object.entries(finishingMachines).map(([step, machines]) => ({
  step,
  title: stepNames[step],
  machines,
}))

// Which machines can do each kind of work
export const machinesByStep = {
  printing: printMachines,
  ...finishingMachines,
}