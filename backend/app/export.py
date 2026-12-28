"""Turns the tables shown on the Reports page into an Excel file."""
from __future__ import annotations

from io import BytesIO

from fastapi import APIRouter
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/export", tags=["export"])

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class Sheet(BaseModel):
    name: str = Field(min_length=1, max_length=31, pattern=r"^[^\\/?*\[\]:]+$")
    headers: list[str] = Field(min_length=1, max_length=30)
    rows: list[list[str | float | None]] = Field(max_length=50000)


class Book(BaseModel):
    sheets: list[Sheet] = Field(min_length=1, max_length=12)


@router.post("/excel")
def excel(book: Book):
    workbook = Workbook()
    workbook.remove(workbook.active)
    for sheet in book.sheets:
        page = workbook.create_sheet(sheet.name)
        for r, values in enumerate([sheet.headers, *sheet.rows], start=1):
            for c, value in enumerate(values, start=1):
                cell = page.cell(row=r, column=c, value=value)
                if isinstance(value, str):
                    cell.data_type = "s"  # typed text must never run as a formula
                elif isinstance(value, float):
                    cell.number_format = "#,##0" if value.is_integer() else "#,##0.00#"
        for cell in page[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="1D4ED8")
            cell.alignment = Alignment(vertical="center")
        for c in range(1, len(sheet.headers) + 1):
            longest = max(len(str(row[c - 1] if c <= len(row) and row[c - 1] is not None else ""))
                          for row in [sheet.headers, *sheet.rows])
            page.column_dimensions[get_column_letter(c)].width = min(max(longest + 3, 12), 48)
        page.freeze_panes = "A2"
        page.auto_filter.ref = page.dimensions
    out = BytesIO()
    workbook.save(out)
    return Response(out.getvalue(), media_type=XLSX,
                    headers={"Content-Disposition": 'attachment; filename="report.xlsx"'})
