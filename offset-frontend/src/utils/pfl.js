// PFL job times. A value typed by the planner (overrides) replaces its formula,
// and everything after it is worked out from the typed value.
//   No of Material       = quantity * length / 1000
//   Time for order (min) = (60 / 1000) * No of Material
//   Changes time (min)   = number of changes * 5
//   Make ready (min)     = 10
//   Minutes for full job = time for order + changes time + make ready
//   Hours for total job  = minutes / (60 * 24), shown as h:mm (like Excel)
export function pflTimes(quantity, length, noc, overrides) {
  const step = (key, formula) => ({
    value: overrides[key] ?? formula,
    formula,
    edited: overrides[key] != null,
  });
  const material = step("material", length == null ? null : (quantity * length) / 1000);
  const orderTime = step(
    "order_minutes",
    material.value == null ? null : (60 / 1000) * material.value,
  );
  const changeTime = step("change_minutes", (noc ?? 0) * 5);
  const makeReady = step("make_ready", 10);
  const jobTime = step(
    "job_minutes",
    orderTime.value == null
      ? null
      : orderTime.value + changeTime.value + makeReady.value,
  );
  // kept in minutes; only the display is in hours
  const jobHours = step("job_hours", jobTime.value);
  return { material, orderTime, changeTime, makeReady, jobTime, jobHours };
}

// 155.4 minutes -> "2:35"
export function toHours(minutes) {
  if (minutes == null) return "";
  const m = Math.round(minutes);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

// "2:35" or "2.5" (hours) -> minutes. NaN while the text is not complete.
export function fromHours(text) {
  if (!text.includes(":")) return text === "" ? NaN : Number(text) * 60;
  const match = /^(\d+):([0-5]?\d)$/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}
