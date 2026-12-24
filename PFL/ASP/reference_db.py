"""
reference_db.py  -  PFL references and machines (PostgreSQL database: PFL_Planner)

A reference is one label design. For each reference we keep:
brand, front colours, back colours, length (mm), ups, cut type and oven minutes.
The tables are created automatically the first time this runs.
"""

from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal

import psycopg
from psycopg.rows import dict_row

from db_config import DB_SETTINGS

# The three ways a label can be cut (every reference keeps the same one).
CUT_TYPES = ["hot", "cool", "sonic"]

# The printing machines: name, most front colours, most back colours.
# Written into the database only the first time (later you can edit them in pgAdmin).
PRINT_MACHINES = [
    ("R1", 2, 2),
    ("R2", 2, 1),
    ("R3", 2, 1),
    ("R4", 2, 1),
    ("R5", 2, 1),
    ("R6", 2, 1),
    ("R7", 6, 1),
]

TABLES_SQL = [
    """CREATE TABLE IF NOT EXISTS machines (
           machine    TEXT PRIMARY KEY,
           max_front  INTEGER NOT NULL,
           max_back   INTEGER NOT NULL,
           is_spare   BOOLEAN NOT NULL DEFAULT FALSE,
           active     BOOLEAN NOT NULL DEFAULT TRUE)""",
    """CREATE TABLE IF NOT EXISTS pfl_references (
           reference      TEXT PRIMARY KEY,
           brand          TEXT,
           front_colours  INTEGER NOT NULL DEFAULT 0,
           back_colours   INTEGER NOT NULL DEFAULT 0,
           length_mm      NUMERIC,
           ups            INTEGER NOT NULL DEFAULT 1,
           cut_type       TEXT,
           oven_minutes   NUMERIC,
           updated_at     TIMESTAMP NOT NULL DEFAULT now())""",
    """CREATE TABLE IF NOT EXISTS schedule_runs (
           run_id         SERIAL PRIMARY KEY,
           created_at     TIMESTAMP NOT NULL DEFAULT now(),
           start_date     DATE NOT NULL,
           spare_machine  TEXT,
           proven_best    BOOLEAN NOT NULL DEFAULT FALSE)""",
    """CREATE TABLE IF NOT EXISTS schedule_jobs (
           id             SERIAL PRIMARY KEY,
           run_id         INTEGER NOT NULL REFERENCES schedule_runs(run_id) ON DELETE CASCADE,
           so_number      TEXT NOT NULL,
           reference      TEXT NOT NULL,
           brand          TEXT,
           machine        TEXT NOT NULL,
           start_at       TIMESTAMP NOT NULL,
           end_at         TIMESTAMP NOT NULL,
           minutes        INTEGER NOT NULL,
           delivery_date  DATE)""",
]


@contextmanager
def session():
    """Opens the database, saves the changes at the end, and closes it."""
    with psycopg.connect(**DB_SETTINGS, row_factory=dict_row) as conn:
        yield conn


def setup_tables():
    """Creates the tables if they are not there yet, and adds the 7 printing machines."""
    with session() as conn:
        for sql in TABLES_SQL:
            conn.execute(sql)
        for name, front, back in PRINT_MACHINES:
            conn.execute(
                "INSERT INTO machines (machine, max_front, max_back) VALUES (%s, %s, %s) "
                "ON CONFLICT (machine) DO NOTHING", (name, front, back))


def _clean(row):
    """Makes a database row safe to send as JSON (numbers and dates become plain values)."""
    if row is None:
        return None
    out = {}
    for key, value in row.items():
        if isinstance(value, Decimal):
            value = float(value)
        elif isinstance(value, (datetime, date)):
            value = value.isoformat()
        out[key] = value
    return out


# ------------------------------------------------------------------ machines

def list_machines():
    with session() as conn:
        rows = conn.execute("SELECT machine, max_front, max_back, is_spare, active "
                            "FROM machines ORDER BY machine").fetchall()
    return [_clean(r) for r in rows]


def machines_that_fit(front, back):
    """The active printing machines that can print this many front and back colours."""
    return [m["machine"] for m in list_machines()
            if m["active"] and front <= m["max_front"] and back <= m["max_back"]]


# ---------------------------------------------------------------- references

def list_references():
    with session() as conn:
        rows = conn.execute("SELECT * FROM pfl_references ORDER BY reference").fetchall()
    return [_clean(r) for r in rows]


def _whole_number(value, name):
    """A whole number from the form. Empty means 0."""
    text = "" if value is None else str(value).strip()
    if text == "":
        return 0
    try:
        number = float(text)
    except ValueError:
        raise ValueError(f"{name} must be a whole number.")
    if number < 0 or not number.is_integer():
        raise ValueError(f"{name} must be a whole number, 0 or more.")
    return int(number)


def _optional_number(value, name):
    """A number from the form, or None if the box is empty."""
    text = "" if value is None else str(value).strip()
    if text == "":
        return None
    try:
        number = float(text)
    except ValueError:
        raise ValueError(f"{name} must be a number.")
    if number <= 0:
        raise ValueError(f"{name} must be more than 0.")
    return number


def save_reference(reference, brand=None, front_colours=0, back_colours=0,
                   length_mm=None, ups=1, cut_type=None, oven_minutes=None):
    """Adds a reference, or changes it if it already exists. Returns the saved row."""
    reference = str(reference or "").strip()
    if not reference:
        raise ValueError("The reference is empty.")

    front = _whole_number(front_colours, "Front colours")
    back = _whole_number(back_colours, "Back colours")
    if front + back == 0:
        raise ValueError("Please give at least one colour (front or back).")
    if not machines_that_fit(front, back):
        raise ValueError(f"No printing machine can print {front} front and {back} back colours.")

    length = _optional_number(length_mm, "Length (mm)")
    oven = _optional_number(oven_minutes, "Oven time (minutes)")
    ups_number = _whole_number(ups, "Ups") or 1

    cut = str(cut_type or "").strip().lower() or None
    if cut is not None and cut not in CUT_TYPES:
        raise ValueError(f"Cut type must be one of {', '.join(CUT_TYPES)}.")

    brand = str(brand or "").strip() or None

    with session() as conn:
        row = conn.execute(
            """INSERT INTO pfl_references
                   (reference, brand, front_colours, back_colours, length_mm,
                    ups, cut_type, oven_minutes, updated_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now())
               ON CONFLICT (reference) DO UPDATE SET
                   brand = EXCLUDED.brand,
                   front_colours = EXCLUDED.front_colours,
                   back_colours = EXCLUDED.back_colours,
                   length_mm = EXCLUDED.length_mm,
                   ups = EXCLUDED.ups,
                   cut_type = EXCLUDED.cut_type,
                   oven_minutes = EXCLUDED.oven_minutes,
                   updated_at = now()
               RETURNING *""",
            (reference, brand, front, back, length, ups_number, cut, oven)).fetchone()
    return _clean(row)


def delete_reference(reference):
    """Deletes one reference. Returns True if it existed."""
    with session() as conn:
        cursor = conn.execute("DELETE FROM pfl_references WHERE reference = %s",
                              (str(reference or "").strip(),))
        return cursor.rowcount > 0