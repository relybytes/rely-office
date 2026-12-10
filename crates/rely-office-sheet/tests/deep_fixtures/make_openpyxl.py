# Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
# SPDX-License-Identifier: Apache-2.0

"""Generate the openpyxl workbooks the deep round-trip tests open.

Run with `python -I make_openpyxl.py <output dir>`; needs openpyxl 3.1.
"""

import datetime
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import CellIsRule, ColorScaleRule, FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation


def styled(out: Path) -> None:
    book = Workbook()
    sheet = book.active
    sheet.title = "Vendite"
    sheet.sheet_properties.tabColor = "FF0070C0"
    headers = ["Prodotto", "Prezzo", "Sconto", "Data", "Quantità", "Totale"]
    for column, header in enumerate(headers, start=1):
        cell = sheet.cell(row=1, column=column, value=header)
        cell.font = Font(bold=True, color="FFFFFFFF", size=12, name="Arial")
        cell.fill = PatternFill("solid", fgColor="FF1F4E78")
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    rows = [
        ("Caffè", 1234.5, 0.125, datetime.date(2026, 10, 27), 3),
        ("Tè verde", 99.99, 0.05, datetime.date(2024, 2, 29), 10),
        ("Cioccolato & co.", 0.5, 0, datetime.date(2000, 1, 1), 7),
    ]
    for index, (name, price, discount, day, quantity) in enumerate(rows, start=2):
        sheet.cell(row=index, column=1, value=name)
        sheet.cell(row=index, column=2, value=price).number_format = '#,##0.00 "€"'
        sheet.cell(row=index, column=3, value=discount).number_format = "0.00%"
        sheet.cell(row=index, column=4, value=day).number_format = "dd/mm/yyyy"
        sheet.cell(row=index, column=5, value=quantity).number_format = "0"
        total = sheet.cell(row=index, column=6, value=f"=B{index}*E{index}*(1-C{index})")
        total.number_format = "#,##0.00 [$€-410]"
    sheet["F5"] = "=SUM(F2:F4)"
    sheet["F5"].number_format = "#,##0.00 €"
    sheet["F5"].font = Font(bold=True, italic=True, underline="single", color="FFC00000")
    sheet["A5"] = "Totale"
    sheet["G1"] = "Quando"
    sheet["G2"] = datetime.datetime(2026, 10, 27, 14, 30)
    sheet["G2"].number_format = "dd/mm/yyyy hh:mm"
    sheet["H2"] = 1.5
    sheet["H2"].number_format = "[h]:mm"
    sheet["I2"] = 42
    sheet["I2"].number_format = '"N. "0000'
    sheet["J2"] = True
    sheet["K2"] = "=1/0"
    sheet["L2"] = "=CONCATENATE(A2,\" - \",TEXT(B2,\"0.00\"))"
    thin = Side(style="thin", color="FF000000")
    medium = Side(style="medium", color="FFFF0000")
    dashed = Side(style="dashed", color="FF00FF00")
    double = Side(style="double", color="FF0000FF")
    sheet["B7"].border = Border(left=thin, right=medium, top=dashed, bottom=double)
    sheet["B7"] = "bordi"
    sheet["C7"].alignment = Alignment(horizontal="right", vertical="top", indent=2)
    sheet["C7"] = "rientro"
    sheet["D7"].alignment = Alignment(wrap_text=True)
    sheet["D7"] = "testo lungo che va a capo"
    sheet.merge_cells("A9:C9")
    sheet["A9"] = "Unito"
    sheet.merge_cells("E9:E11")
    sheet.column_dimensions["A"].width = 25
    sheet.column_dimensions["B"].width = 14.5
    sheet.column_dimensions["M"].hidden = True
    sheet.row_dimensions[1].height = 30
    sheet.row_dimensions[12].hidden = True
    sheet.freeze_panes = "B2"
    list_validation = DataValidation(type="list", formula1='"Sì,No,Forse"', allow_blank=True)
    list_validation.error = "Scegli dalla lista"
    list_validation.errorTitle = "Valore errato"
    list_validation.prompt = "Sì o no"
    list_validation.promptTitle = "Risposta"
    list_validation.showInputMessage = True
    list_validation.showErrorMessage = True
    sheet.add_data_validation(list_validation)
    list_validation.add("N2:N20")
    range_validation = DataValidation(type="list", formula1="$A$2:$A$4")
    sheet.add_data_validation(range_validation)
    range_validation.add("O2:O20")
    whole = DataValidation(type="whole", operator="between", formula1="1", formula2="100")
    whole.errorStyle = "warning"
    sheet.add_data_validation(whole)
    whole.add("E2:E4")
    sheet.conditional_formatting.add(
        "B2:B4",
        CellIsRule(operator="greaterThan", formula=["100"], fill=PatternFill("solid", bgColor="FFFFC7CE"), font=Font(color="FF9C0006")),
    )
    sheet.conditional_formatting.add(
        "C2:C4",
        ColorScaleRule(start_type="min", start_color="FFF8696B", end_type="max", end_color="FF63BE7B"),
    )
    sheet.conditional_formatting.add(
        "A2:A4",
        FormulaRule(formula=["$E2>5"], fill=PatternFill("solid", bgColor="FFFFEB9C")),
    )
    sheet["A2"].comment = Comment("Prodotto di punta\nseconda riga", "Mario Rossi")
    sheet["F5"].comment = Comment("Somma dei totali", "Anna")

    hidden = book.create_sheet("Nascosto")
    hidden.sheet_state = "hidden"
    hidden.sheet_properties.tabColor = "FF00B050"
    hidden["A1"] = 21
    summary = book.create_sheet("Riepilogo")
    summary["A1"] = "=Nascosto!A1*2"
    summary["A2"] = "=SUM(Vendite!F2:F4)"
    summary["A3"] = "=Aliquota*100"
    summary["A4"] = "=COUNTIF(Vendite!E2:E4,\">5\")"
    book.defined_names["Aliquota"] = DefinedName("Aliquota", attr_text="Nascosto!$A$1")
    book.save(out / "openpyxl_styled.xlsx")


def plain(out: Path) -> None:
    """A write-only workbook, as data exports produce: inline everything, no styles."""
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Export")
    sheet.append(["id", "nome", "importo", "attivo", "data"])
    for index in range(1, 201):
        sheet.append([index, f"Riga {index}", index * 1.25, index % 2 == 0, datetime.date(2026, 1, 1) + datetime.timedelta(days=index)])
    sheet.append(["=SUM(A2:A201)", None, "=SUM(C2:C201)"])
    book.save(out / "openpyxl_plain.xlsx")


if __name__ == "__main__":
    target = Path(sys.argv[1])
    target.mkdir(parents=True, exist_ok=True)
    styled(target)
    plain(target)
