import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import StatusTag from "./StatusTag"
import PageControls from "./PageControls"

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

// One machine with its orders (sample dates). Click the name to open or close it.
function OrdersBlock({
  machine,
  orders,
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

  const totalPages = Math.max(1, Math.ceil(orders.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const firstIndex = (currentPage - 1) * pageSize
  const pageRows = orders.slice(firstIndex, firstIndex + pageSize)

  const allPageSelected = pageRows.length > 0 && pageRows.every((order) => selected.has(order.soNumber))
  const somePageSelected = pageRows.some((order) => selected.has(order.soNumber))

  // The header checkbox shows a dash when only some rows of the page are selected
  useEffect(() => {
    if (headerCheckRef.current) {
      headerCheckRef.current.indeterminate = somePageSelected && !allPageSelected
    }
  }, [somePageSelected, allPageSelected, selectMode, open])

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
            {orders.length.toLocaleString()} {orders.length === 1 ? "order" : "orders"}, sample dates
          </span>
        </button>
      </h2>

      {open && (
        <>
          <div className="card table-card orders-table-card">
            <table className="orders-table">
              <colgroup>
                {selectMode && <col className="col-check" />}
                <col className="col-order" />
                <col className="col-reference" />
                <col />
                <col className="col-type" />
                <col className="col-requested" />
                <col className="col-recommended" />
                <col className="col-chance" />
                <col className="col-status" />
                <col className="col-delete" />
              </colgroup>
              <thead>
                <tr>
                  {selectMode && (
                    <th className="check-cell">
                      <input
                        type="checkbox"
                        ref={headerCheckRef}
                        checked={allPageSelected}
                        onChange={() => onTogglePage(pageRows, allPageSelected)}
                        aria-label={`Select all ${machine} orders on this page`}
                      />
                    </th>
                  )}
                  <th>Order</th>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th>Type</th>
                  <th>Requested</th>
                  <th>Recommended</th>
                  <th>Chance of meeting it</th>
                  <th>Status</th>
                  <th className="delete-cell">
                    <span className="visually-hidden">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((order) => (
                  <tr
                    key={order.soNumber}
                    className={selected.has(order.soNumber) ? "row-selected" : ""}
                    onClick={() => onRowClick(order.soNumber)}
                  >
                    {selectMode && (
                      <td className="check-cell" onClick={(event) => event.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selected.has(order.soNumber)}
                          onChange={() => onToggleOne(order.soNumber)}
                          aria-label={`Select SO ${order.soNumber}`}
                        />
                      </td>
                    )}
                    <td>
                      <Link
                        to={`/orders/${order.soNumber}`}
                        className="so-link"
                        onClick={(event) => event.stopPropagation()}
                      >
                        SO {order.soNumber}
                      </Link>
                    </td>
                    <td className="reference-cell">{order.reference}</td>
                    <td>{order.customer}</td>
                    <td>{order.type}</td>
                    <td className="date-cell">{order.requested}</td>
                    <td className="date-cell recommended">{order.recommended}</td>
                    <td>
                      {order.chance === null ? (
                        <span style={{ color: "#4b5563" }}>Not calculated yet</span>
                      ) : (
                        <div className="chance">
                          <b>{order.chance}%</b>
                          <div className="chance-bar">
                            <div
                              className="chance-bar-fill"
                              style={{ width: `${order.chance}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusTag status={order.status} />
                    </td>
                    <td className="delete-cell" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Delete SO ${order.soNumber}`}
                        title="Delete this order"
                        onClick={() => onAskDelete([order.soNumber])}
                      >
                        <TrashIcon />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <PageControls
              page={currentPage}
              totalPages={totalPages}
              firstShown={firstIndex + 1}
              lastShown={firstIndex + pageRows.length}
              total={orders.length}
              onPageChange={onPageChange}
            />
          )}
        </>
      )}
    </section>
  )
}

export default OrdersBlock