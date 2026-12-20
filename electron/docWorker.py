#!/usr/bin/env python3
"""
Gravity Studio Local Document & OCR Worker (100% offline, zero cloud calls).
Streams newline-delimited JSON events:
  {"type": "progress", "stage": "...", "percent": 0-100, "page": 1, "totalPages": 1, "message": "..."}
  {"type": "result", "ok": true|false, ...}
"""

import argparse
import io
import json
import math
import os
import shutil
import sys
import traceback
import zipfile
from pathlib import Path


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def progress(stage, percent, message, page=None, total_pages=None):
    evt = {
        "type": "progress",
        "stage": stage,
        "percent": max(0, min(100, int(round(percent)))),
        "message": message,
    }
    if page is not None:
        evt["page"] = int(page)
    if total_pages is not None:
        evt["totalPages"] = int(total_pages)
    emit(evt)


def cmd_health(_args):
    packages = {}
    missing = []
    checks = [
        ("rapidocr_onnxruntime", "rapidocr-onnxruntime"),
        ("onnxruntime", "onnxruntime"),
        ("pypdfium2", "pypdfium2"),
        ("pypdf", "pypdf"),
        ("reportlab", "reportlab"),
        ("openpyxl", "openpyxl"),
        ("docx", "python-docx"),
        ("PIL", "Pillow"),
    ]
    for mod_name, pkg_name in checks:
        try:
            mod = __import__(mod_name)
            ver = getattr(mod, "__version__", None)
            if not ver and mod_name == "pypdfium2":
                ver = getattr(getattr(mod, "version", None), "PYPDFIUM_INFO", None) or "installed"
            packages[pkg_name] = str(ver or "installed")
        except Exception as exc:
            packages[pkg_name] = None
            missing.append(f"{pkg_name}: {exc}")
    emit({
        "type": "result",
        "ok": len(missing) == 0,
        "python": sys.version.split()[0],
        "executable": sys.executable,
        "packages": packages,
        "missingPackages": missing,
    })


def _compute_image_quality_stats(pil_img):
    """Lightweight blur/contrast heuristic to flag poor-quality scans honestly."""
    try:
        import numpy as np
        gray = pil_img.convert("L")
        arr = np.asarray(gray, dtype=np.float32)
        if arr.size == 0:
            return {"contrast": 0.0, "edgeStrength": 0.0, "lowQuality": True}
        contrast = float(arr.std())
        if arr.shape[0] > 2 and arr.shape[1] > 2:
            # Laplacian variance proxy for sharpness
            lap = (
                -4.0 * arr[1:-1, 1:-1]
                + arr[:-2, 1:-1]
                + arr[2:, 1:-1]
                + arr[1:-1, :-2]
                + arr[1:-1, 2:]
            )
            edge_var = float(lap.var())
        else:
            edge_var = 0.0
        low_quality = contrast < 20.0 or edge_var < 60.0
        return {
            "contrast": round(contrast, 2),
            "sharpness": round(edge_var, 2),
            "lowQuality": low_quality,
        }
    except Exception:
        return {"contrast": None, "sharpness": None, "lowQuality": False}


def _ocr_single_pil_image(ocr_engine, pil_img, threshold=0.72):
    import numpy as np
    rgb = pil_img.convert("RGB")
    quality = _compute_image_quality_stats(rgb)
    arr = np.asarray(rgb)
    raw_result, _elapse = ocr_engine(arr)
    lines = []
    confidences = []
    if raw_result:
        # Sort top-to-bottom then left-to-right for reading order
        def sort_key(item):
            box = item[0]
            try:
                y = min(pt[1] for pt in box)
                x = min(pt[0] for pt in box)
                return (round(y / 14.0), x)
            except Exception:
                return (0, 0)

        for item in sorted(raw_result, key=sort_key):
            box, text, score = item[0], str(item[1] or "").strip(), float(item[2] or 0.0)
            if not text:
                continue
            conf = round(max(0.0, min(1.0, score)), 4)
            confidences.append(conf)
            lines.append({
                "text": text,
                "confidence": conf,
                "box": [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in box],
            })

    full_text = "\n".join(line["text"] for line in lines)
    avg_conf = round(sum(confidences) / len(confidences), 4) if confidences else 0.0
    warnings = []
    if len(lines) == 0:
        warnings.append("No text detected on this page (it may be blank, very blurry, or rotated).")
    elif avg_conf < threshold:
        warnings.append(
            f"Low recognition confidence ({int(round(avg_conf * 100))}% average). Review the extracted text carefully."
        )
    if quality.get("lowQuality") and (len(lines) == 0 or avg_conf < max(threshold, 0.85)):
        warnings.append(
            f"Scan quality appears low (contrast={quality.get('contrast')}, sharpness={quality.get('sharpness')})."
        )
    low_conf = len(lines) == 0 or avg_conf < threshold or (
        quality.get("lowQuality") and avg_conf < 0.82
    )
    return {
        "width": rgb.width,
        "height": rgb.height,
        "text": full_text,
        "lineCount": len(lines),
        "averageConfidence": avg_conf,
        "lowConfidence": low_conf,
        "quality": quality,
        "warnings": warnings,
        "lines": lines,
    }


def _build_searchable_pdf(pages_with_images, output_path, dpi):
    """Build a real searchable PDF: raster page image + invisible selectable OCR text layer."""
    from reportlab.pdfgen import canvas as rl_canvas
    from reportlab.lib.utils import ImageReader
    from pypdf import PdfReader

    scale = 72.0 / float(dpi or 200)
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    c = rl_canvas.Canvas(str(out_p))
    c.setTitle(out_p.stem)
    c.setAuthor("Gravity Studio Local OCR")

    for page_info, pil_img in pages_with_images:
        pw = max(1.0, page_info["width"] * scale)
        ph = max(1.0, page_info["height"] * scale)
        c.setPageSize((pw, ph))

        buf = io.BytesIO()
        pil_img.convert("RGB").save(buf, format="JPEG", quality=88)
        buf.seek(0)
        c.drawImage(ImageReader(buf), 0, 0, width=pw, height=ph)

        # Invisible selectable text overlay (PDF text render mode 3)
        for line in page_info.get("lines", []):
            txt = str(line.get("text") or "").strip()
            box = line.get("box") or []
            if not txt or len(box) < 4:
                continue
            try:
                xs = [p[0] for p in box]
                ys = [p[1] for p in box]
                x0 = min(xs) * scale
                x1 = max(xs) * scale
                y_top = min(ys) * scale
                y_bot = max(ys) * scale
                box_w = max(2.0, x1 - x0)
                box_h = max(4.0, y_bot - y_top)
                font_size = max(4.0, min(72.0, box_h * 0.85))
                baseline_y = max(0.0, ph - y_bot + box_h * 0.12)

                text_obj = c.beginText()
                text_obj.setTextRenderMode(3)  # Invisible, searchable, selectable
                text_obj.setFont("Helvetica", font_size)
                text_obj.setTextOrigin(x0, baseline_y)
                est_w = c.stringWidth(txt, "Helvetica", font_size)
                if est_w > 0:
                    h_scale = max(25.0, min(300.0, (box_w / est_w) * 100.0))
                    text_obj.setHorizScale(h_scale)
                safe_txt = txt.encode("latin-1", "replace").decode("latin-1")
                text_obj.textOut(safe_txt)
                c.drawText(text_obj)
            except Exception:
                continue
        c.showPage()

    c.save()

    # Reopen & verify real extractable text layer
    reader = PdfReader(str(out_p))
    verified_pages = len(reader.pages)
    extracted_preview = "\n".join((p.extract_text() or "") for p in reader.pages).strip()
    return {
        "path": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "pageCount": verified_pages,
        "extractableChars": len(extracted_preview),
        "verified": verified_pages == len(pages_with_images),
    }


def cmd_ocr(args):
    from rapidocr_onnxruntime import RapidOCR
    from PIL import Image

    input_path = Path(args.input).resolve()
    if not input_path.exists():
        emit({"type": "result", "ok": False, "error": f"Input file not found: {input_path}"})
        return

    ext = input_path.suffix.lower()
    dpi = max(100, min(350, int(args.dpi or 200)))
    threshold = float(args.low_confidence_threshold or 0.72)

    progress("init", 5, "Loading local offline OCR engine...")
    ocr_engine = RapidOCR()

    pages_out = []
    pages_for_pdf = []
    keep_images = bool(args.export_pdf)

    if ext == ".pdf":
        import pypdfium2 as pdfium
        pdf = pdfium.PdfDocument(str(input_path))
        total_pages = len(pdf)
        if total_pages == 0:
            emit({"type": "result", "ok": False, "error": "PDF contains 0 pages."})
            return
        scale = dpi / 72.0
        for idx in range(total_pages):
            page_num = idx + 1
            pct = 10 + ((idx) / total_pages) * 75
            progress("ocr", pct, f"Running offline OCR on page {page_num} of {total_pages}...", page_num, total_pages)
            page = pdf[idx]
            bitmap = page.render(scale=scale)
            pil_img = bitmap.to_pil().convert("RGB")
            page_res = _ocr_single_pil_image(ocr_engine, pil_img, threshold=threshold)
            page_res["page"] = page_num
            pages_out.append(page_res)
            if keep_images:
                pages_for_pdf.append((page_res, pil_img))
            page.close()
        pdf.close()
    elif ext in (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"):
        progress("ocr", 25, f"Running offline OCR on {input_path.name}...", 1, 1)
        pil_img = Image.open(str(input_path)).convert("RGB")
        page_res = _ocr_single_pil_image(ocr_engine, pil_img, threshold=threshold)
        page_res["page"] = 1
        pages_out.append(page_res)
        if keep_images:
            pages_for_pdf.append((page_res, pil_img))
    else:
        emit({"type": "result", "ok": False, "error": f"Unsupported OCR input format: {ext}"})
        return

    combined_text = "\n\n".join(
        f"=== Page {p['page']} ===\n{p['text']}".strip() for p in pages_out
    ).strip()
    non_empty_confs = [p["averageConfidence"] for p in pages_out if p["lineCount"] > 0]
    overall_conf = round(sum(non_empty_confs) / len(non_empty_confs), 4) if non_empty_confs else 0.0
    all_warnings = []
    for p in pages_out:
        for w in p.get("warnings", []):
            all_warnings.append(f"Page {p['page']}: {w}")
    low_confidence = any(p["lowConfidence"] for p in pages_out)

    exported_text = None
    if args.export_text:
        progress("export_text", 88, "Saving extracted text file...")
        txt_path = Path(args.export_text).resolve()
        txt_path.parent.mkdir(parents=True, exist_ok=True)
        txt_path.write_text(combined_text + "\n", encoding="utf-8")
        exported_text = {"path": str(txt_path), "sizeBytes": txt_path.stat().st_size}

    exported_pdf = None
    if args.export_pdf:
        progress("export_pdf", 93, "Building searchable PDF with invisible text layer...")
        pdf_path = Path(args.export_pdf).resolve()
        exported_pdf = _build_searchable_pdf(pages_for_pdf, str(pdf_path), dpi)

    progress("done", 100, f"OCR finished ({len(pages_out)} page{'s' if len(pages_out) != 1 else ''}).", len(pages_out), len(pages_out))
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(input_path),
        "pageCount": len(pages_out),
        "averageConfidence": overall_conf,
        "lowConfidence": low_confidence,
        "warnings": all_warnings,
        "text": combined_text,
        "pages": pages_out,
        "exportedText": exported_text,
        "exportedPdf": exported_pdf,
        "engine": "rapidocr-onnxruntime (local offline)",
    })


def cmd_pdf_extract(args):
    from pypdf import PdfReader
    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"PDF not found: {p}"})
        return
    reader = PdfReader(str(p))
    pages = []
    empty_pages = 0
    for idx, page in enumerate(reader.pages):
        txt = (page.extract_text() or "").strip()
        if len(txt) < 10:
            empty_pages += 1
        pages.append({"page": idx + 1, "text": txt, "charCount": len(txt)})
    combined = "\n\n".join(f"=== Page {pg['page']} ===\n{pg['text']}".strip() for pg in pages).strip()
    likely_scanned = len(pages) > 0 and empty_pages == len(pages)
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "pageCount": len(pages),
        "emptyPages": empty_pages,
        "likelyScanned": likely_scanned,
        "recommendation": "This PDF looks scanned/image-only. Run OCR to extract text." if likely_scanned else "",
        "text": combined,
        "pages": pages,
    })


def cmd_pdf_create(args):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image as RLImage
    from pypdf import PdfReader

    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("GTitle", parent=styles["Title"], textColor=colors.HexColor("#0B57D0"), fontSize=20, spaceAfter=8)
    subtitle_style = ParagraphStyle("GSub", parent=styles["Normal"], textColor=colors.HexColor("#444746"), fontSize=11, spaceAfter=14)
    h_style = ParagraphStyle("GH", parent=styles["Heading2"], textColor=colors.HexColor("#1F1F1F"), fontSize=13, spaceBefore=12, spaceAfter=6)
    body_style = ParagraphStyle("GBody", parent=styles["Normal"], fontSize=10, leading=14, spaceAfter=6)

    def esc(val):
        s = str(val if val is not None else "")
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    story = []
    if spec.get("title"):
        story.append(Paragraph(esc(spec["title"]), title_style))
    if spec.get("subtitle"):
        story.append(Paragraph(esc(spec["subtitle"]), subtitle_style))

    for sec in spec.get("sections", []):
        if sec.get("heading"):
            story.append(Paragraph(esc(sec["heading"]), h_style))
        for para in sec.get("paragraphs", []):
            story.append(Paragraph(esc(para), body_style))
        for bullet in sec.get("bullets", []):
            story.append(Paragraph(f"&bull;&nbsp;{esc(bullet)}", body_style))
        tbl = sec.get("table")
        if tbl and tbl.get("headers"):
            rows = [[Paragraph(f"<b>{esc(h)}</b>", body_style) for h in tbl["headers"]]]
            for r in tbl.get("rows", []):
                rows.append([Paragraph(esc(cell), body_style) for cell in r])
            t = Table(rows, repeatRows=1)
            t.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#D3E3FD")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#041E49")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#C4C7C5")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFD")]),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]))
            story.append(Spacer(1, 4))
            story.append(t)
            story.append(Spacer(1, 8))
        img_path = sec.get("imagePath")
        if img_path and Path(img_path).exists():
            max_w = float(sec.get("imageWidthInches") or 6.2) * inch
            from PIL import Image as PILImg
            with PILImg.open(img_path) as im:
                iw, ih = im.size
            ratio = ih / float(iw or 1)
            story.append(Spacer(1, 6))
            story.append(RLImage(str(img_path), width=max_w, height=min(max_w * ratio, 4.5 * inch)))
            story.append(Spacer(1, 6))

    if not story:
        story.append(Paragraph("Empty document", body_style))

    def draw_footer(canvas_obj, doc):
        canvas_obj.saveState()
        canvas_obj.setFont("Helvetica", 8)
        canvas_obj.setFillColor(colors.HexColor("#5F6368"))
        canvas_obj.drawString(0.65 * inch, 0.4 * inch, str(spec.get("footer") or "Generated by Gravity Studio"))
        canvas_obj.drawRightString(letter[0] - 0.65 * inch, 0.4 * inch, f"Page {doc.page}")
        canvas_obj.restoreState()

    doc = SimpleDocTemplate(
        str(out_p),
        pagesize=letter,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=str(spec.get("title") or out_p.stem),
    )
    doc.build(story, onFirstPage=draw_footer, onLaterPages=draw_footer)

    reader = PdfReader(str(out_p))
    extracted = "\n".join((pg.extract_text() or "") for pg in reader.pages)
    emit({
        "type": "result",
        "ok": True,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "pageCount": len(reader.pages),
        "extractableChars": len(extracted.strip()),
    })


def cmd_xlsx_create(args):
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)

    wb = Workbook()
    wb.remove(wb.active)
    thin = Side(border_style="thin", color="C4C7C5")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    header_fill = PatternFill(start_color="0B57D0", end_color="0B57D0", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)

    for sh_spec in spec.get("sheets", []):
        title = str(sh_spec.get("name") or "Sheet1")[:31]
        ws = wb.create_sheet(title=title)
        headers = sh_spec.get("headers") or []
        row_offset = 1
        if headers:
            ws.append(headers)
            for col_idx in range(1, len(headers) + 1):
                cell = ws.cell(row=1, column=col_idx)
                cell.fill = header_fill
                cell.font = header_font
                cell.alignment = Alignment(horizontal="left", vertical="center")
                cell.border = border
            row_offset = 2

        for r_idx, row_vals in enumerate(sh_spec.get("rows") or [], start=row_offset):
            ws.append(row_vals)
            for c_idx in range(1, len(row_vals) + 1):
                cell = ws.cell(row=r_idx, column=c_idx)
                cell.border = border
                if isinstance(cell.value, str) and cell.value.startswith("="):
                    cell.font = Font(bold=True, color="0B57D0")

        # Optional explicit formulas list: [{"cell":"C10","formula":"=SUM(C2:C9)","numberFormat":"$#,##0.00"}]
        for fspec in sh_spec.get("formulas") or []:
            cell = ws[str(fspec["cell"])]
            cell.value = str(fspec["formula"])
            cell.font = Font(bold=True, color="0B57D0")
            cell.border = border
            if fspec.get("numberFormat"):
                cell.number_format = str(fspec["numberFormat"])

        # Apply number formats by column index or letter
        for col_key, fmt in (sh_spec.get("columnFormats") or {}).items():
            for row_num in range(row_offset, ws.max_row + 1):
                ws[f"{col_key}{row_num}"].number_format = str(fmt)

        # Auto-size columns safely
        for col_idx in range(1, ws.max_column + 1):
            letter_col = get_column_letter(col_idx)
            max_len = 10
            for r in range(1, ws.max_row + 1):
                v = ws.cell(row=r, column=col_idx).value
                if v is not None:
                    s = str(v)
                    max_len = max(max_len, min(42, len(s) + 3))
            ws.column_dimensions[letter_col].width = max_len

    if not wb.sheetnames:
        wb.create_sheet(title="Sheet1")

    wb.save(str(out_p))

    # Reopen & validate
    check = load_workbook(str(out_p), data_only=False)
    formula_count = 0
    for name in check.sheetnames:
        ws = check[name]
        for row in ws.iter_rows(values_only=True):
            for val in row:
                if isinstance(val, str) and val.startswith("="):
                    formula_count += 1
    emit({
        "type": "result",
        "ok": True,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "sheets": check.sheetnames,
        "formulaCount": formula_count,
    })


def cmd_xlsx_read(args):
    from openpyxl import load_workbook
    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"XLSX not found: {p}"})
        return
    wb = load_workbook(str(p), data_only=False)
    sheets = []
    formula_count = 0
    for name in wb.sheetnames:
        ws = wb[name]
        rows = []
        for r in ws.iter_rows(values_only=True):
            row_list = [None if v is None else (v if isinstance(v, (int, float, bool)) else str(v)) for v in r]
            for v in row_list:
                if isinstance(v, str) and v.startswith("="):
                    formula_count += 1
            rows.append(row_list)
        sheets.append({"name": name, "rowCount": ws.max_row, "colCount": ws.max_column, "rows": rows[:200]})
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "sheetNames": wb.sheetnames,
        "formulaCount": formula_count,
        "sheets": sheets,
    })


def cmd_docx_create(args):
    from docx import Document
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()
    if spec.get("title"):
        doc.add_heading(str(spec["title"]), level=0)
    if spec.get("subtitle"):
        doc.add_paragraph(str(spec["subtitle"]))
    for sec in spec.get("sections", []):
        if sec.get("heading"):
            doc.add_heading(str(sec["heading"]), level=int(sec.get("level") or 1))
        for para in sec.get("paragraphs", []):
            doc.add_paragraph(str(para))
        for bullet in sec.get("bullets", []):
            doc.add_paragraph(str(bullet), style="List Bullet")
        tbl = sec.get("table")
        if tbl and tbl.get("headers"):
            t = doc.add_table(rows=1, cols=len(tbl["headers"]))
            t.style = "Table Grid"
            hdr_cells = t.rows[0].cells
            for i, h in enumerate(tbl["headers"]):
                hdr_cells[i].text = str(h)
            for row in tbl.get("rows", []):
                cells = t.add_row().cells
                for i, v in enumerate(row):
                    if i < len(cells):
                        cells[i].text = str(v)
    doc.save(str(out_p))
    # Verify reopen
    check = Document(str(out_p))
    emit({
        "type": "result",
        "ok": True,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "paragraphCount": len(check.paragraphs),
        "tableCount": len(check.tables),
    })


def cmd_docx_edit(args):
    from docx import Document
    in_p = Path(args.input).resolve()
    if not in_p.exists():
        emit({"type": "result", "ok": False, "error": f"DOCX not found: {in_p}"})
        return
    out_p = Path(args.output or args.input).resolve()
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    doc = Document(str(in_p))
    replacements_made = 0
    for rep in spec.get("replacements", []):
        find_s = str(rep.get("find") or "")
        repl_s = str(rep.get("replace") or "")
        if not find_s:
            continue
        for p in doc.paragraphs:
            if find_s in p.text:
                p.text = p.text.replace(find_s, repl_s)
                replacements_made += 1
        for tbl in doc.tables:
            for row in tbl.rows:
                for cell in row.cells:
                    if find_s in cell.text:
                        cell.text = cell.text.replace(find_s, repl_s)
                        replacements_made += 1
    if spec.get("appendHeading"):
        doc.add_heading(str(spec["appendHeading"]), level=2)
    for para in spec.get("appendParagraphs", []):
        doc.add_paragraph(str(para))
    doc.save(str(out_p))
    check = Document(str(out_p))
    emit({
        "type": "result",
        "ok": True,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "replacementsMade": replacements_made,
        "paragraphCount": len(check.paragraphs),
    })


def cmd_docx_read(args):
    from docx import Document
    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"DOCX not found: {p}"})
        return
    doc = Document(str(p))
    paragraphs = [pg.text for pg in doc.paragraphs if pg.text.strip()]
    tables = []
    for tbl in doc.tables:
        tables.append([[c.text for c in row.cells] for row in tbl.rows])
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "text": "\n".join(paragraphs),
        "paragraphCount": len(paragraphs),
        "tables": tables,
    })


def cmd_zip_create(args):
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    out_p = Path(args.output).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    added = []
    with zipfile.ZipFile(str(out_p), "w", zipfile.ZIP_DEFLATED) as zf:
        for item in spec.get("files", []):
            src = Path(item).resolve()
            if src.is_file():
                zf.write(str(src), arcname=src.name)
                added.append(src.name)
            elif src.is_dir():
                for child in src.rglob("*"):
                    if child.is_file():
                        arc = str(child.relative_to(src.parent)).replace("\\", "/")
                        zf.write(str(child), arcname=arc)
                        added.append(arc)
    with zipfile.ZipFile(str(out_p), "r") as zf:
        bad = zf.testzip()
        names = zf.namelist()
    emit({
        "type": "result",
        "ok": bad is None,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "entries": names,
        "corruptEntry": bad,
    })


def cmd_zip_extract(args):
    in_p = Path(args.input).resolve()
    dest = Path(args.output).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    extracted = []
    rejected = []
    with zipfile.ZipFile(str(in_p), "r") as zf:
        for info in zf.infolist():
            target = (dest / info.filename).resolve()
            if not str(target).startswith(str(dest) + os.sep) and target != dest:
                rejected.append(info.filename)
                continue
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(info, "r") as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                extracted.append(info.filename)
    emit({
        "type": "result",
        "ok": len(rejected) == 0,
        "outputDir": str(dest),
        "extracted": extracted,
        "rejectedUnsafe": rejected,
    })


def cmd_batch(args):
    from PIL import Image
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    op = str(spec.get("operation") or "").strip().lower()
    items = spec.get("items") or []
    results = []
    succeeded = 0
    failed = 0
    for item in items:
        try:
            if op == "rename":
                src = Path(item["src"]).resolve()
                dst = Path(item["dst"]).resolve()
                dst.parent.mkdir(parents=True, exist_ok=True)
                src.rename(dst)
                results.append({"item": str(src), "ok": True, "outputPath": str(dst)})
                succeeded += 1
            elif op == "image_convert":
                src = Path(item["src"]).resolve()
                dst = Path(item["dst"]).resolve()
                dst.parent.mkdir(parents=True, exist_ok=True)
                im = Image.open(str(src)).convert("RGB")
                im.save(str(dst))
                results.append({"item": str(src), "ok": True, "outputPath": str(dst)})
                succeeded += 1
            elif op == "image_resize":
                src = Path(item["src"]).resolve()
                dst = Path(item["dst"]).resolve()
                w = int(item.get("width") or 0)
                h = int(item.get("height") or 0)
                dst.parent.mkdir(parents=True, exist_ok=True)
                im = Image.open(str(src))
                im = im.resize((w, h))
                im.save(str(dst))
                results.append({"item": str(src), "ok": True, "outputPath": str(dst)})
                succeeded += 1
            else:
                raise ValueError(f"Unsupported batch operation: {op}")
        except Exception as exc:
            results.append({"item": str(item.get("src") if isinstance(item, dict) else item), "ok": False, "error": str(exc)})
            failed += 1
    emit({
        "type": "result",
        "ok": failed == 0,
        "partial": succeeded > 0 and failed > 0,
        "succeeded": succeeded,
        "failed": failed,
        "results": results,
    })


def main():
    parser = argparse.ArgumentParser(description="Gravity Studio Local Doc/OCR Worker")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("health")

    p_ocr = sub.add_parser("ocr")
    p_ocr.add_argument("--input", required=True)
    p_ocr.add_argument("--dpi", type=int, default=200)
    p_ocr.add_argument("--low-confidence-threshold", type=float, default=0.72)
    p_ocr.add_argument("--export-text", default="")
    p_ocr.add_argument("--export-pdf", default="")

    p_pe = sub.add_parser("pdf-extract")
    p_pe.add_argument("--input", required=True)

    p_pc = sub.add_parser("pdf-create")
    p_pc.add_argument("--spec", required=True)
    p_pc.add_argument("--output", required=True)

    p_xc = sub.add_parser("xlsx-create")
    p_xc.add_argument("--spec", required=True)
    p_xc.add_argument("--output", required=True)

    p_xr = sub.add_parser("xlsx-read")
    p_xr.add_argument("--input", required=True)

    p_dc = sub.add_parser("docx-create")
    p_dc.add_argument("--spec", required=True)
    p_dc.add_argument("--output", required=True)

    p_de = sub.add_parser("docx-edit")
    p_de.add_argument("--input", required=True)
    p_de.add_argument("--spec", required=True)
    p_de.add_argument("--output", default="")

    p_dr = sub.add_parser("docx-read")
    p_dr.add_argument("--input", required=True)

    p_zc = sub.add_parser("zip-create")
    p_zc.add_argument("--spec", required=True)
    p_zc.add_argument("--output", required=True)

    p_ze = sub.add_parser("zip-extract")
    p_ze.add_argument("--input", required=True)
    p_ze.add_argument("--output", required=True)

    p_ba = sub.add_parser("batch")
    p_ba.add_argument("--spec", required=True)

    args = parser.parse_args()
    handlers = {
        "health": cmd_health,
        "ocr": cmd_ocr,
        "pdf-extract": cmd_pdf_extract,
        "pdf-create": cmd_pdf_create,
        "xlsx-create": cmd_xlsx_create,
        "xlsx-read": cmd_xlsx_read,
        "docx-create": cmd_docx_create,
        "docx-edit": cmd_docx_edit,
        "docx-read": cmd_docx_read,
        "zip-create": cmd_zip_create,
        "zip-extract": cmd_zip_extract,
        "batch": cmd_batch,
    }
    try:
        handlers[args.cmd](args)
    except Exception as exc:
        emit({
            "type": "result",
            "ok": False,
            "error": str(exc),
            "trace": traceback.format_exc()[-1200:],
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
