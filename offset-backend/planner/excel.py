"""Excel reading (the upload) and writing (the Job plans download)."""
import re
from collections import namedtuple
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from django.utils import timezone

from .departments import current

MAX_HEADER_SEARCH_ROWS = 10   # the report has a title row above the headings
MAX_ERRORS_SHOWN = 50         # show the first 50 problems, count the rest
MAX_INT = 2_000_000_000


class ExcelReadError(Exception):
    """Raised with a message that is safe to show the user."""


class SheetValidationError(ExcelReadError):
    """The sheet was read, but some rows have problems. Carries every problem."""

    def __init__(self, errors):
        self.total = len(errors)
        self.errors = errors[:MAX_ERRORS_SHOWN]
        super().__init__(
            f"{self.total} problem{'s' if self.total != 1 else ''} found in the sheet. "
            "Nothing was uploaded. Fix the rows below and upload again."
        )


def clean_name(value):
    """Trim and collapse repeated spaces (keeps the capitals)."""
    return " ".join(str(value).split())


def normalize_name(value):
    """For MATCHING names only: spaces collapsed and case ignored."""
    return " ".join(str(value).split()).casefold()


# ======================================================================
# THE COLUMNS WE UNDERSTAND
#
# This one table drives everything: which headings are recognised, how each
# cell is checked, and the labels shown on the Home page.
#
#   key      - the field name in the database (SalesOrder)
#   label    - the column heading shown to the user
#   kind     - how the cell is read: text, int, date, money2, money6, percent
#   max_len  - longest allowed text (text columns only)
#   aliases  - other spellings of the heading we accept (lower case; capitals,
#              spaces and punctuation are ignored, so "Unit Price ($)" is
#              matched by "unit price")
#   core     - True for the columns of the Planning Report. These are the ones
#              reported as "missing" when a sheet does not have them.
#              Older-format columns (core=False) are still read when present.
#
# Any column that is NOT in this table is ignored.
# ======================================================================
SheetColumn = namedtuple("SheetColumn", "key label kind max_len aliases core")

SHEET_COLUMNS = [
    # ---- the Planning Report, in the order of the report ----
    SheetColumn("work_ticket_date", "Work Ticket Date", "date", None,
                {"work ticket date", "wt date"}, True),
    SheetColumn("so_number", "Work Ticket No", "text", 50,
                {"work ticket no", "work ticket number", "work ticket", "wt no",
                 # spellings from the older sheets
                 "so number", "new so nu", "new so number", "so no", "so",
                 "sales order", "sales order number", "sales order no"}, True),
    SheetColumn("cs_person", "CS Person", "text", 150,
                {"cs person", "cs", "cs name", "customer service person"}, True),
    SheetColumn("customer_po_no", "Customer PO No", "text", 100,
                {"customer po no", "customer po", "customer po number", "po no"}, True),
    SheetColumn("order_type", "Order Type", "text", 100,
                {"order type", "ordertype"}, True),
    SheetColumn("customer", "Customer", "text", 255,
                {"customer", "customer name"}, True),
    SheetColumn("delivery_location", "Delivery Location", "text", 255,
                {"delivery location", "delivery address"}, True),
    SheetColumn("fg_code", "FG Code", "text", 50,
                {"fg code"}, True),
    # The "reference" the planner looks up in the Main sheet (UPs, colours, sides).
    SheetColumn("reference_name", "FG Description", "text", 255,
                {"fg description", "fg desc", "reference", "references",
                 "refferance", "refferances", "reference number", "reference no",
                 "ref", "ref no"}, True),
    SheetColumn("quantity", "Quantity", "int", None,
                {"quantity", "qty"}, True),
    SheetColumn("noc", "No of Changes", "int", None,
                {"no of changes", "number of changes", "noc", "changes"}, True),
    SheetColumn("planned_delivery_date", "Planned Delivery Date", "date", None,
                {"planned delivery date", "planned delivery", "delivery date"}, True),
    SheetColumn("current_stage", "Current Stage", "text", 100,
                {"current stage", "stage", "current status"}, True),
    SheetColumn("buyer_po", "Buyer PO", "text", 100,
                {"buyer po", "buyer po no"}, True),
    SheetColumn("customer_material_no", "Customer Material No", "text", 100,
                {"customer material no", "customer material number",
                 "customer material", "material no"}, True),
    SheetColumn("department", "Department", "text", 100,
                {"department", "dept"}, True),
    SheetColumn("unit_price", "Unit Price ($)", "money6", None,
                {"unit price"}, True),
    SheetColumn("discount", "Discount (%)", "percent", None,
                {"discount"}, True),
    SheetColumn("line_total", "Line Total ($)", "money2", None,
                {"line total"}, True),
    SheetColumn("released_to_planning", "Work Ticket Released to Planning", "text", 150,
                {"work ticket released to planning", "released to planning"}, True),
    SheetColumn("received_by_planning", "Work Ticket Received by Planning", "text", 150,
                {"work ticket received by planning", "received by planning"}, True),

    # ---- columns of the OLDER sheet format: still read when present ----
    SheetColumn("order_place_date", "Order Place Date", "date", None,
                {"order place date", "order placed date", "order date", "place date"}, False),
    SheetColumn("value", "Value", "money2", None,
                {"value", "order value"}, False),
    SheetColumn("docket_stage", "Docket Stage", "text", 100,
                {"docket stage", "docket status"}, False),
    SheetColumn("fg", "FG", "int", None,
                {"fg", "finished goods", "finished good", "fg qty", "fg quantity"}, False),
    SheetColumn("hold_status", "Hold/Unhold", "text", 100,
                # "Hold/Unhold" becomes "holdunhold" once the punctuation is removed
                {"hold unhold", "holdunhold", "hold status", "hold"}, False),
]

LABELS = {c.key: c.label for c in SHEET_COLUMNS}
ALIAS_TO_KEY = {alias: c.key for c in SHEET_COLUMNS for alias in c.aliases}
CORE_KEYS = [c.key for c in SHEET_COLUMNS if c.core]

# The one column a sheet MUST have: it identifies each row.
IDENTIFIER = "so_number"

# Without these two an order can be stored and shown, but not planned.
NEEDED_FOR_PLANNING = ("reference_name", "quantity")

# If the column exists, these cells must not be blank (a blank here is a data problem).
COMPULSORY_CELLS = {"so_number", "reference_name", "quantity"}

# What a blank cell becomes in the other columns (anything not listed -> empty / None).
BLANK_VALUE = {"noc": 0, "value": Decimal("0.00")}

# When the sheet has a Department column, only the rows of the department that
# is uploading are kept (spaces collapsed, capitals ignored). If your sheet
# writes a department differently (e.g. "PFL PRINTING"), add it here in lower case.
DEPARTMENT_SPELLINGS = {"OFFSET": {"offset"}, "PFL": {"pfl"}}

# ----------------------------------------------------------------------
# Reading cells
# ----------------------------------------------------------------------
def header_key(cell):
    """'Unit Price ($)' -> 'unit price'. Used to recognise headings."""
    text = re.sub(r"[^a-z0-9 ]", "", str(cell).casefold())
    return " ".join(text.split())


def match_header(row):
    """
    If this row looks like the heading row, return {key: column index}.
    A heading row has at least two columns we know. Which of them it is
    missing is decided later.
    """
    found = {}
    for index, cell in enumerate(row):
        if cell is None:
            continue
        key = ALIAS_TO_KEY.get(header_key(cell))
        if key and key not in found:  # a repeated heading is ignored
            found[key] = index
    return found if len(found) >= 2 else None


def is_blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


def to_text(value):
    if isinstance(value, float) and value.is_integer():
        value = int(value)  # a work ticket typed as a number: 26020803 not 26020803.0
    return clean_name(value)


def to_int(value):
    """A whole number from a cell, or None. Accepts 5, 5.0 and '1,500'."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    try:
        number = Decimal(str(value).replace(",", "").strip())
    except InvalidOperation:
        return None
    if not number.is_finite() or number != number.to_integral_value():
        return None
    return int(number)


def to_decimal(value, places, limit):
    """A number with `places` decimals, or None. `limit` keeps it inside the database column."""
    if isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value).replace(",", "").strip())
    except InvalidOperation:
        return None
    if not number.is_finite() or abs(number) >= limit:
        return None
    return number.quantize(Decimal(1).scaleb(-places))


DATE_FORMATS = ("%d/%m/%Y", "%d-%m-%Y", "%Y-%m-%d", "%d.%m.%Y", "%d/%m/%y")


def to_date(value):
    """A date from an Excel date cell, an Excel serial number, or text like 2026-08-04."""
    result = None
    if isinstance(value, datetime):
        result = value.date()
    elif isinstance(value, date):
        result = value
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        if 20000 < value < 80000:  # an Excel serial date
            result = date(1899, 12, 30) + timedelta(days=int(value))
    elif isinstance(value, str):
        for fmt in DATE_FORMATS:
            try:
                result = datetime.strptime(value.strip(), fmt).date()
                break
            except ValueError:
                continue
    if result is None or not (2000 <= result.year <= 2100):
        return None
    return result


def convert_cell(column, raw):
    """
    Check and convert ONE cell. Returns (clean value, problem).
    `problem` is None when the cell is fine, otherwise a short message.
    """
    key, kind = column.key, column.kind
    blank = is_blank(raw)

    # Cells the app cannot do without, in a column that exists.
    if blank and key in COMPULSORY_CELLS:
        return None, "is empty"

    if kind == "text":
        if blank:
            return "", None
        text = to_text(raw)
        if len(text) > column.max_len:
            return None, f"is too long (maximum {column.max_len} characters)"
        return text, None

    if kind == "int":
        if blank:
            return BLANK_VALUE.get(key), None
        number = to_int(raw)
        smallest = 1 if key == "quantity" else 0
        if number is None or number < smallest or number > MAX_INT:
            return None, f"must be a whole number of {smallest} or more"
        return number, None

    if kind == "date":
        if blank:
            return None, None  # e.g. Planned Delivery Date is often empty
        parsed = to_date(raw)
        if parsed is None:
            return None, "is not a valid date (use DD/MM/YYYY)"
        return parsed, None

    # money2 / money6 / percent: numbers with decimals
    places, limit = {"money2": (2, 10 ** 12), "money6": (6, 10 ** 8), "percent": (2, 10 ** 5)}[kind]
    if blank:
        return BLANK_VALUE.get(key), None
    number = to_decimal(raw, places, limit)
    if number is None or number < 0:
        return None, "must be a number (0 or more)"
    return number, None


# ----------------------------------------------------------------------
# Reading a whole sheet
# ----------------------------------------------------------------------
class ParsedSheet:
    """What was read from an uploaded workbook."""

    def __init__(self, rows, found_keys, ignored, skipped_departments=None):
        self.rows = rows                       # one dict per order (only the columns the sheet has)
        self.ignored = ignored                 # headings we do not use, e.g. ['Remarks']
        # Columns of the Planning Report that this sheet does not have:
        self.missing = [LABELS[k] for k in CORE_KEYS if k not in found_keys]
        self.found_count = len([k for k in CORE_KEYS if k in found_keys])
        self.core_count = len(CORE_KEYS)
        # Missing columns that stop an order from being planned:
        self.cannot_plan = [LABELS[k] for k in NEEDED_FOR_PLANNING if k not in found_keys]
        # NEW: rows left out because they belong to another department,
        # e.g. {"FLEXO": 12, "(BLANK)": 3}
        self.skipped_departments = skipped_departments or {}
        self.skipped_count = sum(self.skipped_departments.values())


def validate_rows(columns, rows):
    """Check every row. Returns the clean orders, or raises with ALL problems."""
    orders, errors, seen = [], [], {}

    for row_number, row in rows:
        order = {"row": row_number}
        before = len(errors)

        for column in SHEET_COLUMNS:
            if column.key not in columns:
                continue  # the sheet does not have this column: leave it out
            index = columns[column.key]
            raw = row[index] if index < len(row) else None
            value, problem = convert_cell(column, raw)
            if problem:
                errors.append({"row": row_number, "column": column.label, "message": problem})
            else:
                order[column.key] = value

        # The same work ticket twice in one sheet is a mistake in the sheet.
        so = order.get(IDENTIFIER)
        if so:
            first = seen.setdefault(so.casefold(), row_number)
            if first != row_number:
                errors.append({"row": row_number, "column": LABELS[IDENTIFIER],
                               "message": f"'{so}' is repeated (first seen in row {first})"})

        if len(errors) == before:
            orders.append(order)

    if errors:
        raise SheetValidationError(errors)
    if not orders:
        raise ExcelReadError("The sheet has a heading row but no orders below it.")
    return orders

def filter_by_department(columns, rows):
    """
    Keep only the rows of the department that is uploading.
    Returns (kept_rows, skipped) where skipped = {department name: row count}.

    Every upload MUST have a Department column: without it there is no way to
    tell whose sheet it is, so nothing is uploaded. A row with an empty
    Department belongs to nobody, so it is left out.
    """
    index = columns.get("department")
    if index is None:
        raise ExcelReadError(
            f"This sheet has no Department column, so it cannot be checked. "
            f"Add the column with {current()} in each row. Nothing was uploaded."
        )

    allowed = DEPARTMENT_SPELLINGS[current()]
    kept, skipped = [], {}
    for row_number, row in rows:
        raw = row[index] if index < len(row) else None
        name = "" if is_blank(raw) else to_text(raw)
        if normalize_name(name) in allowed:
            kept.append((row_number, row))
        else:
            label = name.upper() or "(BLANK)"
            skipped[label] = skipped.get(label, 0) + 1
    return kept, skipped

def parse_sales_orders(file):
    """Read an uploaded workbook. Returns a ParsedSheet."""
    try:
        wb = load_workbook(file, read_only=True, data_only=True)
    except Exception:
        raise ExcelReadError("Could not read this file. Please upload a valid .xlsx workbook.")

    try:
        no_identifier = False
        no_department = False
        for ws in wb.worksheets:
            # Old plans kept in hidden tabs are never uploaded.
            if ws.sheet_state != "visible":
                continue
            if hasattr(ws, "reset_dimensions"):
                ws.reset_dimensions()  # some exports store a wrong sheet size
            columns, header, rows = None, None, []
            for row_number, row in enumerate(ws.iter_rows(values_only=True), start=1):
                if columns is None:
                    if row_number > MAX_HEADER_SEARCH_ROWS:
                        break
                    columns = match_header(row)
                    header = row
                    continue
                if all(is_blank(c) for c in row):
                    continue
                rows.append((row_number, row))
            if columns is None:
                continue
            if IDENTIFIER not in columns:
                no_identifier = True
                continue

            # Another tab may be the real report: keep looking.
            if "department" not in columns:
                no_department = True
                continue

            # Headings we do not use are ignored, but listed so the user knows.
            used = set(columns.values())
            ignored = [clean_name(cell) for i, cell in enumerate(header)
                       if i not in used and not is_blank(cell)]
                        # NEW: keep only the OFFSET rows BEFORE the cells are checked
            rows, skipped = filter_by_department(columns, rows)
            if not rows and skipped:
                found = ", ".join(sorted(skipped))
                raise ExcelReadError(
                    f"The sheet has no {current()} orders. Departments found: {found}. "
                    "Nothing was uploaded."
                )
            return ParsedSheet(
                validate_rows(columns, rows), set(columns), ignored, skipped
            )

        if no_department:
            raise ExcelReadError(
                f"No visible sheet has a Department column, so the file cannot be "
                f"checked. Add the column with {current()} in each row. Nothing was uploaded."
            )
        if no_identifier:
            raise ExcelReadError(
                f"The sheet has no '{LABELS[IDENTIFIER]}' column. It is needed to "
                "identify each order."
            )
        raise ExcelReadError(
            "Could not find the column headings in the first "
            f"{MAX_HEADER_SEARCH_ROWS} rows. The sheet needs at least a "
            f"'{LABELS[IDENTIFIER]}' column and one more known column "
            "(for example FG Description or Quantity)."
        )
    finally:
        wb.close()


# ----------------------------------------------------------------------
# WRITE: the Job plans download, with real Excel formulas (unchanged)
# ----------------------------------------------------------------------
FONT = "Arial"
HEADER_FILL = PatternFill("solid", start_color="D4A72C")  # gold, as in the app
HEADER_FONT = Font(name=FONT, bold=True, color="2B2112")  # umber


def _updated_date(job):
    """The day the plan was last saved (in the server's local time zone)."""
    moment = job.updated_at
    if timezone.is_aware(moment):
        moment = timezone.localtime(moment)
    return moment.date()


# (key, title, column width, number format)
# The same columns, in the same order, as the table on the Job plans tab.
COLUMNS = [
    ("updated", "Last updated date", 16, "DD/MM/YYYY"),
    ("current_stage", "Current Stage", 18, None),
    ("docket_stage", "Docket Stage", 18, None),
    ("so_number", "SO Number", 14, None),
    ("order_type", "Order Type", 20, None),
    ("quantity", "Quantity", 12, "#,##0"),
    ("fg", "FG", 12, "#,##0"),
    ("balance", "Balance", 12, "#,##0"),
    ("noc", "NOC", 10, "#,##0"),
    ("reference", "References", 46, None),
    ("customer", "Customer", 30, None),
    ("order_place_date", "Order place date", 16, "DD/MM/YYYY"),
    ("value", "Value", 14, "#,##0.00"),
    ("impressions", "Impression", 14, "#,##0"),
    ("total_impressions", "Total Impression", 18, "#,##0"),
    ("ups", "UP Plan", 10, "#,##0"),
    ("colours", "No of Colours", 14, "#,##0"),
    ("sides", "No of Sides", 12, "#,##0"),
    ("total_clicks", "Total Clicks", 14, "#,##0"),
    ("machine", "Machine", 14, None),
    ("hold_status", "Hold/Unhold", 14, None),
]

GETTERS = {
    "updated": _updated_date,
    "current_stage": lambda j: j.sales_order.current_stage,
    "docket_stage": lambda j: j.sales_order.docket_stage,
    "so_number": lambda j: j.sales_order.so_number,
    "order_type": lambda j: j.sales_order.order_type,
    "quantity": lambda j: j.quantity,
    "fg": lambda j: j.sales_order.fg,  # empty cell when unknown
    "noc": lambda j: j.sales_order.noc,
    "reference": lambda j: j.reference_name,
    "customer": lambda j: j.sales_order.customer,
    # The order place date is the sheet's Work Ticket Date.
    "order_place_date": lambda j: j.sales_order.work_ticket_date,
    "value": lambda j: float(j.sales_order.value),
    "ups": lambda j: j.ups,
    "colours": lambda j: j.colours,
    "sides": lambda j: j.sides,
    "machine": lambda j: j.machine,
    "hold_status": lambda j: j.sales_order.hold_status,
}

# The relations between the columns, written as real Excel formulas.
# {quantity} etc. become column letters, {r} the row number.
FORMULAS = {
    "balance": '=IF({fg}{r}="","",{quantity}{r}-{fg}{r})',
    "impressions": "=ROUNDUP({quantity}{r}/{ups}{r},0)",
    "total_impressions": "={impressions}{r}*{sides}{r}",
    "total_clicks": "={total_impressions}{r}*{colours}{r}",
}


def build_jobs_workbook(jobs):
    """Return the bytes of an .xlsx file containing the given jobs."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Job plans"
    letters = {key: get_column_letter(i) for i, (key, *_rest) in enumerate(COLUMNS, start=1)}

    for col, (key, title, width, _fmt) in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=1, column=col, value=title)
        cell.fill, cell.font = HEADER_FILL, HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(col)].width = width
    ws[f"{letters['impressions']}1"].comment = Comment("Quantity ÷ UPs, rounded up", "Offset Planner")
    ws[f"{letters['total_impressions']}1"].comment = Comment("Impressions × Sides", "Offset Planner")
    ws[f"{letters['total_clicks']}1"].comment = Comment("Total impressions × Colours", "Offset Planner")

    last = 1
    for number, job in enumerate(jobs, start=1):
        last = number + 1
        for col, (key, _title, _width, fmt) in enumerate(COLUMNS, start=1):
            if key in FORMULAS:
                value = FORMULAS[key].format(r=last, **letters)
            else:
                value = GETTERS[key](job)
            cell = ws.cell(row=last, column=col, value=value)
            cell.font = Font(name=FONT)
            if fmt:
                cell.number_format = fmt

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(COLUMNS))}{max(last, 2)}"

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()