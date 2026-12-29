import { useState } from "react";
import { calculate, isValidUps, MAX_DB_INT } from "../utils/calc";
import { isoToDisplay } from "../utils/dates";
import { fromHours, pflTimes, toHours } from "../utils/pfl";
import { currentSlug } from "../Config/Departments";

// 1563 -> "1,563"   (null/undefined -> "")
const fmt = (n) =>
  n == null ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 2 });

const STATUS_LABEL = {
  pending: "Pending",
  planned: "Planned",
  skipped: "Skipped",
};

// Colours and sides are stored in a small integer column (max 32,767).
const isCount = (n) => Number.isInteger(n) && n >= 1 && n <= 32767;

// "24" -> 24, "" -> NaN
const toNum = (t) => (t ? parseInt(t, 10) : NaN);

// "SM - B" and "SM - C" are shown as "SM Machine", the same as in the References
// tab. Only the display changes: the saved machine stays "SM - B" or "SM - C".
const machineKey = (m) => (m ?? "").replace(/[\s-]/g, "").toUpperCase(); // "SM - B" -> "SMB"
const isSm = (m) => machineKey(m) === "SMB" || machineKey(m) === "SMC";
const machineLabel = (m) => (isSm(m) ? "SM Machine" : m);

// A small grey label with its value underneath (the read-only facts).
function Fact({ label, value }) {
  return (
    <div>
      <div className="detail-label">{label}</div>
      <div className="fact-value">{value || "-"}</div>
    </div>
  );
}

// One box in the dark breakdown panel.
// Pass `editor` to give the box an Edit / Done button and a number input.
function Tile({ label, value, note, accent, editor }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className={`tile${accent ? " accent" : ""}`}>
      <div className="tile-label">
        <span>{label}</span>
        {editor && (
          <button
            type="button"
            className="tile-edit"
            onClick={editor.onToggle}
            disabled={editor.disabled}
          >
            {editor.editing ? "Done" : "Edit"}
          </button>
        )}
      </div>

      {editor?.editing ? (
        <input
          className="tile-input"
          inputMode={editor.decimal ? "decimal" : "numeric"}
          autoComplete="off"
          autoFocus
          aria-label={label}
          value={editor.text}
          onChange={(e) => editor.onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // Enter closes the editor, it must not submit the form
              editor.onToggle();
            }
          }}
        />
      ) : (
        <div className={`tile-value${empty ? " dim" : ""}`}>
          {empty ? "-" : value}
        </div>
      )}

      {note && <div className="tile-note">{note}</div>}
    </div>
  );
}

/**
 * The details box for ONE order.
 *
 * The parent gives this component a `key` that changes when the order
 * changes, so the machine, UPs, colours and sides start fresh for every order.
 * Starting values: the saved plan if there is one, otherwise the Main sheet.
 *
 * The Machine of the References tab is the "usual machine" of a reference. It
 * is filled in here for you, and you can still choose another machine.
 *
 * Props:
 *   order, machines    - the order, and the machine names for the dropdown
 *   busy, error        - a request is running / the last request failed
 *   canPrevious        - false on the first order
 *   onPrevious, onSkip, onReset, onAddReference - button actions
 *   onNext({machine, ups, colours, sides}) - save the plan and move on
 */
export default function OrderDetails({
  order,
  machines,
  busy,
  error,
  canPrevious,
  onPrevious,
  onSkip,
  onReset,
  onNext,
  onAddReference,
  onSaveSize,
}) {
  const ref = order.reference; // null when the reference is not in the Main sheet
  // PFL shows Length and Width instead of impressions and clicks
  const isPfl = currentSlug() === "pfl";

  // ---------- Form state ----------
  const [machine, setMachine] = useState(
    // PFL has no machine box: keep what was saved, choose nothing new
    order.job?.machine ??
      (currentSlug() === "pfl" ? "" : (ref?.default_machine ?? "")),
  );
  const [upsText, setUpsText] = useState(
    String(order.job?.ups ?? ref?.ups ?? ""),
  );
  const [coloursText, setColoursText] = useState(
    String(order.job?.colours ?? ref?.colours ?? ""),
  );
  const [sidesText, setSidesText] = useState(
    String(order.job?.sides ?? ref?.sides ?? ""),
  );
  // Which tiles are currently showing an input instead of a number
  const [editing, setEditing] = useState({
    ups: false,
    colours: false,
    sides: false,
  });
  const [attempted, setAttempted] = useState(false); // has Next been clicked?
  // Length and Width (PFL). The text is only used while a box is open.
  const [sizeText, setSizeText] = useState({ length: "", width: "" });
  const [sizeEditing, setSizeEditing] = useState({
    length: false,
    width: false,
  });
  const [sizeError, setSizeError] = useState("");

  // PFL times typed by the planner, and the box that is open
  const [overrides, setOverrides] = useState(order.job?.pfl_overrides ?? {});
  const [open, setOpen] = useState({ key: null, text: "" });

  // ---------- Values worked out from the form ----------
  const ups = toNum(upsText);
  const colours = toNum(coloursText);
  const sides = toNum(sidesText);

  const result = ref ? calculate(order.quantity, ups, sides, colours) : null;
  const tooLarge = result !== null && result.totalClicks > MAX_DB_INT;

  const problems = {};
  if (!isPfl && !machine) problems.machine = "Select a machine";
  if (!isValidUps(ups))
    problems.ups = "UPs must be a whole number from 1 to 100,000";
  if (!isCount(colours))
    problems.colours = "Colours must be a whole number of 1 or more";
  if (!isCount(sides))
    problems.sides = "Sides must be a whole number of 1 or more";
  if (tooLarge)
    problems.total =
      "Total clicks would be too large. Check UPs, colours and sides";

  // The dropdown has ONE "SM Machine" entry. Choosing it keeps the SM machine the
  // order already has, else the usual machine of the reference if that is an SM
  // machine, else the first SM machine of the list.
  const smValue = isSm(machine)
    ? machine
    : isSm(ref?.default_machine)
      ? ref.default_machine
      : (machines.find(isSm) ?? "");
  const machineOptions = [];
  let smShown = false;
  for (const m of machines) {
    if (isSm(m)) {
      if (smShown) continue; // "SM - B" and "SM - C" are one entry
      smShown = true;
      machineOptions.push({ value: smValue, label: "SM Machine" });
    } else {
      machineOptions.push({ value: m, label: m });
    }
  }

  const smMachines = machines.filter(isSm);

  // Is the chosen machine the usual machine of the reference? (SM - B and SM - C
  // count as the same "SM Machine".)
  const usual = ref?.default_machine;
  const sameAsUsual = usual && machineLabel(machine) === machineLabel(usual);

  // Machine errors wait for the first Next click.
  const showMachine = attempted ? problems.machine : undefined;

  // Builds the `editor` prop for one of the three editable tiles.
  const editor = (key, text, setText) => ({
    editing: editing[key],
    text,
    onChange: (v) => setText(v.replace(/\D/g, "").slice(0, 6)), // digits only
    onToggle: () => setEditing((e) => ({ ...e, [key]: !e[key] })),
    disabled: !ref || busy,
  });

  // Edit opens the box; Done saves the value to the References tab.
  async function toggleSize(key) {
    if (busy) return;
    if (!sizeEditing[key]) {
      setSizeText((t) => ({ ...t, [key]: String(ref[key] ?? "") }));
      setSizeEditing((e) => ({ ...e, [key]: true }));
      return;
    }
    const text = sizeText[key];
    const value = text === "" ? null : Number(text); // empty = clear it
    if (Number.isNaN(value)) {
      setSizeError("Length and Width must be numbers");
      return;
    }
    setSizeError("");
    if (value !== (ref[key] ?? null) && !(await onSaveSize({ [key]: value })))
      return; // not saved: keep the box open
    setSizeEditing((e) => ({ ...e, [key]: false }));
  }

  const sizeEditor = (key) => ({
    editing: sizeEditing[key],
    decimal: true,
    text: sizeText[key],
    onChange: (v) =>
      setSizeText((t) => ({
        ...t,
        [key]: v.replace(/[^\d.]/g, "").slice(0, 10),
      })),
    onToggle: () => toggleSize(key),
    disabled: !ref || busy,
  });

  // ---------- PFL job times ----------
  const times = isPfl
    ? pflTimes(order.quantity, ref?.length, order.noc, overrides)
    : null;

  // The props of one time tile. Typing replaces the formula (and updates the
  // tiles after it at once); clearing the box goes back to the formula.
  const timeTile = (key, step, isHours = false) => {
    const show = (v) => (isHours ? toHours(v) : fmt(v));
    const editing = open.key === key;
    return {
      value: show(step.value),
      note: step.edited
        ? `Edited (formula: ${show(step.formula) || "-"})`
        : null,
      editor: {
        editing,
        decimal: true,
        text: open.text,
        disabled: !ref || busy,
        onToggle: () =>
          setOpen(
            editing
              ? { key: null, text: "" }
              : {
                  key,
                  text: isHours
                    ? toHours(step.value)
                    : String(step.value == null ? "" : +step.value.toFixed(2)),
                },
          ),
        onChange: (v) => {
          const text = v
            .replace(isHours ? /[^\d.:]/g : /[^\d.]/g, "")
            .slice(0, 10);
          setOpen({ key, text });
          const number = isHours
            ? fromHours(text)
            : text === ""
              ? NaN
              : Number(text);
          setOverrides((o) => {
            const next = { ...o };
            if (text === "") delete next[key];
            else if (Number.isFinite(number)) next[key] = number;
            return next;
          });
        },
      },
    };
  };

  // ---------- The status line next to the buttons ----------
  let statusText;
  let statusTone; // "idle" (grey dot), "ready" (green dot), "warn" (red dot)
  if (!ref) {
    statusText = "Add this reference to the Database";
    statusTone = "warn";
  } else if (Object.keys(problems).length > 0) {
    statusText = isPfl
      ? "Check the UPs, colours and sides"
      : "Choose a machine and check the UPs, colours and sides";
    statusTone = "idle";
  } else if (order.status === "planned") {
    statusText = "Already planned. Next saves any change";
    statusTone = "ready";
  } else {
    statusText = "Ready to plan this order";
    statusTone = "ready";
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (busy || !ref) return;
    setAttempted(true);
    if (Object.keys(problems).length > 0) return; // show the errors
    if (sizeEditing.length || sizeEditing.width) {
      setSizeError("Click Done to save Length and Width first");
      return;
    }
    setSizeError("");
    onNext({
      machine,
      ups,
      colours,
      sides,
      ...(isPfl && { pfl_overrides: overrides }),
    });
  }

  return (
    <form className="detail-card" onSubmit={handleSubmit} noValidate>
      {/* ----- Reference and SO number ----- */}
      <div className="detail-head">
        <div>
          <div className="detail-label">Reference</div>
          <h2 className="detail-ref">{order.reference_name}</h2>
        </div>
        <div className="detail-so">
          <div className="detail-label">SO number</div>
          <div className="so-big">{order.so_number}</div>
          <span className={`tag ${order.status}`}>
            {STATUS_LABEL[order.status]}
          </span>
        </div>
      </div>

      {/* ----- Facts from the uploaded sheet ----- */}
      <div className="facts">
        <Fact label="Order type" value={order.order_type} />
        <Fact label="Customer" value={order.customer} />
        <Fact
          label="Order place date"
          value={
            order.order_place_date ? isoToDisplay(order.order_place_date) : ""
          }
        />
        <Fact label="Number of changes" value={fmt(order.noc)} />
        <Fact label="Quantity" value={fmt(order.quantity)} />
        <Fact label="Value" value={fmt(order.value)} />
      </div>

      {/* ----- Reference missing from the Main sheet ----- */}
      {!ref && (
        <div className="missing-ref" role="alert">
          <span>This reference is not in the Database.</span>
          <button type="button" onClick={onAddReference} disabled={busy}>
            Add reference
          </button>
        </div>
      )}

      {/* ----- What the planner chooses ----- */}
      {!isPfl && (
        <div className="plan-fields">
          <div>
            <label htmlFor="plan-machine">Machine</label>
            <select
              id="plan-machine"
              value={machine}
              onChange={(e) => setMachine(e.target.value)}
              disabled={!ref}
            >
              <option value="">Select machine</option>
              {machineOptions.map((o) => (
                <option key={o.label} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>

            {/* Secondary selector for SM machines as radio buttons */}
            {isSm(machine) && (
              <div style={{ marginTop: "12px" }}>
                <label>SM Machine Type</label>
                <div style={{ display: "flex", gap: "16px", marginTop: "8px" }}>
                  {smMachines.map((m) => (
                    <label
                      key={m}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        cursor: "pointer",
                        whiteSpace: "nowrap", // <--- Added to prevent wrapping
                      }}
                    >
                      <input
                        type="radio"
                        name="sm-variant"
                        value={m}
                        checked={machine === m}
                        onChange={(e) => setMachine(e.target.value)}
                        disabled={!ref}
                      />
                      {m}
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* The machine of the References tab, and whether it was changed here */}
            {usual && sameAsUsual && (
              <div className="hint">Usual machine for this reference</div>
            )}
            {usual && machine && !sameAsUsual && (
              <div className="hint">
                Edited (usual machine for this reference: {machineLabel(usual)})
              </div>
            )}
            {showMachine && <div className="field-error">{showMachine}</div>}
          </div>
        </div>
      )}

      {/* ----- Breakdown: updates as the values change ----- */}
      <section className="breakdown" aria-label="Job breakdown">
        <div className="breakdown-head">
          <h3>Job breakdown</h3>
          {!isPfl && <span className="pill">Auto computed</span>}
        </div>
        <div className="tiles">
          <Tile
            label="Number of UPs"
            value={isValidUps(ups) ? fmt(ups) : ""}
            note={
              ref && ups !== ref.ups
                ? `Edited (Main sheet: ${fmt(ref.ups)})`
                : "From the References tab"
            }
            editor={editor("ups", upsText, setUpsText)}
          />
          <Tile
            label="Number of colours"
            value={isCount(colours) ? fmt(colours) : ""}
            note={
              ref && colours !== ref.colours
                ? `Edited (Main sheet: ${fmt(ref.colours)})`
                : "From the References tab"
            }
            editor={editor("colours", coloursText, setColoursText)}
          />
          <Tile
            label="Number of sides"
            value={isCount(sides) ? fmt(sides) : ""}
            note={
              ref && sides !== ref.sides
                ? `Edited (Main sheet: ${fmt(ref.sides)})`
                : "From the References tab"
            }
            editor={editor("sides", sidesText, setSidesText)}
          />
        </div>
        {isPfl ? (
          <div className="tiles results">
            <Tile
              label="Length"
              value={fmt(ref?.length)}
              note="Saved to the References tab"
              editor={sizeEditor("length")}
            />
            <Tile
              label="Width"
              value={fmt(ref?.width)}
              note="Saved to the References tab"
              editor={sizeEditor("width")}
            />
          </div>
        ) : (
          <div className="tiles results">
            <Tile
              label="Impressions"
              value={fmt(result?.impressions)}
              note="Quantity ÷ UPs, rounded"
            />
            <Tile
              label="Total impressions"
              value={fmt(result?.totalImpressions)}
              note="Impressions × sides"
            />
            <Tile
              label="Total clicks"
              value={fmt(result?.totalClicks)}
              note="Total impressions × colours"
            />
          </div>
        )}
        {isPfl && (
          <div className="tiles results">
            <Tile
              label="No of Material"
              {...timeTile("material", times.material)}
              note={
                times.material.edited
                  ? timeTile("material", times.material).note
                  : "Quantity × Length ÷ 1000"
              }
            />
            <Tile
              label="Time for order (min)"
              {...timeTile("order_minutes", times.orderTime)}
              note={
                times.orderTime.edited
                  ? timeTile("order_minutes", times.orderTime).note
                  : "No of Material × 60 ÷ 1000"
              }
            />
            <Tile
              label="Changes time (min)"
              {...timeTile("change_minutes", times.changeTime)}
              note={
                times.changeTime.edited
                  ? timeTile("change_minutes", times.changeTime).note
                  : "Number of changes × 5"
              }
            />
            <Tile
              label="Make ready (min)"
              {...timeTile("make_ready", times.makeReady)}
              note={
                times.makeReady.edited
                  ? timeTile("make_ready", times.makeReady).note
                  : "Constant 10"
              }
            />
            <Tile
              label="Minutes for full job"
              {...timeTile("job_minutes", times.jobTime)}
              note={
                times.jobTime.edited
                  ? timeTile("job_minutes", times.jobTime).note
                  : "Order + changes + make ready"
              }
            />
            <Tile
              label="Hours for total job"
              {...timeTile("job_hours", times.jobHours, true)}
              note={
                times.jobHours.edited
                  ? timeTile("job_hours", times.jobHours, true).note
                  : "Hours : minutes"
              }
            />
          </div>
        )}
      </section>

      {/* ----- Errors for the editable tiles ----- */}
      {ref &&
        ["ups", "colours", "sides", "total"].map(
          (k) =>
            problems[k] && (
              <div key={k} className="field-error">
                {problems[k]}
              </div>
            ),
        )}

      {sizeError && <div className="field-error">{sizeError}</div>}

      {error && (
        <div className="error detail-error" role="alert">
          {error}
        </div>
      )}

      {/* ----- Bottom bar ----- */}
      <div className="nav-bar">
        <span className={`status ${statusTone}`} role="status">
          {statusText}
        </span>
        <div className="nav-buttons">
          <button
            type="button"
            className="secondary"
            onClick={onPrevious}
            disabled={!canPrevious || busy}
          >
            Previous
          </button>
          {order.status === "skipped" ? (
            <button
              type="button"
              className="secondary"
              onClick={onReset}
              disabled={busy}
            >
              Back to pending
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={onSkip}
              disabled={busy}
            >
              Skip
            </button>
          )}
          <button type="submit" className="next" disabled={busy || !ref}>
            {busy ? "Saving..." : "Next"}
          </button>
        </div>
      </div>
    </form>
  );
}
