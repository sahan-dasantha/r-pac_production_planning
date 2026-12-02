"""
The uploaded sheet as a table, for the Home page.

    GET /api/batches/<id>/report/

Returns every order of one uploaded sheet, with every column of the Planning
Report. Columns that the sheet did not have (and so are empty for every order)
are left out, so a sheet with fewer columns shows a narrower table.
"""
from datetime import date
from decimal import Decimal

from django.shortcuts import get_object_or_404
from rest_framework.response import Response
from rest_framework.views import APIView

from .excel import SHEET_COLUMNS, normalize_name
from .models import UploadBatch
from .views import backfill_entries, reference_lookup

# These numeric columns are 0 (not empty) in the database when a sheet does not
# have them, so an all-zero column is treated as "the sheet did not have it".
ZERO_MEANS_MISSING = {"noc", "quantity", "value"}


def plain(value):
    """A value ready for JSON: dates as YYYY-MM-DD, decimals as plain numbers."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, date):
        return value.isoformat()
    return value


def has_data(key, rows):
    """True when at least one order has a real value in this column."""
    if key in ZERO_MEANS_MISSING:
        return any(r[key] not in (None, 0) for r in rows)
    return any(r[key] not in (None, "") for r in rows)


class BatchReportView(APIView):
    """Needs a login, like every other endpoint (see REST_FRAMEWORK in settings.py)."""

    def get(self, request, pk):
        backfill_entries()
        batch = get_object_or_404(UploadBatch, pk=pk)
        refs = reference_lookup()  # the Main sheet, to flag references it does not have yet

        rows = []
        for entry in batch.entries.select_related("order").order_by("position"):
            order = entry.order
            row = {
                "id": order.id,
                "position": entry.position,  # the row number in THIS sheet
                "status": order.status,      # pending / planned / skipped
                # True when this FG Description is not in the Main sheet yet
                "ref_missing": bool(order.reference_name)
                and normalize_name(order.reference_name) not in refs,
            }
            for column in SHEET_COLUMNS:
                row[column.key] = plain(getattr(order, column.key))
            rows.append(row)

        # Only the columns that have data, in the order of the Planning Report.
        columns = [
            {"key": c.key, "label": c.label, "kind": c.kind}
            for c in SHEET_COLUMNS
            if has_data(c.key, rows)
        ]
        columns.append({"key": "status", "label": "Plan status", "kind": "status"})

        return Response({
            "batch": {
                "id": batch.id,
                "filename": batch.filename,
                "uploaded_at": batch.uploaded_at.isoformat(),
            },
            "total": len(rows),
            "columns": columns,
            "rows": rows,
        })