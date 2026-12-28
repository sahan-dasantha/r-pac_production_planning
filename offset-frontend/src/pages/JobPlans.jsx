import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { listBatchOrders, planOrder, resetOrder, skipOrder } from "../api/jobs";
import { getMachines, updateReference } from "../api/references";
import BatchCompleteDialog from "../Components/BatchCompleteDialog";
import OrderDetails from "../Components/OrderDetails";
import OrderList from "../Components/OrderList";
import ReferenceModal from "../Components/ReferenceModal";
import { basePath } from "../Config/Departments";
import { errorMessage } from "../utils/errors";
import { getSelectedOrder, saveSelectedOrder } from "../utils/selectedBatch";
import "./Home.css";

// This tab works on the table of the Home tab: the orders of ALL the uploaded
// sheets, in the same order. It does not depend on one sheet, so removing a
// sheet from the Planning batch list on Home never empties this tab.
const ALL = "all";

// ---------------------------------------------------------------------
// Small pure helpers (no React). `orders` is always in table order.
// ---------------------------------------------------------------------

// The order to show first: the first pending one, or the very first.
function firstToShow(orders) {
  return (orders.find((o) => o.status === "pending") ?? orders[0])?.id ?? null;
}

// The next PENDING order after `fromId`; wraps round to the top. Orders that
// are already planned or skipped are jumped over. null = nothing pending left.
function nextPending(orders, fromId) {
  const at = orders.findIndex((o) => o.id === fromId);
  const after = orders.slice(at + 1).find((o) => o.status === "pending");
  const before = orders
    .slice(0, Math.max(at, 0))
    .find((o) => o.status === "pending");
  return after ?? before ?? null;
}

// Today's date, e.g. "Monday, 23 November 2026" (read from the computer's clock).
const todayText = () =>
  new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/**
 * The "Plan orders" tab: go through the SO numbers of the Home table and plan
 * each one (machine, UPs, colours, sides). Uploading sheets happens on the
 * Home tab.
 */
export default function JobPlans() {
  const navigate = useNavigate(); // moves to another tab

  // ---------- Today's date (changes by itself when midnight passes) ----------
  const [today, setToday] = useState(todayText);
  useEffect(() => {
    const timer = setInterval(() => setToday(todayText()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // ---------- Data ----------
  const [machines, setMachines] = useState([]);
  const [orders, setOrders] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  // ---------- Actions on the selected order ----------
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [addingReference, setAddingReference] = useState(false);
  const [complete, setComplete] = useState(false);

  // ---------- Load the orders of the Home table and the machines ----------
  useEffect(() => {
    let cancelled = false;
    let timer;

    // If the server is not ready yet (or the first request fails), try again
    // a little later instead of staying empty.
    function load(attempt) {
      Promise.all([listBatchOrders(ALL), getMachines()])
        .then(([list, machineList]) => {
          if (cancelled) return;
          setOrders(list);
          setMachines(machineList);
          // The order that was open last time, else the first pending one.
          const savedOrder = getSelectedOrder(ALL);
          const back = list.find((o) => String(o.id) === savedOrder);
          setSelectedId(back ? back.id : firstToShow(list));
          setLoadError("");
          setLoading(false);
        })
        .catch(() => {
          if (cancelled) return;
          setLoadError("Could not load your data. Trying again...");
          timer = setTimeout(
            () => load(attempt + 1),
            Math.min(2000 * (attempt + 1), 10000),
          );
        });
    }
    load(0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const selected = orders.find((o) => o.id === selectedId) ?? null;
  const selectedIndex = orders.findIndex((o) => o.id === selectedId);

  // ---------- Moving between orders ----------
  function select(id) {
    setSelectedId(id);
    saveSelectedOrder(ALL, id); // reopen here next time
    setActionError("");
  }

  function previous() {
    if (selectedIndex > 0) select(orders[selectedIndex - 1].id);
  }

  // After planning or skipping: show the next pending order, or finish.
  function advance(list, fromId) {
    const next = nextPending(list, fromId);
    if (next) select(next.id);
    else setComplete(true);
  }

  function replace(updated) {
    const list = orders.map((o) => (o.id === updated.id ? updated : o));
    setOrders(list);
    return list;
  }

  // ---------- Buttons ----------
  async function handleNext(plan) {
    if (busy || !selected) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await planOrder(selected.id, plan);
      advance(replace(updated), updated.id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not save the plan"));
    } finally {
      setBusy(false);
    }
  }

  async function handleSkip() {
    if (busy || !selected) return;
    setBusy(true);
    setActionError("");
    try {
      const updated = await skipOrder(selected.id);
      advance(replace(updated), updated.id);
    } catch (err) {
      setActionError(errorMessage(err, "Could not skip the order"));
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (busy || !selected) return;
    setBusy(true);
    setActionError("");
    try {
      replace(await resetOrder(selected.id)); // stay on it
    } catch (err) {
      setActionError(errorMessage(err, "Could not change the order"));
    } finally {
      setBusy(false);
    }
  }

  // Length / Width edited here: save them on the reference, then update every
  // order that uses it. Returns true when saved.
  async function handleSaveSize(changes) {
    if (busy || !selected?.reference) return false;
    setBusy(true);
    setActionError("");
    try {
      const saved = await updateReference(selected.reference.id, changes);
      setOrders((list) =>
        list.map((o) =>
          o.reference?.id === saved.id
            ? {
                ...o,
                reference: {
                  ...o.reference,
                  length: saved.length,
                  width: saved.width,
                },
              }
            : o,
        ),
      );
      return true;
    } catch (err) {
      setActionError(errorMessage(err, "Could not save Length / Width"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // The reference was saved in the popup: reload the orders so this order,
  // and every other order with the same reference, picks up its values.
  async function handleReferenceSaved() {
    setAddingReference(false);
    try {
      setOrders(await listBatchOrders(ALL));
    } catch {
      setLoadError(
        "The reference was saved, but the orders could not be reloaded. Refresh the page.",
      );
    }
  }

  const planned = orders.filter((o) => o.status === "planned").length;
  const skipped = orders.filter((o) => o.status === "skipped").length;

  return (
    <div className="home">
      <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{today}</p>

      {/* Where the orders come from. Uploading sheets is on the Home tab. */}
      <div className="sheet-picker">
        <span>
          All uploaded sheets (the Home table) ·{" "}
          {orders.length.toLocaleString("en-US")} orders
        </span>
        {!loading && orders.length === 0 && (
          <Link to={basePath()}>Upload a sheet on Home</Link>
        )}
      </div>

      {loadError && (
        <div className="error" role="alert" style={{ marginBottom: 16 }}>
          {loadError}
        </div>
      )}

      <div className="home-grid">
        <OrderList
          orders={orders}
          selectedId={selectedId}
          onSelect={select}
          loading={loading}
        />

        {selected ? (
          <OrderDetails
            // A new key = fresh machine and UPs fields. It changes when the order
            // changes, and when its Main sheet reference appears (after "Add").
            key={`${selected.id}-${selected.reference?.id ?? "none"}`}
            order={selected}
            machines={machines}
            busy={busy}
            error={actionError}
            canPrevious={selectedIndex > 0}
            onPrevious={previous}
            onSkip={handleSkip}
            onReset={handleReset}
            onNext={handleNext}
            onAddReference={() => setAddingReference(true)}
            onSaveSize={handleSaveSize}
          />
        ) : (
          <div className="detail-placeholder">
            {loading
              ? "Loading..."
              : "Upload a sheet on the Home tab, then pick an order to see its details here."}
          </div>
        )}
      </div>

      {addingReference && selected && (
        <ReferenceModal
          reference={{ name: selected.reference_name }}
          lockName
          hint={`Needed for order ${selected.so_number}. Every order with this reference will use these values.`}
          onClose={() => setAddingReference(false)}
          onSaved={handleReferenceSaved}
        />
      )}

      {complete && (
        <BatchCompleteDialog
          planned={planned}
          skipped={skipped}
          onStay={() => setComplete(false)}
          onOpenPlans={() => navigate(`${basePath()}/main-sheet`)}
        />
      )}
    </div>
  );
}
