import { useEffect, useState } from "react";
import {
  createReference,
  updateReference,
  getHistory,
  getMachines,
} from "../api/references";
import { currentSlug } from "../Config/Departments";

/**
 * Add or edit one Main sheet reference.
 *
 * Props:
 *   reference - { id, name, ups, ... } to edit, or {} / { name } to add a new one
 *   lockName  - true when the name came from an order and must not be changed
 *   hint      - a line of explanation shown under the title
 *   onClose   - user cancelled
 *   onSaved   - called with the saved reference
 */

// "SM - B" and "SM - C" are shown as one common "SM Machine" entry in the
// Machine dropdown. Same rule the References table uses for display.
const isSmMachine = (machine) => {
  if (!machine) return false;
  const key = machine.replace(/[\s-]/g, "").toUpperCase(); // "SM - B" -> "SMB"
  return key === "SMB" || key === "SMC";
};

export default function ReferenceModal({
  reference,
  lockName,
  hint,
  onClose,
  onSaved,
}) {
  const isEdit = Boolean(reference.id);
  const isPfl = currentSlug() === "pfl"; // only PFL has Length and Width
  const [form, setForm] = useState({
    name: reference.name ?? "",
    ups: reference.ups ?? "",
    colours: reference.colours ?? "",
    sides: reference.sides ?? "",
    length: reference.length ?? "",
    width: reference.width ?? "",
    default_machine: isSmMachine(reference.default_machine)
      ? "SM Machine"
      : (reference.default_machine ?? ""),
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState([]);
  const [machines, setMachines] = useState([]);

  useEffect(() => {
    getMachines()
      .then(setMachines)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (isEdit)
      getHistory(reference.id)
        .then(setHistory)
        .catch(() => {});
  }, [isEdit, reference.id]);

  // Escape closes the popup (unless a save is running).
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  // Build the Machine dropdown options: SM-B and SM-C are replaced with
  // a single "SM Machine" entry (deduped, order preserved).
  const machineOptions = Array.from(
    new Set(machines.map((m) => (isSmMachine(m) ? "SM Machine" : m))),
  );
  if (
    form.default_machine === "SM Machine" &&
    !machineOptions.includes("SM Machine")
  ) {
    machineOptions.push("SM Machine");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (saving) return;
    if (
      Number(form.ups) > 200 &&
      !window.confirm(`UP = ${form.ups} looks unusually high. Save anyway?`)
    ) {
      return;
    }
    setSaving(true);
    setErrors({});
    const payload = {
      ...form,
      ups: Number(form.ups),
      colours: Number(form.colours),
      sides: Number(form.sides),
      // Left empty = not known yet, saved as null.
      length: form.length === "" ? null : Number(form.length),
      width: form.width === "" ? null : Number(form.width),
    };
    // PFL: leave the stored machine as it is.
    if (isPfl) delete payload.default_machine;
    try {
      const saved = isEdit
        ? await updateReference(reference.id, payload)
        : await createReference(payload);
      onSaved(saved);
    } catch (err) {
      setErrors(err.response?.data ?? { detail: "Could not save" });
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (f) =>
    errors[f] && (
      <div className="field-error">{[].concat(errors[f]).join(" ")}</div>
    );

  return (
    // No click handler on the backdrop: a stray click must not throw away typing.
    <div className="modal-backdrop">
      <form className="modal" onSubmit={handleSubmit}>
        <h2>{isEdit ? "Edit reference" : "Add new reference"}</h2>
        {hint && <p className="edit-hint">{hint}</p>}
        {errors.detail && <div className="error">{errors.detail}</div>}

        <label>Reference</label>
        <input
          value={form.name}
          onChange={set("name")}
          readOnly={lockName}
          required
          autoFocus={!lockName}
        />
        {fieldError("name")}

        <div className="row">
          <div>
            <label>UPs</label>
            <input
              type="number"
              min="1"
              value={form.ups}
              onChange={set("ups")}
              required
              autoFocus={lockName}
            />
            {fieldError("ups")}
          </div>
          <div>
            <label>Colours</label>
            <input
              type="number"
              min="1"
              value={form.colours}
              onChange={set("colours")}
              required
            />
            {fieldError("colours")}
          </div>
          <div>
            <label>Sides</label>
            <input
              type="number"
              min="1"
              value={form.sides}
              onChange={set("sides")}
              required
            />
            {fieldError("sides")}
          </div>
        </div>

        {isPfl && (
          <div className="row">
            {["length", "width"].map((f) => (
              <div key={f}>
                <label>{f === "length" ? "Length" : "Width"}</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form[f]}
                  onChange={set(f)}
                />
                {fieldError(f)}
              </div>
            ))}
          </div>
        )}

        {/* PFL has no Machine box here */}
        {!isPfl && (
          <>
            <label>Machine</label>
            <select
              value={form.default_machine}
              onChange={set("default_machine")}
            >
              <option value="">No usual machine</option>
              {machineOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            {fieldError("default_machine")}
          </>
        )}

        {isEdit && history.length > 0 && (
          <div className="history">
            <h3>Recent changes</h3>
            {history.slice(0, 5).map((h, i) => (
              <div key={i} className="history-row">
                {new Date(h.changed_at).toLocaleString()} · {h.changed_by}:{" "}
                {h.changes.created
                  ? "created"
                  : Object.entries(h.changes)
                      .map(([k, [a, b]]) => `${k} ${a} → ${b}`)
                      .join(", ")}
              </div>
            ))}
          </div>
        )}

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
