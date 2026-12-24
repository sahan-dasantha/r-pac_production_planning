"""
sm_import.py  -  reads an Excel sheet and COPIES THE CHOSEN COLUMNS into the SM-52 table.

The planner's sheet can be a whole ORDER sheet (many rows per reference, many
columns). So the upload works in steps:

  1. PREVIEW. The helper lists every column of the sheet (with example values and
     a warning when the column has DIFFERENT values for the same reference), every
     machine found in the sheet's Machine column, and shows what would be saved.
     Without a choice from the planner it ticks the columns that never differ for
     the same reference, and uses only the rows of the SM machines.
  2. The planner changes the ticks if he wants, and previews again.
  3. CONFIRM (save). A backup of planner.db is made first.

- The reference column is found by its heading (Reference, References, REFFERANCE ...).
- The table keeps ONE ROW PER REFERENCE. If the chosen columns have different values
  for the same reference, that is reported (duplicates = "error"), or the first / last
  row is used (duplicates = "first" / "last").
- Column titles are copied exactly as written. A column already in the table is matched
  by its title; a new one is added. The type (number / text) is worked out from the values.
- An empty cell never erases a value that is already stored.
"""

import numbers

import pandas as pd

import reference_db
import sm_db

REFERENCE_HEADINGS = ["REFERENCE", "REFERENCES", "REFFERANCE", "REFFERANCES",
                      "REFERANCE", "REFERANCES", "REF NO", "REFERENCE NO"]
MACHINE_HEADINGS = ["MACHINE"]
DEFAULT_MACHINE_PREFIX = "SM"        # rows of machines whose name starts with this are used by default


def _squash(text):
    return str(text).replace(" ", "").upper()


def _find_column(frame, headings, given=None):
    if given:
        for column in frame.columns:
            if _squash(column) == _squash(given):
                return column
    wanted = [_squash(h) for h in headings]
    for column in frame.columns:
        if _squash(column) in wanted:
            return column
    return None


def _is_number(value):
    return isinstance(value, numbers.Number) and not isinstance(value, bool)


def _text(value):
    """A cell as clean text (for ids and for comparing values)."""
    if sm_db.is_empty(value):
        return ""
    if hasattr(value, "isoformat"):
        iso = value.isoformat()
        return iso[:10] if iso.endswith("T00:00:00") else iso
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def _wanted_titles(selected, titles, problems):
    """The chosen sheet titles, matched ignoring capitals and spaces."""
    by_squash = {_squash(t): t for t in titles}
    chosen = []
    for item in selected:
        title = by_squash.get(_squash(item))
        if title is None:
            problems.append(f"The column '{item}' is not in the sheet.")
        elif title not in chosen:
            chosen.append(title)
    return chosen


def read_sheet(path, key_column=None, sheet_name=None, selected=None, machines=None,
               duplicates="error"):
    """Reads the sheet. Returns a dictionary (see run_import for the meaning)."""
    out = {"rows": {}, "problems": [], "used": {}, "new_columns": [], "skipped": [],
           "available": [], "machines": [], "conflicts": [], "duplicate_refs": 0,
           "rows_used": 0, "rows_total": 0}
    try:
        frame = pd.read_excel(path, sheet_name=sheet_name or 0)
    except Exception:
        out["problems"].append("Could not read the Excel file. Please check that it is an .xlsx file.")
        return out
    frame.columns = [str(c).strip() for c in frame.columns]

    ref_col = _find_column(frame, REFERENCE_HEADINGS, key_column)
    if ref_col is None:
        out["problems"].append("No column with the reference number was found. "
                               f"Columns in the sheet: {list(frame.columns)}")
        return out
    mach_col = _find_column(frame, MACHINE_HEADINGS)

    # ---- which rows (machines) -------------------------------------------------
    frame["__ref__"] = [_text(v) for v in frame[ref_col]]
    frame["__line__"] = [i + 2 for i in range(len(frame))]
    frame = frame[frame["__ref__"] != ""]
    out["rows_total"] = len(frame)
    if mach_col is not None:
        names = [_text(v) for v in frame[mach_col]]
        counts = {}
        for name in names:
            counts[name] = counts.get(name, 0) + 1
        if machines is None:
            use = {n for n in counts if n.upper().startswith(DEFAULT_MACHINE_PREFIX)}
        else:
            use = {_squash(m) for m in machines}
        keep = [(_squash(n) in use) if machines is not None else (n in use) for n in names]
        out["machines"] = [{"name": n or "(empty)", "rows": c,
                            "selected": (_squash(n) in use) if machines is not None else (n in use)}
                           for n, c in sorted(counts.items())]
        frame = frame[keep]
    out["rows_used"] = len(frame)
    if frame.empty:
        out["problems"].append("There are no rows to import. Check the machine you chose in the list "
                               "of machines found in the sheet.")

    # ---- the columns of the sheet --------------------------------------------------
    existing = {f["key"]: f for f in sm_db.list_fields(include_inactive=True)}
    special = {ref_col, "__ref__", "__line__"} | ({mach_col} if mach_col is not None else set())
    candidates, seen = [], {}
    for title in frame.columns:
        if title in special:
            continue
        key = sm_db.make_key(title)
        if title.lower().startswith("unnamed") or not key:
            out["skipped"].append(title)
            continue
        if key in seen:
            out["problems"].append(f"Columns '{seen[key]}' and '{title}' would have the same name. "
                                   "Please give them different titles.")
            continue
        seen[key] = title
        candidates.append((title, key))

    # does a column have different values for the same reference?
    groups = {}
    for ref, line, *cells in zip(frame["__ref__"], frame["__line__"], *[frame[t] for t, _ in candidates]):
        groups.setdefault(ref, []).append((line, cells))
    out["duplicate_refs"] = sum(1 for rows in groups.values() if len(rows) > 1)
    varies = {}
    for index, (title, key) in enumerate(candidates):
        varies[title] = any(len({_text(c[index]) for _, c in rows if _text(c[index])}) > 1
                            for rows in groups.values())

    if selected is None:
        # Default: the columns the table already has (so a later sheet does not add
        # a pile of new columns by accident). For the first sheet, or a sheet that shares
        # no column with the table: the columns that never differ for the same reference.
        active = {k for k, f in existing.items() if f["active"]}
        chosen = [t for t, k in candidates if k in active] or [t for t, _ in candidates if not varies[t]]
    else:
        chosen = _wanted_titles(selected, [t for t, _ in candidates], out["problems"])
        if not chosen and not out["problems"]:
            out["problems"].append("Please tick at least one column to keep.")

    # ---- types of the chosen columns -----------------------------------------------
    fields = {}
    for title, key in candidates:
        filled = [v for v in frame[title] if not sm_db.is_empty(v)]
        kind = "number" if filled and all(_is_number(v) for v in filled) else "text"
        field = existing.get(key) or {"key": key, "label": title, "data_type": kind}
        fields[title] = field
        samples = []
        for v in filled:
            t = _text(v)
            if t not in samples:
                samples.append(t)
            if len(samples) == 3:
                break
        out["available"].append({
            "title": title, "key": key, "data_type": field["data_type"], "filled": len(filled),
            "examples": samples, "varies_per_reference": varies[title],
            "selected": title in chosen, "already_in_table": key in existing and existing[key]["active"]})
    out["used"] = {fields[t]["key"]: t for t in chosen}
    out["new_columns"] = [{"key": fields[t]["key"], "label": t, "data_type": fields[t]["data_type"]}
                          for t in chosen
                          if fields[t]["key"] not in existing or not existing[fields[t]["key"]]["active"]]

    # ---- one row per reference -----------------------------------------------------
    index_of = {t: i for i, (t, _) in enumerate(candidates)}
    for ref, rows in groups.items():
        values = {}
        for title in chosen:
            i = index_of[title]
            found = [(line, cells[i]) for line, cells in rows if not sm_db.is_empty(cells[i])]
            distinct = []
            for _, cell in found:
                if _text(cell) not in [_text(d) for _, d in distinct]:
                    distinct.append((_, cell))
            if not found:
                continue
            if len(distinct) > 1:
                if duplicates == "error":
                    out["conflicts"].append({"reference": ref, "column": title,
                                             "values": [_text(c) for _, c in distinct][:5]})
                    continue
                line, cell = found[0] if duplicates == "first" else found[-1]
            else:
                line, cell = found[0]
            try:
                value = sm_db.clean_value(fields[title], cell)
            except ValueError as problem:
                out["problems"].append(f"Row {line} ('{ref}'): {problem}")
                continue
            if value is not None:
                values[fields[title]["key"]] = value
        out["rows"][ref] = values

    if out["conflicts"]:
        first = out["conflicts"][0]
        out["problems"].append(
            f"{len({c['reference'] for c in out['conflicts']})} reference(s) have different values in "
            f"different rows for the same column (for example '{first['reference']}', column "
            f"'{first['column']}': {first['values']}). Untick those columns, or choose to use the "
            "first or the last row.")
    return out


def compare(rows, labels):
    """Splits the sheet rows into new / changed / unchanged by comparing with planner.db."""
    existing = {d["reference"]: d["values"] for d in sm_db.list_details()}
    new, changed, unchanged = [], [], []
    for ref, values in sorted(rows.items()):
        if ref not in existing:
            new.append({"reference": ref, "machine": "SM-52", "values": values})
            continue
        stored = existing[ref]
        changes = [{"field": key, "label": labels.get(key, key), "from": stored.get(key), "to": value}
                   for key, value in values.items() if stored.get(key) != value]
        if changes:
            changed.append({"reference": ref, "machine": "SM-52", "changes": changes})
        else:
            unchanged.append({"reference": ref, "machine": "SM-52"})
    return new, changed, unchanged


def run_import(path, key_column=None, save=False, sheet_name=None, selected=None,
               machines=None, duplicates="error"):
    """Preview (save=False) or preview + store (save=True). Returns a dictionary.
    selected   = list of sheet column titles to keep (None = the columns that never differ
                 for the same reference)
    machines   = list of machine names (from the sheet's Machine column) whose rows are used
                 (None = machines starting with SM; ignored if the sheet has no Machine column)
    duplicates = "error" | "first" | "last"  (same reference with different values)"""
    if duplicates not in ("error", "first", "last"):
        duplicates = "error"
    sheet = read_sheet(path, key_column, sheet_name, selected, machines, duplicates)
    labels = {f["key"]: f["label"] for f in sm_db.list_fields(include_inactive=True)}
    labels.update(sheet["used"])
    problems = sheet["problems"]
    new, changed, unchanged = compare(sheet["rows"], labels) if sheet["rows"] and not problems else ([], [], [])
    result = {
        "mode": "save" if save else "preview", "saved": False, "machine": "SM-52",
        "rows_in_sheet": sheet["rows_total"], "rows_used": sheet["rows_used"],
        "references_with_several_rows": sheet["duplicate_refs"], "duplicates": duplicates,
        "machines_in_sheet": sheet["machines"],
        "columns_available": sheet["available"],
        "columns_used": sheet["used"], "new_columns": sheet["new_columns"],
        "columns_skipped": sheet["skipped"], "conflicts": sheet["conflicts"][:50],
        "counts": {"new": len(new), "changed": len(changed), "unchanged": len(unchanged),
                   "new_columns": len(sheet["new_columns"]), "problems": len(problems)},
        "new": new, "changed": changed, "unchanged": unchanged,
        "problems": problems, "backup": None,
    }
    if save and not problems and (new or changed or sheet["new_columns"]):
        result["backup"] = reference_db.backup_database()
        sm_db.add_fields(sheet["new_columns"])
        for item in new:
            sm_db.save_details(item["reference"], item["values"])
        for item in changed:
            sm_db.save_details(item["reference"], {c["field"]: c["to"] for c in item["changes"]})
        result["saved"] = True
    return result
