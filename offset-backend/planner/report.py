"""
The uploaded sheet as a table, for the Home page.

    GET    /api/batches/<id>/report/              the whole sheet as a table
    PATCH  /api/batches/<id>/rows/<order_id>/     edit one order of the sheet
    DELETE /api/batches/<id>/rows/<order_id>/     remove one order from the sheet
    POST   /api/batches/<id>/rows/delete/         NEW: remove SEVERAL orders  {"ids": [..]}

The report returns every order of one uploaded sheet, with every column of the
Planning Report. Columns that the sheet did not have (and so are empty for every
order) are left out, so a sheet with fewer columns shows a narrower table.
"""
from datetime import date
from decimal import Decimal

from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404

from .departments import current
from rest_framework.response import Response
from rest_framework.views import APIView

from .excel import (
    COMPULSORY_CELLS, IDENTIFIER, SHEET_COLUMNS, SheetColumn, convert_cell, normalize_name,
)
from .models import BatchOrder, SalesOrder, UploadBatch
from .views import backfill_entries, reference_lookup, remove_job

# These numeric columns are 0 (not empty) in the database when a sheet does not
# have them, so an all-zero column is treated as "the sheet did not have it".
ZERO_MEANS_MISSING = {"noc", "quantity", "value"}

# The columns a planner may edit in the table. Every sheet column except
# the work ticket number: that is the order's identity and cannot change.
EDITABLE = {c.key: c for c in SHEET_COLUMNS if c.key != IDENTIFIER}

# PFL only: typed in the Edit form. It is not read from Excel, so an upload
# never changes it.
TOTAL_QUANTITY = SheetColumn("total_quantity", "Total Quantity", "int", None, set(), False)

# NEW: these columns are ALWAYS in the table, even when the uploaded sheet had no
# such heading (they are empty then), so the planner can type the values in.
ALWAYS_SHOW = {"docket_stage", "fg", "value", "hold_status"}

# NEW: Hold/Unhold may only be empty, Hold or Unhold (the table offers a drop-down).
HOLD_CHOICES = {"": "", "hold": "Hold", "unhold": "Unhold"}

MAX_BULK_DELETE = 5000  # most orders one "Delete selected" may remove
CHUNK = 500             # small chunks, safe for SQLite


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


def make_row(order, position, refs):
    """One order as a table row. Used by the report and by the edit response."""
    row = {
        "id": order.id,
        "position": position,  # the row number in THIS sheet
        "status": order.status,  # pending / planned / skipped
        # True when this FG Description is not in the Main sheet yet
        "ref_missing": bool(order.reference_name)
        and normalize_name(order.reference_name) not in refs,
    }
    for column in SHEET_COLUMNS:
        row[column.key] = plain(getattr(order, column.key))
    # NEW: Balance is calculated (Quantity - FG), the same as on the Job plans tab.
    # Empty when FG is unknown.
    row["balance"] = None if order.fg is None else order.quantity - order.fg
    if current() == "PFL":
        row["total_quantity"] = order.total_quantity
    return row


def table_columns(rows):
    """
    NEW: the columns of the table, in display order.

    A column shows when at least one order has data in it, or when it is one of
    ALWAYS_SHOW (Docket Stage, FG, Value, Hold/Unhold) or Balance. Docket Stage comes after Current Stage, and FG and Balance come
    after Quantity, as on the Job plans tab. Value and Hold/Unhold go last.
    """
    after = {
        "current_stage": ["docket_stage"],
        "quantity": ["fg", "balance"],
    }
    at_end = ["value", "hold_status"]
    by_key = {c.key: {"key": c.key, "label": c.label, "kind": c.kind} for c in SHEET_COLUMNS}
    # Balance is not stored: it is calculated, so it cannot be edited.
    by_key["balance"] = {"key": "balance", "label": "Balance", "kind": "int", "readonly": True}

    if current() == "PFL":  # between Quantity and FG
        c = TOTAL_QUANTITY
        by_key[c.key] = {"key": c.key, "label": c.label, "kind": c.kind}
        after["quantity"] = [c.key] + after["quantity"]

    # One date column only: the Work Ticket Date, which the Job plans tab shows as
    # "Order place date". The old Order Place Date column is not displayed.
    keys = ["work_ticket_date"]  # always shown, even when it is still empty
    for c in SHEET_COLUMNS:
        if c.key in ALWAYS_SHOW or c.key in ("order_place_date", "work_ticket_date"):
            continue  # placed below, next to its neighbours
        # PFL picks the order type from a list, so that column is always there
        if has_data(c.key, rows) or (c.key == "order_type" and current() == "PFL"):
            keys.append(c.key)
        keys += after.get(c.key, [])
    keys += at_end
    return [by_key[k] for k in keys]


def remove_from_sheet(entry, batch_id):
    """
    Take ONE order out of ONE sheet. Saved job plans are never deleted:
      - an order that is also in another sheet simply stays in that sheet;
      - an order with a saved plan that was only in this sheet is kept too
        (its plan stays on the Job plans tab under "Plans of deleted sheets");
      - an order with no plan was only a row of this sheet, so it is deleted.

    Returns True when a saved plan was kept without any sheet.
    Call it inside transaction.atomic().
    """
    order = entry.order
    entry.delete()  # the order leaves this sheet
    newest = BatchOrder.objects.filter(order=order).order_by("-batch_id").first()
    if newest is not None:
        if order.batch_id == batch_id:
            # still in another sheet: point it at the newest one
            order.batch_id, order.position = newest.batch_id, newest.position
            order.save(update_fields=["batch", "position"])
        return False
    if getattr(order, "job", None) is not None:
        order.batch = None  # keeps its plan, but no sheet
        order.save(update_fields=["batch"])
        return True
    order.delete()  # a plain row of this sheet, nothing to keep
    return False


def same_date(clean):
    """A typed Order Place Date is stored as the Work Ticket Date too (they are one date)."""
    if "order_place_date" in clean and (clean["order_place_date"] or "work_ticket_date" not in clean):
        clean["work_ticket_date"] = clean["order_place_date"]
    elif "work_ticket_date" in clean:
        clean["order_place_date"] = clean["work_ticket_date"]


def edit_order(request, order, position):
    """
    Save the changed columns of ONE order and return its new table row.
    Shared by the one-sheet and the all-sheets edit endpoints.
    """
    data = request.data
    if not hasattr(data, "items"):
        return Response({"detail": "Send the changed values as an object."}, status=400)

    clean, errors = {}, {}
    for key, raw in data.items():
        column = EDITABLE.get(key)
        if key == TOTAL_QUANTITY.key and current() == "PFL":
            column = TOTAL_QUANTITY
        if column is None:
            continue  # not an editable column (id, status, ...): ignored
        value, problem = convert_cell(column, raw)
        if problem:
            errors[key] = f"{column.label} {problem}"
        else:
            clean[key] = value
    # NEW: Hold/Unhold is only "", Hold or Unhold (any capitals).
    if "hold_status" in clean:
        hold = HOLD_CHOICES.get(clean["hold_status"].strip().casefold())
        if hold is None:
            errors["hold_status"] = "Hold/Unhold must be empty, Hold or Unhold"
        else:
            clean["hold_status"] = hold
    if errors:
        return Response(
            {"detail": "Some values are not valid.", "errors": errors}, status=400
        )

    same_date(clean)

    job = getattr(order, "job", None)
    quantity_changed = bool(
        job and "quantity" in clean and job.quantity != clean["quantity"]
    )
    reference_changed = bool(
        job and "reference_name" in clean
        and normalize_name(job.reference_name) != normalize_name(clean["reference_name"])
    )

    plan_reset = False
    with transaction.atomic():
        if quantity_changed or reference_changed:
            remove_job(job, request.user, "order edited with a different quantity or reference")
            order.status = SalesOrder.PENDING
            plan_reset = True
        for field, value in clean.items():
            setattr(order, field, value)
        if clean or plan_reset:
            order.save(update_fields=list(clean) + ["status"])

    return Response({
        "row": make_row(order, position, reference_lookup()),
        "plan_reset": plan_reset,
    })


class BatchReportView(APIView):
    """Needs a login, like every other endpoint (see REST_FRAMEWORK in settings.py)."""

    def get(self, request, pk):
        backfill_entries()
        batch = get_object_or_404(UploadBatch, pk=pk)
        refs = reference_lookup()  # the Main sheet, to flag references it does not have yet

        rows = [
            make_row(entry.order, entry.position, refs)
            for entry in batch.entries.select_related("order").order_by("position")
        ]

        columns = table_columns(rows)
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


class SheetRowView(APIView):
    """Edit or remove ONE order of an uploaded sheet. Needs a login."""

    def get_entry(self, pk, order_id):
        backfill_entries()
        return get_object_or_404(
            BatchOrder.objects.select_related("order"), batch_id=pk, order_id=order_id
        )

    # ------------------------------------------------------------ edit
    def patch(self, request, pk, order_id):
        """
        PATCH /api/batches/<id>/rows/<order_id>/   {"customer": "...", "quantity": "2500"}

        Send only the columns that changed. Every value is checked with the same
        rules as an Excel upload (convert_cell in excel.py). If the order has a
        saved plan and the quantity or reference changes, the plan is no longer
        valid: it is deleted (and logged) and the order becomes pending, exactly
        like a re-upload with different values.
        """
        entry = self.get_entry(pk, order_id)
        order = entry.order

        return edit_order(request, order, entry.position)

    # ---------------------------------------------------------- delete
    def delete(self, request, pk, order_id):
        """DELETE /api/batches/<id>/rows/<order_id>/  (see remove_from_sheet)"""
        entry = self.get_entry(pk, order_id)
        with transaction.atomic():
            kept_plan = remove_from_sheet(entry, pk)
        return Response({"kept_plan": kept_plan})


class SheetRowsDeleteView(APIView):
    """
    NEW: remove SEVERAL orders from one sheet at once (the "Delete selected" button).

        POST /api/batches/<id>/rows/delete/   {"ids": [12, 13, 14]}
        -> {"deleted": 3, "kept_plans": 1}

    Same rules as deleting one order (see remove_from_sheet). All or nothing.
    An id that is not in this sheet (for example already deleted) is skipped.
    """

    def post(self, request, pk):
        ids = request.data.get("ids") if hasattr(request.data, "get") else None
        if (not isinstance(ids, list) or not ids or len(ids) > MAX_BULK_DELETE
                or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
            return Response({"detail": "Send a list of order ids to delete."}, status=400)

        backfill_entries()
        get_object_or_404(UploadBatch, pk=pk)

        deleted = kept = 0
        with transaction.atomic():
            for i in range(0, len(ids), CHUNK):
                chunk = ids[i:i + CHUNK]
                entries = list(
                    BatchOrder.objects.filter(batch_id=pk, order_id__in=chunk)
                    .select_related("order")
                )
                for entry in entries:
                    if remove_from_sheet(entry, pk):
                        kept += 1
                    deleted += 1

        return Response({"deleted": deleted, "kept_plans": kept})


# ---------------------------------------------------------------------------
# NEW: ALL the uploaded sheets as ONE table (the Home tab).
# Every sheet that is uploaded adds its orders at the bottom. A sheet that is
# removed from the Planning batch list (archived) keeps its rows here.
# ---------------------------------------------------------------------------
def remove_everywhere(order):
    """
    Take ONE order out of EVERY sheet that contains it (see remove_from_sheet).
    Returns True when a saved plan was kept without any sheet.
    Call it inside transaction.atomic().
    """
    kept = False
    for entry in list(BatchOrder.objects.filter(order=order).select_related("order")):
        if remove_from_sheet(entry, entry.batch_id):
            kept = True
    return kept


class AllSheetsReportView(APIView):
    """
    GET /api/batches/all/report/

    Same answer as the report of one sheet, but with the orders of every sheet:
    the oldest sheet first, each sheet in its own row order, so the orders of a
    new upload are added at the bottom. An order that is in several sheets
    appears once, where it first appeared.
    """

    def get(self, request):
        backfill_entries()
        refs = reference_lookup()

        rows, seen = [], set()
        # In the order the rows were added: a new upload, or a work ticket typed
        # in by hand, always lands at the bottom.
        entries = BatchOrder.objects.select_related("order").order_by("id")
        for entry in entries:
            if entry.order_id in seen:
                continue
            seen.add(entry.order_id)
            rows.append(make_row(entry.order, len(rows) + 1, refs))

        columns = table_columns(rows)
        columns.append({"key": "status", "label": "Plan status", "kind": "status"})

        return Response({
            "batch": {"id": "all", "filename": "All uploaded sheets", "uploaded_at": None},
            "total": len(rows),
            "columns": columns,
            # every column of the Planning Report, for the "Add new work ticket" form
            "all_columns": [
                {"key": c.key, "label": c.label, "kind": c.kind} for c in SHEET_COLUMNS
                if c.key != "order_place_date"  # the Work Ticket Date is asked for
            ],
            "rows": rows,
        })


# The work tickets typed in by hand are kept in one hidden sheet of their own.
MANUAL_SHEET_NAME = "Manually added work tickets"


class AddWorkTicketView(APIView):
    """
    POST /api/batches/all/rows/   {"so_number": "...", "reference_name": "...", ...}

    Add ONE new work ticket (a row) by hand. It gets the same checks as a cell of
    an uploaded sheet (convert_cell in excel.py). Work ticket number, FG
    Description and Quantity are compulsory, like in an uploaded sheet. The new
    row goes to the bottom of the Home table and appears in the Sales orders of
    the Job Plans tab (pending, ready to be planned).

    -> 201 {"row": {...}}      or 400 {"detail": "...", "errors": {key: message}}
    """

    def post(self, request):
        data = request.data
        if not hasattr(data, "items"):
            return Response({"detail": "Send the new work ticket as an object."}, status=400)

        clean, errors = {}, {}
        for column in SHEET_COLUMNS:
            # Only what was sent. The compulsory columns are always checked.
            if column.key not in data and column.key not in COMPULSORY_CELLS:
                continue
            value, problem = convert_cell(column, data.get(column.key, ""))
            if problem:
                errors[column.key] = f"{column.label} {problem}"
            else:
                clean[column.key] = value

        # Hold/Unhold is only "", Hold or Unhold (any capitals).
        if "hold_status" in clean:
            hold = HOLD_CHOICES.get(clean["hold_status"].strip().casefold())
            if hold is None:
                errors["hold_status"] = "Hold/Unhold must be empty, Hold or Unhold"
            else:
                clean["hold_status"] = hold

        same_date(clean)

        so_number = clean.get(IDENTIFIER)
        if so_number and SalesOrder.objects.filter(so_number__iexact=so_number).exists():
            errors[IDENTIFIER] = "This work ticket number already exists."

        if errors:
            return Response(
                {"detail": "Some values are not valid.", "errors": errors}, status=400
            )

        clean.setdefault("department", current())
        clean.pop(IDENTIFIER)

        with transaction.atomic():
            backfill_entries()
            batch = UploadBatch.objects.filter(filename=MANUAL_SHEET_NAME, archived=True).first()
            if batch is None:
                batch = UploadBatch.objects.create(
                    filename=MANUAL_SHEET_NAME, archived=True,
                    uploaded_by=request.user if request.user.is_authenticated else None,
                )
            last = (
                BatchOrder.objects.filter(batch=batch).order_by("-position")
                .values_list("position", flat=True).first()
            ) or 0
            order = SalesOrder.objects.create(
                so_number=so_number, batch=batch, position=last + 1,
                status=SalesOrder.PENDING, **clean,
            )
            BatchOrder.objects.create(batch=batch, order=order, position=last + 1)

        return Response({"row": make_row(order, 0, reference_lookup())}, status=201)


class AllSheetRowView(APIView):
    """
    PATCH  /api/batches/all/rows/<order_id>/   edit one order (any sheet)
    DELETE /api/batches/all/rows/<order_id>/   remove it from every sheet
    """

    def get_entry(self, order_id):
        backfill_entries()
        entry = (
            BatchOrder.objects.filter(order_id=order_id)
            .select_related("order").order_by("batch_id").first()
        )
        if entry is None:
            raise Http404
        return entry

    def patch(self, request, order_id):
        entry = self.get_entry(order_id)
        return edit_order(request, entry.order, entry.position)

    def delete(self, request, order_id):
        entry = self.get_entry(order_id)
        with transaction.atomic():
            kept_plan = remove_everywhere(entry.order)
        return Response({"kept_plan": kept_plan})


class AllSheetRowsDeleteView(APIView):
    """
    POST /api/batches/all/rows/delete/   {"ids": [12, 13, 14]}
    -> {"deleted": 3, "kept_plans": 1}     ("Delete selected" in the Home table)
    """

    def post(self, request):
        ids = request.data.get("ids") if hasattr(request.data, "get") else None
        if (not isinstance(ids, list) or not ids or len(ids) > MAX_BULK_DELETE
                or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
            return Response({"detail": "Send a list of order ids to delete."}, status=400)

        backfill_entries()
        deleted = kept = 0
        with transaction.atomic():
            for order in SalesOrder.objects.filter(id__in=ids):
                if remove_everywhere(order):
                    kept += 1
                deleted += 1
        return Response({"deleted": deleted, "kept_plans": kept})