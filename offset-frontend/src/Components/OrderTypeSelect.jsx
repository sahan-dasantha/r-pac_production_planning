// The Order type drop-down (PFL): used by the Home table and the Daily Job Plan.
const ORDER_TYPES = [
  "Normal",
  "Customer urgency",
  "Replacement",
  "Sample",
  "Core",
  "Urgent",
  "Express",
  "Speed",
];

/**
 * original = the value the order had when the form opened.
 * Sheets may write a type in other capitals ("CUSTOMER URGENCY"): it selects the
 * same choice and is saved unchanged unless another one is picked. A type that
 * is not in the list at all stays as an extra choice, so it is not lost.
 * Every other prop goes to the <select>.
 */
export default function OrderTypeSelect({ original = "", ...props }) {
  const same = (type) => type.toLowerCase() === original.trim().toLowerCase();
  const options = ORDER_TYPES.map((type) => ({
    label: type,
    value: same(type) ? original : type,
  }));
  if (original && !ORDER_TYPES.some(same)) {
    options.push({ label: original, value: original });
  }

  return (
    <select {...props}>
      <option value="">Select order type</option>
      {options.map((o) => (
        <option key={o.label} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
