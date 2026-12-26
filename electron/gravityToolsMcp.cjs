#!/usr/bin/env node
/**
 * Gravity Studio Local Document, OCR & Artifact MCP Server (stdio JSON-RPC 2.0).
 * 100% offline, zero secrets, backed by electron/docEngine.cjs (.gravity-runtime/doc-venv).
 */

const path = require('path');
const readline = require('readline');
const docEngine = require('./docEngine.cjs');
const videoEngine = require('./videoEngine.cjs');
const { isSensitivePath, isOutsideWorkspace } = require('./permissionPolicy.cjs');
const { spawnSync } = require('child_process');
const pathFs = require('fs');

const PROTOCOL_VERSION = '2025-03-26';

function getAuthorizedRoots() {
  const raw = process.env.GRAVITY_AUTHORIZED_WORKSPACES || '';
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return raw.split(path.delimiter).filter(Boolean);
  }
}

function assertSafePath(rawPath) {
  const clean = String(rawPath || '').trim();
  if (!clean) throw new Error('File path is required.');
  const abs = path.resolve(clean);
  if (isSensitivePath(abs)) {
    throw new Error(`Blocked access to sensitive path: ${path.basename(abs)}`);
  }
  const authRoots = getAuthorizedRoots();
  if (authRoots.length > 0 && !authRoots.some((r) => !isOutsideWorkspace(r, abs))) {
    throw new Error(`Blocked access outside authorized workspaces: ${path.basename(abs)}`);
  }
  return abs;
}

const VIDEO_TOOLS = [
  {
    name: 'video_studio_status',
    description: 'Check installed creative video engines (FFmpeg NVENC/libvmaf, Blender 5.3, Remotion+GSAP, Three.js, HyperFrames, Manim, OTIO, Kokoro-ONNX, Faster-Whisper, rembg, Depth-Anything-V2, brands, qa-profiles, video skills).',
    inputSchema: { type: 'object', properties: { projectDir: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'video_list_assets',
    description: 'List available CC0/MIT audio beds, SFX, 3D .cube LUTs, overlays, templates, brands, QA profiles, and video skills in Video Production Studio.',
    inputSchema: { type: 'object', properties: { projectDir: { type: 'string' } }, additionalProperties: false }
  },
  {
    name: 'video_probe',
    description: 'Probe a video file (resolution, FPS, duration, codecs, audio loudness, motion delta) and optionally create a 6-frame contact sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        contactSheetPath: { type: 'string' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_create',
    description: 'Create a real MP4 video from a JSON spec using Gravity Studio local videoWorker.py.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string' },
        spec: { type: 'object' },
        contactSheetPath: { type: 'string' }
      },
      required: ['outputPath', 'spec'],
      additionalProperties: false
    }
  },
  {
    name: 'video_edit',
    description: 'Run non-destructive video edits (trim, concat, reframe, speed, overlay, grade, captions, audio, polish, export-gif, or chained ops[]) on an input clip.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string' },
        spec: { type: 'object' },
        contactSheetPath: { type: 'string' }
      },
      required: ['outputPath', 'spec'],
      additionalProperties: false
    }
  },
  {
    name: 'video_qa',
    description: 'Run automated profile-aware Video QA inspection (decode, blank/freeze, black frames, audio/LUFS, A/V sync, safe zone, optional libvmaf reference) with contact sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        profile: { type: 'string', description: 'QA profile id (youtube-sdr, social-9x16, broadcast-sdr, mezzanine-prores, alpha-overlay, hdr10-pq, silent-plate).' },
        allowSilent: { type: 'boolean' },
        referencePath: { type: 'string' },
        subtitlesPath: { type: 'string' },
        reportPath: { type: 'string' },
        contactSheetPath: { type: 'string' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_brief',
    description: 'Generate a structured creative brief and engine routing plan from a short prompt via studio_engine.py brief.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['prompt'],
      additionalProperties: false
    }
  },
  {
    name: 'video_scenes',
    description: 'Detect shot boundaries and scene cuts in a video clip via PySceneDetect (studio_engine.py scenes).',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        threshold: { type: 'number' },
        outputPath: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['inputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_auto_cut',
    description: 'Automatically remove dead-air silence segments from a video clip with optional cinematic polish via studio_engine.py auto-cut.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        polish: { type: 'boolean' },
        preset: { type: 'string' },
        lutPath: { type: 'string' },
        noiseDb: { type: 'number' },
        minSilence: { type: 'number' },
        pad: { type: 'number' },
        contactSheetPath: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['inputPath', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_polish',
    description: 'Apply one-pass denoise, grade/LUT, sharpen, optional music mix, and loudness normalization via studio_engine.py polish.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        preset: { type: 'string' },
        lutPath: { type: 'string' },
        musicPath: { type: 'string' },
        musicVolume: { type: 'number' },
        title: { type: 'string' },
        start: { type: 'number' },
        end: { type: 'number' },
        encoder: { type: 'string' },
        contactSheetPath: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['inputPath', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_remotion',
    description: 'Render a Remotion 4.0 + GSAP + Three.js video composition to MP4 via studio_engine.py remotion.',
    inputSchema: {
      type: 'object',
      properties: {
        composition: { type: 'string' },
        outputPath: { type: 'string' },
        propsPath: { type: 'string' },
        props: { type: 'object' },
        musicPath: { type: 'string' },
        musicVolume: { type: 'number' },
        gl: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['composition', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_blender',
    description: 'Render a headless Blender 5.3.1 3D animation script to MP4 via studio_engine.py blender.',
    inputSchema: {
      type: 'object',
      properties: {
        scriptPath: { type: 'string' },
        outputPath: { type: 'string' },
        frames: { type: 'number' },
        heroHex: { type: 'string' },
        accentHex: { type: 'string' },
        engine: { type: 'string' },
        samples: { type: 'number' },
        projectDir: { type: 'string' }
      },
      required: ['scriptPath', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_manim',
    description: 'Render a Manim Community 0.22.1 vector/chart explainer scene to MP4 via studio_engine.py manim.',
    inputSchema: {
      type: 'object',
      properties: {
        scriptPath: { type: 'string' },
        scene: { type: 'string' },
        outputPath: { type: 'string' },
        quality: { type: 'string', enum: ['l', 'm', 'h'] },
        projectDir: { type: 'string' }
      },
      required: ['scriptPath', 'scene', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_render_html',
    description: 'Render an HTML/CSS/SVG/GSAP or HyperFrames composition to MP4 via studio_engine.py render-html.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'HTML file or HyperFrames composition directory.' },
        outputPath: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number' },
        durationSec: { type: 'number' },
        projectDir: { type: 'string' }
      },
      required: ['inputPath', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'video_tts_transcribe',
    description: 'Synthesize offline voiceover TTS (Kokoro-ONNX / fallback) or transcribe audio/video with word timestamps (Faster-Whisper) via studio_engine.py tts|transcribe.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['tts', 'transcribe'] },
        text: { type: 'string' },
        inputPath: { type: 'string' },
        outputPath: { type: 'string' },
        voice: { type: 'string' },
        speed: { type: 'number' },
        language: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['mode'],
      additionalProperties: false
    }
  },
  {
    name: 'video_mix_and_deliver',
    description: 'Mix audio stems (VO + ducked music + SFX) or package platform delivery exports with manifests via studio_engine.py mix-audio|deliver|export-platform.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['mix-audio', 'export-platform', 'deliver'] },
        inputPath: { type: 'string' },
        voPath: { type: 'string' },
        musicPath: { type: 'string' },
        sfxPath: { type: 'string' },
        outputPath: { type: 'string' },
        outDir: { type: 'string' },
        platform: { type: 'string' },
        profile: { type: 'string' },
        projectDir: { type: 'string' }
      },
      required: ['mode'],
      additionalProperties: false
    }
  }
];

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

const SPEC_PATH_KEYS = new Set([
  'input', 'inputPath', 'imagePath', 'musicPath', 'voiceoverPath',
  'lutPath', 'lut', 'output', 'outputPath', 'exportSrtPath',
  'contactSheetPath', 'exportGif', 'srtPath', 'voPath', 'sfxPath'
]);

function sanitizeVideoSpecPaths(spec) {
  if (!spec || typeof spec !== 'object') return spec;
  if (Array.isArray(spec)) return spec.map((item) => sanitizeVideoSpecPaths(item));
  const out = {};
  for (const [k, v] of Object.entries(spec)) {
    if (k === 'inputs' && Array.isArray(v)) {
      out[k] = v.map((p) => assertSafePath(p));
    } else if (SPEC_PATH_KEYS.has(k) && typeof v === 'string' && v.trim()) {
      out[k] = assertSafePath(v);
    } else if (v && typeof v === 'object') {
      out[k] = sanitizeVideoSpecPaths(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function assertOptionalSafePath(rawPath) {
  const clean = String(rawPath || '').trim();
  return clean ? assertSafePath(clean) : '';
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
    case 'video_studio_status': {
      const safeDir = assertOptionalSafePath(args.projectDir);
      return videoEngine.getVideoStudioStatus(safeDir);
    }
    case 'video_list_assets': {
      const safeDir = assertOptionalSafePath(args.projectDir);
      return videoEngine.listStudioAssets(safeDir);
    }
    case 'video_probe':
      return videoEngine.probeVideo(assertSafePath(args.inputPath), {
        contactSheetPath: assertOptionalSafePath(args.contactSheetPath)
      });
    case 'video_create': {
      const safeOut = assertSafePath(args.outputPath);
      const safeSpec = sanitizeVideoSpecPaths(args.spec || {});
      return videoEngine.createVideo(safeOut, safeSpec, {
        contactSheetPath: assertOptionalSafePath(args.contactSheetPath)
      });
    }
    case 'video_edit': {
      const safeOut = assertSafePath(args.outputPath);
      const safeSpec = sanitizeVideoSpecPaths(args.spec || {});
      return videoEngine.editVideo(safeOut, safeSpec, {
        contactSheetPath: assertOptionalSafePath(args.contactSheetPath)
      });
    }
    case 'video_qa':
      return videoEngine.runQaInspector(assertSafePath(args.inputPath), {
        allowSilent: Boolean(args.allowSilent),
        profile: args.profile || '',
        referencePath: assertOptionalSafePath(args.referencePath),
        subtitlesPath: assertOptionalSafePath(args.subtitlesPath),
        reportPath: assertOptionalSafePath(args.reportPath),
        contactSheetPath: assertOptionalSafePath(args.contactSheetPath)
      });
    case 'video_brief': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['brief', '--prompt', String(args.prompt || '')];
      if (args.inputPath) cliArgs.push('--input', assertSafePath(args.inputPath));
      if (args.outputPath) cliArgs.push('--output', assertSafePath(args.outputPath));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_scenes': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['scenes', '--input', assertSafePath(args.inputPath)];
      if (args.threshold !== undefined) cliArgs.push('--threshold', String(args.threshold));
      if (args.outputPath) cliArgs.push('--output', assertSafePath(args.outputPath));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_auto_cut': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['auto-cut', '--input', assertSafePath(args.inputPath), '--output', assertSafePath(args.outputPath)];
      if (args.polish) cliArgs.push('--polish');
      if (args.preset) cliArgs.push('--preset', String(args.preset));
      if (args.lutPath) cliArgs.push('--lut', assertSafePath(args.lutPath));
      if (args.noiseDb !== undefined) cliArgs.push('--noise-db', String(args.noiseDb));
      if (args.minSilence !== undefined) cliArgs.push('--min-silence', String(args.minSilence));
      if (args.pad !== undefined) cliArgs.push('--pad', String(args.pad));
      if (args.contactSheetPath) cliArgs.push('--contact-sheet', assertSafePath(args.contactSheetPath));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_polish': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['polish', '--input', assertSafePath(args.inputPath), '--output', assertSafePath(args.outputPath)];
      if (args.preset) cliArgs.push('--preset', String(args.preset));
      if (args.lutPath) cliArgs.push('--lut', assertSafePath(args.lutPath));
      if (args.musicPath) cliArgs.push('--music', assertSafePath(args.musicPath));
      if (args.musicVolume !== undefined) cliArgs.push('--music-volume', String(args.musicVolume));
      if (args.title) cliArgs.push('--title', String(args.title));
      if (args.start !== undefined) cliArgs.push('--start', String(args.start));
      if (args.end !== undefined) cliArgs.push('--end', String(args.end));
      if (args.encoder) cliArgs.push('--encoder', String(args.encoder));
      if (args.contactSheetPath) cliArgs.push('--contact-sheet', assertSafePath(args.contactSheetPath));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_remotion': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const safeOut = assertSafePath(args.outputPath);
      const cliArgs = ['remotion', '--composition', String(args.composition), '--output', safeOut];
      if (args.propsPath) cliArgs.push('--props', assertSafePath(args.propsPath));
      if (args.musicPath) cliArgs.push('--music', assertSafePath(args.musicPath));
      if (args.musicVolume !== undefined) cliArgs.push('--music-volume', String(args.musicVolume));
      if (args.gl) cliArgs.push('--gl', String(args.gl));
      if (!args.propsPath && args.props && typeof args.props === 'object') {
        const tmpProps = path.join(path.dirname(safeOut), `.tmp-remotion-props-${Date.now()}.json`);
        pathFs.mkdirSync(path.dirname(tmpProps), { recursive: true });
        pathFs.writeFileSync(tmpProps, JSON.stringify(sanitizeVideoSpecPaths(args.props), null, 2), 'utf8');
        cliArgs.push('--props', tmpProps);
        try {
          return await videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
        } finally {
          try { pathFs.unlinkSync(tmpProps); } catch {}
        }
      }
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_blender': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['blender', '--script', assertSafePath(args.scriptPath), '--output', assertSafePath(args.outputPath)];
      if (args.frames) cliArgs.push('--frames', String(args.frames));
      if (args.heroHex) cliArgs.push('--hero-hex', String(args.heroHex));
      if (args.accentHex) cliArgs.push('--accent-hex', String(args.accentHex));
      if (args.engine) cliArgs.push('--engine', String(args.engine));
      if (args.samples) cliArgs.push('--samples', String(args.samples));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '', timeoutMs: 600000 });
    }
    case 'video_manim': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['manim', '--script', assertSafePath(args.scriptPath), '--scene', String(args.scene), '--output', assertSafePath(args.outputPath)];
      if (args.quality) cliArgs.push('--quality', String(args.quality));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_render_html': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const cliArgs = ['render-html', '--input', assertSafePath(args.inputPath), '--output', assertSafePath(args.outputPath)];
      if (args.width) cliArgs.push('--width', String(args.width));
      if (args.height) cliArgs.push('--height', String(args.height));
      if (args.fps) cliArgs.push('--fps', String(args.fps));
      if (args.durationSec) cliArgs.push('--duration', String(args.durationSec));
      return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
    }
    case 'video_tts_transcribe': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const mode = String(args.mode || '').toLowerCase();
      if (mode === 'tts') {
        const cliArgs = ['tts', '--text', String(args.text || ''), '--output', assertSafePath(args.outputPath)];
        if (args.voice) cliArgs.push('--voice', String(args.voice));
        if (args.speed !== undefined) cliArgs.push('--speed', String(args.speed));
        return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
      }
      if (mode === 'transcribe') {
        const cliArgs = ['transcribe', '--input', assertSafePath(args.inputPath)];
        if (args.outputPath) cliArgs.push('--output', assertSafePath(args.outputPath));
        if (args.language) cliArgs.push('--language', String(args.language));
        return videoEngine.runStudioEngineCli(cliArgs, { studioDir: safeProj ? videoEngine.resolveStudioDir(safeProj) : '' });
      }
      throw new Error(`Unsupported video_tts_transcribe mode: ${args.mode}`);
    }
    case 'video_mix_and_deliver': {
      const safeProj = assertOptionalSafePath(args.projectDir);
      const mode = String(args.mode || '').toLowerCase();
      const studioDir = safeProj ? videoEngine.resolveStudioDir(safeProj) : '';
      if (mode === 'mix-audio') {
        const cliArgs = ['mix-audio', '--output', assertSafePath(args.outputPath)];
        if (args.voPath) cliArgs.push('--vo', assertSafePath(args.voPath));
        if (args.musicPath) cliArgs.push('--music', assertSafePath(args.musicPath));
        if (args.sfxPath) cliArgs.push('--sfx', assertSafePath(args.sfxPath));
        if (args.profile) cliArgs.push('--profile', String(args.profile));
        return videoEngine.runStudioEngineCli(cliArgs, { studioDir });
      }
      if (mode === 'export-platform') {
        const cliArgs = ['export-platform', '--input', assertSafePath(args.inputPath), '--output', assertSafePath(args.outputPath)];
        if (args.platform) cliArgs.push('--platform', String(args.platform));
        return videoEngine.runStudioEngineCli(cliArgs, { studioDir });
      }
      if (mode === 'deliver') {
        const cliArgs = ['deliver', '--input', assertSafePath(args.inputPath), '--out-dir', assertSafePath(args.outDir || args.outputPath)];
        if (args.profile) cliArgs.push('--profile', String(args.profile));
        return videoEngine.runStudioEngineCli(cliArgs, { studioDir });
      }
      throw new Error(`Unsupported video_mix_and_deliver mode: ${args.mode}`);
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
        sendJson({ jsonrpc: '2.0', id, result: { tools: [...TOOLS, ...VIDEO_TOOLS] } });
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
  getGravityToolsMcpTools: () => [...TOOLS, ...VIDEO_TOOLS],
  TOOLS,
  VIDEO_TOOLS,
  assertSafePath,
  sanitizeVideoSpecPaths,
  callTool
};
