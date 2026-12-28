from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models

from .departments import current, scoped_manager

MACHINES = [
    "7 - K", "RANPATH", "SM - A", "SM - B", "SM - C",
    "FROM BULK", "SCREEN", "PRINT CARE", "GUILLOTINE",
]
MACHINE_CHOICES = [(m, m) for m in MACHINES]

# Largest value a 32-bit integer column can hold (used by serializers for validation)
MAX_DB_INT = 2147483647


def compute(quantity, ups, sides, colours):
    """
    Same as your Excel sheet (IMPRESSION =E/P, TOTAL IMPRESSION =N*R, TOTAL CLICKS =O*Q):
        impressions       = quantity / ups, rounded to the nearest whole number
        total impressions = impressions * sides
        total clicks      = total impressions * colours

    Returns (impressions, total_impressions, total_clicks) as whole numbers.
    """
    impressions = (2 * quantity + ups) // (2 * ups)
    total_impressions = impressions * sides
    total_clicks = total_impressions * colours
    return impressions, total_impressions, total_clicks


# ---------------------------------------------------------------------------
# Main Sheet data (unchanged)
# ---------------------------------------------------------------------------
class Reference(models.Model):
    workspace = models.CharField(max_length=20, default=current, editable=False)
    name = models.CharField(max_length=255)
    ups = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    colours = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    sides = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    length = models.FloatField(null=True, blank=True, validators=[MinValueValidator(0)])  # PFL only
    width = models.FloatField(null=True, blank=True, validators=[MinValueValidator(0)])  # PFL only
    default_machine = models.CharField(max_length=50, blank=True, choices=MACHINE_CHOICES)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name="+",
    )

    objects = scoped_manager("workspace")

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["workspace", "name"], name="unique_reference_per_department"),
        ]

    def __str__(self):
        return self.name


class ReferenceHistory(models.Model):
    reference = models.ForeignKey(Reference, on_delete=models.CASCADE, related_name="history")
    changes = models.JSONField()  # e.g. {"ups": [30, 32]}
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    changed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-changed_at"]


# ---------------------------------------------------------------------------
# One upload = one batch (unchanged)
# ---------------------------------------------------------------------------
class UploadBatch(models.Model):
    workspace = models.CharField(max_length=20, default=current, editable=False)
    objects = scoped_manager("workspace")

    filename = models.CharField(max_length=255)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    uploaded_at = models.DateTimeField(auto_now_add=True)
    # "Deleting" a sheet on the Home tab only hides it: it leaves the Planning
    # batch list, but the sheet, its orders and every edit stay in the database.
    archived = models.BooleanField(default=False)

    class Meta:
        ordering = ["-uploaded_at"]

    def __str__(self):
        return f"{self.filename} ({self.uploaded_at:%Y-%m-%d %H:%M})"


class SalesOrder(models.Model):
    """
    One row of an uploaded sheet. Identified by the work ticket / SO number
    (e.g. 26021008_0).

    Only the SO number is compulsory. Every other column of the sheet is
    optional: a column the sheet does not have simply stays empty here.
    """
    PENDING, PLANNED, SKIPPED = "pending", "planned", "skipped"
    STATUSES = [(PENDING, "Pending"), (PLANNED, "Planned"), (SKIPPED, "Skipped")]

    # Re-uploading the same SO updates this row (see save_batch in views.py).
    so_number = models.CharField(max_length=50)
    # Which department's planner this row belongs to. (The "department" field
    # further down is only the text of the sheet's Department column.)
    workspace = models.CharField(max_length=20, default=current, editable=False)
    objects = scoped_manager("workspace")
    # The NEWEST sheet that contains this order, and its row number there.
    # Which sheets contain the order is kept in BatchOrder (below).
    # SET_NULL: deleting a sheet must never delete an order that has a saved plan.
    batch = models.ForeignKey(
        UploadBatch, null=True, blank=True, on_delete=models.SET_NULL, related_name="orders",
    )
    position = models.PositiveIntegerField()  # 1, 2, 3 ... order in the sheet

    # ---- columns used for planning ----
    # "FG Description". Plain text, because it may not be in the Main sheet yet.
    reference_name = models.CharField(max_length=255, blank=True, default="")
    order_type = models.CharField(max_length=100, blank=True, default="")
    customer = models.CharField(max_length=255, blank=True, default="")
    noc = models.PositiveIntegerField(default=0)       # "No of Changes"
    # NEW: default=0, so an order from a sheet without a Quantity column can be
    # stored. It cannot be planned until it has a quantity (see views.py).
    quantity = models.PositiveIntegerField(default=0)
    current_stage = models.CharField(max_length=100, blank=True, default="")

    # ---- NEW: the other columns of the Planning Report (all optional) ----
    work_ticket_date = models.DateField(null=True, blank=True)
    cs_person = models.CharField(max_length=150, blank=True, default="")
    customer_po_no = models.CharField(max_length=100, blank=True, default="")
    delivery_location = models.CharField(max_length=255, blank=True, default="")
    fg_code = models.CharField(max_length=50, blank=True, default="")
    planned_delivery_date = models.DateField(null=True, blank=True)
    buyer_po = models.CharField(max_length=100, blank=True, default="")
    customer_material_no = models.CharField(max_length=100, blank=True, default="")
    department = models.CharField(max_length=100, blank=True, default="")
    unit_price = models.DecimalField(max_digits=14, decimal_places=6, null=True, blank=True)
    discount = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)  # percent
    line_total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # e.g. "04-08-2026#19:28:54#palika.h" (date, time and user, as the report writes it)
    released_to_planning = models.CharField(max_length=150, blank=True, default="")
    received_by_planning = models.CharField(max_length=150, blank=True, default="")

    # ---- columns of the OLDER sheet format (still accepted, optional) ----
    order_place_date = models.DateField(null=True, blank=True)
    value = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    docket_stage = models.CharField(max_length=100, blank=True, default="")
    hold_status = models.CharField(max_length=100, blank=True, default="")  # "Hold" / "Unhold"
    total_quantity = models.PositiveIntegerField(null=True, blank=True)  # PFL only, typed on Home
    fg = models.PositiveIntegerField(null=True, blank=True)  # finished goods quantity; null = unknown

    status = models.CharField(max_length=10, choices=STATUSES, default=PENDING, db_index=True)

    class Meta:
        ordering = ["batch", "position"]
        constraints = [
            models.UniqueConstraint(fields=["workspace", "so_number"], name="unique_so_per_department"),
        ]

    @property
    def reference(self):
        """The Main Sheet row for this order, or None -> UI shows 'Add reference'."""
        return Reference.objects.filter(name=self.reference_name, workspace=self.workspace).first()

    def __str__(self):
        return self.so_number


# ---------------------------------------------------------------------------
# Which orders are in which sheet (unchanged). One order can be in SEVERAL
# sheets, so uploading a bigger sheet never empties the earlier ones.
# ---------------------------------------------------------------------------
class BatchOrder(models.Model):
    objects = scoped_manager("batch__workspace")

    batch = models.ForeignKey(UploadBatch, on_delete=models.CASCADE, related_name="entries")
    order = models.ForeignKey(SalesOrder, on_delete=models.CASCADE, related_name="entries")
    position = models.PositiveIntegerField()  # row number of the order in THIS sheet

    class Meta:
        ordering = ["batch", "position"]
        constraints = [
            models.UniqueConstraint(fields=["batch", "order"], name="unique_order_per_batch"),
        ]


# ---------------------------------------------------------------------------
# Job plan: one per sales order (the Job Plans table row) (unchanged)
# ---------------------------------------------------------------------------
class Job(models.Model):
    objects = scoped_manager("sales_order__workspace")

    sales_order = models.OneToOneField(SalesOrder, on_delete=models.CASCADE, related_name="job")
    # PROTECT: a reference that has jobs can never be deleted by accident.
    reference = models.ForeignKey(Reference, on_delete=models.PROTECT, related_name="jobs")

    # What the planner chooses / edits on the details panel
    machine = models.CharField(max_length=50, choices=MACHINE_CHOICES)
    ups = models.PositiveIntegerField(validators=[MinValueValidator(1)])  # editable per job

    # Snapshot, so later edits to the Main Sheet never change saved plans
    reference_name = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField()
    colours = models.PositiveSmallIntegerField()
    sides = models.PositiveSmallIntegerField()

    # PFL: times the planner typed in place of the formulas, e.g. {"make_ready": 15}
    pfl_overrides = models.JSONField(default=dict, blank=True)

    # Calculated (whole numbers)
    impressions = models.PositiveIntegerField(editable=False)
    total_impressions = models.PositiveIntegerField(editable=False)
    total_clicks = models.PositiveIntegerField(editable=False)

    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sales_order__batch", "sales_order__position"]

    def calculate(self):
        """Fill in the calculated fields using the shared compute() function."""
        self.impressions, self.total_impressions, self.total_clicks = compute(
            self.quantity, self.ups, self.sides, self.colours
        )

    def save(self, *args, **kwargs):
        if self._state.adding:
            self.reference_name = self.reference.name
            self.quantity = self.sales_order.quantity
        if not self.ups:
            self.ups = self.reference.ups
        if not self.colours:
            self.colours = self.reference.colours
        if not self.sides:
            self.sides = self.reference.sides
        self.calculate()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.sales_order.so_number} / {self.reference_name}"


# ---------------------------------------------------------------------------
# Audit trail (unchanged)
# ---------------------------------------------------------------------------
class JobLog(models.Model):
    ACTIONS = [("edited", "Edited"), ("deleted", "Deleted"), ("restored", "Restored")]

    workspace = models.CharField(max_length=20, default=current, editable=False)
    objects = scoped_manager("workspace")

    job_id = models.PositiveIntegerField()  # plain number so the log survives deletion
    reference_name = models.CharField(max_length=255)
    action = models.CharField(max_length=10, choices=ACTIONS)
    details = models.JSONField()
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-at"]

    def __str__(self):
        return f"{self.action} job {self.job_id} ({self.reference_name})"