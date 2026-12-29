"""Uploaded planning sheets, kept in PostgreSQL."""
import datetime as dt
from io import BytesIO

from openpyxl import load_workbook
from psycopg.types.json import Jsonb

import reference_db

TABLE_SQL = """CREATE TABLE IF NOT EXISTS plan_batches (
    batch_id    SERIAL PRIMARY KEY,
    filename    TEXT NOT NULL,
    uploaded_at TIMESTAMP NOT NULL DEFAULT now(),
    columns     JSONB NOT NULL,
    rows        JSONB NOT NULL)"""


def setup_table():
    with reference_db.session() as conn:
        conn.execute(TABLE_SQL)


def _duration(delta):
    seconds = int(delta.total_seconds())
    return f"{seconds // 3600}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def _cell(value):
    if value is None:
        return ""
    if isinstance(value, dt.datetime):
        if value.year < 1905:  # hours over 24 come through as a 1900 date
            return _duration(value - dt.datetime(1899, 12, 30))
        return value.date().isoformat()
    if isinstance(value, dt.timedelta):
        return _duration(value)
    if isinstance(value, dt.time):
        return value.strftime("%H:%M:%S")
    if isinstance(value, float):
        return round(value, 2)
    if isinstance(value, int):
        return value
    return str(value).strip()


def read_sheet(data):
    """Returns (columns, rows) from the first visible sheet with a reference column."""
    book = load_workbook(BytesIO(data), read_only=True, data_only=True)
    for sheet in book.worksheets:
        if sheet.sheet_state != "visible":
            continue
        lines = sheet.iter_rows(values_only=True, max_col=100)
        for number, line in enumerate(lines):
            names = [str(v or "").strip() for v in line]
            if any(n.upper() in ("REFFERANCE", "REFERENCE") for n in names):
                keep = [i for i, n in enumerate(names) if n]
                rows = []
                for values in lines:
                    cells = [_cell(values[i]) for i in keep]
                    if any(c != "" for c in cells):
                        rows.append({"status": "Pending", "cells": cells})
                return [names[i] for i in keep], rows
            if number >= 14:
                break
    raise ValueError("No visible sheet with a REFFERANCE column was found.")


def add_batch(filename, data):
    columns, rows = read_sheet(data)
    with reference_db.session() as conn:
        row = conn.execute(
            "INSERT INTO plan_batches (filename, columns, rows) VALUES (%s, %s, %s) "
            "RETURNING batch_id", (filename, Jsonb(columns), Jsonb(rows))).fetchone()
    return row["batch_id"]


def list_batches():
    with reference_db.session() as conn:
        found = conn.execute(
            "SELECT batch_id, filename, uploaded_at, jsonb_array_length(rows) AS orders "
            "FROM plan_batches ORDER BY batch_id DESC").fetchall()
    return [{**b, "uploaded_at": b["uploaded_at"].isoformat()} for b in found]


def get_batch(batch_id):
    with reference_db.session() as conn:
        return conn.execute(
            "SELECT batch_id, filename, columns, rows FROM plan_batches WHERE batch_id = %s",
            (batch_id,)).fetchone()


def add_row(batch_id, cells):
    with reference_db.session() as conn:
        conn.execute("UPDATE plan_batches SET rows = rows || %s WHERE batch_id = %s",
                     (Jsonb([{"status": "Pending", "cells": cells}]), batch_id))


def delete_batch(batch_id):
    with reference_db.session() as conn:
        conn.execute("DELETE FROM plan_batches WHERE batch_id = %s", (batch_id,))

def save_rows(filename, columns, rows):
    with reference_db.session() as conn:
        row = conn.execute(
            "INSERT INTO plan_batches (filename, columns, rows) VALUES (%s, %s, %s) "
            "RETURNING batch_id", (filename, Jsonb(columns), Jsonb(rows))).fetchone()
    return row["batch_id"]    