import { isoToDisplay } from "./dates";
import { pflTimes, toHours } from "./pfl";

// The PFL columns of the Main Sheet and the Daily Job Plan: the planner's list of details, in
// the same order, as the order panel and its Job breakdown on the Job Plans tab.
//   get  -> the raw value of the job
//   show -> how it looks on screen (optional)
//   csv  -> how it is written to the downloaded file (optional)

// 1.1800000001 -> "1.18", 1563 -> "1,563", nothing -> ""
const fmt = (n) =>
  n === null || n === undefined || n === ""
    ? ""
    : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });

const date = (v) => (v ? isoToDisplay(v) : "");

const text = (label, key, extra) => ({
  label,
  get: (j) => j[key] ?? "",
  ...extra,
});
const number = (label, key) => text(label, key, { num: true, show: fmt });

// A time typed by the planner replaces its formula (see utils/pfl.js).
const time = (label, key, extra) => {
  const step = (j) =>
    pflTimes(j.quantity, j.length, j.noc, j.pfl_overrides ?? {})[key];
  return {
    label,
    num: true,
    get: (j) => step(j).value ?? "",
    show: fmt,
    csv: (v) => (v === "" ? "" : +v.toFixed(2)),
    title: (j) => (step(j).edited ? "Edited by the planner" : undefined),
    ...extra,
  };
};

export const PFL_COLUMNS = [
  text("Reference", "reference_name", { ref: true }),
  text("SO number", "so_number"),
  text("Order type", "order_type"),
  text("Customer", "customer"),
  text("Order place date", "order_place_date", { show: date, csv: date }),
  number("Number of changes", "noc"),
  number("Quantity", "quantity"),
  number("Value", "value"),
  time("No of Material", "material"),
  time("Time for order (min)", "orderTime"),
  time("Changes time (min)", "changeTime"),
  time("Make ready (min)", "makeReady"),
  time("Minutes for full job", "jobTime"),
  time("Hours for full job", "jobHours", { show: toHours, csv: toHours }),
];
