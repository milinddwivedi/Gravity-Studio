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


def _compute_sheet_summary(ws, max_unique=25):
    """Compute full-sheet header & column summaries across ALL rows (never truncated)."""
    rows_raw = list(ws.iter_rows(values_only=True))
    if not rows_raw:
        return {"headers": [], "columnSummaries": [], "totalRows": 0}
    header_row = rows_raw[0]
    headers = [str(v).strip() if v is not None else f"Col{i+1}" for i, v in enumerate(header_row)]
    data_rows = rows_raw[1:]
    col_summaries = []
    for c_idx in range(min(len(headers), 30)):
        col_name = headers[c_idx]
        non_empty = []
        numeric_vals = []
        seen = {}
        for r in data_rows:
            if c_idx >= len(r):
                continue
            v = r[c_idx]
            if v is None or (isinstance(v, str) and not v.strip()):
                continue
            non_empty.append(v)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                numeric_vals.append(float(v))
            s = str(v).strip()
            if len(seen) <= max_unique + 5:
                seen[s] = seen.get(s, 0) + 1
        entry = {"column": col_name, "nonEmpty": len(non_empty), "distinct": len(seen)}
        if numeric_vals and len(numeric_vals) >= max(1, int(len(non_empty) * 0.7)):
            entry["type"] = "number"
            entry["min"] = round(min(numeric_vals), 4)
            entry["max"] = round(max(numeric_vals), 4)
            entry["sum"] = round(sum(numeric_vals), 4)
        elif 0 < len(seen) <= max_unique:
            entry["type"] = "categorical"
            top = sorted(seen.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
            entry["topValues"] = [{"value": k[:80], "count": cnt} for k, cnt in top]
        else:
            entry["type"] = "text"
            entry["sampleValues"] = [str(x)[:80] for x in list(seen.keys())[:5]]
        col_summaries.append(entry)
    return {"headers": headers, "columnSummaries": col_summaries, "totalRows": len(rows_raw)}


def cmd_xlsx_read(args):
    from openpyxl import load_workbook
    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"XLSX not found: {p}"})
        return
    max_rows = max(10, min(2000, int(getattr(args, "max_rows", 350) or 350)))
    query_terms = []
    raw_query = getattr(args, "query", "") or ""
    if raw_query:
        try:
            parsed_q = json.loads(raw_query)
            if isinstance(parsed_q, list):
                query_terms = [str(t).strip().lower() for t in parsed_q if str(t).strip()][:20]
        except Exception:
            query_terms = [t.strip().lower() for t in raw_query.split(",") if t.strip()][:20]

    wb_f = load_workbook(str(p), data_only=False)
    wb_v = None
    try:
        wb_v = load_workbook(str(p), data_only=True)
    except Exception:
        wb_v = None

    sheets = []
    formula_count = 0
    total_rows_all = 0
    for name in wb_f.sheetnames:
        ws = wb_f[name]
        ws_v = wb_v[name] if (wb_v is not None and name in wb_v.sheetnames) else None
        raw_rows = list(ws.iter_rows(values_only=True))
        val_rows = list(ws_v.iter_rows(values_only=True)) if ws_v is not None else None
        summary = _compute_sheet_summary(ws)
        total_rows_all += len(raw_rows)
        sample_rows = []
        matched_rows = []
        sheet_formulas = 0

        for r_idx, r in enumerate(raw_rows):
            vr = val_rows[r_idx] if (val_rows is not None and r_idx < len(val_rows)) else None
            row_list = []
            for c_idx, v in enumerate(r):
                if v is None:
                    row_list.append(None)
                elif isinstance(v, str) and v.startswith("="):
                    formula_count += 1
                    sheet_formulas += 1
                    cached = vr[c_idx] if (vr is not None and c_idx < len(vr)) else None
                    if cached is not None and str(cached) != v:
                        row_list.append(f"{v} ({cached})")
                    else:
                        row_list.append(v)
                elif isinstance(v, (int, float, bool)):
                    row_list.append(v)
                else:
                    row_list.append(str(v))

            if r_idx < max_rows:
                sample_rows.append(row_list)
            if query_terms and r_idx > 0 and len(matched_rows) < 40:
                hay = " ".join(str(x) for x in row_list if x is not None).lower()
                if any(qt in hay for qt in query_terms):
                    matched_rows.append({"excelRow": r_idx + 1, "values": row_list})

        sheets.append({
            "name": name,
            "rowCount": len(raw_rows),
            "colCount": ws.max_column or 0,
            "formulaCount": sheet_formulas,
            "headers": summary["headers"],
            "columnSummaries": summary["columnSummaries"],
            "matchedRows": matched_rows,
            "rows": sample_rows,
            "truncated": len(raw_rows) > max_rows,
        })
    wb_f.close()
    if wb_v is not None:
        wb_v.close()
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "sheetNames": [s["name"] for s in sheets],
        "totalRows": total_rows_all,
        "formulaCount": formula_count,
        "sheets": sheets,
    })


def cmd_xlsx_edit(args):
    from openpyxl import load_workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter

    in_p = Path(args.input).resolve()
    if not in_p.exists():
        emit({"type": "result", "ok": False, "error": f"XLSX not found: {in_p}"})
        return
    out_p = Path(args.output or args.input).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))

    wb = load_workbook(str(in_p), data_only=False)
    thin = Side(border_style="thin", color="C4C7C5")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    header_fill = PatternFill(start_color="0B57D0", end_color="0B57D0", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)

    changes = {"cellsUpdated": 0, "rowsAppended": 0, "sheetsAdded": 0, "sheetsDeleted": 0}

    for sname in spec.get("deleteSheets") or []:
        if sname in wb.sheetnames and len(wb.sheetnames) > 1:
            del wb[sname]
            changes["sheetsDeleted"] += 1

    for u in spec.get("updateCells") or []:
        sname = str(u.get("sheet") or wb.sheetnames[0])
        if sname not in wb.sheetnames:
            continue
        ws = wb[sname]
        cell = ws[str(u["cell"])]
        cell.value = u.get("value")
        if u.get("numberFormat"):
            cell.number_format = str(u["numberFormat"])
        if isinstance(cell.value, str) and cell.value.startswith("="):
            cell.font = Font(bold=True, color="0B57D0")
        changes["cellsUpdated"] += 1

    for app in spec.get("appendRows") or []:
        sname = str(app.get("sheet") or wb.sheetnames[0])
        if sname not in wb.sheetnames:
            continue
        ws = wb[sname]
        for row_vals in app.get("rows") or []:
            ws.append(row_vals)
            changes["rowsAppended"] += 1

    for sh_spec in spec.get("addSheets") or []:
        title = str(sh_spec.get("name") or "NewSheet")[:31]
        if title in wb.sheetnames:
            if sh_spec.get("replace"):
                del wb[title]
            else:
                title = f"{title[:27]}_new"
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
        for fspec in sh_spec.get("formulas") or []:
            cell = ws[str(fspec["cell"])]
            cell.value = str(fspec["formula"])
            cell.font = Font(bold=True, color="0B57D0")
            cell.border = border
            if fspec.get("numberFormat"):
                cell.number_format = str(fspec["numberFormat"])
        for col_key, fmt in (sh_spec.get("columnFormats") or {}).items():
            for row_num in range(row_offset, ws.max_row + 1):
                ws[f"{col_key}{row_num}"].number_format = str(fmt)
        for col_idx in range(1, ws.max_column + 1):
            letter_col = get_column_letter(col_idx)
            max_len = 10
            for r in range(1, ws.max_row + 1):
                v = ws.cell(row=r, column=col_idx).value
                if v is not None:
                    max_len = max(max_len, min(42, len(str(v)) + 3))
            ws.column_dimensions[letter_col].width = max_len
        changes["sheetsAdded"] += 1

    wb.save(str(out_p))
    wb.close()

    # Reopen & validate
    check = load_workbook(str(out_p), data_only=False)
    formula_count = 0
    row_counts = {}
    for name in check.sheetnames:
        ws = check[name]
        row_counts[name] = ws.max_row
        for row in ws.iter_rows(values_only=True):
            for val in row:
                if isinstance(val, str) and val.startswith("="):
                    formula_count += 1
    sheets_out = list(check.sheetnames)
    check.close()
    emit({
        "type": "result",
        "ok": True,
        "outputPath": str(out_p),
        "sizeBytes": out_p.stat().st_size,
        "sheets": sheets_out,
        "rowCounts": row_counts,
        "formulaCount": formula_count,
        "changes": changes,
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


def cmd_pdf_inspect(args):
    """Deep PDF inspection: selectable text + embedded image count + rendered visual pages + offline OCR on visual/scanned pages."""
    import base64
    from pypdf import PdfReader
    import pypdfium2 as pdfium

    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"PDF not found: {p}"})
        return

    max_visual = max(0, min(8, int(args.max_visual_pages if args.max_visual_pages is not None else 4)))
    dpi = max(100, min(240, int(args.dpi or 150)))
    ocr_visual = str(args.ocr_visual or "1").strip().lower() not in ("0", "false", "no")

    reader = PdfReader(str(p))
    total_pages = len(reader.pages)
    if total_pages == 0:
        emit({"type": "result", "ok": False, "error": "PDF contains 0 pages."})
        return

    pages = []
    empty_pages = 0
    total_images = 0
    visual_candidates = []

    for idx, page in enumerate(reader.pages):
        page_num = idx + 1
        try:
            txt = (page.extract_text() or "").strip()
        except Exception:
            txt = ""
        try:
            img_count = len(page.images)
        except Exception:
            img_count = 0
        total_images += img_count
        if len(txt) < 20:
            empty_pages += 1
        has_visual = img_count > 0 or len(txt) < 60
        if has_visual:
            reason = "embedded_image" if img_count > 0 else "scanned_or_low_text"
            visual_candidates.append((0 if img_count > 0 else 1, page_num, reason))
        pages.append({
            "page": page_num,
            "text": txt,
            "charCount": len(txt),
            "imageCount": img_count,
            "hasVisualContent": has_visual,
            "ocrText": "",
            "ocrConfidence": None,
        })

    visual_candidates.sort(key=lambda t: (t[0], t[1]))
    chosen_visual = visual_candidates[:max_visual]
    # Also include page 1 preview thumbnail if no visual pages detected and max_visual > 0
    if not chosen_visual and max_visual > 0 and total_pages > 0:
        chosen_visual = [(2, 1, "preview")]

    visual_pages = []
    ocr_engine = None
    if chosen_visual:
        pdf = pdfium.PdfDocument(str(p))
        scale = dpi / 72.0
        for _prio, page_num, reason in chosen_visual:
            idx = page_num - 1
            if idx < 0 or idx >= len(pdf):
                continue
            pg_obj = pdf[idx]
            bitmap = pg_obj.render(scale=scale)
            pil_img = bitmap.to_pil().convert("RGB")
            # Cap width cleanly so vision models & IPC payloads remain crisp and fast
            max_w = 1400
            if pil_img.width > max_w:
                from PIL import Image as PILImage
                ratio = max_w / float(pil_img.width)
                pil_img = pil_img.resize((max_w, max(1, int(pil_img.height * ratio))), PILImage.Resampling.LANCZOS)

            if ocr_visual and reason in ("embedded_image", "scanned_or_low_text"):
                try:
                    if ocr_engine is None:
                        from rapidocr_onnxruntime import RapidOCR
                        ocr_engine = RapidOCR()
                    ocr_res = _ocr_single_pil_image(ocr_engine, pil_img, threshold=0.68)
                    pages[idx]["ocrText"] = ocr_res.get("text", "")
                    pages[idx]["ocrConfidence"] = ocr_res.get("averageConfidence", 0.0)
                except Exception:
                    pass

            buf = io.BytesIO()
            pil_img.save(buf, format="JPEG", quality=85)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            visual_pages.append({
                "page": page_num,
                "reason": reason,
                "mime": "image/jpeg",
                "width": pil_img.width,
                "height": pil_img.height,
                "dataUrl": f"data:image/jpeg;base64,{b64}",
            })
            pg_obj.close()
        pdf.close()

    blocks = []
    for pg in pages:
        parts = [f"=== Page {pg['page']} (images: {pg['imageCount']}) ==="]
        if pg["text"]:
            parts.append(pg["text"])
        if pg["ocrText"]:
            # Append OCR text from embedded images / scanned regions clearly separated
            existing_norm = pg["text"].lower()
            extra_lines = [
                ln.strip()
                for ln in pg["ocrText"].splitlines()
                if ln.strip() and ln.strip().lower() not in existing_norm
            ]
            if extra_lines:
                conf_pct = int(round((pg["ocrConfidence"] or 0.0) * 100))
                parts.append(f"[Text detected inside page visual / image via offline OCR ({conf_pct}% confidence)]:\n" + "\n".join(extra_lines))
        blocks.append("\n".join(parts))

    combined = "\n\n".join(blocks).strip()
    likely_scanned = total_pages > 0 and empty_pages == total_pages
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "pageCount": total_pages,
        "emptyPages": empty_pages,
        "totalEmbeddedImages": total_images,
        "likelyScanned": likely_scanned,
        "pages": pages,
        "visualPages": visual_pages,
        "text": combined,
    })


def _md_table_from_matrix(matrix):
    if not matrix:
        return ""
    def esc_cell(c):
        return str(c or "").replace("|", "\\|").replace("\r", " ").replace("\n", " ").strip()
    header = [esc_cell(c) for c in matrix[0]]
    sep = ["---"] * len(header)
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join(sep) + " |"]
    for row in matrix[1:]:
        padded = [esc_cell(row[i] if i < len(row) else "") for i in range(len(header))]
        lines.append("| " + " | ".join(padded) + " |")
    return "\n".join(lines)


def cmd_docx_read(args):
    import base64
    from docx import Document
    from docx.text.paragraph import Paragraph
    from docx.table import Table
    from docx.oxml.ns import qn
    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"DOCX not found: {p}"})
        return
    doc = Document(str(p))
    paragraphs = []
    headings = []
    tables = []
    md_parts = []

    hf_texts = []
    seen_hf = set()
    for sec in doc.sections:
        for hf in (sec.header, sec.footer):
            try:
                txt = " ".join(pg.text.strip() for pg in hf.paragraphs if pg.text.strip()).strip()
                if txt and txt not in seen_hf:
                    seen_hf.add(txt)
                    hf_texts.append(txt)
            except Exception:
                pass

    for child in doc.element.body.iterchildren():
        if child.tag == qn("w:p"):
            pg = Paragraph(child, doc)
            txt = pg.text.strip()
            if not txt:
                continue
            paragraphs.append(txt)
            style_name = str(getattr(pg.style, "name", "") or "").lower()
            if "heading 1" in style_name or style_name == "title":
                headings.append({"level": 1, "text": txt})
                md_parts.append(f"# {txt}")
            elif "heading 2" in style_name or style_name == "subtitle":
                headings.append({"level": 2, "text": txt})
                md_parts.append(f"## {txt}")
            elif "heading 3" in style_name:
                headings.append({"level": 3, "text": txt})
                md_parts.append(f"### {txt}")
            elif "heading" in style_name:
                headings.append({"level": 4, "text": txt})
                md_parts.append(f"#### {txt}")
            elif "list" in style_name:
                md_parts.append(f"- {txt}")
            else:
                md_parts.append(txt)
        elif child.tag == qn("w:tbl"):
            tbl = Table(child, doc)
            matrix = [[c.text.strip() for c in row.cells] for row in tbl.rows]
            tables.append(matrix)
            if matrix:
                md_parts.append(_md_table_from_matrix(matrix))

    embedded_images = []
    extract_imgs = bool(getattr(args, "extract_images", False) or getattr(args, "ocr_images", False))
    ocr_imgs = bool(getattr(args, "ocr_images", False))
    if extract_imgs:
        ocr_engine = None
        try:
            with zipfile.ZipFile(str(p), "r") as zf:
                media = [
                    n for n in zf.namelist()
                    if n.lower().startswith("word/media/") and n.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp"))
                ][:4]
                for mname in media:
                    raw = zf.read(mname)
                    if len(raw) > 4 * 1024 * 1024:
                        continue
                    ext = Path(mname).suffix.lower()
                    mime = "image/png" if ext == ".png" else "image/webp" if ext == ".webp" else "image/bmp" if ext == ".bmp" else "image/jpeg"
                    item = {"name": Path(mname).name, "mime": mime}
                    if getattr(args, "extract_images", False):
                        b64 = base64.b64encode(raw).decode("ascii")
                        item["dataUrl"] = f"data:{mime};base64,{b64}"
                    if ocr_imgs:
                        try:
                            from PIL import Image as PILImage
                            if ocr_engine is None:
                                from rapidocr_onnxruntime import RapidOCR
                                ocr_engine = RapidOCR()
                            im = PILImage.open(io.BytesIO(raw)).convert("RGB")
                            ocr_res = _ocr_single_pil_image(ocr_engine, im, threshold=0.68)
                            item["ocrText"] = ocr_res.get("text", "")
                            item["ocrConfidence"] = ocr_res.get("averageConfidence", 0.0)
                        except Exception:
                            item["ocrText"] = ""
                    embedded_images.append(item)
        except Exception:
            pass
    ordered_md = "\n\n".join(md_parts).strip()
    if hf_texts:
        ordered_md = f"[Document Headers/Footers: {' | '.join(hf_texts[:4])}]\n\n" + ordered_md
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "text": "\n".join(paragraphs),
        "orderedMarkdown": ordered_md,
        "headings": headings,
        "headersFooters": hf_texts,
        "paragraphCount": len(paragraphs),
        "tables": tables,
        "embeddedImages": embedded_images,
    })


def cmd_pptx_read(args):
    """Read PowerPoint (.pptx) slides, tables, speaker notes, and optional embedded media via stdlib XML."""
    import base64
    import re
    import xml.etree.ElementTree as ET

    p = Path(args.input).resolve()
    if not p.exists():
        emit({"type": "result", "ok": False, "error": f"PPTX not found: {p}"})
        return

    A_NS = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    slides = []
    embedded_images = []
    try:
        with zipfile.ZipFile(str(p), "r") as zf:
            names = zf.namelist()
            slide_files = sorted(
                [n for n in names if re.match(r"^ppt/slides/slide\d+\.xml$", n)],
                key=lambda n: int(re.search(r"slide(\d+)\.xml$", n).group(1))
            )
            notes_map = {}
            for nf in [n for n in names if re.match(r"^ppt/notesSlides/notesSlide\d+\.xml$", n)]:
                num = int(re.search(r"notesSlide(\d+)\.xml$", nf).group(1))
                try:
                    nroot = ET.fromstring(zf.read(nf))
                    ntexts = [el.text.strip() for el in nroot.iter(f"{A_NS}t") if el.text and el.text.strip()]
                    if ntexts:
                        notes_map[num] = " ".join(ntexts)
                except Exception:
                    pass

            for sf in slide_files:
                snum = int(re.search(r"slide(\d+)\.xml$", sf).group(1))
                root = ET.fromstring(zf.read(sf))
                lines = []
                for para in root.iter(f"{A_NS}p"):
                    runs = [el.text for el in para.iter(f"{A_NS}t") if el.text]
                    joined = "".join(runs).strip()
                    if joined:
                        lines.append(joined)
                tables = []
                for tbl in root.iter(f"{A_NS}tbl"):
                    matrix = []
                    for tr in tbl.iter(f"{A_NS}tr"):
                        row_cells = []
                        for tc in tr.iter(f"{A_NS}tc"):
                            ct = " ".join(el.text.strip() for el in tc.iter(f"{A_NS}t") if el.text and el.text.strip())
                            row_cells.append(ct)
                        if row_cells:
                            matrix.append(row_cells)
                    if matrix:
                        tables.append(matrix)
                note = notes_map.get(snum, "")
                slides.append({
                    "slide": snum,
                    "text": "\n".join(lines),
                    "tables": tables,
                    "notes": note,
                })

            extract_imgs = bool(getattr(args, "extract_images", False) or getattr(args, "ocr_images", False))
            ocr_imgs = bool(getattr(args, "ocr_images", False))
            if extract_imgs:
                ocr_engine = None
                media = [
                    n for n in names
                    if n.lower().startswith("ppt/media/") and n.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp"))
                ][:4]
                for mname in media:
                    raw = zf.read(mname)
                    if len(raw) > 4 * 1024 * 1024:
                        continue
                    ext = Path(mname).suffix.lower()
                    mime = "image/png" if ext == ".png" else "image/webp" if ext == ".webp" else "image/bmp" if ext == ".bmp" else "image/jpeg"
                    item = {"name": Path(mname).name, "mime": mime}
                    if getattr(args, "extract_images", False):
                        b64 = base64.b64encode(raw).decode("ascii")
                        item["dataUrl"] = f"data:{mime};base64,{b64}"
                    if ocr_imgs:
                        try:
                            from PIL import Image as PILImage
                            if ocr_engine is None:
                                from rapidocr_onnxruntime import RapidOCR
                                ocr_engine = RapidOCR()
                            im = PILImage.open(io.BytesIO(raw)).convert("RGB")
                            ocr_res = _ocr_single_pil_image(ocr_engine, im, threshold=0.68)
                            item["ocrText"] = ocr_res.get("text", "")
                            item["ocrConfidence"] = ocr_res.get("averageConfidence", 0.0)
                        except Exception:
                            item["ocrText"] = ""
                    embedded_images.append(item)
    except Exception as exc:
        emit({"type": "result", "ok": False, "error": f"Could not read PPTX: {exc}"})
        return

    parts = []
    for sl in slides:
        block = [f"=== Slide {sl['slide']} ==="]
        if sl["text"]:
            block.append(sl["text"])
        for tbl in sl["tables"]:
            block.append(_md_table_from_matrix(tbl))
        if sl["notes"]:
            block.append(f"[Speaker Notes]: {sl['notes']}")
        parts.append("\n".join(block))
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(p),
        "slideCount": len(slides),
        "slides": slides,
        "text": "\n\n".join(parts).strip(),
        "embeddedImages": embedded_images,
    })


def cmd_zip_inspect(args):
    in_p = Path(args.input).resolve()
    if not in_p.exists():
        emit({"type": "result", "ok": False, "error": f"ZIP not found: {in_p}"})
        return
    entries = []
    unsafe = []
    total_size = 0
    with zipfile.ZipFile(str(in_p), "r") as zf:
        for info in zf.infolist():
            fn = info.filename
            is_unsafe = fn.startswith("/") or fn.startswith("\\") or ".." in fn.replace("\\", "/").split("/")
            if is_unsafe:
                unsafe.append(fn)
            if not info.is_dir():
                total_size += info.file_size
            entries.append({
                "name": fn,
                "size": info.file_size,
                "compressedSize": info.compress_size,
                "isDir": info.is_dir(),
            })
    emit({
        "type": "result",
        "ok": True,
        "inputPath": str(in_p),
        "entryCount": len(entries),
        "totalUncompressedBytes": total_size,
        "entries": entries[:200],
        "unsafeEntries": unsafe,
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

    p_pi = sub.add_parser("pdf-inspect")
    p_pi.add_argument("--input", required=True)
    p_pi.add_argument("--max-visual-pages", type=int, default=4)
    p_pi.add_argument("--dpi", type=int, default=150)
    p_pi.add_argument("--ocr-visual", default="1")

    p_pc = sub.add_parser("pdf-create")
    p_pc.add_argument("--spec", required=True)
    p_pc.add_argument("--output", required=True)

    p_xc = sub.add_parser("xlsx-create")
    p_xc.add_argument("--spec", required=True)
    p_xc.add_argument("--output", required=True)

    p_xr = sub.add_parser("xlsx-read")
    p_xr.add_argument("--input", required=True)
    p_xr.add_argument("--max-rows", type=int, default=350)
    p_xr.add_argument("--query", default="")

    p_xe = sub.add_parser("xlsx-edit")
    p_xe.add_argument("--input", required=True)
    p_xe.add_argument("--spec", required=True)
    p_xe.add_argument("--output", default="")

    p_dc = sub.add_parser("docx-create")
    p_dc.add_argument("--spec", required=True)
    p_dc.add_argument("--output", required=True)

    p_de = sub.add_parser("docx-edit")
    p_de.add_argument("--input", required=True)
    p_de.add_argument("--spec", required=True)
    p_de.add_argument("--output", default="")

    p_dr = sub.add_parser("docx-read")
    p_dr.add_argument("--input", required=True)
    p_dr.add_argument("--extract-images", action="store_true")
    p_dr.add_argument("--ocr-images", action="store_true")

    p_pr = sub.add_parser("pptx-read")
    p_pr.add_argument("--input", required=True)
    p_pr.add_argument("--extract-images", action="store_true")
    p_pr.add_argument("--ocr-images", action="store_true")

    p_zc = sub.add_parser("zip-create")
    p_zc.add_argument("--spec", required=True)
    p_zc.add_argument("--output", required=True)

    p_ze = sub.add_parser("zip-extract")
    p_ze.add_argument("--input", required=True)
    p_ze.add_argument("--output", required=True)

    p_zi = sub.add_parser("zip-inspect")
    p_zi.add_argument("--input", required=True)

    p_ba = sub.add_parser("batch")
    p_ba.add_argument("--spec", required=True)

    args = parser.parse_args()
    handlers = {
        "health": cmd_health,
        "ocr": cmd_ocr,
        "pdf-extract": cmd_pdf_extract,
        "pdf-inspect": cmd_pdf_inspect,
        "pdf-create": cmd_pdf_create,
        "xlsx-create": cmd_xlsx_create,
        "xlsx-read": cmd_xlsx_read,
        "xlsx-edit": cmd_xlsx_edit,
        "docx-create": cmd_docx_create,
        "docx-edit": cmd_docx_edit,
        "docx-read": cmd_docx_read,
        "pptx-read": cmd_pptx_read,
        "zip-create": cmd_zip_create,
        "zip-extract": cmd_zip_extract,
        "zip-inspect": cmd_zip_inspect,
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
