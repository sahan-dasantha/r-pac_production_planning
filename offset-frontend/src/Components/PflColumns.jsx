import { isoToDisplay } from "../utils/dates";
import { pflTimes, toHours } from "../utils/pfl";

// The PFL columns of the Main Sheet: the same details, in the same order, as the
// order panel and its Job breakdown on the Job Plans tab.

// 1.1800000001 -> "1.18", 1563 -> "1,563", nothing -> ""
const fmt = (n) =>
  n === null || n === undefined || n === ""
    ? ""
    : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function PflHeadings() {
  return (
    <>
      <th>Reference</th>
      <th>SO number</th>
      <th>Order type</th>
      <th>Customer</th>
      <th>Order place date</th>
      <th className="num">Number of changes</th>
      <th className="num">Quantity</th>
      <th className="num">Value</th>
      <th className="num">Number of UPs</th>
      <th className="num">Number of colours</th>
      <th className="num">Number of sides</th>
      <th className="num">Length</th>
      <th className="num">Width</th>
      <th className="num">No of Material</th>
      <th className="num">Time for order (min)</th>
      <th className="num">Changes time (min)</th>
      <th className="num">Make ready (min)</th>
      <th className="num">Minutes for full job</th>
      <th className="num">Hours for total job</th>
    </>
  );
}

export function PflCells({ job }) {
  // A time typed by the planner replaces its formula (see utils/pfl.js).
  const times = pflTimes(
    job.quantity,
    job.length,
    job.noc,
    job.pfl_overrides ?? {},
  );

  const timeCell = (step, show = fmt) => (
    <td
      className="num"
      title={step.edited ? "Edited by the planner" : undefined}
    >
      {show(step.value)}
    </td>
  );

  return (
    <>
      <td className="ref">{job.reference_name}</td>
      <td>{job.so_number}</td>
      <td>{job.order_type}</td>
      <td>{job.customer}</td>
      <td>{job.order_place_date ? isoToDisplay(job.order_place_date) : ""}</td>
      <td className="num">{fmt(job.noc)}</td>
      <td className="num">{fmt(job.quantity)}</td>
      <td className="num">{fmt(job.value)}</td>
      <td className="num">{fmt(job.ups)}</td>
      <td className="num">{fmt(job.colours)}</td>
      <td className="num">{fmt(job.sides)}</td>
      <td className="num">{fmt(job.length)}</td>
      <td className="num">{fmt(job.width)}</td>
      {timeCell(times.material)}
      {timeCell(times.orderTime)}
      {timeCell(times.changeTime)}
      {timeCell(times.makeReady)}
      {timeCell(times.jobTime)}
      {timeCell(times.jobHours, toHours)}
    </>
  );
}
