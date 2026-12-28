from io import BytesIO

from openpyxl import load_workbook

from app.export import Book, excel


def test_excel_keeps_numbers_and_never_runs_typed_formulas():
    response = excel(Book(sheets=[{"name": "Orders", "headers": ["Customer", "MT"], "rows": [["=1+1", 25.5]]}]))
    sheet = load_workbook(BytesIO(response.body))["Orders"]
    assert (sheet["A2"].value, sheet["A2"].data_type) == ("=1+1", "s")
    assert sheet["B2"].value == 25.5
