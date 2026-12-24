import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import { useSchedule } from "../context/ScheduleContext"
import { usePlanner } from "../context/PlannerContext"
import { downloadPlanningWorkbook } from "../utils/excelExport"
import { SAMPLE_TODAY, SAMPLE_YEAR, shortDateToIso } from "../utils/scheduleHelpers"
import { outsourcePrinters, printMachines } from "../data/machines"
import { DEPARTMENT_NAME } from "../config/department"
import OrdersBlock from "../components/OrdersBlock"
import "./OrdersPage.css"
import "./OrdersTools.css"
import "./PlannerBlocks.css"
import "./Tidy.css"

const PAGE_SIZES = [25, 50, 100]
const SAMPLE_COUNT = 5000

// The order of the machine blocks: our printing machines first, then the outside printers
function machineRank(machine) {
  const inside = printMachines.indexOf(machine)
  if (inside >= 0) return inside
  const outside = outsourcePrinters.indexOf(machine)
  if (outside >= 0) return 100 + outside
  return 1000
}

function OrdersPage() {
  const navigate = useNavigate()
  const { orders, details, deleteOrders, restoreOrders, loadSample, resetSample } = useSchedule()
  const { plan } = usePlanner()

  // The Excel download: "exporting" is true while the file is being made
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState("")

  // Search, pages and selection
  const [query, setQuery] = useState("")
  const [pageSize, setPageSize] = useState(50)
  const [pages, setPages] = useState({}) // the page number of each machine block
  const [selectMode, setSelectMode] = useState(false) // true after the planner presses "Select"
  const [selected, setSelected] = useState(() => new Set())

  // Deleting: "confirm" is the question being asked, "notice" is the message with Undo
  const [confirm, setConfirm] = useState(null)
  const [notice, setNotice] = useState(null)

  const dialogRef = useRef(null)

  // The machines that have a real plan (on the Planner tab). Their sample orders are hidden here.
  const plannedMachines = useMemo(
    () => new Set((plan?.jobs ?? []).map((job) => job.machine)),
    [plan]
  )

  // One entry for each order that is shown (the machine is the machine of its printing step)
  const entries = useMemo(() => {
    const list = []

    orders.forEach((order) => {
      const printing = details[order.soNumber]?.steps.find((step) => step.type === "printing")
      const machine = printing ? printing.machine : "No machine"
      if (plannedMachines.has(machine)) return

      list.push({
        order,
        machine,
        sortKey: shortDateToIso(order.recommended, SAMPLE_YEAR),
        text: [
          order.soNumber,
          `so ${order.soNumber}`,
          order.reference,
          order.customer,
          order.type,
          order.requested,
          order.recommended,
          order.status,
          machine,
        ]
          .join(" ")
          .toLowerCase(),
      })
    })

    return list
  }, [orders, details, plannedMachines])

  // Every word typed in the search must be found
  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query])

  const matches = useMemo(
    () => entries.filter((entry) => terms.every((term) => entry.text.includes(term))),
    [entries, terms]
  )

  // One block for each machine. Inside a block: by delivery date, then by SO number.
  const blocks = useMemo(() => {
    const byMachine = new Map()
    matches.forEach((entry) => {
      if (!byMachine.has(entry.machine)) byMachine.set(entry.machine, [])
      byMachine.get(entry.machine).push(entry)
    })

    return [...byMachine.entries()]
      .sort((a, b) => machineRank(a[0]) - machineRank(b[0]) || a[0].localeCompare(b[0]))
      .map(([machine, list]) => ({
        machine,
        orders: list
          .sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.order.soNumber - b.order.soNumber)
          .map((entry) => entry.order),
      }))
  }, [matches])

  // The three cards count the orders that are shown here
  const totalOrders = entries.length
  const confirmedOrders = entries.filter((entry) => entry.order.status === "Met").length
  const notConfirmedOrders = totalOrders - confirmedOrders

  const allMatchingSelected =
    matches.length > 0 && matches.every((entry) => selected.has(entry.order.soNumber))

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

  // ---- Search and pages ----

  function changeQuery(value) {
    setQuery(value)
    setPages({})
  }

  function changePageSize(value) {
    setPageSize(Number(value))
    setPages({})
  }

  // ---- Selecting ----

  function startSelecting() {
    setSelectMode(true)
  }

  function stopSelecting() {
    setSelectMode(false)
    setSelected(new Set())
  }

  function toggleOne(soNumber) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(soNumber)) next.delete(soNumber)
      else next.add(soNumber)
      return next
    })
  }

  // Ticks (or unticks) all the rows of one page of one block
  function togglePage(rows, allSelected) {
    setSelected((current) => {
      const next = new Set(current)
      rows.forEach((order) => {
        if (allSelected) next.delete(order.soNumber)
        else next.add(order.soNumber)
      })
      return next
    })
  }

  function selectAllMatching() {
    setSelected(new Set(matches.map((entry) => entry.order.soNumber)))
  }

  function clearSelection() {
    setSelected(new Set())
  }

  // A click on a row: in select mode it ticks the row, otherwise it opens the order
  function clickRow(soNumber) {
    if (selectMode) toggleOne(soNumber)
    else navigate(`/orders/${soNumber}`)
  }

  // ---- Deleting ----

  function askDelete(ids) {
    if (ids.length === 0) return

    const single = ids.length === 1 ? orders.find((order) => order.soNumber === ids[0]) : null

    setConfirm({
      ids,
      title: single ? `Delete SO ${single.soNumber}?` : `Delete ${ids.length.toLocaleString()} orders?`,
      message: single
        ? `${single.customer}. Its delivery date and its steps on the schedule board will be removed. You can undo it right after.`
        : "Their delivery dates and their steps on the schedule board will be removed. You can undo it right after.",
    })
  }

  function runDelete() {
    const ids = confirm.ids
    const snapshot = deleteOrders(ids)

    setSelected((current) => {
      const next = new Set(current)
      ids.forEach((id) => next.delete(id))
      return next
    })
    setConfirm(null)
    setNotice({
      text: `Deleted ${ids.length.toLocaleString()} order${ids.length === 1 ? "" : "s"}.`,
      undo: () => restoreOrders(snapshot),
    })
  }

  function undoDelete() {
    notice.undo()
    setNotice({ text: "Undone. The orders are back." })
  }

  // ---- Test data ----

  function loadTestOrders() {
    loadSample(SAMPLE_COUNT)
    setQuery("")
    setPages({})
    setSelected(new Set())
    setNotice({ text: `Loaded ${SAMPLE_COUNT.toLocaleString()} sample orders for testing.` })
  }

  function backToSmallSample() {
    resetSample()
    setQuery("")
    setPages({})
    setSelected(new Set())
    setNotice({ text: "Back to the 6 sample orders." })
  }

  // ---- Excel ----

  // Saves the planning schedule as an Excel file
  async function downloadSchedule() {
    if (exporting) return
    setExporting(true)
    setExportError("")

    try {
      await downloadPlanningWorkbook({ orders, details, planDate: SAMPLE_TODAY })
    } catch (error) {
      console.error(error)
      setExportError(
        "Sorry, the Excel file could not be created. Please check that the library is installed (npm install exceljs)."
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="page">
      <div className="orders-header">
        <div>
          <h1>Delivery dates</h1>
        <p className="subtitle">{DEPARTMENT_NAME} orders · Sample data</p>
        </div>
        <button
          className="btn-primary"
          type="button"
          onClick={downloadSchedule}
          title="Download the planning schedule as an Excel file"
        >
          {exporting ? "Preparing the file..." : "Download Excel"}
        </button>
      </div>

      {exportError && (
        <div className="problems" role="alert">
          {exportError}
        </div>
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

      <div className="summary-cards">
        <div className="card summary-card">
          <span className="summary-label">No of Orders</span>
          <span className="summary-value">{totalOrders.toLocaleString()}</span>
        </div>
        <div className="card summary-card">
          <span className="summary-label">Confirmed</span>
          <span className="summary-value">{confirmedOrders.toLocaleString()}</span>
        </div>
        <div className="card summary-card">
          <span className="summary-label">Not confirmed</span>
          <span className="summary-value">{notConfirmedOrders.toLocaleString()}</span>
        </div>
      </div>

      <div className="orders-toolbar">
        <div className="orders-search">
          <input
            type="text"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            placeholder="Search SO number, reference, customer, date or status"
            aria-label="Search orders"
          />
          {query !== "" && (
            <button
              type="button"
              className="icon-button orders-search-clear"
              aria-label="Clear the search"
              onClick={() => changeQuery("")}
            >
              ×
            </button>
          )}
        </div>
        <span className="orders-count">
          {matches.length === entries.length
            ? `${entries.length.toLocaleString()} orders`
            : `${matches.length.toLocaleString()} of ${entries.length.toLocaleString()} orders match`}
        </span>
        <label className="pagination-size">
          <span>Rows per page</span>
          <select value={pageSize} onChange={(event) => changePageSize(event.target.value)}>
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={selectMode ? "btn-secondary select-toggle select-toggle-on" : "btn-secondary select-toggle"}
          aria-pressed={selectMode}
          onClick={selectMode ? stopSelecting : startSelecting}
        >
          {selectMode ? "Done" : "Select"}
        </button>
      </div>

      {selectMode && (
        <div className="bulk-bar">
          <span>
            {selected.size === 0 ? (
              "Tick the orders you want to delete."
            ) : (
              <>
                <b>{selected.size.toLocaleString()}</b> selected
              </>
            )}
          </span>
          {selected.size > 0 && !allMatchingSelected && (
            <button type="button" className="link-button" onClick={selectAllMatching}>
              Select all {matches.length.toLocaleString()} orders that match
            </button>
          )}
          {allMatchingSelected && matches.length > 1 && (
            <span>All {matches.length.toLocaleString()} matching orders are selected.</span>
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
              onClick={clearSelection}
            >
              Clear selection
            </button>
          </span>
        </div>
      )}

      {plannedMachines.size > 0 && (
        <p className="planner-note">
          The plan of the {[...plannedMachines].join(", ")} is on the <Link to="/planner">Planner</Link> tab,
          so its sample orders are hidden here.
        </p>
      )}

      {blocks.map((block) => (
        <OrdersBlock
          key={block.machine}
          machine={block.machine}
          orders={block.orders}
          page={pages[block.machine] ?? 1}
          pageSize={pageSize}
          onPageChange={(value) => setPages((current) => ({ ...current, [block.machine]: value }))}
          selectMode={selectMode}
          selected={selected}
          onToggleOne={toggleOne}
          onTogglePage={togglePage}
          onRowClick={clickRow}
          onAskDelete={askDelete}
        />
      ))}

      {blocks.length === 0 && (
        <p className="empty-message">
          {entries.length === 0
            ? "There are no orders. You can load test orders in the Test tools below."
            : "No orders match your search."}
        </p>
      )}

      <details className="test-tools">
        <summary>Test tools</summary>
        <div className="test-tools-body">
          <button type="button" className="btn-secondary" onClick={loadTestOrders}>
            Load {SAMPLE_COUNT.toLocaleString()} sample orders
          </button>
          <button type="button" className="btn-secondary" onClick={backToSmallSample}>
            Back to the 6 sample orders
          </button>
        </div>
      </details>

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

export default OrdersPage