from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import uuid
from collections import Counter
from pathlib import Path
from typing import Any, Optional

import openpyxl
import pandas as pd

from .db import DB_PATH, db_session
from .models import (
    CanonicalSourceMode,
    ColumnMappingOverride,
    DateResolutionMode,
)

EXPECTED_DELIVERY_FIELDS = {
    "serial_no": ["S.NO.", "S.NO", "SL.NO", "SR.NO", "SERIAL NO"],
    "date": ["DATE", "DELIVERY DATE"],
    "truck_no": ["TRUCK NO.", "TRUCK NO", "VEHICLE NO"],
    "party_name": ["PARTY NAME", "CUSTOMER", "PARTY"],
    "bag_count": ["NO. OF BAGS", "NO OF BAGS", "BAGS"],
    "net_weight": ["NET WEIGHT", "NET WT", "WEIGHT"],
    "warehouse": ["WAREHOUSE", "WARHOUSE", "W/H"],
    "sales_in_company": ["SALES IN COMPANY", "COMPANY"],
    "value_amount": ["VALUE", "AMOUNT"],
}

EXPECTED_ARRIVAL_FIELDS = {
    "date": ["DATE", "PERIOD"],
    "warehouse": ["WARHOUSE", "WAREHOUSE"],
    "godown_qty": ["GODOWN QUANTITY", "GODOWN QTY"],
    "surveyor_qty": ["SURVEYOR QUANTITY", "SURVEYOR QTY"],
}

WAREHOUSE_SHEET_MAP = {
    "New SRS -3": "NEW SRS 3",
    "New SRS -1A": "NEW SRS 1A",
    "Old SRS -1A": "OLD SRS 1A",
}


def _norm_header(val: Any) -> str:
    if val is None:
        return ""
    return re.sub(r"\s+", " ", str(val).strip()).upper()


def _trim_collapse(val: Any) -> str:
    if val is None:
        return ""
    return re.sub(r"\s+", " ", str(val).strip())


def _parse_date(val: Any) -> Optional[str]:
    if val is None or val == "":
        return None
    if isinstance(val, dt.datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, dt.date):
        return val.strftime("%Y-%m-%d")
    s = str(val).strip()
    if not s:
        return None
    for fmt in ("%d-%m-%Y", "%Y-%m-%d", "%d/%m/%Y", "%d-%b-%y", "%d-%b-%Y"):
        try:
            return dt.datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    try:
        parsed = pd.to_datetime(s, dayfirst=True, errors="coerce")
        if pd.notna(parsed):
            return parsed.strftime("%Y-%m-%d")
    except Exception:
        pass
    return None


def _parse_period_range(val: Any) -> tuple[Optional[str], Optional[str]]:
    if isinstance(val, (dt.datetime, dt.date)):
        d = _parse_date(val)
        return d, d
    if val is None:
        return None, None
    s = str(val).strip()
    m = re.match(r"(.+?)\s+to\s+(.+)", s, flags=re.IGNORECASE)
    if m:
        return _parse_date(m.group(1)), _parse_date(m.group(2))
    d = _parse_date(s)
    return d, d


def _parse_float(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        if pd.isna(val):
            return None
        return float(val)
    s = str(val).strip().replace(",", "")
    m = re.search(r"[-+]?\d*\.?\d+", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def _parse_unit_from_text(val: Any) -> Optional[str]:
    if val is None:
        return None
    s = str(val).strip().upper()
    for unit in ("MT", "KGS", "KG", "GMS", "BAGS"):
        if re.search(rf"\b{unit}\b", s):
            return unit
    return None


def _canonical_warehouse_name(raw: Any, fallback_sheet: str = "") -> str:
    s = _trim_collapse(raw).upper()
    if not s:
        return WAREHOUSE_SHEET_MAP.get(fallback_sheet, "UNASSIGNED")
    if "NEW" in s and "3" in s:
        return "NEW SRS 3"
    if "NEW" in s and "1A" in s:
        return "NEW SRS 1A"
    if "OLD" in s and "1A" in s:
        return "OLD SRS 1A"
    return s


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _detect_sheet_role_and_header(ws: openpyxl.worksheet.worksheet.Worksheet, sheet_name: str) -> dict[str, Any]:
    max_scan = min(35, ws.max_row)
    best_row = 1
    best_score = -1
    detected_headers: list[dict[str, Any]] = []

    keywords = {
        "S.NO.", "S.NO", "DATE", "TRUCK NO.", "TRUCK NO", "PARTY NAME",
        "NO. OF BAGS", "NET WEIGHT", "WARHOUSE", "WAREHOUSE",
        "GODOWN QUANTITY", "SURVEYOR QUANTITY", "PARTICULARS", "VCH TYPE", "VOUCHER TYPE",
    }

    for r in range(1, max_scan + 1):
        row_vals = [ws.cell(r, c).value for c in range(1, min(15, ws.max_column + 1))]
        score = 0
        for v in row_vals:
            nv = _norm_header(v)
            if nv in keywords:
                score += 2
            elif any(k in nv for k in ("DATE", "PARTICULARS", "WEIGHT", "QUANTITY", "PARTY", "TRUCK", "BAGS")):
                score += 1
        if score > best_score:
            best_score = score
            best_row = r

    # Special handling for SRS stock summary which has two headers (row 10 and row 26)
    sname_lower = sheet_name.strip().lower()
    if "srs" in sname_lower and "stock" in sname_lower:
        role = "STOCK_SRS"
        # Prefer row 26 stock register header if present
        for r in range(1, max_scan + 1):
            c1 = _norm_header(ws.cell(r, 1).value)
            c2 = _norm_header(ws.cell(r, 2).value)
            c3 = _norm_header(ws.cell(r, 3).value)
            if c1 == "DATE" and c2 == "PARTICULARS" and c3 == "VCH TYPE":
                best_row = r
                break
    elif "shadiram" in sname_lower and "stock" in sname_lower:
        role = "STOCK_SHADIRAM"
    elif "sheet1" in sname_lower or best_score > 0 and any(
        _norm_header(ws.cell(best_row, c).value) in ("GODOWN QUANTITY", "SURVEYOR QUANTITY", "WARHOUSE")
        for c in range(1, ws.max_column + 1)
    ):
        role = "ARRIVAL_SUMMARY"
    elif sname_lower == "overall":
        role = "DELIVERY_OVERALL"
    elif any(k in sname_lower for k in ("new srs", "old srs")):
        role = "DELIVERY_WAREHOUSE"
    else:
        header_set = {_norm_header(ws.cell(best_row, c).value) for c in range(1, ws.max_column + 1)}
        if "TRUCK NO." in header_set or "NO. OF BAGS" in header_set:
            role = "DELIVERY_WAREHOUSE"
        elif "PARTICULARS" in header_set:
            role = "STOCK_OTHER"
        else:
            role = "UNKNOWN"

    for c in range(1, ws.max_column + 1):
        val = ws.cell(best_row, c).value
        if val is not None and str(val).strip() != "":
            detected_headers.append(
                {
                    "col_idx": c,
                    "col_letter": openpyxl.utils.get_column_letter(c),
                    "raw_header": str(val),
                    "normalized": _norm_header(val),
                }
            )

    # Proposed mapping & missing column checks
    proposed_mapping: dict[str, str] = {}
    missing_expected: list[str] = []
    if role in ("DELIVERY_OVERALL", "DELIVERY_WAREHOUSE"):
        required_keys = ["serial_no", "date", "truck_no", "party_name", "bag_count", "net_weight"]
        check_keys = list(EXPECTED_DELIVERY_FIELDS.keys()) if role == "DELIVERY_OVERALL" else required_keys
        for field in check_keys:
            aliases = EXPECTED_DELIVERY_FIELDS[field]
            matched = next(
                (h["raw_header"] for h in detected_headers if h["normalized"] in aliases),
                None,
            )
            if matched:
                proposed_mapping[field] = matched
            elif field in required_keys:
                missing_expected.append(field)
    elif role == "ARRIVAL_SUMMARY":
        for field, aliases in EXPECTED_ARRIVAL_FIELDS.items():
            matched = next(
                (h["raw_header"] for h in detected_headers if h["normalized"] in aliases),
                None,
            )
            if matched:
                proposed_mapping[field] = matched
            else:
                missing_expected.append(field)

    # Preview rows
    preview_rows: list[list[Any]] = []
    for r in range(best_row + 1, min(best_row + 9, ws.max_row + 1)):
        row_list = [ws.cell(r, c).value for c in range(1, min(11, ws.max_column + 1))]
        formatted = [
            v.strftime("%Y-%m-%d") if isinstance(v, (dt.datetime, dt.date)) else v
            for v in row_list
        ]
        if any(x is not None for x in formatted):
            preview_rows.append(formatted)

    return {
        "sheet_name": sheet_name,
        "role": role,
        "dimensions": f"{ws.max_row}x{ws.max_column}",
        "max_row": ws.max_row,
        "max_col": ws.max_column,
        "header_row": best_row,
        "merged_range_count": len(ws.merged_cells.ranges),
        "detected_headers": detected_headers,
        "proposed_mapping": proposed_mapping,
        "missing_expected_columns": missing_expected,
        "preview_rows": preview_rows,
    }


def inspect_workbook(file_path: Path) -> dict[str, Any]:
    if not file_path.exists():
        raise FileNotFoundError(f"Workbook not found: {file_path}")
    if file_path.suffix.lower() != ".xlsx":
        raise ValueError("Only standard .xlsx workbooks are accepted (macros/.xlsm are blocked for security).")

    wb = openpyxl.load_workbook(str(file_path), data_only=True)
    sheets = []
    expected_sheets = {
        "Sheet1",
        "Overall",
        "SRS stock summary",
        "Shadiram stock summary",
        "New SRS -1A",
        "New SRS -3",
        "Old SRS -1A",
    }
    present = set(wb.sheetnames)
    for name in wb.sheetnames:
        ws = wb[name]
        sheets.append(_detect_sheet_role_and_header(ws, name))

    missing_sheets = sorted(expected_sheets - present)
    extra_sheets = sorted(present - expected_sheets)

    return {
        "filename": file_path.name,
        "file_size_bytes": file_path.stat().st_size,
        "file_hash": _file_sha256(file_path),
        "sheet_count": len(wb.sheetnames),
        "recognized_all_seven": len(missing_sheets) == 0,
        "missing_expected_sheets": missing_sheets,
        "extra_sheets": extra_sheets,
        "sheets": sheets,
    }


def _resolve_col_map(
    ws: openpyxl.worksheet.worksheet.Worksheet,
    header_row: int,
    default_aliases: dict[str, list[str]],
    override: Optional[ColumnMappingOverride],
) -> dict[str, int]:
    header_to_col: dict[str, int] = {}
    raw_to_col: dict[str, int] = {}
    for c in range(1, ws.max_column + 1):
        val = ws.cell(header_row, c).value
        if val is not None:
            raw_to_col[str(val)] = c
            header_to_col[_norm_header(val)] = c

    col_map: dict[str, int] = {}
    if override:
        for field, raw_hdr in override.mappings.items():
            if raw_hdr in raw_to_col:
                col_map[field] = raw_to_col[raw_hdr]
            elif _norm_header(raw_hdr) in header_to_col:
                col_map[field] = header_to_col[_norm_header(raw_hdr)]

    for field, aliases in default_aliases.items():
        if field not in col_map:
            for a in aliases:
                if a in header_to_col:
                    col_map[field] = header_to_col[a]
                    break
    return col_map


def _extract_delivery_sheet(
    ws_v: openpyxl.worksheet.worksheet.Worksheet,
    sheet_name: str,
    header_row: int,
    col_map: dict[str, int],
    file_id: str,
    is_overall: bool,
    net_weight_unit_confirmed: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], int]:
    date_col = col_map.get("date", 2)
    sno_col = col_map.get("serial_no", 1)
    truck_col = col_map.get("truck_no", 3)
    party_col = col_map.get("party_name", 4)
    bags_col = col_map.get("bag_count", 5)
    wt_col = col_map.get("net_weight", 6)
    wh_col = col_map.get("warehouse")
    sales_col = col_map.get("sales_in_company")
    val_col = col_map.get("value_amount")

    # Build vertical merged date lookup (never altering raw cell value)
    merged_dates: dict[int, Optional[str]] = {}
    for rng in ws_v.merged_cells.ranges:
        if rng.min_col <= date_col <= rng.max_col and rng.min_row > header_row:
            top_date = _parse_date(ws_v.cell(rng.min_row, date_col).value)
            if top_date:
                for r in range(rng.min_row, rng.max_row + 1):
                    merged_dates[r] = top_date

    deliveries: list[dict[str, Any]] = []
    footers: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    rows_read = 0

    for r in range(header_row + 1, ws_v.max_row + 1):
        sno_val = ws_v.cell(r, sno_col).value if sno_col else None
        raw_dt_cell = ws_v.cell(r, date_col).value if date_col else None
        truck_raw = ws_v.cell(r, truck_col).value if truck_col else None
        party_raw = ws_v.cell(r, party_col).value if party_col else None
        bags_raw = ws_v.cell(r, bags_col).value if bags_col else None
        wt_raw = ws_v.cell(r, wt_col).value if wt_col else None
        wh_raw = ws_v.cell(r, wh_col).value if wh_col else None
        sales_raw = ws_v.cell(r, sales_col).value if sales_col else None
        val_raw = ws_v.cell(r, val_col).value if val_col else None

        row_cells = [sno_val, raw_dt_cell, truck_raw, party_raw, bags_raw, wt_raw, wh_raw, sales_raw, val_raw]
        if all(v is None or str(v).strip() == "" for v in row_cells):
            continue

        rows_read += 1
        party_str = _trim_collapse(party_raw)
        date_label = _trim_collapse(raw_dt_cell)
        is_numeric_sno = isinstance(sno_val, (int, float)) or (
            isinstance(sno_val, str) and sno_val.strip().isdigit()
        )

        # Exclude subtotal/total/summary/footer/narrative rows from transaction aggregation
        if not is_numeric_sno:
            # Capture footer / summary / inter-WH notes
            label = date_label or party_str or _trim_collapse(truck_raw)
            if label and label.upper() not in ("DATE", "PARTICULARS", "NO OF BAGS", "MT"):
                raw_summary_val = party_str if date_label else (_trim_collapse(wt_raw) or _trim_collapse(bags_raw))
                num_val = _parse_float(wt_raw) if wt_raw is not None and not date_label else _parse_float(party_raw)
                if num_val is None and bags_raw is not None:
                    num_val = _parse_float(bags_raw)
                rep_unit = _parse_unit_from_text(party_raw) or _parse_unit_from_text(wt_raw)
                expected_unit = None
                is_conflict = 0
                note = None
                upper_lbl = label.upper()
                if "EXCESS" in upper_lbl and rep_unit == "KGS" and num_val is not None and num_val < 5:
                    expected_unit = "MT"
                    is_conflict = 1
                    note = f"Reported as '{raw_summary_val}' but mathematical difference of MT totals is {num_val:.3f} MT (unit conflict KGS vs MT)."
                elif "TOTAL WEIGHT OF BAGS" in upper_lbl and rep_unit == "KGS" and num_val is not None and num_val < 5:
                    expected_unit = "MT"
                    is_conflict = 1
                    note = f"Bag tare reported as '{raw_summary_val}' in KGS (34,157 bags x 90g = 3.074 MT)."
                if sheet_name == "Old SRS -1A" and truck_raw and "NEW SRS 3 TO OLD SRS 1A" in str(party_raw or "").upper():
                    note = f"Inter-warehouse transfer note: {bags_raw} bags, {wt_raw} MT on {_parse_date(truck_raw)}"
                    num_val = _parse_float(wt_raw) or _parse_float(ws_v.cell(r, 7).value)
                    raw_summary_val = f"{num_val} MT ({ws_v.cell(r, 6).value} bags)"
                    label = "Inter-Warehouse Transfer (New SRS 3 -> Old SRS 1A)"

                if is_conflict:
                    issues.append(
                        {
                            "issue_id": str(uuid.uuid4()),
                            "file_id": file_id,
                            "source_sheet": sheet_name,
                            "source_row": r,
                            "severity": "WARNING",
                            "category": "UNIT_CONFLICT",
                            "field_name": label,
                            "raw_value": raw_summary_val,
                            "message": note or f"Unit conflict on footer metric {label}: {raw_summary_val}",
                            "affected_qty": float(num_val or 0.0),
                            "affected_bags": 0,
                            "rule_code": "DQ-UNIT-01",
                        }
                    )

                footers.append(
                    {
                        "footer_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": sheet_name,
                        "source_row": r,
                        "metric_label": label,
                        "raw_value": raw_summary_val or str(wt_raw or ""),
                        "numeric_value": num_val,
                        "reported_unit": rep_unit,
                        "expected_unit": expected_unit,
                        "is_unit_conflict": is_conflict,
                        "note": note,
                    }
                )
            continue

        # Transaction row parsing
        serial_no = int(float(sno_val))
        parsed_raw_date = _parse_date(raw_dt_cell)
        merged_dt = merged_dates.get(r)
        effective_strict = parsed_raw_date
        effective_merged = parsed_raw_date or merged_dt

        flags: list[str] = []
        if parsed_raw_date:
            date_status = "VALID"
        elif raw_dt_cell is not None and str(raw_dt_cell).strip() != "":
            date_status = "INVALID_DATE"
            flags.append("INVALID_DATE")
            issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": sheet_name,
                    "source_row": r,
                    "severity": "WARNING",
                    "category": "INVALID_DATE",
                    "field_name": "DATE",
                    "raw_value": str(raw_dt_cell),
                    "message": f"Unparseable date value '{raw_dt_cell}' at row {r}; not silently corrected.",
                    "affected_qty": float(_parse_float(wt_raw) or 0.0),
                    "affected_bags": int(_parse_float(bags_raw) or 0),
                    "rule_code": "DQ-DATE-INV",
                }
            )
        elif merged_dt:
            date_status = "MISSING_IN_MERGED_CELL"
            flags.append("MERGED_BLANK_DATE")
        else:
            date_status = "MISSING_BLANK"
            flags.append("MISSING_DATE")

        truck_raw_str = "" if truck_raw is None else str(truck_raw)
        truck_canon = _trim_collapse(truck_raw).upper()
        if truck_raw_str != truck_canon and truck_raw_str.strip() != "":
            flags.append("TRUCK_WHITESPACE_TRIMMED")
            issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": sheet_name,
                    "source_row": r,
                    "severity": "INFO",
                    "category": "WHITESPACE_VARIANT",
                    "field_name": "TRUCK NO.",
                    "raw_value": repr(truck_raw_str),
                    "message": f"Leading/trailing or duplicate whitespace trimmed ('{truck_raw_str}' -> '{truck_canon}').",
                    "affected_qty": 0.0,
                    "affected_bags": 0,
                    "rule_code": "DQ-TRIM-01",
                }
            )
        if not truck_canon:
            flags.append("MISSING_TRUCK")

        party_raw_str = "" if party_raw is None else str(party_raw)
        party_canon = _trim_collapse(party_raw).upper()
        if party_raw_str != party_canon and party_raw_str.strip() != "":
            flags.append("PARTY_WHITESPACE_TRIMMED")
            issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": sheet_name,
                    "source_row": r,
                    "severity": "INFO",
                    "category": "WHITESPACE_VARIANT",
                    "field_name": "PARTY NAME",
                    "raw_value": repr(party_raw_str),
                    "message": f"Party whitespace/casing normalised ('{party_raw_str}' -> '{party_canon}').",
                    "affected_qty": 0.0,
                    "affected_bags": 0,
                    "rule_code": "DQ-TRIM-02",
                }
            )
        if not party_canon:
            flags.append("MISSING_PARTY")

        bag_num = _parse_float(bags_raw)
        bag_int = int(round(bag_num)) if bag_num is not None else None
        net_wt = _parse_float(wt_raw)

        validation_status = "ACCEPTED"
        if bag_int is None or bag_int <= 0 or net_wt is None or net_wt <= 0:
            validation_status = "REJECTED" if (bag_int is None and net_wt is None) else "FLAGGED"
            flags.append("INVALID_NUMERIC_QTY")
            issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": sheet_name,
                    "source_row": r,
                    "severity": "CRITICAL",
                    "category": "INVALID_NUMBER",
                    "field_name": "NO. OF BAGS / NET WEIGHT",
                    "raw_value": f"bags={bags_raw}, net_weight={wt_raw}",
                    "message": "Invalid or non-positive bag count or net weight.",
                    "affected_qty": float(net_wt or 0.0),
                    "affected_bags": int(bag_int or 0),
                    "rule_code": "DQ-NUM-01",
                }
            )
        elif flags:
            validation_status = "FLAGGED"

        wh_id = _canonical_warehouse_name(wh_raw, fallback_sheet=sheet_name if not is_overall else "")
        if is_overall and wh_id == "UNASSIGNED":
            flags.append("BLANK_WAREHOUSE_IN_OVERALL")

        val_num = _parse_float(val_raw)
        sales_comp = _trim_collapse(sales_raw) or None

        unit_label = "MT" if net_weight_unit_confirmed else "UNCONFIRMED"
        sig_strict = f"{effective_strict or 'MISSING'}|{truck_canon}|{party_canon}|{bag_int}|{round(net_wt or 0.0, 4)}"
        sig_merged = f"{effective_merged or 'MISSING'}|{truck_canon}|{party_canon}|{bag_int}|{round(net_wt or 0.0, 4)}"

        deliveries.append(
            {
                "delivery_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": sheet_name,
                "source_row": r,
                "serial_no": serial_no,
                "raw_date": parsed_raw_date,
                "merged_cell_date": merged_dt,
                "effective_date_strict": effective_strict,
                "effective_date_merged": effective_merged,
                "date_status": date_status,
                "truck_no_raw": truck_raw_str,
                "truck_canonical": truck_canon,
                "party_name_raw": party_raw_str,
                "party_canonical": party_canon,
                "warehouse_raw": _trim_collapse(wh_raw) if wh_raw is not None else None,
                "warehouse_id": wh_id,
                "inferred_wh_crossref": None,
                "bag_count": bag_int,
                "net_weight": round(net_wt, 4) if net_wt is not None else None,
                "net_weight_unit": unit_label,
                "sales_in_company": sales_comp,
                "value_amount": val_num,
                "is_canonical_wh": 0 if is_overall else 1,
                "is_canonical_overall": 1 if is_overall else 0,
                "duplicate_sig_strict": sig_strict,
                "duplicate_sig_merged": sig_merged,
                "validation_status": validation_status,
                "validation_flags_json": json.dumps(flags),
            }
        )

    return deliveries, footers, issues, rows_read


def _extract_stock_sheet(
    ws_v: openpyxl.worksheet.worksheet.Worksheet,
    sheet_name: str,
    file_id: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    movements: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    rows_read = 0
    company = "S.R.S. Exports Pvt Ltd" if "srs" in sheet_name.lower() else "Shadi Ram & Sons Pvt Ltd"

    # For SRS stock summary, handle both Purchase Ledger (top) and Stock Item Register (bottom)
    is_srs = "srs" in sheet_name.lower() and "shadiram" not in sheet_name.lower()
    section = "UNKNOWN"
    in_table = False

    for r in range(1, ws_v.max_row + 1):
        c1 = ws_v.cell(r, 1).value
        c2 = ws_v.cell(r, 2).value
        c3 = ws_v.cell(r, 3).value
        c4 = ws_v.cell(r, 4).value
        c5 = ws_v.cell(r, 5).value
        c6 = ws_v.cell(r, 6).value
        c7 = ws_v.cell(r, 7).value
        c8 = ws_v.cell(r, 8).value
        c9 = ws_v.cell(r, 9).value
        c10 = ws_v.cell(r, 10).value

        n1 = _norm_header(c1)
        n2 = _norm_header(c2)
        n3 = _norm_header(c3)

        if n1 == "DATE" and n2 == "PARTICULARS" and n3 == "VOUCHER TYPE":
            section = "PURCHASE_LEDGER"
            in_table = True
            continue
        if n1 == "DATE" and n2 == "PARTICULARS" and n3 == "VCH TYPE":
            section = "STOCK_REGISTER"
            in_table = True
            continue
        if n1 == "" and _norm_header(c5) == "QUANTITY" and _norm_header(c6) == "VALUE":
            continue

        if not in_table:
            continue

        vals = [c1, c2, c3, c4, c5, c6, c7, c8, c9, c10]
        if all(v is None or str(v).strip() == "" for v in vals):
            if section == "PURCHASE_LEDGER":
                in_table = False
            continue

        rows_read += 1
        part_raw = "" if c2 is None else str(c2)
        part_clean = _trim_collapse(c2)
        vtype = _trim_collapse(c3)
        vno = _trim_collapse(c4)
        m_date = _parse_date(c1)

        if part_clean.lower().startswith("grand total") or part_clean.lower().startswith("totals as per"):
            row_role = "SUBTOTAL_FOOTER"
        elif part_clean.lower() == "opening balance":
            row_role = "OPENING_BALANCE"
        else:
            row_role = "TRANSACTION"

        flags: list[str] = []
        if section == "PURCHASE_LEDGER":
            in_q = _parse_float(c5)
            in_v = _parse_float(c6)
            out_q = None
            out_v = None
            close_q = None
            close_v = None
        else:
            in_q = _parse_float(c5)
            in_v = _parse_float(c6)
            out_q = _parse_float(c7)
            out_v = _parse_float(c8)
            close_q = _parse_float(c9)
            close_v = _parse_float(c10)

        if row_role == "TRANSACTION":
            if not m_date:
                flags.append("MISSING_DATE")
            if not part_clean:
                flags.append("MISSING_PARTICULARS")
                issues.append(
                    {
                        "issue_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": sheet_name,
                        "source_row": r,
                        "severity": "WARNING",
                        "category": "MISSING_FIELD",
                        "field_name": "Particulars",
                        "raw_value": "",
                        "message": f"Blank Particulars on {vtype or 'ledger'} voucher '{vno}' (outward qty {out_q or 0}, inward qty {in_q or 0}).",
                        "affected_qty": float(out_q or in_q or 0.0),
                        "affected_bags": 0,
                        "rule_code": "DQ-STOCK-01",
                    }
                )

        # Unit note: ledger quantities appear in MT (matching 11,971 + 15,000 = 26,971 MT BL)
        qty_unit = "MT (Ledger)" if (is_srs or "shadiram" in sheet_name.lower()) else "UNCONFIRMED"
        prod_name = "Peas Dhall" if "PEAS DHALL" in part_clean.upper() else "Yellow Peas"

        movements.append(
            {
                "movement_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": sheet_name,
                "source_row": r,
                "section_type": section,
                "company_name": company,
                "movement_date": m_date,
                "particulars_raw": part_raw,
                "particulars": part_clean,
                "voucher_type": vtype or ("Opening Balance" if row_role == "OPENING_BALANCE" else ""),
                "voucher_no": vno,
                "row_role": row_role,
                "inward_qty": in_q,
                "inward_value": in_v,
                "outward_qty": out_q,
                "outward_value": out_v,
                "closing_qty": close_q,
                "closing_value": close_v,
                "quantity_unit": qty_unit,
                "value_currency": "INR",
                "product_name": prod_name,
                "validation_status": "FLAGGED" if flags else "ACCEPTED",
                "validation_flags_json": json.dumps(flags),
            }
        )

    return movements, issues, rows_read


def _extract_arrival_sheet(
    ws_f: openpyxl.worksheet.worksheet.Worksheet,
    ws_v: openpyxl.worksheet.worksheet.Worksheet,
    sheet_name: str,
    header_row: int,
    col_map: dict[str, int],
    file_id: str,
    wh_sheet_totals: dict[str, float],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], int]:
    date_col = col_map.get("date", 2)
    wh_col = col_map.get("warehouse", 3)
    gd_col = col_map.get("godown_qty", 4)
    sv_col = col_map.get("surveyor_qty", 5)

    arrivals: list[dict[str, Any]] = []
    footers: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    rows_read = 0

    # Extract BL quantity & split note from Sheet1
    bl_qty = None
    bl_split_note = None
    for r in range(1, ws_v.max_row + 1):
        for c in range(1, ws_v.max_column + 1):
            val = ws_v.cell(r, c).value
            if isinstance(val, str):
                u = val.strip().upper()
                if "SHADIRAM" in u and "SRS EXPORTS" in u:
                    bl_split_note = val.strip()
                if u == "BL QUANTITY" and c + 1 <= ws_v.max_column:
                    parsed_bl = _parse_float(ws_v.cell(r, c + 1).value)
                    if parsed_bl:
                        bl_qty = parsed_bl

    seen_total = False
    for r in range(header_row + 1, ws_v.max_row + 1):
        wh_raw = ws_v.cell(r, wh_col).value
        wh_clean = _trim_collapse(wh_raw)
        if wh_raw is None or seen_total or wh_clean.upper() in ("BL QUANTITY", "ARRIVAL QUANTITY", "EXCESS"):
            # Check summary block on rows 12..19
            lbl = _trim_collapse(ws_v.cell(r, 3).value)
            val_txt = _trim_collapse(ws_v.cell(r, 4).value)
            grp = _trim_collapse(ws_v.cell(r, 1).value)
            if lbl and val_txt:
                footers.append(
                    {
                        "footer_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": sheet_name,
                        "source_row": r,
                        "metric_label": f"{grp + ' - ' if grp else ''}{lbl}",
                        "raw_value": val_txt,
                        "numeric_value": _parse_float(val_txt),
                        "reported_unit": _parse_unit_from_text(val_txt),
                        "expected_unit": "MT",
                        "is_unit_conflict": 0,
                        "note": None,
                    }
                )
            continue

        if wh_clean.upper() == "TOTAL":
            seen_total = True
            footers.append(
                {
                    "footer_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": sheet_name,
                    "source_row": r,
                    "metric_label": "TOTAL (Sheet1 Formula Sum)",
                    "raw_value": f"Godown={ws_v.cell(r, gd_col).value} | Surveyor={ws_v.cell(r, sv_col).value}",
                    "numeric_value": _parse_float(ws_v.cell(r, gd_col).value),
                    "reported_unit": "MT",
                    "expected_unit": "MT",
                    "is_unit_conflict": 0,
                    "note": f"Formula Godown={ws_f.cell(r, gd_col).value}, Surveyor={ws_f.cell(r, sv_col).value}",
                }
            )
            continue

        rows_read += 1
        period_val = ws_v.cell(r, date_col).value
        period_raw = (
            period_val.strftime("%Y-%m-%d")
            if isinstance(period_val, (dt.datetime, dt.date))
            else _trim_collapse(period_val)
        )
        p_start, p_end = _parse_period_range(period_val)
        wh_id = _canonical_warehouse_name(wh_clean)
        godown_qty = _parse_float(ws_v.cell(r, gd_col).value)
        surveyor_qty = _parse_float(ws_v.cell(r, sv_col).value)

        # Linked delivery column H (col 8) formula + cached value
        linked_formula = ws_f.cell(r, 8).value if ws_f.max_column >= 8 else None
        linked_cached = _parse_float(ws_v.cell(r, 8).value) if ws_v.max_column >= 8 else None
        recomputed_linked = wh_sheet_totals.get(wh_id)

        if linked_formula and isinstance(linked_formula, str) and linked_formula.startswith("="):
            if linked_cached is None and recomputed_linked is not None:
                issues.append(
                    {
                        "issue_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": sheet_name,
                        "source_row": r,
                        "severity": "WARNING",
                        "category": "FORMULA_AUDIT",
                        "field_name": "Linked Quantity (Col H)",
                        "raw_value": linked_formula,
                        "message": f"Missing cached formula value for {linked_formula}; recomputed {recomputed_linked:.3f} MT.",
                        "affected_qty": recomputed_linked,
                        "affected_bags": 0,
                        "rule_code": "DQ-FORM-01",
                    }
                )
            elif (
                linked_cached is not None
                and recomputed_linked is not None
                and abs(linked_cached - recomputed_linked) > 0.01
            ):
                issues.append(
                    {
                        "issue_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": sheet_name,
                        "source_row": r,
                        "severity": "WARNING",
                        "category": "FORMULA_AUDIT",
                        "field_name": "Linked Quantity (Col H)",
                        "raw_value": f"cached={linked_cached}, recomputed={recomputed_linked}",
                        "message": f"Cached formula value ({linked_cached}) differs from recomputed warehouse sum ({recomputed_linked}).",
                        "affected_qty": abs(linked_cached - recomputed_linked),
                        "affected_bags": 0,
                        "rule_code": "DQ-FORM-02",
                    }
                )

        effective_linked = linked_cached if linked_cached is not None else recomputed_linked
        gd_vs_sv = round((godown_qty or 0.0) - (surveyor_qty or 0.0), 4)
        gd_vs_lk = round((godown_qty or 0.0) - (effective_linked or 0.0), 4) if effective_linked is not None else None

        arrivals.append(
            {
                "arrival_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": sheet_name,
                "source_row": r,
                "period_raw": period_raw,
                "period_start": p_start,
                "period_end": p_end,
                "warehouse_id": wh_id,
                "warehouse_raw": wh_clean,
                "godown_qty": round(godown_qty, 4) if godown_qty is not None else None,
                "surveyor_qty": round(surveyor_qty, 4) if surveyor_qty is not None else None,
                "linked_delivery_qty": round(effective_linked, 4) if effective_linked is not None else None,
                "linked_formula": str(linked_formula) if linked_formula is not None else None,
                "recomputed_linked_qty": round(recomputed_linked, 4) if recomputed_linked is not None else None,
                "bl_qty": bl_qty,
                "bl_split_note": bl_split_note,
                "godown_vs_surveyor": gd_vs_sv,
                "godown_vs_linked": gd_vs_lk,
                "quantity_unit": "MT",
                "validation_status": "ACCEPTED",
                "notes": f"Formula Col I={ws_f.cell(r, 9).value}, Col K={ws_f.cell(r, 11).value}" if ws_f.max_column >= 11 else None,
            }
        )

    return arrivals, footers, issues, rows_read


def parse_and_validate_workbook(
    file_path: Path,
    canonical_source: CanonicalSourceMode = "warehouse_tabs",
    date_mode: DateResolutionMode = "strict_raw",
    net_weight_unit_confirmed: bool = False,
    column_mappings: Optional[list[ColumnMappingOverride]] = None,
) -> dict[str, Any]:
    inspection = inspect_workbook(file_path)
    file_id = str(uuid.uuid4())
    wb_f = openpyxl.load_workbook(str(file_path), data_only=False)
    wb_v = openpyxl.load_workbook(str(file_path), data_only=True)

    override_by_sheet = {m.sheet_name: m for m in (column_mappings or [])}

    all_deliveries: list[dict[str, Any]] = []
    all_arrivals: list[dict[str, Any]] = []
    all_stock: list[dict[str, Any]] = []
    all_footers: list[dict[str, Any]] = []
    all_issues: list[dict[str, Any]] = []
    total_rows_read = 0

    wh_sheet_totals: dict[str, float] = {}

    # Pass 1: Delivery & Stock sheets (so recomputed warehouse totals are available for Sheet1 formula check)
    for sheet_info in inspection["sheets"]:
        sname = sheet_info["sheet_name"]
        role = sheet_info["role"]
        hdr_row = override_by_sheet[sname].header_row if sname in override_by_sheet else sheet_info["header_row"]

        if role in ("DELIVERY_OVERALL", "DELIVERY_WAREHOUSE"):
            col_map = _resolve_col_map(
                wb_v[sname], hdr_row, EXPECTED_DELIVERY_FIELDS, override_by_sheet.get(sname)
            )
            dels, ftrs, iss, r_cnt = _extract_delivery_sheet(
                wb_v[sname],
                sname,
                hdr_row,
                col_map,
                file_id,
                is_overall=(role == "DELIVERY_OVERALL"),
                net_weight_unit_confirmed=net_weight_unit_confirmed,
            )
            all_deliveries.extend(dels)
            all_footers.extend(ftrs)
            all_issues.extend(iss)
            total_rows_read += r_cnt
            if role == "DELIVERY_WAREHOUSE":
                wh_id = _canonical_warehouse_name("", fallback_sheet=sname)
                wh_sheet_totals[wh_id] = round(
                    sum(d["net_weight"] or 0.0 for d in dels if d["validation_status"] != "REJECTED"),
                    4,
                )

        elif role in ("STOCK_SRS", "STOCK_SHADIRAM", "STOCK_OTHER"):
            stks, iss, r_cnt = _extract_stock_sheet(wb_v[sname], sname, file_id)
            all_stock.extend(stks)
            all_issues.extend(iss)
            total_rows_read += r_cnt

    # Pass 2: Arrival summary (Sheet1)
    for sheet_info in inspection["sheets"]:
        if sheet_info["role"] == "ARRIVAL_SUMMARY":
            sname = sheet_info["sheet_name"]
            hdr_row = override_by_sheet[sname].header_row if sname in override_by_sheet else sheet_info["header_row"]
            col_map = _resolve_col_map(
                wb_v[sname], hdr_row, EXPECTED_ARRIVAL_FIELDS, override_by_sheet.get(sname)
            )
            arrs, ftrs, iss, r_cnt = _extract_arrival_sheet(
                wb_f[sname], wb_v[sname], sname, hdr_row, col_map, file_id, wh_sheet_totals
            )
            all_arrivals.extend(arrs)
            all_footers.extend(ftrs)
            all_issues.extend(iss)
            total_rows_read += r_cnt

    # Cross-reference Overall rows vs Warehouse tabs (audit only; never silently alters canonical)
    wh_dels = [d for d in all_deliveries if d["is_canonical_wh"] == 1]
    ov_dels = [d for d in all_deliveries if d["is_canonical_overall"] == 1]

    def _cross_sig(d: dict[str, Any]) -> tuple[Any, ...]:
        return (
            d["effective_date_merged"] or "",
            d["truck_canonical"],
            d["party_canonical"],
            d["bag_count"],
            round(d["net_weight"] or 0.0, 4),
        )

    wh_sig_to_wh: dict[tuple[Any, ...], list[str]] = {}
    for d in wh_dels:
        wh_sig_to_wh.setdefault(_cross_sig(d), []).append(d["warehouse_id"])

    wh_pool_counter = Counter(_cross_sig(d) for d in wh_dels)
    ov_pool_counter = Counter(_cross_sig(d) for d in ov_dels)

    for d in ov_dels:
        matches = wh_sig_to_wh.get(_cross_sig(d))
        if matches:
            d["inferred_wh_crossref"] = matches[0]

    missing_in_overall = list((wh_pool_counter - ov_pool_counter).elements())
    missing_in_wh = list((ov_pool_counter - wh_pool_counter).elements())

    for sig in missing_in_overall:
        match_row = next((d for d in wh_dels if _cross_sig(d) == sig), None)
        if match_row:
            all_issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": match_row["source_sheet"],
                    "source_row": match_row["source_row"],
                    "severity": "WARNING",
                    "category": "CROSS_SHEET_MISMATCH",
                    "field_name": "Overall vs Warehouse Tabs",
                    "raw_value": f"{match_row['effective_date_merged']} | {match_row['truck_canonical']} | {match_row['net_weight']}",
                    "message": (
                        f"Delivery in '{match_row['source_sheet']}' row {match_row['source_row']} "
                        f"({match_row['party_canonical']}, {match_row['bag_count']} bags, {match_row['net_weight']} MT) "
                        f"is missing from 'Overall' sheet."
                    ),
                    "affected_qty": float(match_row["net_weight"] or 0.0),
                    "affected_bags": int(match_row["bag_count"] or 0),
                    "rule_code": "DQ-XREF-01",
                }
            )
    for sig in missing_in_wh:
        match_row = next((d for d in ov_dels if _cross_sig(d) == sig), None)
        if match_row:
            all_issues.append(
                {
                    "issue_id": str(uuid.uuid4()),
                    "file_id": file_id,
                    "source_sheet": match_row["source_sheet"],
                    "source_row": match_row["source_row"],
                    "severity": "WARNING",
                    "category": "CROSS_SHEET_MISMATCH",
                    "field_name": "Overall vs Warehouse Tabs",
                    "raw_value": f"{match_row['effective_date_merged']} | {match_row['truck_canonical']} | {match_row['net_weight']}",
                    "message": "Delivery in 'Overall' does not match any row in warehouse tabs.",
                    "affected_qty": float(match_row["net_weight"] or 0.0),
                    "affected_bags": int(match_row["bag_count"] or 0),
                    "rule_code": "DQ-XREF-02",
                }
            )

    # Aggregate data quality checks on the active canonical delivery set
    active_dels = wh_dels if canonical_source == "warehouse_tabs" else ov_dels

    # 1. Missing/Merged dates summary + individual issue records for strict_raw
    merged_blank_rows = [d for d in active_dels if d["date_status"] == "MISSING_IN_MERGED_CELL"]
    truly_blank_rows = [d for d in active_dels if d["date_status"] in ("MISSING_BLANK", "INVALID_DATE")]
    if merged_blank_rows:
        all_issues.append(
            {
                "issue_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": ", ".join(sorted({d["source_sheet"] for d in merged_blank_rows})),
                "source_row": merged_blank_rows[0]["source_row"],
                "severity": "WARNING",
                "category": "MERGED_DATE_CELL",
                "field_name": "DATE",
                "raw_value": f"{len(merged_blank_rows)} blank cells inside Excel vertical date merges",
                "message": (
                    f"{len(merged_blank_rows)} of {len(active_dels)} canonical delivery rows "
                    f"({sum(d['net_weight'] or 0 for d in merged_blank_rows):,.2f} units) have blank raw DATE cells inside vertically merged Excel ranges. "
                    f"Excluded from dated trends under Strict Raw mode; available via Approved Unmerge Rule."
                ),
                "affected_qty": round(sum(d["net_weight"] or 0 for d in merged_blank_rows), 4),
                "affected_bags": sum(d["bag_count"] or 0 for d in merged_blank_rows),
                "rule_code": "DQ-DATE-MERGE",
            }
        )
    for d in truly_blank_rows:
        all_issues.append(
            {
                "issue_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": d["source_sheet"],
                "source_row": d["source_row"],
                "severity": "WARNING",
                "category": "MISSING_DATE",
                "field_name": "DATE",
                "raw_value": d["raw_date"] or "",
                "message": f"Row {d['source_row']} lacks a valid date and has no merged-cell parent.",
                "affected_qty": float(d["net_weight"] or 0.0),
                "affected_bags": int(d["bag_count"] or 0),
                "rule_code": "DQ-DATE-01",
            }
        )

    # 2. Blank Warehouse column in Overall
    blank_wh_ov = [d for d in ov_dels if d["warehouse_id"] == "UNASSIGNED"]
    if blank_wh_ov:
        all_issues.append(
            {
                "issue_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": "Overall",
                "source_row": blank_wh_ov[0]["source_row"],
                "severity": "INFO",
                "category": "MISSING_FIELD",
                "field_name": "Warehouse / Sales in company / Value",
                "raw_value": f"{len(blank_wh_ov)} rows empty",
                "message": (
                    f"All {len(blank_wh_ov)} rows in 'Overall' have blank Warehouse, Sales in company, and Value cells. "
                    f"Values are never silently inferred; switch Canonical Source to 'Warehouse Tabs' for native warehouse breakdown."
                ),
                "affected_qty": round(sum(d["net_weight"] or 0 for d in blank_wh_ov), 4),
                "affected_bags": sum(d["bag_count"] or 0 for d in blank_wh_ov),
                "rule_code": "DQ-OV-BLANK",
            }
        )

    # 3. Unconfirmed NET WEIGHT unit alert
    if not net_weight_unit_confirmed:
        all_issues.append(
            {
                "issue_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": "Delivery Sheets",
                "source_row": 4,
                "severity": "INFO",
                "category": "UNCONFIRMED_UNIT",
                "field_name": "NET WEIGHT",
                "raw_value": "Numeric without unit header",
                "message": (
                    "Delivery 'NET WEIGHT' header carries no explicit unit (unlike Sheet1 which states MT). "
                    "Awaiting formal business-owner sign-off before permanent MT conversion."
                ),
                "affected_qty": round(sum(d["net_weight"] or 0 for d in active_dels), 4),
                "affected_bags": sum(d["bag_count"] or 0 for d in active_dels),
                "rule_code": "DQ-UNIT-HDR",
            }
        )

    # 4. Duplicate candidates (both strict_raw and merged_date checks)
    dup_field = "duplicate_sig_strict" if date_mode == "strict_raw" else "duplicate_sig_merged"
    sig_groups: dict[str, list[dict[str, Any]]] = {}
    for d in active_dels:
        sig_groups.setdefault(d[dup_field], []).append(d)

    dup_groups = [grp for grp in sig_groups.values() if len(grp) > 1]
    for grp in dup_groups:
        first = grp[0]
        rows_list = ", ".join(f"{g['source_sheet']}!R{g['source_row']}" for g in grp)
        all_issues.append(
            {
                "issue_id": str(uuid.uuid4()),
                "file_id": file_id,
                "source_sheet": first["source_sheet"],
                "source_row": first["source_row"],
                "severity": "WARNING",
                "category": "DUPLICATE_CANDIDATE",
                "field_name": "date + truck + party + bags + net_weight",
                "raw_value": f"{len(grp)}x ({first['truck_canonical']}, {first['party_canonical']}, {first['bag_count']} bags, {first['net_weight']})",
                "message": (
                    f"{len(grp)} matching delivery records ({rows_list}) under '{date_mode}' date mode. "
                    f"{'Note: distinct Excel merge dates resolve this false-positive.' if date_mode == 'strict_raw' and len({g['effective_date_merged'] for g in grp}) > 1 else 'Requires operator review before suppression.'}"
                ),
                "affected_qty": round(sum(g["net_weight"] or 0 for g in grp[1:]), 4),
                "affected_bags": sum(g["bag_count"] or 0 for g in grp[1:]),
                "rule_code": "DQ-DUP-01",
            }
        )

    # 5. Stock reconciliation check (Opening + Inwards - Outwards == Closing)
    for stock_sheet in sorted({s["source_sheet"] for s in all_stock}):
        reg_rows = [s for s in all_stock if s["source_sheet"] == stock_sheet and s["section_type"] == "STOCK_REGISTER"]
        opening_row = next((s for s in reg_rows if s["row_role"] == "OPENING_BALANCE"), None)
        tx_rows = [s for s in reg_rows if s["row_role"] == "TRANSACTION"]
        footer_row = next((s for s in reg_rows if s["row_role"] == "SUBTOTAL_FOOTER"), None)
        if opening_row:
            open_qty = opening_row["inward_qty"] or 0.0
            in_qty = sum(s["inward_qty"] or 0.0 for s in tx_rows)
            out_qty = sum(s["outward_qty"] or 0.0 for s in tx_rows)
            expected_close = round(open_qty + in_qty - out_qty, 3)
            reported_close = footer_row["closing_qty"] if footer_row else None
            if reported_close is not None and abs(expected_close - reported_close) > 0.01:
                all_issues.append(
                    {
                        "issue_id": str(uuid.uuid4()),
                        "file_id": file_id,
                        "source_sheet": stock_sheet,
                        "source_row": footer_row["source_row"] if footer_row else 1,
                        "severity": "CRITICAL",
                        "category": "STOCK_RECONCILIATION",
                        "field_name": "Closing Balance",
                        "raw_value": f"expected={expected_close}, reported={reported_close}",
                        "message": f"Stock balance mismatch of {abs(expected_close - reported_close):.3f} MT.",
                        "affected_qty": abs(expected_close - reported_close),
                        "affected_bags": 0,
                        "rule_code": "DQ-STK-01",
                    }
                )

    # Build Dimensions (DimDate, DimParty, DimTruck)
    all_dates: set[str] = set()
    for d in all_deliveries:
        if d["effective_date_strict"]:
            all_dates.add(d["effective_date_strict"])
        if d["effective_date_merged"]:
            all_dates.add(d["effective_date_merged"])
    for s in all_stock:
        if s["movement_date"]:
            all_dates.add(s["movement_date"])

    dim_dates = []
    for dk in sorted(all_dates):
        dt_obj = dt.datetime.strptime(dk, "%Y-%m-%d").date()
        week_start = (dt_obj - dt.timedelta(days=dt_obj.weekday())).strftime("%Y-%m-%d")
        qtr = f"Q{((dt_obj.month - 1) // 3) + 1} {dt_obj.year}"
        dim_dates.append(
            {
                "date_key": dk,
                "day": dt_obj.day,
                "month": dt_obj.month,
                "month_label": dt_obj.strftime("%b %Y"),
                "quarter": qtr,
                "year": dt_obj.year,
                "week_start": week_start,
            }
        )

    party_aliases: dict[str, set[str]] = {}
    truck_aliases: dict[str, set[str]] = {}
    for d in all_deliveries:
        if d["party_canonical"]:
            party_aliases.setdefault(d["party_canonical"], set()).add(d["party_name_raw"])
        if d["truck_canonical"]:
            truck_aliases.setdefault(d["truck_canonical"], set()).add(d["truck_no_raw"])

    dim_parties = [
        {
            "party_id": f"{file_id}::P::{name}",
            "file_id": file_id,
            "canonical_name": name,
            "raw_aliases_json": json.dumps(sorted(aliases)),
        }
        for name, aliases in sorted(party_aliases.items())
    ]
    dim_trucks = [
        {
            "truck_id": f"{file_id}::T::{plate}",
            "file_id": file_id,
            "canonical_plate": plate,
            "raw_aliases_json": json.dumps(sorted(aliases)),
        }
        for plate, aliases in sorted(truck_aliases.items())
    ]

    # Validation counts
    rows_rejected = sum(1 for d in all_deliveries if d["validation_status"] == "REJECTED")
    rows_flagged = sum(1 for d in all_deliveries if d["validation_status"] == "FLAGGED") + sum(
        1 for s in all_stock if s["validation_status"] == "FLAGGED"
    )
    rows_accepted = (
        sum(1 for d in all_deliveries if d["validation_status"] == "ACCEPTED")
        + len(all_arrivals)
        + sum(1 for s in all_stock if s["validation_status"] == "ACCEPTED")
    )

    can_commit = len(all_arrivals) > 0 or len(all_deliveries) > 0 or len(all_stock) > 0
    summary = {
        "recognized_all_seven": inspection["recognized_all_seven"],
        "canonical_source": canonical_source,
        "date_mode": date_mode,
        "net_weight_unit_confirmed": net_weight_unit_confirmed,
        "arrival_rows": len(all_arrivals),
        "overall_delivery_rows": len(ov_dels),
        "warehouse_tab_delivery_rows": len(wh_dels),
        "stock_movement_rows": len(all_stock),
        "issues_count": len(all_issues),
        "duplicate_candidate_groups": len(dup_groups),
        "merged_blank_date_rows": len(merged_blank_rows),
        "wh_totals_mt": wh_sheet_totals,
        "overall_total_mt": round(sum(d["net_weight"] or 0.0 for d in ov_dels), 4),
    }

    return {
        "file_id": file_id,
        "can_commit": can_commit,
        "inspection": inspection,
        "rows_read": total_rows_read,
        "rows_accepted": rows_accepted,
        "rows_flagged": rows_flagged,
        "rows_rejected": rows_rejected,
        "summary": summary,
        "deliveries": all_deliveries,
        "arrivals": all_arrivals,
        "stock_movements": all_stock,
        "footers": all_footers,
        "issues": all_issues,
        "dim_dates": dim_dates,
        "dim_parties": dim_parties,
        "dim_trucks": dim_trucks,
        "column_mappings": [m.model_dump() for m in (column_mappings or [])],
    }


def commit_parsed_workbook(
    parsed: dict[str, Any],
    filename: str,
    uploader: str = "Administrator",
    notes: str = "Approved import",
    db_path: Path | None = None,
) -> dict[str, Any]:
    if not parsed.get("can_commit"):
        raise ValueError("Validation failed: no valid transactional or arrival rows found; active dataset preserved.")

    file_id = parsed["file_id"]
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()

    with db_session(db_path) as conn:
        prev_active = conn.execute(
            "SELECT file_id FROM import_audit WHERE is_active = 1 ORDER BY version_no DESC LIMIT 1"
        ).fetchone()
        max_ver_row = conn.execute("SELECT COALESCE(MAX(version_no), 0) AS mv FROM import_audit").fetchone()
        next_ver = int(max_ver_row["mv"]) + 1

        # Deactivate prior active versions inside the same atomic transaction
        conn.execute("UPDATE import_audit SET is_active = 0 WHERE is_active = 1")

        conn.execute(
            """
            INSERT INTO import_audit (
                file_id, version_no, filename, file_hash, upload_time, uploader, status, is_active,
                rows_read, rows_accepted, rows_flagged, rows_rejected, mapping_version,
                canonical_source, date_mode, net_weight_unit_confirmed,
                sheets_detected_json, mapping_json, summary_json, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                file_id,
                next_ver,
                filename,
                parsed["inspection"]["file_hash"],
                now_iso,
                uploader,
                parsed["rows_read"],
                parsed["rows_accepted"],
                parsed["rows_flagged"],
                parsed["rows_rejected"],
                f"v{next_ver}.0",
                parsed["summary"]["canonical_source"],
                parsed["summary"]["date_mode"],
                1 if parsed["summary"]["net_weight_unit_confirmed"] else 0,
                json.dumps([s["sheet_name"] for s in parsed["inspection"]["sheets"]]),
                json.dumps(parsed["column_mappings"]),
                json.dumps(parsed["summary"]),
                notes,
            ),
        )

        conn.executemany(
            """
            INSERT OR IGNORE INTO dim_date (date_key, day, month, month_label, quarter, year, week_start)
            VALUES (:date_key, :day, :month, :month_label, :quarter, :year, :week_start)
            """,
            parsed["dim_dates"],
        )
        conn.executemany(
            """
            INSERT INTO dim_party (party_id, file_id, canonical_name, raw_aliases_json, active_status)
            VALUES (:party_id, :file_id, :canonical_name, :raw_aliases_json, 1)
            """,
            parsed["dim_parties"],
        )
        conn.executemany(
            """
            INSERT INTO dim_truck (truck_id, file_id, canonical_plate, raw_aliases_json, active_status)
            VALUES (:truck_id, :file_id, :canonical_plate, :raw_aliases_json, 1)
            """,
            parsed["dim_trucks"],
        )
        conn.executemany(
            """
            INSERT INTO fact_arrival (
                arrival_id, file_id, source_sheet, source_row, period_raw, period_start, period_end,
                warehouse_id, warehouse_raw, godown_qty, surveyor_qty, linked_delivery_qty,
                linked_formula, recomputed_linked_qty, bl_qty, bl_split_note,
                godown_vs_surveyor, godown_vs_linked, quantity_unit, validation_status, notes
            ) VALUES (
                :arrival_id, :file_id, :source_sheet, :source_row, :period_raw, :period_start, :period_end,
                :warehouse_id, :warehouse_raw, :godown_qty, :surveyor_qty, :linked_delivery_qty,
                :linked_formula, :recomputed_linked_qty, :bl_qty, :bl_split_note,
                :godown_vs_surveyor, :godown_vs_linked, :quantity_unit, :validation_status, :notes
            )
            """,
            parsed["arrivals"],
        )
        conn.executemany(
            """
            INSERT INTO fact_delivery (
                delivery_id, file_id, source_sheet, source_row, serial_no,
                raw_date, merged_cell_date, effective_date_strict, effective_date_merged, date_status,
                truck_no_raw, truck_canonical, party_name_raw, party_canonical,
                warehouse_raw, warehouse_id, inferred_wh_crossref,
                bag_count, net_weight, net_weight_unit, sales_in_company, value_amount,
                is_canonical_wh, is_canonical_overall, duplicate_sig_strict, duplicate_sig_merged,
                validation_status, validation_flags_json
            ) VALUES (
                :delivery_id, :file_id, :source_sheet, :source_row, :serial_no,
                :raw_date, :merged_cell_date, :effective_date_strict, :effective_date_merged, :date_status,
                :truck_no_raw, :truck_canonical, :party_name_raw, :party_canonical,
                :warehouse_raw, :warehouse_id, :inferred_wh_crossref,
                :bag_count, :net_weight, :net_weight_unit, :sales_in_company, :value_amount,
                :is_canonical_wh, :is_canonical_overall, :duplicate_sig_strict, :duplicate_sig_merged,
                :validation_status, :validation_flags_json
            )
            """,
            parsed["deliveries"],
        )
        conn.executemany(
            """
            INSERT INTO fact_stock_movement (
                movement_id, file_id, source_sheet, source_row, section_type, company_name,
                movement_date, particulars_raw, particulars, voucher_type, voucher_no, row_role,
                inward_qty, inward_value, outward_qty, outward_value, closing_qty, closing_value,
                quantity_unit, value_currency, product_name, validation_status, validation_flags_json
            ) VALUES (
                :movement_id, :file_id, :source_sheet, :source_row, :section_type, :company_name,
                :movement_date, :particulars_raw, :particulars, :voucher_type, :voucher_no, :row_role,
                :inward_qty, :inward_value, :outward_qty, :outward_value, :closing_qty, :closing_value,
                :quantity_unit, :value_currency, :product_name, :validation_status, :validation_flags_json
            )
            """,
            parsed["stock_movements"],
        )
        conn.executemany(
            """
            INSERT INTO sheet_footer_summary (
                footer_id, file_id, source_sheet, source_row, metric_label, raw_value,
                numeric_value, reported_unit, expected_unit, is_unit_conflict, note
            ) VALUES (
                :footer_id, :file_id, :source_sheet, :source_row, :metric_label, :raw_value,
                :numeric_value, :reported_unit, :expected_unit, :is_unit_conflict, :note
            )
            """,
            parsed["footers"],
        )
        conn.executemany(
            """
            INSERT INTO validation_issue (
                issue_id, file_id, source_sheet, source_row, severity, category,
                field_name, raw_value, message, affected_qty, affected_bags, rule_code
            ) VALUES (
                :issue_id, :file_id, :source_sheet, :source_row, :severity, :category,
                :field_name, :raw_value, :message, :affected_qty, :affected_bags, :rule_code
            )
            """,
            parsed["issues"],
        )
        conn.execute(
            """
            INSERT INTO audit_log (log_id, file_id, event_time, actor, action, details_json)
            VALUES (?, ?, ?, ?, 'IMPORT_COMMITTED', ?)
            """,
            (
                str(uuid.uuid4()),
                file_id,
                now_iso,
                uploader,
                json.dumps(
                    {
                        "version_no": next_ver,
                        "filename": filename,
                        "rows_accepted": parsed["rows_accepted"],
                        "rows_flagged": parsed["rows_flagged"],
                        "rows_rejected": parsed["rows_rejected"],
                    }
                ),
            ),
        )

        carry_stats = None
        if prev_active:
            from .data_entry import apply_carry_forward

            carry_stats = apply_carry_forward(
                conn, prev_active["file_id"], file_id, parsed, actor=uploader
            )

    return {
        "file_id": file_id,
        "version_no": next_ver,
        "filename": filename,
        "status": "APPROVED",
        "upload_time": now_iso,
        "carry_forward": carry_stats,
    }
