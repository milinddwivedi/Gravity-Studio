#!/usr/bin/env node
/**
 * Gravity Studio Local Document, OCR & Artifact MCP Server (stdio JSON-RPC 2.0).
 * 100% offline, zero secrets, backed by electron/docEngine.cjs (.gravity-runtime/doc-venv).
 */

const path = require('path');
const readline = require('readline');
const docEngine = require('./docEngine.cjs');
const { isSensitivePath } = require('./permissionPolicy.cjs');

const PROTOCOL_VERSION = '2025-03-26';

function assertSafePath(rawPath) {
  const clean = String(rawPath || '').trim();
  if (!clean) throw new Error('File path is required.');
  const abs = path.resolve(clean);
  if (isSensitivePath(abs)) {
    throw new Error(`Blocked access to sensitive path: ${path.basename(abs)}`);
  }
  return abs;
}

const TOOLS = [
  {
    name: 'gravity_runtime_status',
    description: 'Check whether Gravity Studio\'s private offline OCR & Document runtime (.gravity-runtime/doc-venv) is ready and list installed package versions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'gravity_ocr_extract',
    description: 'Run 100% local, offline OCR on a scanned/image-only PDF or image (PNG, JPG, WEBP, BMP, TIFF). Returns page-by-page text, confidence scores, low-confidence warnings, and optionally exports UTF-8 .txt and/or a searchable PDF.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Absolute path to the PDF or image file.' },
        dpi: { type: 'number', description: 'Render DPI for PDF pages (default 200).' },
        exportTextPath: { type: 'string', description: 'Optional output path for extracted UTF-8 .txt file.' },
        exportSearchablePdfPath: { type: 'string', description: 'Optional output path for a real searchable PDF with invisible text layer.' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_pdf_extract',
    description: 'Extract embedded text page-by-page from a PDF and detect whether it looks scanned/image-only (requiring OCR).',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Absolute path to the PDF file.' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_pdf_create',
    description: 'Create a styled multi-section PDF report (title, subtitle, headings, paragraphs, bullets, styled tables, optional PNG/JPG image, page numbers) using reportlab and verify it by reopening with pypdf.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Absolute output path ending in .pdf.' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        footer: { type: 'string' },
        sections: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              heading: { type: 'string' },
              paragraphs: { type: 'array', items: { type: 'string' } },
              bullets: { type: 'array', items: { type: 'string' } },
              table: {
                type: 'object',
                properties: {
                  headers: { type: 'array', items: { type: 'string' } },
                  rows: { type: 'array', items: { type: 'array', items: {} } }
                }
              },
              imagePath: { type: 'string' },
              imageWidthInches: { type: 'number' }
            }
          }
        }
      },
      required: ['outputPath', 'sections'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_xlsx_create',
    description: 'Create a styled multi-sheet Excel (.xlsx) workbook with real Excel formulas, styled headers, auto-sized columns, and number formats using openpyxl, then reopen to validate.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Absolute output path ending in .xlsx.' },
        sheets: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: {} } },
              formulas: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    cell: { type: 'string' },
                    formula: { type: 'string' },
                    numberFormat: { type: 'string' }
                  },
                  required: ['cell', 'formula']
                }
              },
              columnFormats: { type: 'object' }
            },
            required: ['name']
          }
        }
      },
      required: ['outputPath', 'sheets'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_xlsx_read',
    description: 'Open and inspect an Excel (.xlsx) workbook, returning sheet names, row counts, formulas, and up to 200 rows per sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Absolute path to the .xlsx file.' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_docx_create',
    description: 'Create a styled Word (.docx) document with headings, paragraphs, bullet lists, and tables using python-docx, then verify by reopening.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Absolute output path ending in .docx.' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        sections: { type: 'array', items: { type: 'object' } }
      },
      required: ['outputPath', 'sections'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_docx_edit',
    description: 'Edit an existing Word (.docx) document using find-and-replace and/or appending headings and paragraphs, then verify by reopening.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        replacements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' }
            },
            required: ['find', 'replace']
          }
        },
        appendHeading: { type: 'string' },
        appendParagraphs: { type: 'array', items: { type: 'string' } }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_docx_read',
    description: 'Read and inspect text and tables inside a Word (.docx) document.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_zip_archive',
    description: 'Create a verified ZIP archive (action="create") or safely extract a ZIP with Zip-Slip protection (action="extract").',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'extract'] },
        zipPath: { type: 'string' },
        files: { type: 'array', items: { type: 'string' } },
        outputDir: { type: 'string' }
      },
      required: ['action', 'zipPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gravity_batch_process',
    description: 'Execute batch file operations ("rename", "image_convert", "image_resize") reporting per-item results so partial failures do not lose successful outputs.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['rename', 'image_convert', 'image_resize'] },
        items: { type: 'array', items: { type: 'object' } }
      },
      required: ['operation', 'items'],
      additionalProperties: false
    }
  }
];

function getGravityToolsMcpTools() {
  return TOOLS;
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'gravity_runtime_status':
      return docEngine.getDocRuntimeStatus();
    case 'gravity_ocr_extract': {
      const inputPath = assertSafePath(args.inputPath);
      const exportTextPath = args.exportTextPath ? assertSafePath(args.exportTextPath) : '';
      const exportSearchablePdfPath = args.exportSearchablePdfPath ? assertSafePath(args.exportSearchablePdfPath) : '';
      return docEngine.runOcr({
        inputPath,
        dpi: args.dpi || 200,
        exportTextPath,
        exportSearchablePdfPath
      });
    }
    case 'gravity_pdf_extract':
      return docEngine.extractPdfText(assertSafePath(args.inputPath));
    case 'gravity_pdf_create': {
      const outputPath = assertSafePath(args.outputPath);
      const sections = (args.sections || []).map((s) =>
        s?.imagePath ? { ...s, imagePath: assertSafePath(s.imagePath) } : s
      );
      return docEngine.createPdf(outputPath, {
        title: args.title,
        subtitle: args.subtitle,
        footer: args.footer,
        sections
      });
    }
    case 'gravity_xlsx_create':
      return docEngine.createXlsx(assertSafePath(args.outputPath), { sheets: args.sheets || [] });
    case 'gravity_xlsx_read':
      return docEngine.readXlsx(assertSafePath(args.inputPath));
    case 'gravity_docx_create':
      return docEngine.createDocx(assertSafePath(args.outputPath), {
        title: args.title,
        subtitle: args.subtitle,
        sections: args.sections || []
      });
    case 'gravity_docx_edit':
      return docEngine.editDocx(
        assertSafePath(args.inputPath),
        args.outputPath ? assertSafePath(args.outputPath) : '',
        {
          replacements: args.replacements || [],
          appendHeading: args.appendHeading || '',
          appendParagraphs: args.appendParagraphs || []
        }
      );
    case 'gravity_docx_read':
      return docEngine.readDocx(assertSafePath(args.inputPath));
    case 'gravity_zip_archive': {
      const zipPath = assertSafePath(args.zipPath);
      if (args.action === 'create') {
        const files = (args.files || []).map(assertSafePath);
        return docEngine.createZip(zipPath, files);
      }
      return docEngine.extractZip(zipPath, assertSafePath(args.outputDir));
    }
    case 'gravity_batch_process': {
      const items = (args.items || []).map((it) => ({
        ...it,
        src: assertSafePath(it.src),
        dst: assertSafePath(it.dst)
      }));
      return docEngine.runBatchOperation(args.operation, items);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendJson(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', async (line) => {
    const trimmed = String(line || '').trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    const { id, method, params } = msg;
    if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

    try {
      if (method === 'initialize') {
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'gravity-tools', version: '1.0.0' }
          }
        });
      } else if (method === 'tools/list') {
        sendJson({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const result = await callTool(params?.name, params?.arguments || {});
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: result && result.ok === false
          }
        });
      } else if (method === 'ping') {
        sendJson({ jsonrpc: '2.0', id, result: {} });
      } else if (id !== undefined) {
        sendJson({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` }
        });
      }
    } catch (err) {
      if (id !== undefined) {
        sendJson({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err?.message || String(err) }) }],
            isError: true
          }
        });
      }
    }
  });
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  getGravityToolsMcpTools,
  callTool
};
