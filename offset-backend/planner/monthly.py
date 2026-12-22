"""
Re-lays the flat "Job plans" Excel export into month blocks, like the
planning-schedule sheet:

    OFFSET MAIN SHEET AUGUST 2026      <- title row (merged across all columns)
    [header row]
    [job rows ...]
    (blank row)
    OFFSET MAIN SHEET SEPTEMBER 2026
    [header row]
    [job rows ...]

Jobs are grouped by their ORDER PLACE DATE. Formulas are kept as formulas:
each one is shifted to its new row, exactly as if it had been copied and
pasted in Excel.
"""
from .departments import current
from datetime import date, datetime
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.formula.translate import Translator
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

# ---- Which columns to look for (matched by header text, ignoring case) ----
ORDER_DATE_HEADER = "order place date"
MACHINE_HEADER = "machine"

# ---- Number and date formats copied from the planning-schedule sheet ----
DATE_FORMAT = "[$-409]d\\-mmm\\-yy;@"                  # 14-Nov-26
INT_FORMAT = '_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)'
DEC_FORMAT = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)'

# ---- Styles copied from the planning-schedule sheet ----
THIN = Side(style="thin")
MEDIUM = Side(style="medium")
TITLE_FONT = Font(name="Calibri", size=18, bold=True, color="FF000000")
TITLE_FILL = PatternFill("solid", start_color="FFCAEEFB")
HEADER_FONT = Font(name="Calibri", size=8, bold=True)
HEADER_FILL = PatternFill("solid", start_color="FFD1D1D1")
BODY_FONT = Font(name="Calibri", size=7)
MACHINE_FONT = Font(name="Calibri", size=7, bold=True, color="FFFFFFFF")
MACHINE_FILL = PatternFill("solid", start_color="FF996633")

# English month names (written out so they never depend on the PC's language)
MONTHS = [
    "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY",
    "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
]


def _as_date(value):
    """Return a date for real Excel dates, otherwise None."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return None


def _find_column(headers, wanted):
    """Position (0-based) of the header named `wanted`, or None."""
    for i, h in enumerate(headers):
        if h is not None and str(h).strip().casefold() == wanted:
            return i
    return None


def _kind(cell):
    """Decide how to format a cell: 'date', 'int', 'dec' or 'text'."""
    nf = cell.number_format or ""
    if _as_date(cell.value) or "yy" in nf.lower():
        return "date"
    if "0.0" in nf:
        return "dec"
    if "0" in nf and nf != "General":
        return "int"
    return "text"


def to_monthly_layout(content, newest_first=False, sheet_title="Job plans"):
    """
    content      : bytes of the flat .xlsx export (header in row 1)
    newest_first : False = oldest month at the top, True = newest month first
    returns      : bytes of the new .xlsx
    """
    src = load_workbook(BytesIO(content)).active  # formulas are kept as text
    headers = [c.value for c in src[1]]
    ncols = len(headers)

    date_col = _find_column(headers, ORDER_DATE_HEADER)
    if date_col is None:
        raise ValueError("The export has no 'Order place date' column.")
    machine_col = _find_column(headers, MACHINE_HEADER)

    # ---- 1. Read the data rows and sort them into month groups ----
    groups = {}      # (year, month) -> list of (source row number, cells)
    undated = []     # rows without a usable order place date
    for r in range(2, src.max_row + 1):
        cells = list(src[r])[:ncols]
        if all(c.value in (None, "") for c in cells):
            continue  # skip empty rows
        d = _as_date(cells[date_col].value)
        if d is None:
            undated.append((r, cells, None))
        else:
            groups.setdefault((d.year, d.month), []).append((r, cells, d))

    ordered = sorted(groups, reverse=newest_first)
    blocks = []
    for key in ordered:
        # Stable sort: jobs keep their export order within the same date.
        rows = sorted(groups[key], key=lambda item: item[2])
        blocks.append((f"{current()} MAIN SHEET {MONTHS[key[1] - 1]} {key[0]}", rows))
    if undated:
        blocks.append((f"{current()} MAIN SHEET - NO ORDER PLACE DATE", undated))
    if not blocks:
        blocks.append((f"{current()} MAIN SHEET - NO JOBS", []))

    # ---- 2. Write the new workbook ----
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_title

    row = 1
    for index, (title, rows) in enumerate(blocks):
        if index:
            row += 1  # one blank row between month blocks

        # Title row: style every cell first, then merge (so borders show).
        for c in range(1, ncols + 1):
            cell = ws.cell(row=row, column=c)
            cell.fill = TITLE_FILL
            cell.border = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
        ws.cell(row=row, column=1, value=title)
        ws.cell(row=row, column=1).font = TITLE_FONT
        ws.cell(row=row, column=1).alignment = Alignment(
            horizontal="center", vertical="center"
        )
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=ncols)
        ws.row_dimensions[row].height = 35.1
        row += 1

        # Header row
        for c, text in enumerate(headers, start=1):
            cell = ws.cell(row=row, column=c, value=text)
            cell.font = HEADER_FONT
            cell.fill = HEADER_FILL
            cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            cell.border = Border(left=MEDIUM, right=MEDIUM, top=MEDIUM, bottom=MEDIUM)
        ws.row_dimensions[row].height = 34.5
        row += 1

        # Job rows
        for src_row, cells, _d in rows:
            for c, src_cell in enumerate(cells, start=1):
                value = src_cell.value
                letter = get_column_letter(c)
                if isinstance(value, str) and value.startswith("="):
                    # Move the formula to its new row, like copy and paste.
                    value = Translator(
                        value, origin=f"{letter}{src_row}"
                    ).translate_formula(f"{letter}{row}")

                cell = ws.cell(row=row, column=c, value=value)
                cell.font = BODY_FONT
                cell.border = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

                kind = _kind(src_cell)
                if kind == "date":
                    cell.number_format = DATE_FORMAT
                    cell.alignment = Alignment(horizontal="left")
                elif kind in ("int", "dec"):
                    cell.number_format = INT_FORMAT if kind == "int" else DEC_FORMAT
                    cell.alignment = Alignment(horizontal="right")

                if machine_col is not None and c - 1 == machine_col and value:
                    cell.font = MACHINE_FONT
                    cell.fill = MACHINE_FILL
                    cell.alignment = Alignment(horizontal="right")
            row += 1

    # ---- 3. Sheet settings ----
    # Column widths follow the export's, a little narrower for the small font.
    for c in range(1, ncols + 1):
        letter = get_column_letter(c)
        width = src.column_dimensions[letter].width or 12
        ws.column_dimensions[letter].width = max(8, round(width * 0.75, 1))

    ws.freeze_panes = "A3"                # title and first header stay visible
    ws.sheet_view.zoomScale = 90
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1          # fit all columns on one page wide
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()