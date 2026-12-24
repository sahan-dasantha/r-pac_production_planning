"""
reset_sm.py  -  empties the SM-52 table so that the NEXT uploaded Excel sheet
defines its structure from the beginning.

It removes: the SM columns, all SM values, and the SM-52 rows of the reference table.
It does NOT touch the 7-K references. A backup of planner.db is made first.

Run:   py reset_sm.py
"""

import reference_db
import sm_db

fields = len(sm_db.list_fields(include_inactive=True))
rows = len(sm_db.list_details())
print(f"This will delete {fields} SM column(s) and {rows} SM row(s) (the 7-K references stay).")
if input("Type YES to continue: ").strip() != "YES":
    print("Nothing was changed.")
else:
    print("Backup saved:", reference_db.backup_database())
    print("Removed:", sm_db.clear_all())
    print("Done. Upload your Excel sheet in the dashboard to create the new structure.")
