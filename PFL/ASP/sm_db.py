"""
sm_db.py  -  the SM-52 reference table. Its columns are COPIED FROM THE EXCEL SHEET.

Nothing about the columns is fixed in the code. When a sheet is uploaded
(see sm_import.py) its column titles become the columns of the SM table, with
the titles exactly as written in the sheet. Later sheets can add more columns.

Each column (field) has: key (a short name made from the title), label (the
title as in the sheet), data_type ("number" or "text") and sort_order (the
order of the sheet). Each reference keeps its values together
(table sm_reference_details).
"""

import json
import re
from contextlib import contextmanager
from datetime import datetime

import reference_db

DATA_TYPES = ("number", "text")


@contextmanager
def session():
    with reference_db.session() as conn:
        yield conn


# ------------------------------------------------------------------ columns

def _field(row):
    kind = "number" if row["data_type"] in ("number", "whole_number") else "text"
    return {"key": row["key"], "label": row["label"], "data_type": kind,
            "sort_order": row["sort_order"], "active": bool(row["active"])}


def list_fields(include_inactive=False):
    sql = "SELECT * FROM sm_fields" + ("" if include_inactive else " WHERE active = 1")
    with session() as conn:
        return [_field(r) for r in conn.execute(sql + " ORDER BY sort_order, key").fetchall()]


def make_key(label):
    """'NO OF COLOURS' -> 'no_of_colours'.  Returns '' if nothing usable is left."""
    key = re.sub(r"[^a-z0-9]+", "_", str(label).strip().lower()).strip("_")
    if key and not key[0].isalpha():
        key = "c_" + key
    return key


def add_fields(columns):
    """Adds new columns: [{"label": "UP PLAN", "data_type": "number"}, ...].
    A column whose key already exists is left as it is (and made visible again).
    Returns the list of columns that were really added."""
    added = []
    with session() as conn:
        order = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM sm_fields").fetchone()[0]
        for column in columns:
            label = str(column["label"]).strip()
            key = make_key(label)
            kind = column.get("data_type", "text")
            if not key:
                raise ValueError(f"'{label}' cannot be used as a column title.")
            if kind not in DATA_TYPES:
                raise ValueError(f"data_type must be one of {list(DATA_TYPES)}.")
            old = conn.execute("SELECT * FROM sm_fields WHERE key = ?", (key,)).fetchone()
            if old:
                conn.execute("UPDATE sm_fields SET active = 1 WHERE key = ?", (key,))
                continue
            order += 1
            conn.execute("INSERT INTO sm_fields (key, label, data_type, required, minimum, headings, "
                         "sort_order, active) VALUES (?, ?, ?, 0, NULL, '[]', ?, 1)",
                         (key, label, kind, order))
            added.append({"key": key, "label": label, "data_type": kind})
    return added


def save_field(label, data_type="text", key=None):
    """Adds one column by hand, or renames the title of an existing one (send its key)."""
    label = str(label or "").strip()
    if not label:
        raise ValueError("The title of the column is empty.")
    if key:
        with session() as conn:
            old = conn.execute("SELECT * FROM sm_fields WHERE key = ?", (key,)).fetchone()
            if old:
                if _field(old)["data_type"] != data_type:
                    raise ValueError(f"The type of '{old['label']}' cannot be changed "
                                     f"(it is {_field(old)['data_type']}).")
                conn.execute("UPDATE sm_fields SET label = ?, active = 1 WHERE key = ?", (label, key))
                return _field(conn.execute("SELECT * FROM sm_fields WHERE key = ?", (key,)).fetchone())
    add_fields([{"label": label, "data_type": data_type}])
    with session() as conn:
        return _field(conn.execute("SELECT * FROM sm_fields WHERE key = ?", (make_key(label),)).fetchone())


def remove_field(key):
    """Hides a column from the table (the values already stored are kept)."""
    with session() as conn:
        row = conn.execute("SELECT 1 FROM sm_fields WHERE key = ? AND active = 1", (key,)).fetchone()
        if not row:
            return False
        conn.execute("UPDATE sm_fields SET active = 0 WHERE key = ?", (key,))
    return True


# ------------------------------------------------------------------ values

def is_empty(value):
    if value is None:
        return True
    return str(value).strip().lower() in ("", "nan", "nat", "none")


def clean_value(field, value):
    """Checks one value against its column. Empty -> None."""
    if is_empty(value):
        return None
    if hasattr(value, "isoformat"):                      # an Excel date
        text = value.isoformat()
        value = text[:10] if text.endswith("T00:00:00") else text
    if field["data_type"] == "text":
        if isinstance(value, float) and value.is_integer():
            return str(int(value))
        return str(value).strip()
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{field['label']} must be a number, found '{value}'.")
    return int(number) if number.is_integer() else number


def clean_values(values, fields=None):
    """{key: typed value}. A key that is not a column is refused."""
    by_key = {f["key"]: f for f in (fields or list_fields())}
    cleaned = {}
    for key, value in (values or {}).items():
        if key not in by_key:
            raise ValueError(f"Unknown column '{key}'. Add the column first.")
        cleaned[key] = clean_value(by_key[key], value)
    return cleaned


def list_details(machine=None):
    sql = "SELECT reference, machine, data, updated_at FROM sm_reference_details"
    args = ()
    if machine:
        sql += " WHERE machine = ?"
        args = (reference_db.normal_machine(machine),)
    with session() as conn:
        rows = conn.execute(sql + " ORDER BY machine, reference", args).fetchall()
    return [{"reference": r["reference"], "machine": r["machine"],
             "values": json.loads(r["data"]), "updated_at": r["updated_at"]} for r in rows]


def save_details(reference, values, machine=None):
    """Adds a reference to the SM table, or changes only the values that are sent
    (a value sent as null / empty is cleared). The reference also appears in the
    reference table for SM-52."""
    reference = str(reference or "").strip()
    machine = reference_db.normal_machine(machine) or "SM-52"
    if not reference:
        raise ValueError("The reference number is empty.")
    if machine not in reference_db.SM_MACHINES:
        raise ValueError("Only the SM-52 machine uses this table.")
    new_values = clean_values(values)

    with session() as conn:
        row = conn.execute("SELECT data FROM sm_reference_details WHERE reference=? AND machine=?",
                           (reference, machine)).fetchone()
        merged = json.loads(row["data"]) if row else {}
        for key, value in new_values.items():
            if value is None:
                merged.pop(key, None)
            else:
                merged[key] = value
        stamp = datetime.now().isoformat(timespec="seconds")
        conn.execute("""INSERT INTO sm_reference_details (reference, machine, data, updated_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(reference, machine) DO UPDATE SET
                            data = excluded.data, updated_at = excluded.updated_at""",
                     (reference, machine, json.dumps(merged), stamp))
        conn.execute("INSERT OR IGNORE INTO reference_material (reference, machine, material, updated_at) "
                     "VALUES (?, ?, NULL, ?)", (reference, machine, stamp))
    return {"reference": reference, "machine": machine, "values": merged, "updated_at": stamp}


def clear_all():
    """Removes the SM columns and all SM values (used by reset_sm.py). Returns the counts."""
    with session() as conn:
        fields = conn.execute("DELETE FROM sm_fields").rowcount
        rows = conn.execute("DELETE FROM sm_reference_details").rowcount
        refs = conn.execute("DELETE FROM reference_material WHERE machine = 'SM-52'").rowcount
    return {"columns": fields, "rows": rows, "reference_rows": refs}
