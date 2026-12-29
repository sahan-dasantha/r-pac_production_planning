import { useEffect, useState } from "react";
import { updateJob } from "../api/jobs";
import { fromHours, pflTimes, toHours } from "../utils/pfl";
import OrderTypeSelect from "./OrderTypeSelect";

/**
 * PFL Daily Job Plan: edit one job plan. The boxes are exactly the column
 * headings of the table, in the same order.
 *
 * The six times work themselves out. Typing in one replaces its formula;
 * emptying the box goes back to the formula.
 *
 * Props: job, onClose, onSaved (called with the saved job)
 */

// [key in pfl_overrides, key in pflTimes(), label]
const TIMES = [
  ["material", "material", "No of Material"],
  ["order_minutes", "orderTime", "Time for order (min)"],
  ["change_minutes", "changeTime", "Changes time (min)"],
  ["make_ready", "makeReady", "Make ready (min)"],
  ["job_minutes", "jobTime", "Minutes for full job"],
  ["job_hours", "jobHours", "Hours for full job"],
];

const grid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
  gap: 12,
};

export default function PflJobEditModal({ job, onClose, onSaved }) {
  const [form, setForm] = useState({
    reference_name: job.reference_name ?? "",
    so_number: job.so_number ?? "",
    order_type: job.order_type ?? "",
    customer: job.customer ?? "",
    order_place_date: job.order_place_date ?? "",
    noc: job.noc ?? 0,
    quantity: job.quantity ?? "",
    value: job.value ?? "",
  });
  const [overrides, setOverrides] = useState(job.pfl_overrides ?? {});
  const [typed, setTyped] = useState({}); // {key: the text in a time box}
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  // Escape closes the popup (unless a save is running).
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const times = pflTimes(
    Number(form.quantity),
    job.length,
    Number(form.noc),
    overrides,
  );

  function setTime(key, text) {
    setTyped((t) => ({ ...t, [key]: text }));
    const number =
      key === "job_hours" ? fromHours(text) : text === "" ? NaN : Number(text);
    setOverrides((o) => {
      const next = { ...o };
      if (Number.isFinite(number)) next[key] = number;
      else delete next[key];
      return next;
    });
  }

  const input = (name, label, props = {}) => (
    <div>
      <label htmlFor={`edit-${name}`}>{label}</label>
      <input
        id={`edit-${name}`}
        value={form[name]}
        onChange={(e) => setForm((f) => ({ ...f, [name]: e.target.value }))}
        {...props}
      />
      {errors[name] && (
        <div className="field-error">{[].concat(errors[name]).join(" ")}</div>
      )}
    </div>
  );

  async function handleSubmit(e) {
    e.preventDefault();
    if (saving) return;

    // A half-typed or wrong time must not be saved as "use the formula"
    const bad = TIMES.find(([key]) => {
      const text = typed[key];
      return text && overrides[key] === undefined;
    });
    if (bad) {
      setErrors({
        detail: `${bad[2]}: enter a number${bad[0] === "job_hours" ? " of hours, such as 0:50" : ""}.`,
      });
      return;
    }

    setSaving(true);
    setErrors({});
    try {
      const saved = await updateJob(job.id, {
        ...form,
        order_place_date: form.order_place_date || null,
        noc: Number(form.noc),
        quantity: Number(form.quantity),
        value: Number(form.value),
        pfl_overrides: overrides,
      });
      onSaved(saved);
    } catch (err) {
      setErrors(err.response?.data ?? { detail: "Could not save" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form
        className="modal"
        onSubmit={handleSubmit}
        style={{
          width: "min(900px, 95vw)",
          maxHeight: "92vh",
          overflowY: "auto",
        }}
      >
        <h2>Edit job plan</h2>
        <p className="edit-hint">
          The times are calculated. Type in a box to replace a value, or empty
          it to use the formula again.
        </p>
        {errors.detail && <div className="error">{errors.detail}</div>}
        {errors.pfl_overrides && (
          <div className="error">A time is not a valid number.</div>
        )}

        <div style={grid}>
          {input("reference_name", "Reference", { required: true })}
          {input("so_number", "SO number", { required: true })}
          <div>
            <label htmlFor="edit-order_type">Order type</label>
            <OrderTypeSelect
              id="edit-order_type"
              original={job.order_type ?? ""}
              value={form.order_type}
              onChange={(e) =>
                setForm((f) => ({ ...f, order_type: e.target.value }))
              }
              required
            />
            {errors.order_type && (
              <div className="field-error">
                {[].concat(errors.order_type).join(" ")}
              </div>
            )}
          </div>
          {input("customer", "Customer", { required: true })}
          {input("order_place_date", "Order place date", { type: "date" })}
          {input("noc", "Number of changes", { type: "number", min: "0" })}
          {input("quantity", "Quantity", {
            type: "number",
            min: "1",
            required: true,
          })}
          {input("value", "Value", { type: "number", min: "0", step: "0.01" })}

          {TIMES.map(([key, step, label]) => {
            const current = times[step].value;
            const shown =
              key === "job_hours"
                ? toHours(current)
                : current == null
                  ? ""
                  : String(+current.toFixed(2));
            return (
              <div key={key}>
                <label htmlFor={`edit-${key}`}>{label}</label>
                <input
                  id={`edit-${key}`}
                  inputMode="decimal"
                  value={typed[key] ?? shown}
                  onChange={(e) => setTime(key, e.target.value)}
                  // leaving an emptied box shows the formula's value again
                  onBlur={() =>
                    setTyped((t) => {
                      if (overrides[key] === undefined && t[key]) return t;
                      const next = { ...t };
                      delete next[key];
                      return next;
                    })
                  }
                />
              </div>
            );
          })}
        </div>

        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
