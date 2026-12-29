import { PFL_COLUMNS } from "../utils/pflColumns";

// The PFL columns of the Main Sheet table (the list is in utils/pflColumns.js).

export function PflHeadings() {
  return PFL_COLUMNS.map((c) => (
    <th key={c.label} className={c.num ? "num" : undefined}>
      {c.label}
    </th>
  ));
}

export function PflCells({ job }) {
  return PFL_COLUMNS.map((c) => (
    <td
      key={c.label}
      className={c.num ? "num" : c.ref ? "ref" : undefined}
      title={c.title?.(job)}
    >
      {c.show ? c.show(c.get(job)) : c.get(job)}
    </td>
  ));
}
