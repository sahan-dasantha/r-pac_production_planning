"""
make_database.py  -  fills planner.db from the collected Excel list (run once)

Run:   py make_database.py
Safe to run again: it only ADDS references that are not in the database yet.
It never changes or deletes what is already there.
All references in this list are for the 7-K.
"""

import sys
from pathlib import Path

import pandas as pd

import reference_db

BASE_DIR = Path(__file__).parent
EXCEL_FILE = BASE_DIR / "Reference and materials.xlsx"
SHEET_NAME = "7-K"
MACHINE = "7-K"
REFERENCE_COLUMN = "REFFERANCE"
MATERIAL_COLUMN = "COATED /UNCOATED"


def main():
    frame = pd.read_excel(EXCEL_FILE, sheet_name=SHEET_NAME)
    frame.columns = [str(c).strip() for c in frame.columns]
    for name in (REFERENCE_COLUMN, MATERIAL_COLUMN):
        if name not in frame.columns:
            print(f"No column called '{name}'. Columns found: {list(frame.columns)}")
            sys.exit(1)

    wanted, problems = {}, []
    for _, row in frame.iterrows():
        ref = "" if pd.isna(row[REFERENCE_COLUMN]) else str(row[REFERENCE_COLUMN]).strip()
        if not ref:
            continue
        material = reference_db.normal_material(row[MATERIAL_COLUMN])
        if material is None:
            problems.append(f"Reference '{ref}': material '{row[MATERIAL_COLUMN]}' is not understood.")
        elif ref in wanted and wanted[ref] != material:
            problems.append(f"Reference '{ref}' is both coated and uncoated in the list.")
        else:
            wanted[ref] = material
    if problems:
        print("Please fix these in the Excel list first:\n  " + "\n  ".join(problems))
        sys.exit(1)

    existing = reference_db.get_map(MACHINE)
    added = 0
    for ref, material in wanted.items():
        if ref not in existing:
            reference_db.save_reference(ref, MACHINE, material)
            added += 1
    print(f"Different references in the list: {len(wanted)}")
    print(f"Added to planner.db: {added}   already there (left unchanged): {len(wanted) - added}")
    print(f"Database file: {reference_db.DB_FILE}")


if __name__ == "__main__":
    main()