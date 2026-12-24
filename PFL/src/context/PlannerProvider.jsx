import { useEffect, useState } from "react"
import { PlannerContext } from "./PlannerContext"

import { todayIso } from "../utils/scheduleHelpers"
import { clearPlanData, getLatestPlan, getPlanSource, isHelperRunning, runPlanner } from "../api/plannerApi"

const STORAGE_KEY = "planner-removed-jobs"
const EDITS_KEY = "planner-job-edits"

// The deleted jobs are remembered in the browser, so they stay deleted after a refresh
function loadRemoved() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

// The planner's own changes to a job (accepted date, edited steps), also kept in the browser
function loadEdits() {
  try {
    const saved = JSON.parse(localStorage.getItem(EDITS_KEY))
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}
  } catch {
    return {}
  }
}

// Older plans may still say CODED / UNCODED. On screen we always write COATED / UNCOATED.
function swapWords(text) {
  return String(text ?? "")
    .replace(/\buncoded\b/gi, (word) => (word === word.toUpperCase() ? "UNCOATED" : "uncoated"))
    .replace(/\bcoded\b/gi, (word) => (word === word.toUpperCase() ? "COATED" : "coated"))
}

// "coded" / "uncoded" (old words) and "coated" / "uncoated" all become "coated" / "uncoated"
function normalMaterial(value) {
  const text = String(value ?? "").trim().toLowerCase()
  if (text === "coded" || text === "coated") return "coated"
  if (text === "uncoded" || text === "uncoated") return "uncoated"
  return "uncoated"
}

function showCoated(plan) {
  return {
    ...plan,
    meta: { ...plan.meta, last_material: swapWords(plan.meta?.last_material) },
    warnings: (plan.warnings ?? []).map(swapWords),
    jobs: (plan.jobs ?? []).map((job) => ({ ...job, material: swapWords(job.material) })),
  }
}

// Keeps the planner's answer for the whole app, so it stays when you change tabs
function PlannerProvider({ children }) {
  const [plan, setPlan] = useState(null) // the last answer of the helper
  const [running, setRunning] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState("")
  const [helperUp, setHelperUp] = useState(null) // null = checking, true = running, false = not running
  const [source, setSource] = useState(null) // the sheet the helper holds: { has_file, filename, uploaded_at } (null = unknown)
  const [lastMaterial, setLastMaterial] = useState("uncoated") // "coated" or "uncoated"
  const [startDate, setStartDate] = useState(todayIso())
  const [removed, setRemoved] = useState(loadRemoved) // SO numbers the planner deleted
  const [edits, setEdits] = useState(loadEdits) // { "SO number": { acceptedDate, steps } }

  // Remember the deleted jobs
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(removed))
    } catch {
      // The browser does not allow saving. The list is kept only while the page is open.
    }
  }, [removed])

  // Remember the planner's job edits
  useEffect(() => {
    try {
      localStorage.setItem(EDITS_KEY, JSON.stringify(edits))
    } catch {
      // The browser does not allow saving. The edits are kept only while the page is open.
    }
  }, [edits])

  // When the app opens: is the helper running? If yes, load the sheet info and the last plan.
  useEffect(() => {
    let cancelled = false

    async function load() {
      const up = await isHelperRunning()
      if (cancelled) return
      setHelperUp(up)
      if (!up) return

      const sheet = await getPlanSource()
      if (!cancelled && sheet) setSource(sheet)

      const latest = await getLatestPlan()
      if (cancelled || !latest) return
      if (latest.meta?.last_material) setLastMaterial(normalMaterial(latest.meta.last_material))
      setPlan(showCoated(latest))
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  // While the planner runs, count the seconds
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000)
    return () => clearInterval(timer)
  }, [running])

  // Deleting a job: it is hidden now, and left out of the next plan
  function removeJobs(sos) {
    setRemoved((current) => [...new Set([...current, ...sos])])
  }

  function restoreJobs(sos) {
    const back = new Set(sos)
    setRemoved((current) => current.filter((so) => !back.has(so)))
  }

  // Saves a change of one job (only the fields that are sent are changed)
  function saveEdit(so, changes) {
    setEdits((current) => ({ ...current, [so]: { ...current[so], ...changes } }))
  }

  // Removes all the planner's changes of one job (it goes back to the plan)
  function clearEdit(so) {
    setEdits((current) => {
      const next = { ...current }
      delete next[so]
      return next
    })
  }
  // Deletes the sheet and the plan in the helper, then clears the screen and the saved lists
  async function clearAll() {
    if (running) return
    setError("")
    try {
      await clearPlanData()
      setPlan(null)
      setSource({ has_file: false })
      setRemoved([])
      setEdits({})
    } catch (problem) {
      setError(problem.message)
    }
  }
  // Runs the planner.
  //   newFile = a sheet the planner just picked. Without it, the helper reuses the last uploaded sheet.
  async function run(newFile = null) {
    if (running) return
    setError("")

    // No sheet yet and none picked: there is nothing to plan from
    if (!newFile && source?.has_file === false) {
      setError("Upload the planner's Excel sheet first.")
      return
    }

    setSeconds(0)
    setRunning(true)

    try {
      const data = await runPlanner({ file: newFile, lastMaterial, startDate, excludeSo: removed })
      setPlan(showCoated(data))
      setHelperUp(true)
      setSource({
        has_file: true,
        filename: data.meta?.source_file ?? newFile?.name ?? source?.filename ?? "",
        uploaded_at: data.meta?.source_uploaded_at ?? source?.uploaded_at ?? null,
      })
    } catch (problem) {
      setError(problem.message)
      const up = await isHelperRunning()
      setHelperUp(up)
      if (up) {
        const sheet = await getPlanSource()
        if (sheet) setSource(sheet)
      }
    } finally {
      setRunning(false)
    }
  }

  return (
    <PlannerContext.Provider
      value={{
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
        edits,
        saveEdit,
        clearEdit,
        run,
        clearAll,
      }}
    >
      {children}
    </PlannerContext.Provider>
  )
}

export default PlannerProvider