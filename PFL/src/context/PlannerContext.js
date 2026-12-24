import { createContext, useContext } from "react"

export const PlannerContext = createContext(null)

// Any page calls usePlanner() to read the plan or to run the planner
export function usePlanner() {
  return useContext(PlannerContext)
}