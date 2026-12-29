import re
from datetime import date

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, OuterRef, ProtectedError, Q, Subquery
from django.http import HttpResponse
from django.utils.dateparse import parse_datetime
from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from .monthly import MONTHS, to_monthly_layout

from .excel import (
    SHEET_COLUMNS, ExcelReadError, SheetValidationError, build_jobs_workbook,
    normalize_name, parse_sales_orders,
)
from .models import (
    MACHINES, BatchOrder, Job, JobLog, Reference, ReferenceHistory, SalesOrder,
    UploadBatch,
)
from .serializers import (
    BatchSerializer, ChangePasswordSerializer, JobSerializer, MeSerializer,
    PlanSerializer, ReferenceHistorySerializer, ReferenceSerializer,
    SalesOrderSerializer, check_overflow,
)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # reject files over 10 MB
TRACKED = ["ups", "colours", "sides", "length", "width", "default_machine"]
TRACKED_JOB_FIELDS = ["machine", "ups", "colours", "sides", "total_clicks",
                      "pfl_overrides"]

# NEW: every sheet column that is stored on an order (all of them except the
# work ticket number, which is the order's identity). Which of these an upload
# actually updates depends on which columns that sheet has (see save_batch).
SHEET_FIELDS = [c.key for c in SHEET_COLUMNS if c.key != "so_number"]


# ------------------------------------------------------------------ helpers
def reference_lookup():
    """Every Main Sheet reference, keyed by normalised name (one query)."""
    return {normalize_name(r.name): r for r in Reference.objects.all()}


def backfill_entries():
    """
    Orders saved before sheets could share orders have no BatchOrder row yet.
    Create it from the sheet the order was saved in. Safe to call any time.
    """
    missing = (SalesOrder.objects.filter(entries__isnull=True, batch__isnull=False)
               .only("id", "batch_id", "position"))
    rows = [BatchOrder(batch_id=o.batch_id, order_id=o.id, position=o.position) for o in missing]
    if rows:
        BatchOrder.objects.bulk_create(rows, batch_size=500, ignore_conflicts=True)


def job_snapshot(job):
    """A job's full details, for the audit log."""
    return {
        "so_number": job.sales_order.so_number,
        "machine": job.machine,
        "quantity": job.quantity,
        "ups": job.ups,
        "colours": job.colours,
        "sides": job.sides,
        "impressions": job.impressions,
        "total_impressions": job.total_impressions,
        "total_clicks": job.total_clicks,
        "pfl_overrides": job.pfl_overrides,
        "saved_by": job.created_by.username if job.created_by else None,
        "saved_at": job.created_at.isoformat(),
    }


def edit_snapshot(job):
    """Every value a planner can change on a job plan, as text (for the edit log)."""
    o = job.sales_order
    values = {
        "so_number": o.so_number, "order_type": o.order_type, "customer": o.customer,
        "order_place_date": o.work_ticket_date, "noc": o.noc, "value": o.value,
        "current_stage": o.current_stage, "docket_stage": o.docket_stage,
        "hold_status": o.hold_status, "fg": o.fg,
        "reference_name": job.reference_name, "quantity": job.quantity,
        "machine": job.machine, "ups": job.ups, "colours": job.colours,
        "sides": job.sides, "total_clicks": job.total_clicks,
        "pfl_overrides": job.pfl_overrides,
    }
    return {k: str(x) for k, x in values.items()}


def log_job(job, action_name, details, user):
    JobLog.objects.create(
        job_id=job.id, reference_name=job.reference_name,
        action=action_name, details=details, user=user,
    )


def remove_job(job, user, reason):
    """Delete a job and write the log line first (the id is gone afterwards)."""
    log_job(job, "deleted", {**job_snapshot(job), "reason": reason}, user)
    job.delete()


# --------------------------------------------------------------- Main Sheet
class ReferenceViewSet(viewsets.ModelViewSet):
    queryset = Reference.objects.all()
    serializer_class = ReferenceSerializer

    def get_queryset(self):
        return Reference.objects.all()  # evaluated per request: this department only
    filter_backends = [filters.SearchFilter]
    search_fields = ["name"]
    http_method_names = ["get", "post", "put", "patch", "delete", "head", "options"]

    def perform_create(self, serializer):
        ref = serializer.save(updated_by=self.request.user)
        ReferenceHistory.objects.create(
            reference=ref, changes={"created": True}, changed_by=self.request.user
        )

    def perform_update(self, serializer):
        old = {f: getattr(serializer.instance, f) for f in TRACKED}
        ref = serializer.save(updated_by=self.request.user)
        changes = {f: [old[f], getattr(ref, f)] for f in TRACKED if old[f] != getattr(ref, f)}
        if changes:
            ReferenceHistory.objects.create(
                reference=ref, changes=changes, changed_by=self.request.user
            )

        # The Machine of the References tab is the "usual machine" of the Job Plans
        # tab. When it changes, every saved job plan of this reference that was
        # still using the OLD usual machine follows the change. A plan whose
        # machine the planner chose differently is left as it is.
        old_machine, new_machine = old["default_machine"], ref.default_machine
        if old_machine and new_machine and old_machine != new_machine:
            for job in ref.jobs.filter(machine=old_machine):
                job.machine = new_machine
                job.save()  # also refreshes the job's "last updated" time
                log_job(
                    job, "edited",
                    {"machine": [old_machine, new_machine],
                     "reason": "the machine of its reference was changed"},
                    self.request.user,
                )

    def destroy(self, request, *args, **kwargs):
        ref = self.get_object()
        count = ref.jobs.count()
        if count:
            return Response(
                {"detail": f"'{ref.name}' is used by {count} saved job plan"
                           f"{'s' if count != 1 else ''} and cannot be deleted. "
                           "Delete those job plans first."},
                status=status.HTTP_409_CONFLICT,
            )
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response({"detail": "This reference is in use and cannot be deleted."},
                            status=status.HTTP_409_CONFLICT)

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        qs = self.get_object().history.all()[:50]
        return Response(ReferenceHistorySerializer(qs, many=True).data)

    @action(detail=False, methods=["get"])
    def machines(self, request):
        return Response(MACHINES)


# ------------------------------------------------------------------ Batches
def save_batch(filename, rows, user):
    """
    Store one uploaded sheet as a batch. All or nothing.

    A SO number that already exists is UPDATED with the new details and is
    added to this batch. It also STAYS in the earlier sheets that had it, so
    uploading a bigger sheet never empties the smaller ones.

    Only the columns THIS sheet has are written. A column the sheet does not
    have never wipes what an earlier upload saved. An order's saved plan is
    kept, unless its quantity or reference changed, in which case the plan is
    no longer valid: it is deleted (and logged) and the order becomes pending.
    """
    refs = reference_lookup()
    # NEW: the columns this sheet has (every row has the same keys).
    fields = [f for f in SHEET_FIELDS if rows and f in rows[0]]
    so_numbers = [r["so_number"] for r in rows]

    with transaction.atomic():
        backfill_entries()  # keep the earlier sheets complete before anything changes
        batch = UploadBatch.objects.create(filename=filename, uploaded_by=user)

        existing = {}
        for i in range(0, len(so_numbers), 500):  # small chunks, safe for SQLite
            chunk = so_numbers[i:i + 500]
            for order in SalesOrder.objects.filter(so_number__in=chunk).select_related("job"):
                existing[order.so_number] = order

        to_create, to_update, plans_reset = [], [], 0
        for position, row in enumerate(rows, start=1):
            values = {f: row[f] for f in fields}
            order = existing.get(row["so_number"])
            if order is None:
                to_create.append(SalesOrder(
                    so_number=row["so_number"], batch=batch, position=position,
                    status=SalesOrder.PENDING, **values))
                continue

            # NEW: the plan only becomes invalid when the sheet CHANGES the quantity or
            # the reference. A sheet without those columns cannot change them.
            job = getattr(order, "job", None)
            quantity_changed = "quantity" in row and (job and job.quantity != row["quantity"])
            reference_changed = "reference_name" in row and (
                job and normalize_name(job.reference_name) != normalize_name(row["reference_name"]))
            if job and (quantity_changed or reference_changed):
                remove_job(job, user, "SO re-uploaded with a different quantity or reference")
                order.status = SalesOrder.PENDING
                plans_reset += 1
            for field, value in values.items():
                setattr(order, field, value)
            order.batch, order.position = batch, position
            to_update.append(order)

        SalesOrder.objects.bulk_create(to_create)
        SalesOrder.objects.bulk_update(to_update, fields + ["batch", "position", "status"])

        # Record which orders are in THIS sheet. Orders that are also in older
        # sheets stay in those sheets too: nothing is taken away from them.
        ids = {}
        for i in range(0, len(so_numbers), 500):
            chunk = so_numbers[i:i + 500]
            ids.update(SalesOrder.objects.filter(so_number__in=chunk).values_list("so_number", "id"))
        BatchOrder.objects.bulk_create(
            [BatchOrder(batch=batch, order_id=ids[r["so_number"]], position=position)
             for position, r in enumerate(rows, start=1)],
            batch_size=500,
        )

    # NEW: only count missing references when the sheet has a reference column.
    if rows and "reference_name" in rows[0]:
        missing = {normalize_name(r["reference_name"]) for r in rows} - set(refs)
    else:
        missing = set()
    return batch, {
        "created": len(to_create),
        "overwritten": len(to_update),
        "plans_reset": plans_reset,
        "missing_references": len(missing),
    }


class BatchViewSet(
    mixins.ListModelMixin,
    mixins.DestroyModelMixin,  # DELETE /api/batches/<id>/ : remove one uploaded sheet
    viewsets.GenericViewSet,
):
    serializer_class = BatchSerializer
    pagination_class = None  # a handful of batches: send them all

    def get_queryset(self):
        backfill_entries()
        return (
            UploadBatch.objects.select_related("uploaded_by")
            .annotate(
                # counted from the sheet's own list of orders (BatchOrder)
                total=Count("entries"),
                planned=Count("entries", filter=Q(entries__order__status=SalesOrder.PLANNED)),
                skipped=Count("entries", filter=Q(entries__order__status=SalesOrder.SKIPPED)),
                pending=Count("entries", filter=Q(entries__order__status=SalesOrder.PENDING)),
            )
            .filter(total__gt=0, archived=False)  # hidden sheets are not listed
        )

    def destroy(self, request, *args, **kwargs):
        """
        DELETE /api/batches/<id>/?mode=sheet   (the default)
            Only the sheet is removed from the Planning batch list. NOTHING is
            deleted: its orders, every edit made in the Home table and all saved
            job plans stay in the database (the sheet is marked as archived).

        DELETE /api/batches/<id>/?mode=all
            ONLY this sheet is deleted, with its rows in the Home table. The other
            uploaded sheets are not touched. A row that is also in another sheet
            (the same work ticket number was uploaded twice) stays in the table,
            because that other sheet still has it. An order with a saved job plan
            is kept for the plan (it shows on the Job plans tab under "Plans of
            deleted sheets").
            Returns {"deleted_rows": N, "shared_rows": S, "kept_plans": M}.
        """
        batch = self.get_object()
        mode = request.query_params.get("mode", "sheet")

        if mode == "all":
            from .report import remove_from_sheet  # here, to avoid a circular import

            backfill_entries()
            removed = shared = kept = 0
            with transaction.atomic():
                for entry in list(batch.entries.select_related("order")):
                    also_elsewhere = (
                        BatchOrder.objects.filter(order_id=entry.order_id)
                        .exclude(batch_id=batch.id).exists()
                    )
                    # takes the order out of THIS sheet only (see remove_from_sheet)
                    if remove_from_sheet(entry, batch.id):
                        kept += 1
                    if also_elsewhere:
                        shared += 1
                    else:
                        removed += 1
                batch.delete()
            return Response(
                {"deleted_rows": removed, "shared_rows": shared, "kept_plans": kept}
            )

        batch.archived = True
        batch.save(update_fields=["archived"])
        return Response({"archived": True})

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def upload(self, request):
        """POST /api/batches/upload/  (form field: "file")"""
        file = request.FILES.get("file")
        if file is None:
            return Response({"detail": "No file was uploaded."}, status=400)
        if not file.name.lower().endswith(".xlsx"):
            return Response({"detail": "Only .xlsx files are supported."}, status=400)
        if file.size > MAX_UPLOAD_BYTES:
            return Response({"detail": "File is too large (maximum 10 MB)."}, status=400)

        try:
            parsed = parse_sales_orders(file)  # NEW: a ParsedSheet, not a plain list
        except SheetValidationError as e:  # must come before ExcelReadError
            return Response({"detail": str(e), "errors": e.errors, "error_count": e.total}, status=400)
        except ExcelReadError as e:
            return Response({"detail": str(e)}, status=400)

        batch, counts = save_batch(file.name, parsed.rows, request.user)
        batch = self.get_queryset().get(pk=batch.pk)
        return Response(
            {
                "batch": BatchSerializer(batch).data,
                **counts,
                # NEW: tell the user what the sheet had and did not have
                "columns_found": parsed.found_count,     # of the Planning Report's columns
                "columns_total": parsed.core_count,
                "missing_columns": parsed.missing,       # columns this sheet does not have
                "ignored_columns": parsed.ignored,       # extra columns, not used
                "cannot_plan": parsed.cannot_plan,       # missing columns that block planning
                "skipped_other_departments": parsed.skipped_count,
                "skipped_departments": parsed.skipped_departments,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"])
    def orders(self, request, pk=None):
        """
        GET /api/batches/<id>/orders/ -> EVERY order of the batch (not paged).
        GET /api/batches/all/orders/  -> the orders of ALL uploaded sheets, in the
        same order as the Home table (oldest sheet first). Removing a sheet from
        the Planning batch list does not remove its orders from this list.
        """
        if pk == "all":
            orders, seen = [], set()
            # In the order the rows were added (the same order as the Home table).
            entries = BatchOrder.objects.select_related("order__job").order_by("id")
            for entry in entries:
                if entry.order_id in seen:
                    continue  # an order that is in several sheets is listed once
                seen.add(entry.order_id)
                entry.order.position = len(orders) + 1  # the row number in the Home table
                orders.append(entry.order)
            data = SalesOrderSerializer(
                orders, many=True, context={"refs": reference_lookup()}
            ).data
            return Response(data)

        batch = self.get_object()
        orders = []
        for entry in batch.entries.select_related("order__job").order_by("position"):
            entry.order.position = entry.position  # the row number in THIS sheet
            orders.append(entry.order)
        data = SalesOrderSerializer(orders, many=True, context={"refs": reference_lookup()}).data
        return Response(data)


# ------------------------------------------------------------------- Orders
class SalesOrderViewSet(mixins.RetrieveModelMixin, viewsets.GenericViewSet):

    def get_queryset(self):
        return SalesOrder.objects.select_related("job")
    serializer_class = SalesOrderSerializer

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "refs": reference_lookup()}

    def respond(self, order):
        order = self.get_queryset().get(pk=order.pk)  # fresh, with its job
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=["post"])
    def plan(self, request, pk=None):
        """POST /api/orders/<id>/plan/  {machine, ups, colours, sides}  = the Next button."""
        order = self.get_object()
        form = PlanSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        machine, ups = form.validated_data["machine"], form.validated_data["ups"]

        # NEW: a sheet may not have had these columns. Say so clearly.
        if not order.reference_name.strip():
            return Response(
                {"detail": "This order has no reference (FG Description), so it cannot be planned. "
                           "Upload a sheet that has the FG Description column.",
                 "code": "no_reference"},
                status=status.HTTP_409_CONFLICT,
            )
        if order.quantity < 1:
            return Response(
                {"detail": "This order has no quantity, so it cannot be planned. "
                           "Upload a sheet that has the Quantity column.",
                 "code": "no_quantity"},
                status=status.HTTP_409_CONFLICT,
            )

        ref = reference_lookup().get(normalize_name(order.reference_name))
        if ref is None:
            return Response(
                {"detail": f"'{order.reference_name}' is not in the Main sheet. Add it first.",
                 "code": "missing_reference"},
                status=status.HTTP_409_CONFLICT,
            )
        # The planner may have edited the colours and sides in the Job breakdown
        # panel: use their values, and the Main sheet values only when none were sent.
        colours = form.validated_data.get("colours", ref.colours)
        sides = form.validated_data.get("sides", ref.sides)
        check_overflow(order.quantity, ups, sides, colours)
        # Only changed when the page sends them (PFL).
        extra = {k: v for k, v in form.validated_data.items() if k == "pfl_overrides"}

        with transaction.atomic():
            job = Job.objects.filter(sales_order=order).select_related("sales_order").first()
            if job is None:
                Job.objects.create(sales_order=order, reference=ref, machine=machine,
                                   ups=ups, colours=colours, sides=sides,
                                   created_by=request.user, **extra)
            else:  # re-planning (the planner used Previous or clicked the SO)
                old = {f: str(getattr(job, f)) for f in TRACKED_JOB_FIELDS}
                job.reference, job.machine, job.ups = ref, machine, ups
                job.colours, job.sides = colours, sides
                job.pfl_overrides = extra.get("pfl_overrides", job.pfl_overrides)
                job.reference_name = ref.name  # pick up any Main sheet name change
                job.quantity = order.quantity
                job.save()  # recalculates impressions, total impressions, total clicks
                changes = {f: [old[f], str(getattr(job, f))]
                           for f in TRACKED_JOB_FIELDS if old[f] != str(getattr(job, f))}
                if changes:
                    log_job(job, "edited", changes, request.user)
            order.status = SalesOrder.PLANNED
            order.save(update_fields=["status"])
        return self.respond(order)

    def change_status(self, request, new_status, reason):
        order = self.get_object()
        with transaction.atomic():
            job = Job.objects.filter(sales_order=order).select_related("sales_order").first()
            if job:
                remove_job(job, request.user, reason)
            order.status = new_status
            order.save(update_fields=["status"])
        return self.respond(order)

    @action(detail=True, methods=["post"])
    def skip(self, request, pk=None):
        """The order can't be planned now. Any saved plan for it is removed."""
        return self.change_status(request, SalesOrder.SKIPPED, "order skipped")

    @action(detail=True, methods=["post"])
    def reset(self, request, pk=None):
        """Back to pending (for example to un-skip an order)."""
        return self.change_status(request, SalesOrder.PENDING, "order reset to pending")


# ---------------------------------------------------------------- Job plans
class JobPagination(PageNumberPagination):
    page_size = 50


def safe_filename_part(text):
    stem = re.sub(r"\.xlsx$", "", text, flags=re.I)
    return re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("_")[:60] or "plans"


class JobViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,   # PATCH: change machine and UPs
    mixins.DestroyModelMixin,  # DELETE: the order goes back to pending
    viewsets.GenericViewSet,
):
    serializer_class = JobSerializer
    pagination_class = JobPagination
    filter_backends = [filters.SearchFilter]
    search_fields = ["sales_order__so_number", "reference_name",
                     "sales_order__customer", "machine"]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]  # POST only for jobs/restore/; plans are created by orders/<id>/plan/

    def get_queryset(self):
        backfill_entries()
        qs = Job.objects.select_related("sales_order__batch", "created_by", "reference")
        batch = self.request.query_params.get("batch")  # ?batch=<id>, "none", or all batches
        if batch == "none":  # plans whose Excel sheet was deleted
            return qs.filter(sales_order__entries__isnull=True).order_by("-updated_at")
        if batch and batch.isdigit():
            batch_id = int(batch)
            # every job of an order that is in this sheet, in the sheet's own order
            row_in_sheet = BatchOrder.objects.filter(
                batch_id=batch_id, order_id=OuterRef("sales_order_id")
            ).values("position")[:1]
            return (qs.filter(sales_order__entries__batch_id=batch_id)
                      .annotate(sheet_position=Subquery(row_in_sheet))
                      .order_by("sheet_position"))
        return qs.order_by("-sales_order__batch__uploaded_at",
                           "sales_order__batch_id", "sales_order__position")

    def perform_update(self, serializer):
        old = edit_snapshot(serializer.instance)  # taken BEFORE the save
        with transaction.atomic():
            job = serializer.save()  # Job.save() recalculates everything
            new = edit_snapshot(job)
            changes = {f: [old[f], new[f]] for f in new if old[f] != new[f]}
            if changes:
                log_job(job, "edited", changes, self.request.user)

    def perform_destroy(self, instance):
        with transaction.atomic():
            order = instance.sales_order
            remove_job(instance, self.request.user, "deleted from Job plans")
            order.status = SalesOrder.PENDING  # so it can be planned again
            order.save(update_fields=["status"])

    @action(detail=False, methods=["post"])
    def restore(self, request):
        """
        POST /api/jobs/restore/  {"ids": [12, 13]}  = the Undo button.
        Brings deleted job plans back from the audit log. A plan is skipped
        (with a reason) when it can no longer be restored safely.
        """
        ids = request.data.get("ids")
        if (not isinstance(ids, list) or not ids or len(ids) > 500
                or not all(isinstance(i, int) and not isinstance(i, bool) for i in ids)):
            return Response({"detail": "Send a list of job ids to restore."}, status=400)

        User = get_user_model()
        refs = reference_lookup()
        restored, skipped = [], []

        with transaction.atomic():
            for old_id in ids:
                log = (JobLog.objects.filter(job_id=old_id, action="deleted")
                       .order_by("-at").first())
                if log is None:
                    skipped.append({"id": old_id, "reason": "No deleted plan was found."})
                    continue
                d = log.details
                order = SalesOrder.objects.filter(so_number=d.get("so_number")).first()
                ref = refs.get(normalize_name(log.reference_name))

                if order is None:
                    reason = "The order no longer exists."
                elif Job.objects.filter(sales_order=order).exists():
                    reason = "The order already has a job plan."
                elif ref is None:
                    reason = f"'{log.reference_name}' is no longer in the Main sheet."
                elif (order.quantity != d.get("quantity")
                      or normalize_name(order.reference_name) != normalize_name(log.reference_name)):
                    reason = "The order was changed by a newer upload."
                else:
                    reason = None

                if reason:
                    skipped.append({"id": old_id, "reason": reason})
                    continue

                owner = None
                if d.get("saved_by"):
                    owner = User.objects.filter(username=d["saved_by"]).first()
                job = Job.objects.create(
                    sales_order=order, reference=ref, machine=d["machine"], ups=d["ups"],
                    colours=d["colours"], sides=d["sides"],
                    pfl_overrides=d.get("pfl_overrides", {}),
                    created_by=owner or request.user,
                )
                saved_at = parse_datetime(d["saved_at"]) if d.get("saved_at") else None
                if saved_at:  # keep the original "planned on" time
                    Job.objects.filter(pk=job.pk).update(created_at=saved_at)
                order.status = SalesOrder.PLANNED
                order.save(update_fields=["status"])
                log_job(job, "restored", {"so_number": order.so_number,
                                          "restored_from_job_id": old_id}, request.user)
                restored.append(job.id)

        return Response({"restored": restored, "skipped": skipped})

    @action(detail=False, methods=["get"])
    def export(self, request):
        """
        GET /api/jobs/export/?batch=<id>     -> Excel file (all batches if no id)
        GET /api/jobs/export/?month=2026-08  -> only the jobs of that month
        GET /api/jobs/export/?month=none     -> only jobs with no order place date
        """
        jobs = self.get_queryset()  # not paged, not searched

        # Optional month filter. A job's "order place date" is the work
        # ticket date of its order (see JobSerializer).
        month = request.query_params.get("month")
        month_label = None
        if month == "none":
            jobs = jobs.filter(sales_order__work_ticket_date__isnull=True)
            month_label = "no-date"
        elif month:
            match = re.fullmatch(r"(\d{4})-(0[1-9]|1[0-2])", month)
            if match is None:
                return Response(
                    {"detail": "Use month=YYYY-MM or month=none."}, status=400
                )
            year, number = int(match[1]), int(match[2])
            jobs = jobs.filter(
                sales_order__work_ticket_date__year=year,
                sales_order__work_ticket_date__month=number,
            )
            month_label = f"{MONTHS[number - 1].title()}-{year}"  # e.g. August-2026

        content = build_jobs_workbook(jobs)
        content = to_monthly_layout(content)  # re-lay into month blocks

        batch = request.query_params.get("batch")
        label = "deleted-sheets" if batch == "none" else "all"
        if batch and batch.isdigit():
            found = UploadBatch.objects.filter(pk=int(batch)).first()
            label = safe_filename_part(found.filename) if found else f"batch-{batch}"
        if month_label:
            label = month_label  # the file name shows the month

        response = HttpResponse(
            content,
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = (
            f'attachment; filename="job-plans-{label}-{date.today():%Y-%m-%d}.xlsx"'
        )
        return response


# ------------------------------------------------------------------ Account
class MeView(APIView):
    permission_classes = [IsAuthenticated]

    """GET /api/me/ and PATCH /api/me/ : the three-line menu's profile."""

    def get(self, request):
        return Response(MeSerializer(request.user).data)

    def patch(self, request):
        serializer = MeSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    """POST /api/me/change-password/  {current_password, new_password}"""

    def post(self, request):
        serializer = ChangePasswordSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        request.user.set_password(serializer.validated_data["new_password"])
        request.user.save()
        return Response({"detail": "Password changed."})