'use strict';

/**
 * Universal Multi-Signal Auto Agent Router (Antigravity-inspired).
 *
 * Design principles (aligned with Antigravity docs):
 * 1. Every registered agent in the live roster (built-in, future AG-added, or
 *    user-created custom agent) is indexed and scored on every turn.
 * 2. Semantic description/metadata matching (`name`, `tagline`, `description`,
 *    `whenToUse`, `triggers`, `keywords`, `systemPrompt`) uses smoothed IDF
 *    weighting so domain-specific terms outweigh generic boilerplate.
 * 3. Explicit negative triggers (`notFor`, `negativeTriggers`, and built-in
 *    boundary rules) prevent keyword hijacking (e.g. "tab order" in CSS vs
 *    browser tabs, or "fix spacing" vs runtime bugs).
 * 4. Confidence threshold avoids over-eager misroutes and cleanly falls back
 *    to `everyday-coder` with `confidence: 'fallback'` when nothing stands out.
 * 5. Zero external dependencies, cached roster index, sub-millisecond routing.
 */

const fs = require('fs');
const path = require('path');

const MIN_SPECIALIST_SCORE = 8;
const HIGH_CONFIDENCE_SCORE = 16;
const MAX_INDEX_CACHE = 8;
const DEFAULT_AUTO_SKILL_CAP = 2;
const VIDEO_AUTO_SKILL_CAP = 4;
const MEDIA_VIDEO_EXT_RX = /(?:^|[\s"'(/\\])(?:[a-z0-9._-]*)\.(?:mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb)\b/i;
const VIDEO_SIGNAL_RX = /\b(?:video|videos|reel|reels|short|shorts|ffmpeg|remotion|hyperframes|blender|manim|three\.js|threejs|storyboard|shot\s*list|voiceover|narration|subtitles?|captions?|color\s*grad(?:e|ing)|lut|luts|foley|sfx|lufs|loudnorm|ducking|matting|chromakey|rembg|turntable|cutaway|otio|prores|hdr10|tonemap|dead\s*air|auto-?cut|cinematography|motion\s*graphics|parallax|vfx|qa\s*profile|brand\s*kit|animat(?:e|ion|ed))\b/i;
const VPS_AGENT_IDS = new Set([
  'video-director',
  'research-fact-checker',
  'creative-director',
  'storyboard-shot-planner',
  'cinematographer-lighting',
  '3d-blender-artist',
  'motion-designer',
  'vfx-compositor',
  'video-editor',
  'sound-engineer',
  'colorist-packager',
  'video-qa-critic'
]);

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where',
  'how', 'what', 'why', 'who', 'which', 'this', 'that', 'these', 'those', 'it',
  'its', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has',
  'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could',
  'may', 'might', 'must', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with',
  'about', 'into', 'from', 'as', 'up', 'out', 'off', 'over', 'under', 'again',
  'further', 'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few',
  'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own',
  'same', 'so', 'than', 'too', 'very', 'just', 'also', 'now', 'me', 'my', 'you',
  'your', 'we', 'our', 'us', 'they', 'their', 'them', 'he', 'she', 'him', 'her',
  'want', 'need', 'like', 'make', 'get', 'let', 'please', 'pls', 'use', 'using',
  'used', 'add', 'new', 'show', 'tell', 'give', 'take', 'keep', 'turn', 'puts',
  'thing', 'things', 'way', 'ways', 'work', 'works', 'working', 'run', 'runs',
  'check', 'find', 'look', 'see', 'try', 'one', 'two', 'first', 'last', 'best',
  'good', 'better', 'right', 'left', 'still', 'always', 'never', 'really', 'well'
]);

// Generic words commonly repeated in every agent's tagline or system prompt.
// Filtering these from dynamic metadata indexing keeps domain terms sharp.
const AGENT_BOILERPLATE_WORDS = new Set([
  'agent', 'assistant', 'specialist', 'helper', 'partner', 'guide', 'coach',
  'friendly', 'reliable', 'calm', 'supportive', 'thoughtful', 'senior', 'clear',
  'clearly', 'plain', 'english', 'non', 'technical', 'creator', 'user', 'users',
  'file', 'files', 'code', 'coding', 'change', 'changes', 'edit', 'edits',
  'editing', 'write', 'writes', 'writing', 'safe', 'safely', 'clean', 'cleanly',
  'minimal', 'small', 'smallest', 'verify', 'verifies', 'verified', 'verifying',
  'explain', 'explains', 'explanation', 'explanations', 'step', 'steps',
  'before', 'after', 'directly', 'automatically', 'project', 'workspace',
  'issue', 'issues', 'task', 'tasks', 'app', 'apps', 'application', 'feature',
  'features', 'question', 'questions', 'answer', 'answers', 'help', 'helps',
  'focus', 'focuses', 'concise', 'simple', 'simply', 'practical', 'real',
  'ask', 'asks', 'asking', 'keep', 'keeps', 'inspect', 'inspects', 'report',
  'reports', 'build', 'builds', 'building', 'finish', 'finishing', 'done',
  'carefully', 'methodical', 'proper', 'properly', 'consistent', 'message',
  'messages', 'output', 'outputs', 'result', 'results', 'tool', 'tools',
  'fix', 'fixed', 'fixes', 'fixing', 'test', 'tests', 'testing'
]);

const DOMAIN_SYNONYMS = {
  css: ['style', 'styling', 'stylesheet', 'tailwind', 'scss'],
  style: ['css', 'styling', 'theme'],
  ui: ['interface', 'layout', 'design', 'component'],
  ux: ['usability', 'interface', 'layout', 'design'],
  theme: ['dark', 'light', 'color', 'palette', 'style'],
  layout: ['spacing', 'alignment', 'grid', 'flex', 'border', 'margin', 'padding'],
  bug: ['error', 'crash', 'exception', 'broken', 'defect', 'failure'],
  error: ['bug', 'crash', 'exception', 'traceback', 'stacktrace', 'failure'],
  crash: ['bug', 'error', 'exception', 'freeze'],
  deploy: ['deployment', 'hosting', 'release', 'publish', 'vercel'],
  deployment: ['deploy', 'hosting', 'build', 'vercel'],
  db: ['database', 'sql', 'table', 'schema', 'supabase', 'postgres'],
  database: ['db', 'sql', 'table', 'schema', 'migration', 'supabase'],
  docs: ['documentation', 'readme', 'guide', 'changelog'],
  documentation: ['docs', 'readme', 'guide', 'manual'],
  copy: ['copywriting', 'wording', 'headline', 'microcopy', 'text'],
  perf: ['performance', 'speed', 'slow', 'latency', 'optimize'],
  performance: ['perf', 'speed', 'slow', 'lag', 'memory', 'bundle'],
  audio: ['voice', 'microphone', 'mic', 'speech', 'whisper', 'vad'],
  voice: ['audio', 'microphone', 'mic', 'speech', 'whisper', 'vad'],
  mic: ['microphone', 'audio', 'voice'],
  review: ['audit', 'critique', 'diff', 'inspect', 'security'],
  security: ['vulnerability', 'auth', 'secret', 'token', 'xss', 'csrf']
};

const BUILTIN_ROUTING_PROFILES = {
  'everyday-coder': {
    label: 'General coding & implementation',
    strongPhrases: [],
    keywords: ['implement', 'function', 'endpoint', 'component', 'refactor', 'feature'],
    negativePhrases: [],
    negativeKeywords: [],
    intentBoosts: { edit: 1.5, build: 1.5 }
  },
  'bug-detective': {
    label: 'Bug fixing & troubleshooting',
    strongPhrases: [
      'not working', 'does not work', "doesn't work", 'won\'t start', 'wont start',
      'blank screen', 'white screen', 'stack trace', 'root cause', 'error message',
      '500 error', '404 error', 'syntax error', 'type error', 'null pointer',
      'throws an error', 'throws a', 'keeps crashing', 'failed to'
    ],
    keywords: [
      'bug', 'bugs', 'error', 'errors', 'crash', 'crashes', 'crashing', 'broken',
      'fail', 'fails', 'failing', 'failure', 'exception', 'traceback', 'stacktrace',
      '500', '404', 'troubleshoot', 'debug', 'debugging', 'regression', 'stuck',
      'hang', 'freeze', 'undefined', 'throws', 'throwing'
    ],
    negativePhrases: [
      'tab order', 'button spacing', 'font size', 'dark mode', 'light mode',
      'color palette', 'border radius', 'vercel deploy', 'vercel deployment',
      'build log', 'supabase table', 'github pr', 'pull request'
    ],
    negativeKeywords: ['spacing', 'margin', 'padding', 'typography', 'palette', 'curved'],
    intentBoosts: { investigate: 2, fix: 3.5 }
  },
  'deploy-cloud-helper': {
    label: 'GitHub, Vercel & Supabase cloud task',
    strongPhrases: [
      'vercel deploy', 'vercel deployment', 'build log', 'build logs', 'pull request',
      'github action', 'github actions', 'github repo', 'env var', 'env vars',
      'environment variable', 'environment variables', 'supabase table', 'supabase tables',
      'supabase auth', 'rls policy', 'row level security', 'live site', 'custom domain',
      'database migration', 'postgres migration', 'preview url', 'deploy failed',
      'deployment failed', 'ci cd', 'push to github', 'publish to github',
      'publish my', 'publish this', 'git push', 'git commit', 'git status', 'git remote',
      'default branch', 'master branch', 'main branch', 'push local', 'remote main'
    ],
    keywords: [
      'deploy', 'deployment', 'deployments', 'vercel', 'github', 'supabase',
      'database', 'migration', 'migrations', 'hosting', 'domain', 'dns', 'ssl',
      'postgres', 'sql', 'rls', 'pr', 'repository', 'webhook', 'oauth', 'mcp',
      'cloud', 'netlify', 'cloudflare', 'production', 'staging',
      'git', 'push', 'commit', 'publish', 'remote', 'branch', 'branches', 'origin'
    ],
    negativePhrases: ['css layout', 'tab order', 'border radius', 'font size'],
    negativeKeywords: [],
    intentBoosts: { explain: 0.5, investigate: 1, deploy: 5 }
  },
  'content-docs-writer': {
    label: 'Copywriting & documentation task',
    strongPhrases: [
      'user guide', 'release notes', 'landing page copy', 'onboarding text',
      'help doc', 'help docs', 'empty state copy', 'ui copy', 'button text',
      'clearer readme', 'update readme', 'write a readme', 'write a clear readme',
      'create a readme', 'readme.md'
    ],
    keywords: [
      'readme', 'documentation', 'docs', 'changelog', 'copywriting', 'headline',
      'headlines', 'wording', 'microcopy', 'faq', 'tutorial', 'manual', 'copy',
      'tone', 'proofread', 'rewrite', 'tagline', 'announcement', 'blog'
    ],
    negativePhrases: ['console error', 'build log', 'pull request', '500 error', 'css layout'],
    negativeKeywords: ['css', 'scss', 'supabase', 'vercel', 'traceback', 'crash'],
    intentBoosts: { docs: 4, write: 1 }
  },
  'system-architect': {
    label: 'Multi-file planning & architecture',
    strongPhrases: [
      'step by step plan', 'implementation plan', 'system design', 'multi-file',
      'architecture plan', 'high level design', 'break this down', 'design the architecture'
    ],
    keywords: [
      'architect', 'architecture', 'blueprint', 'roadmap', 'pipeline', 'modular',
      'schema', 'structure', 'monorepo', 'scalable', 'scalability', 'plan', 'planning',
      'designing', 'integration'
    ],
    negativePhrases: ['css layout', 'border radius', 'button spacing', 'console error', '500 error'],
    negativeKeywords: ['typo', 'spacing', 'color'],
    intentBoosts: { plan: 5 }
  },
  'independent-critic': {
    label: 'Code review & safety audit',
    strongPhrases: [
      'code review', 'security audit', 'security bugs', 'security risks',
      'edge cases', 'edge case', 'review this diff', 'check for bugs',
      'double check', 'audit for security', 'review my changes', 'review the changes'
    ],
    keywords: [
      'review', 'audit', 'diff', 'critic', 'critique', 'vulnerability',
      'vulnerabilities', 'security', 'xss', 'csrf', 'injection', 'leak',
      'secrets', 'risk', 'risks', 'regression'
    ],
    negativePhrases: ['write a readme', 'landing page copy', 'css layout'],
    negativeKeywords: ['readme', 'headline'],
    intentBoosts: { review: 7 }
  },
  'browser-ui-agent': {
    label: 'Live browser & visual QA task',
    strongPhrases: [
      'in browser', 'in the browser', 'open localhost', 'console error', 'console errors',
      'live page', 'web page', 'visual qa', 'playwright', 'check screenshot',
      'broken image', 'broken images', 'click the button', 'browser tab', 'close tab',
      'switch tab', 'new tab', 'headless browser', 'end to end', 'e2e test'
    ],
    keywords: [
      'browser', 'playwright', 'webpage', 'website', 'localhost', 'http', 'https',
      'screenshot', 'screenshots', 'dom', 'viewport', 'playwright-mcp', 'e2e',
      'navigate', 'url'
    ],
    negativePhrases: [
      'tab order', 'tabindex', 'css form', 'button spacing', 'border radius',
      'font size', 'color palette', 'focus ring', 'tab key', 'tab bar css',
      'readme', 'supabase table'
    ],
    negativeKeywords: ['tabindex', 'css', 'scss', 'margin', 'padding', 'typography'],
    intentBoosts: { test: 2 },
    requiresScreenshotBoost: 14
  },
  'codebase-researcher': {
    label: 'Codebase exploration & explanation',
    strongPhrases: [
      'how does', 'where is', 'walk me through', 'help me understand',
      'explain how', 'find where', 'trace how', 'map out', 'what does'
    ],
    keywords: [
      'research', 'explore', 'understand', 'summarize', 'summary', 'locate',
      'architecture', 'overview', 'trace', 'walkthrough'
    ],
    negativePhrases: [
      'vercel deploy', 'vercel deployment', 'build log', 'supabase table',
      'css layout', 'console error', '500 error', 'write a readme'
    ],
    negativeKeywords: ['fix', 'edit', 'rewrite', 'implement'],
    intentBoosts: { explain: 2.5, investigate: 2 }
  },
  'material3-designer': {
    label: 'UI/UX & visual design polish',
    strongPhrases: [
      'css layout', 'curved border', 'curved borders', 'border radius', 'dark mode',
      'light mode', 'tab order', 'button spacing', 'font size', 'color palette',
      'visual design', 'design system', 'material 3', 'material design',
      'look and feel', 'make it prettier', 'align the', 'responsive layout',
      'hover state', 'focus state', 'empty state design'
    ],
    keywords: [
      'ui', 'ux', 'layout', 'curve', 'curved', 'border', 'borders', 'font', 'fonts',
      'typography', 'css', 'scss', 'tailwind', 'style', 'styles', 'styling', 'theme',
      'themes', 'material', 'button', 'buttons', 'sidebar', 'spacing', 'padding',
      'margin', 'alignment', 'contrast', 'color', 'colors', 'palette', 'icon', 'icons',
      'animation', 'motion', 'radius', 'composer', 'card', 'cards', 'modal', 'tooltip'
    ],
    negativePhrases: [
      'console error', '500 error', 'vercel deployment', 'supabase table', 'pull request',
      'video production', 'video production studio', 'cinematic video', 'cinematography',
      'sound engineering', 'foley', 'color grading', 'shot list', 'edit this video', 'polish this video'
    ],
    negativeKeywords: ['traceback', 'stacktrace', 'migration', 'supabase', 'ffmpeg', 'blender', 'remotion', 'foley', 'cinematography', 'mp4'],
    intentBoosts: {}
  },
  'requirements-coach': {
    label: 'Requirements clarification (/grill)',
    strongPhrases: [
      'interview me', 'clarify requirements', 'ask me questions', 'multiple-choice',
      'multiple choice', 'grill me', 'before building', 'refine my idea',
      'help me clarify', 'requirements first'
    ],
    keywords: ['grill', 'clarify', 'requirements', 'interview', 'ambiguous', 'spec', 'scope'],
    negativePhrases: ['500 error', 'console error', 'css layout'],
    negativeKeywords: [],
    intentBoosts: {}
  },
  'perf-optimizer': {
    label: 'Speed & performance optimization',
    strongPhrases: [
      'too slow', 'really slow', 'memory leak', 'bundle size', 'load time',
      're-render', 're-renders', 'takes forever', 'speed up', 'make it faster',
      'high cpu', 'high memory', 'frame drop'
    ],
    keywords: [
      'slow', 'performance', 'perf', 'optimize', 'optimization', 'memory',
      'lag', 'laggy', 'speed', 'faster', 'bundle', 'benchmark', 'cache',
      'caching', 'throttle', 'debounce', 'render', 'rerender', 'bottleneck'
    ],
    negativePhrases: ['whisper microphone', 'vad latency', 'css layout', 'write a readme'],
    negativeKeywords: ['readme', 'headline'],
    intentBoosts: {}
  },
  'brainstorm-coach': {
    label: 'Brainstorming & idea exploration',
    strongPhrases: [
      'brainstorm ideas', 'give me ideas', 'what should i build', 'rough idea',
      'next steps', 'explore options', 'creative ideas', 'think through'
    ],
    keywords: [
      'brainstorm', 'brainstorming', 'idea', 'ideas', 'notepad', 'suggest',
      'suggestions', 'possibilities', 'concept', 'concepts', 'pitch'
    ],
    negativePhrases: ['500 error', 'css layout', 'vercel deploy', 'review this diff'],
    negativeKeywords: ['bug', 'crash', 'traceback', 'css', 'diff'],
    intentBoosts: {}
  },
  'self-enhancer': {
    label: 'Gravity Studio self-enhancement',
    strongPhrases: [
      'enhance gravity studio', 'improve gravity studio', 'update gravity studio',
      'fix gravity studio', 'upgrade gravity studio', 'enhance this app',
      'self-enhance', 'self enhance'
    ],
    keywords: ['self-enhancer', 'self-enhance'],
    negativePhrases: [
      'github.com', 'push to github', 'publish to github', 'git push',
      'git status', 'git commit', 'git remote', 'vercel deploy', 'supabase table'
    ],
    negativeKeywords: [
      'github', 'vercel', 'supabase', 'git', 'repository',
      'commit', 'push', 'publish', 'remote'
    ],
    intentBoosts: {}
  },
  'business-consultant': {
    label: 'Strategy & functional consulting',
    strongPhrases: [
      'gap analysis', 'business requirement', 'business requirements', 'functional spec',
      'functional design', 'merchandise hierarchy', 'erp mapping', 'solution design',
      'sdd', 'configuration guide', 'implementation guide', 'stakeholder deck',
      'executive summary', 'operating model', 'business case', 'process audit',
      'risk matrix', 'decision matrix', 'integration test', 'go live', 'netsuite',
      'wfx', 'mapping logic', 'linkage rule', 'linkage rules', 'acceptance criteria'
    ],
    keywords: [
      'consultant', 'consulting', 'strategy', 'strategic', 'stakeholder', 'roadmap',
      'workflow', 'process', 'erp', 'netsuite', 'wfx', 'sdd', 'requirement',
      'requirements', 'governance', 'compliance', 'policy', 'sop', 'framework',
      'kpi', 'okr', 'pricing', 'hierarchy', 'mapping', 'recommendation', 'vendor'
    ],
    negativePhrases: [
      'stack trace', 'console error', 'css layout', 'border radius', 'git push',
      'vercel deploy', 'supabase table', 'pull request', 'typeerror', 'npm test'
    ],
    negativeKeywords: ['css', 'scss', 'tailwind', 'traceback', 'stacktrace', 'npm', 'react', 'typescript'],
    intentBoosts: { explain: 1, plan: 2, review: 1.5 }
  },
  'data-doc-analyst': {
    label: 'Data, spreadsheet & document analysis',
    strongPhrases: [
      'reconcile', 'cross-reference', 'cross reference', 'cross-check', 'cross check',
      'row count', 'pivot table', 'executive summary sheet', 'excel workbook',
      'spreadsheet', 'compare csv', 'compare excel', 'field ids', 'source nodes',
      'exact mapping', 'formula', 'data quality', 'mismatch', 'mismatches',
      'discrepancy', 'discrepancies', 'missing rows', 'duplicate rows'
    ],
    keywords: [
      'excel', 'xlsx', 'xlsm', 'csv', 'tsv', 'spreadsheet', 'workbook', 'sheet',
      'sheets', 'column', 'columns', 'rows', 'reconcile', 'reconciliation',
      'discrepancy', 'mismatch', 'dataset', 'metrics', 'chart', 'totals', 'sum',
      'count', 'pdf', 'docx', 'table', 'tables', 'ocr', 'extract'
    ],
    negativePhrases: [
      'console error', 'css layout', 'border radius', 'git push', 'vercel deploy',
      'pull request', 'supabase migration'
    ],
    negativeKeywords: ['css', 'scss', 'traceback', 'stacktrace', 'react', 'webpack', 'vite'],
    intentBoosts: { explain: 0.5, review: 1.5 }
  },
  'creative-director': {
    label: 'Creative direction, brand & content',
    strongPhrases: [
      'brand voice', 'brand identity', 'creative brief', 'campaign concept',
      'marketing campaign', 'social media', 'video script', 'youtube script',
      'reel script', 'storyboard', 'moodboard', 'pitch deck', 'visual direction',
      'art direction', 'visual critique', 'product launch', 'ad copy',
      'content calendar', 'storytelling', 'slogan', 'positioning statement'
    ],
    keywords: [
      'creative', 'campaign', 'brand', 'branding', 'storyboard', 'script',
      'narrative', 'voice', 'aesthetic', 'critique', 'messaging', 'positioning',
      'audience', 'persona', 'concept', 'slogan', 'poster', 'thumbnail',
      'instagram', 'linkedin', 'deck', 'presentation', 'pptx', 'hook', 'angle'
    ],
    negativePhrases: [
      '500 error', '404 error', 'stack trace', 'git push', 'vercel deploy',
      'supabase table', 'pull request', 'unit test', 'typeerror'
    ],
    negativeKeywords: ['traceback', 'stacktrace', 'migration', 'postgres', 'sql', 'npm', 'jest', 'vitest'],
    intentBoosts: {}
  },
  'research-synthesizer': {
    label: 'Research & executive synthesis',
    strongPhrases: [
      'compare these', 'synthesize', 'key takeaways', 'executive brief',
      'literature review', 'summarize all', 'summarize these', 'research brief',
      'pros and cons', 'trade-offs', 'trade offs', 'findings across', 'briefing doc'
    ],
    keywords: [
      'synthesize', 'synthesis', 'takeaway', 'takeaways', 'briefing', 'insight',
      'insights', 'compare', 'comparison', 'findings', 'consensus', 'digest',
      'notes', 'summary', 'summarize', 'citations'
    ],
    negativePhrases: [
      'console error', 'css layout', 'git push', 'vercel deploy', 'fix the bug',
      'review this diff'
    ],
    negativeKeywords: ['css', 'traceback', 'stacktrace', 'npm', 'refactor'],
    intentBoosts: { explain: 1.5 }
  },
  'video-director': {
    label: 'Video creation, animation & editing',
    strongPhrases: [
      'create a video', 'make a video', 'generate a video', 'edit video', 'edit this video',
      'polish this video', 'optimize this video', 'video production', 'video production studio',
      'cinematic video', 'sound engineering', 'color grading', 'motion graphics',
      'paper plane video', 'paper-plane video', 'cartoon video', '3d video', '2d video',
      '2d animation', '3d animation', 'realistic video', 'trim video', 'trim clip',
      'add subtitles', 'add captions', 'vertical reel', 'youtube short', 'export gif',
      'render mp4', 'add voiceover', 'video montage', 'stitch videos', 'merge videos',
      'reframe video', '9:16 reel', 'slow motion', '10 second video', '10s video',
      'shot list', 'cinematography', 'color lut', 'dead air', 'auto-cut', 'auto cut',
      'qa profile', 'brand kit', '3d turntable', 'three.js', 'render html', 'hyperframes',
      'audio master', 'music ducking', 'chroma key', 'export otio'
    ],
    keywords: [
      'video', 'videos', 'mp4', 'webm', 'mov', 'otio', 'cube', 'srt', 'blend', 'glb',
      'animation', 'animate', 'animated', 'cartoon', 'origami', 'storyboard', 'reel',
      'reels', 'shorts', 'tiktok', 'subtitle', 'subtitles', 'captions', 'voiceover',
      'narration', 'ffmpeg', 'trim', 'reframe', 'timelapse', 'slowmo', 'watermark',
      'montage', 'gif', 'cinematography', 'cinematic', 'blender', 'remotion',
      'hyperframes', 'manim', 'foley', 'sfx', 'vfx', 'colorist', 'footage', 'lut',
      'luts', 'compositing', 'kokoro', 'whisper', 'vmaf', 'libvmaf', 'rembg', 'prores',
      'hdr10', 'tonemap', 'chromakey', 'matting', 'parallax', 'lufs', 'loudnorm',
      'ducking', 'karaoke', 'cutaway', 'turntable', 'broll'
    ],
    negativePhrases: [
      'css layout', 'console error', '500 error', 'git push', 'vercel deploy',
      'supabase table', 'pull request', 'sql query', 'excel workbook', 'gap analysis'
    ],
    negativeKeywords: ['sql', 'postgres', 'supabase', 'vercel', 'traceback', 'stacktrace', 'xlsx', 'csv', 'erp', 'netsuite'],
    intentBoosts: {}
  }
};

const FILE_EXT_BOOSTS = [
  { rx: /\.(?:css|scss|sass|less)$/i, agentId: 'material3-designer', score: 4 },
  { rx: /\.(?:md|mdx|txt)$/i, agentId: 'content-docs-writer', score: 3 },
  { rx: /\.(?:sql|prisma)$/i, agentId: 'deploy-cloud-helper', score: 4 },
  { rx: /(?:^|\/)(?:vercel\.json|supabase\/|\.github\/)/i, agentId: 'deploy-cloud-helper', score: 5 },
  { rx: /(?:^|\/)(?:playwright\.config|\.spec\.|\.e2e\.)/i, agentId: 'browser-ui-agent', score: 4 },
  { rx: /(?:^|\/)readme(?:\.md)?$/i, agentId: 'content-docs-writer', score: 5 },
  { rx: /\.(?:mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb)$/i, agentId: 'video-director', score: 7 }
];

const _indexCache = new Map();

function normalizeToken(token) {
  let t = String(token || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '');
  if (!t || t.length < 2) return '';
  if (t.length <= 3) return t;
  if (t.endsWith('ies') && t.length > 4) return t.slice(0, -3) + 'y';
  if (t.endsWith('ing') && t.length > 5) return t.slice(0, -3);
  if (t.endsWith('ers') && t.length > 5) return t.slice(0, -3);
  if (t.endsWith('ed') && t.length > 4) return t.slice(0, -2);
  if (t.endsWith('es') && t.length > 4 && !/(?:ss|us|is)$/.test(t)) return t.slice(0, -2);
  if (t.endsWith('s') && t.length > 3 && !/(?:ss|us|is)$/.test(t)) return t.slice(0, -1);
  return t;
}

function tokenizeText(text, { dropBoilerplate = false } = {}) {
  const raw = String(text || '').toLowerCase();
  const parts = raw.split(/[^a-z0-9_-]+/).filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (part.length < 2) continue;
    // Keep pure numbers only if they look like HTTP status codes (e.g. 404, 500)
    if (/^\d+$/.test(part) && part !== '404' && part !== '500' && part !== '401' && part !== '403' && part !== '502' && part !== '503') {
      continue;
    }
    if (STOP_WORDS.has(part)) continue;
    if (dropBoilerplate && AGENT_BOILERPLATE_WORDS.has(part)) continue;
    const norm = normalizeToken(part);
    if (!norm || STOP_WORDS.has(norm)) continue;
    if (dropBoilerplate && AGENT_BOILERPLATE_WORDS.has(norm)) continue;
    out.push(norm);
    // Also split hyphen/underscore compounds (e.g. "speech-to-text" -> "speech", "text")
    if (part.includes('-') || part.includes('_')) {
      for (const sub of part.split(/[-_]+/)) {
        if (sub.length < 2 || STOP_WORDS.has(sub)) continue;
        if (dropBoilerplate && AGENT_BOILERPLATE_WORDS.has(sub)) continue;
        const subNorm = normalizeToken(sub);
        if (subNorm && subNorm !== norm && !STOP_WORDS.has(subNorm)) {
          if (!dropBoilerplate || !AGENT_BOILERPLATE_WORDS.has(subNorm)) {
            out.push(subNorm);
          }
        }
      }
    }
  }
  return out;
}

function splitListField(val) {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val.map((x) => String(x || '').trim()).filter(Boolean);
  }
  return String(val)
    .split(/[,;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function rosterSignature(agents) {
  return agents
    .map((a) => {
      const id = String(a?.id || '');
      const name = String(a?.name || '');
      const tagline = String(a?.tagline || a?.description || '');
      const when = Array.isArray(a?.whenToUse) ? a.whenToUse.join(',') : String(a?.whenToUse || '');
      const trig = Array.isArray(a?.triggers) ? a.triggers.join(',') : String(a?.triggers || '');
      const kw = Array.isArray(a?.keywords) ? a.keywords.join(',') : String(a?.keywords || '');
      const notFor = Array.isArray(a?.notFor) ? a.notFor.join(',') : String(a?.notFor || '');
      const neg = Array.isArray(a?.negativeTriggers) ? a.negativeTriggers.join(',') : String(a?.negativeTriggers || '');
      const prompt = String(a?.systemPrompt || '').slice(0, 600);
      return `${id}|${name}|${tagline}|${when}|${trig}|${kw}|${notFor}|${neg}|${prompt.length}:${prompt.slice(0, 80)}`;
    })
    .join('\u0001');
}

function extractInlineNegativeClauses(rawText) {
  const text = String(rawText || '');
  const negPhrases = [];
  let positive = text;
  const rx = /(?:do\s+not|don't|never)\s+use\s+(?:for|if|when)\s+([^.;\n]+)/gi;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const clause = String(m[1] || '').trim();
    if (clause) {
      for (const piece of clause.split(/[,/]|(?:\s+or\s+)/i)) {
        const clean = piece.trim().toLowerCase().replace(/^["']|["']$/g, '');
        if (clean.length >= 3) negPhrases.push(clean);
      }
    }
    positive = positive.replace(m[0], ' ');
  }
  return { positiveText: positive, extractedNegatives: negPhrases };
}

function buildAgentRoutingIndex(customAgents = []) {
  const agents = Array.isArray(customAgents) ? customAgents.filter((a) => a && a.id) : [];
  const sig = rosterSignature(agents);
  if (_indexCache.has(sig)) {
    return _indexCache.get(sig);
  }

  const N = Math.max(agents.length, 1);
  const docFreq = new Map();
  const entries = agents.map((agent) => {
    const id = String(agent.id);
    const name = String(agent.name || id);
    const rawTagline = String(agent.tagline || agent.description || '');
    const { positiveText: tagline, extractedNegatives } = extractInlineNegativeClauses(rawTagline);
    const promptHead = String(agent.systemPrompt || agent.prompt || '').slice(0, 600);

    const explicitWhenPhrases = [
      ...splitListField(agent.whenToUse),
      ...splitListField(agent.triggers),
      ...splitListField(agent.keywords)
    ].map((s) => s.toLowerCase());

    const explicitNotPhrases = [
      ...splitListField(agent.notFor),
      ...splitListField(agent.negativeTriggers),
      ...extractedNegatives
    ].map((s) => s.toLowerCase());

    const nameTokens = new Set(tokenizeText(name, { dropBoilerplate: true }));
    const taglineTokens = new Set(tokenizeText(tagline, { dropBoilerplate: true }));
    const whenTokens = new Set(tokenizeText(explicitWhenPhrases.join(' '), { dropBoilerplate: true }));
    const promptTokens = new Set(tokenizeText(promptHead, { dropBoilerplate: true }));
    const allTokens = new Set([...nameTokens, ...taglineTokens, ...whenTokens, ...promptTokens]);

    for (const tok of allTokens) {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }

    // Build clean full-name phrase & simplified phrase (drop parentheticals like "(/grill)")
    const nameLower = name.toLowerCase().replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    const idPhrase = id.toLowerCase().replace(/[-_]+/g, ' ').trim();

    return {
      agent,
      id,
      name,
      nameLower,
      idPhrase,
      hasCustomBoundary: explicitWhenPhrases.length > 0 || explicitNotPhrases.length > 0,
      isBuiltin: Object.prototype.hasOwnProperty.call(BUILTIN_ROUTING_PROFILES, id),
      nameTokens,
      taglineTokens,
      whenTokens,
      promptTokens,
      allTokens,
      explicitWhenPhrases,
      explicitNotPhrases
    };
  });

  const idf = new Map();
  for (const [tok, df] of docFreq.entries()) {
    // Smoothed IDF: rare domain words get higher weight than words shared across many agents
    idf.set(tok, Math.log(1 + (N - df + 0.5) / (df + 0.5)) + 0.4);
  }

  const index = { entries, idf, count: agents.length };
  if (_indexCache.size >= MAX_INDEX_CACHE) {
    const oldestKey = _indexCache.keys().next().value;
    _indexCache.delete(oldestKey);
  }
  _indexCache.set(sig, index);
  return index;
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsPhrase(haystack, phrase) {
  if (!haystack || !phrase) return false;
  const clean = String(phrase).trim().toLowerCase();
  if (!clean) return false;
  if (clean.length <= 2) {
    return new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i').test(haystack);
  }
  // Word-boundary-friendly match for short phrases; substring fallback for paths/slashes
  if (/^[a-z0-9\s'-]+$/i.test(clean)) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?:$|[^a-z0-9])`, 'i').test(haystack);
  }
  return haystack.includes(clean);
}

function expandPromptTokens(baseTokens) {
  const expanded = new Map(); // token -> weight (1.0 direct, 0.55 synonym)
  for (const tok of baseTokens) {
    expanded.set(tok, 1.0);
    const syns = DOMAIN_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) {
        const sn = normalizeToken(s);
        if (sn && !expanded.has(sn)) {
          expanded.set(sn, 0.55);
        }
      }
    }
  }
  return expanded;
}

function isVideoTaskSignal(userPrompt, opts = {}) {
  if (opts.isVideoTask === true) return true;
  if (opts.isVideoTask === false) return false;
  const agentId = String(opts.agentId || '').toLowerCase();
  if (agentId && (agentId === 'video-director' || (opts.agentScope === 'studio' && VPS_AGENT_IDS.has(agentId)))) {
    return true;
  }
  const kinds = Array.isArray(opts.attachedFileKinds)
    ? opts.attachedFileKinds.map((k) => String(k || '').toLowerCase())
    : [];
  if (kinds.includes('video') || kinds.includes('audio')) return true;

  const files = Array.isArray(opts.mentionedFiles) ? opts.mentionedFiles : [];
  if (files.some((f) => /\.(?:mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb)$/i.test(String(f || '')))) {
    return true;
  }

  const text = String(userPrompt || '');
  if (MEDIA_VIDEO_EXT_RX.test(text) || VIDEO_SIGNAL_RX.test(text)) {
    return true;
  }

  if (opts.projectDir) {
    try {
      const videoEngine = require('./videoEngine.cjs');
      if (videoEngine && typeof videoEngine.isVpsDirectory === 'function' && videoEngine.isVpsDirectory(opts.projectDir)) {
        return true;
      }
      const abs = path.resolve(String(opts.projectDir));
      if (fs.existsSync(path.join(abs, 'studio.manifest.json')) || fs.existsSync(path.join(abs, 'scripts', 'studio_engine.py'))) {
        return true;
      }
    } catch {}
  }

  return false;
}

function getAutoSkillCap(userPrompt, opts = {}) {
  return isVideoTaskSignal(userPrompt, opts) ? VIDEO_AUTO_SKILL_CAP : DEFAULT_AUTO_SKILL_CAP;
}

function fallbackAgentObject() {
  return {
    id: 'everyday-coder',
    name: 'Everyday Coder',
    systemPrompt: 'Write clean code, verify changes, and explain clearly.'
  };
}

function selectAutoAgent(userPrompt, customAgents = [], opts = {}) {
  const list = Array.isArray(customAgents) ? customAgents.filter((a) => a && a.id) : [];
  const findById = (id) => list.find((a) => a.id === id) || null;
  const rawPrompt = String(userPrompt || '').trim();
  const text = rawPrompt.toLowerCase();

  if (list.length === 0) {
    return {
      agent: fallbackAgentObject(),
      reason: 'General coding & implementation',
      confidence: 'fallback',
      score: 0,
      consideredCount: 0,
      runnerUp: null,
      candidates: []
    };
  }

  const index = buildAgentRoutingIndex(list);
  // Strip fenced code blocks/stack dumps for non-bug domain matching so logs
  // mentioning "readme" or "browser" don't hijack routing away from bug-detective.
  const proseWithoutFences = rawPrompt.replace(/```[\s\S]*?```/g, ' ').trim();
  const hasCodeFence = proseWithoutFences.length < rawPrompt.length;
  const nonBugText = (hasCodeFence && proseWithoutFences.length >= 6 ? proseWithoutFences : rawPrompt).toLowerCase();
  const rawTokens = tokenizeText(rawPrompt, { dropBoilerplate: false });
  const rawTokenSet = new Set(rawTokens);
  const nonBugTokens = hasCodeFence && proseWithoutFences.length >= 6
    ? tokenizeText(proseWithoutFences, { dropBoilerplate: false })
    : rawTokens;
  const nonBugTokenSet = new Set(nonBugTokens);
  const expandedTokens = expandPromptTokens(rawTokens);
  const nonBugExpandedTokens = hasCodeFence && proseWithoutFences.length >= 6
    ? expandPromptTokens(nonBugTokens)
    : expandedTokens;
  const intent = String(opts.intent || '').toLowerCase();
  const inferredFiles = [];
  const fileMentionRx = /\b(?:readme\.md|[a-z0-9._/-]+\.(?:tsx?|jsx?|cjs|mjs|css|scss|sass|less|sql|prisma|md|mdx|txt|mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb))\b/gi;
  let fm;
  while ((fm = fileMentionRx.exec(rawPrompt)) !== null) {
    if (inferredFiles.length < 10) inferredFiles.push(fm[0]);
  }
  const mentionedFiles = Array.from(
    new Set([
      ...(Array.isArray(opts.mentionedFiles) ? opts.mentionedFiles : []),
      ...inferredFiles
    ].filter(Boolean))
  );
  const hasMediaExtMention =
    MEDIA_VIDEO_EXT_RX.test(rawPrompt) ||
    mentionedFiles.some((fp) => /\.(?:mp4|mov|webm|otio(?:\.json)?|cube|srt|blend|glb)$/i.test(String(fp || '')));
  const previousAgentId = opts.previousAgentId ? String(opts.previousAgentId) : '';
  const connectedMcps = new Set(
    (Array.isArray(opts.connectedMcps) ? opts.connectedMcps : []).map((n) => String(n || '').toLowerCase())
  );
  const isFollowUpPrompt =
    rawPrompt.length > 0 &&
    (rawPrompt.length < 90 ||
      /^\s*(?:now|next|also|and\s+now|try\s+again|looks\s+good|keep\s+going|same\s+for|do\s+the\s+(?:same|next))\b/i.test(
        rawPrompt
      ));

  const isGrillCommand = Boolean(opts.grillOnly) || /(?:^|\s)\/grill\b/i.test(rawPrompt);
  const isSelfEnhance = Boolean(opts.isSelfEnhance) || /(?:^|\s)\/enhance\b/i.test(rawPrompt);
  const conversationKind = opts.conversationKind === 'quick' ? 'quick' : 'project';
  const attachedFileKinds = Array.isArray(opts.attachedFileKinds)
    ? opts.attachedFileKinds.map((k) => String(k || '').toLowerCase()).filter(Boolean)
    : [];
  const hasActualImage = Boolean(opts.hasImage || (opts.hasScreenshot && attachedFileKinds.every((k) => k === 'image')));
  const hasUiBrowserQaCue = /\b(?:browser|webpage|web\s*page|localhost|console\s*error|visual\s*qa|playwright|click|form|navbar|modal|button|layout|ui|ux|screen|css|overlap|clip|align|responsive)\b/i.test(rawPrompt);
  const hasCreativeCue = /\b(?:brand|campaign|poster|ad\s+copy|moodboard|storyboard|creative|social\s+media|thumbnail|pitch\s+deck)\b/i.test(rawPrompt);
  const hasDocBusinessCue = /\b(?:erp|netsuite|wfx|sdd|mapping|workflow|business|consultant|policy|sop|requirement|stakeholder|guide|audit|configuration|integration\s+test|crux|hierarchy)\b/i.test(rawPrompt);
  const allowScreenshotBrowserBoost =
    hasActualImage && !hasCreativeCue && ((conversationKind === 'project' && hasUiBrowserQaCue) || /\b(?:browser|webpage|web\s*page|localhost|playwright|console\s*error|visual\s*qa)\b/i.test(rawPrompt));

  const scored = index.entries.map((entry) => {
    let score = 0;
    const signals = [];
    const profile = BUILTIN_ROUTING_PROFILES[entry.id] || null;
    let explicitMatch = false;
    const matchText = entry.id === 'bug-detective' ? text : nonBugText;
    const matchTokenSet = entry.id === 'bug-detective' ? rawTokenSet : nonBugTokenSet;
    const matchExpanded = entry.id === 'bug-detective' ? expandedTokens : nonBugExpandedTokens;

    // ── Signal 1: Explicit mention / command override ──
    const atIdRx = new RegExp(`(?:^|\\s)[@/]${escapeRegExp(entry.id)}\\b`, 'i');
    if (atIdRx.test(rawPrompt)) {
      score += 100;
      explicitMatch = true;
      signals.push(`explicit @${entry.id}`);
    } else if (
      entry.nameLower.length >= 6 &&
      containsPhrase(text, entry.nameLower) &&
      (text.includes('use ') || text.includes('ask ') || text.includes('with ') || text.includes('via ') || text.includes('specialist'))
    ) {
      score += 90;
      explicitMatch = true;
      signals.push(`explicit mention "${entry.name}"`);
    } else if (entry.nameLower.length >= 10 && containsPhrase(text, entry.nameLower)) {
      score += 50;
      explicitMatch = true;
      signals.push(`agent name "${entry.name}"`);
    }

    if (isSelfEnhance && entry.id === 'self-enhancer') {
      score += 95;
      explicitMatch = true;
      signals.push('/enhance command');
    }
    if (isGrillCommand && entry.id === 'requirements-coach') {
      score += 95;
      explicitMatch = true;
      signals.push('/grill command');
    }

    // ── Signal 2: Dynamic universal metadata & text match (applies to ALL agents) ──
    let metaMatchedCount = 0;
    let metaScore = 0;
    for (const [tok, mult] of matchExpanded.entries()) {
      const idfVal = index.idf.get(tok) || 0.7;
      let tokHit = 0;
      if (entry.whenTokens.has(tok)) {
        // Explicit `whenToUse` / `triggers` / `keywords` authored by user or AG
        tokHit = Math.max(tokHit, 6.0 * idfVal * mult);
      }
      if (entry.nameTokens.has(tok)) {
        tokHit = Math.max(tokHit, 3.2 * idfVal * mult);
      }
      if (entry.taglineTokens.has(tok)) {
        tokHit = Math.max(tokHit, 2.8 * idfVal * mult);
      }
      if (entry.promptTokens.has(tok)) {
        tokHit = Math.max(tokHit, 1.4 * idfVal * mult);
      }
      if (tokHit > 0) {
        metaScore += tokHit;
        if (mult >= 1.0) metaMatchedCount += 1;
      }
    }

    // Exact phrase matches from user/AG-authored `whenToUse` / `triggers`
    let whenPhraseHits = 0;
    for (const phrase of entry.explicitWhenPhrases) {
      if (phrase.length >= 3 && containsPhrase(matchText, phrase)) {
        whenPhraseHits += 1;
        metaScore += phrase.includes(' ') ? 9 : 4.5;
      }
    }

    // Coherence bonus when multiple distinct prompt terms align with the agent
    if (metaMatchedCount >= 2) {
      metaScore += Math.min(8, (metaMatchedCount - 1) * 2.5);
    }

    // Keep dynamic metadata strong for custom/AG-added agents, balanced for built-ins
    const metaCap = entry.isBuiltin ? 16 : 40;
    const cappedMeta = Math.min(metaCap, metaScore);
    if (cappedMeta > 0.5) {
      score += cappedMeta;
      if (whenPhraseHits > 0) {
        signals.push(`custom trigger (${whenPhraseHits})`);
      } else if (metaMatchedCount > 0) {
        signals.push(`description match (${metaMatchedCount})`);
      }
    }

    // User/AG-authored negative triggers (`notFor` / `negativeTriggers`)
    let negHits = 0;
    for (const negPhrase of entry.explicitNotPhrases) {
      if (negPhrase.length >= 3 && containsPhrase(matchText, negPhrase)) {
        negHits += 1;
        score -= negPhrase.includes(' ') ? 14 : 7;
      }
    }
    if (negHits > 0) {
      signals.push(`negative boundary (${negHits})`);
    }

    // ── Signal 3: Built-in routing profiles (strong phrases, keywords, boundaries) ──
    let domainKwHits = 0;
    if (profile) {
      let phraseHits = 0;
      for (const phrase of profile.strongPhrases) {
        if (containsPhrase(matchText, phrase)) {
          phraseHits += 1;
          score += 10;
        }
      }
      if (phraseHits > 0) signals.push(`strong phrase (${phraseHits})`);

      let kwHits = 0;
      for (const kw of profile.keywords) {
        const kwNorm = normalizeToken(kw);
        if (
          matchTokenSet.has(kw) ||
          (kwNorm && matchTokenSet.has(kwNorm)) ||
          (kw.includes('-') && containsPhrase(matchText, kw))
        ) {
          kwHits += 1;
          score += entry.id === 'everyday-coder' ? 1.5 : 4.2;
        }
      }
      domainKwHits = kwHits;
      if (kwHits >= 2 && entry.id !== 'everyday-coder') {
        // Multi-keyword coherence bonus
        score += Math.min(6, (kwHits - 1) * 2.0);
      }
      if (kwHits > 0) signals.push(`domain terms (${kwHits})`);

      for (const np of profile.negativePhrases) {
        if (containsPhrase(matchText, np)) {
          score -= 10;
          negHits += 1;
        }
      }
      for (const nk of profile.negativeKeywords) {
        const nkNorm = normalizeToken(nk);
        if (matchTokenSet.has(nk) || (nkNorm && matchTokenSet.has(nkNorm))) {
          score -= 4.5;
          negHits += 1;
        }
      }

      if (allowScreenshotBrowserBoost && profile.requiresScreenshotBoost) {
        score += profile.requiresScreenshotBoost;
        signals.push('UI screenshot attached');
      }

      // Attachment-type boosts (non-coding file awareness)
      if (attachedFileKinds.length > 0) {
        const hasSheet = attachedFileKinds.some((k) => k === 'xlsx' || k === 'csv');
        const hasRichDoc = attachedFileKinds.some((k) => k === 'docx' || k === 'pdf' || k === 'pptx');
        const hasVideoOrAudio = attachedFileKinds.includes('video') || attachedFileKinds.includes('audio');
        const isCodeOrDeployTask = /\b(?:fix|bug|crash|traceback|typeerror|git|push|commit|deploy|vercel|supabase|css|react|typescript)\b/i.test(matchText);
        // Always preserve video/audio attachment boost even when prompt mentions fix/code words
        if (entry.id === 'video-director' && hasVideoOrAudio) {
          score += 12;
          signals.push('video/audio media attached');
        } else if (!isCodeOrDeployTask) {
          if (entry.id === 'data-doc-analyst' && hasSheet) {
            score += 6;
            signals.push('spreadsheet attached');
          } else if (entry.id === 'business-consultant' && hasRichDoc && hasDocBusinessCue) {
            score += 6.5;
            signals.push('business/spec doc attached');
          } else if (entry.id === 'creative-director' && attachedFileKinds.includes('pptx') && !hasDocBusinessCue) {
            score += 4.5;
            signals.push('presentation attached');
          }
        }
      }

      // ── Signal 4: Intent alignment ──
      if (intent && profile.intentBoosts && profile.intentBoosts[intent]) {
        score += profile.intentBoosts[intent];
        signals.push(`intent:${intent}`);
      }

      // Avoid hijacking read-only GitHub repository audits into Deploy & Cloud Helper
      if (entry.id === 'deploy-cloud-helper') {
        const isRepoAuditOrReview =
          intent === 'review' ||
          /\b(?:audit|product\s+architect|architecture|codebase\s+discovery|review\s+(?:this|the|my)?\s*(?:repo|repository|codebase|code|app))\b/i.test(matchText);
        const hasCloudDeployAction =
          /\b(?:deploy|vercel|supabase|netlify|cloudflare|push\s+to|publish\s+to|publish\s+(?:my|this|the|local)|git\s+(?:push|commit|remote|status)|pull\s+request|github\s+actions|env\s*vars?|rls\s+policy|migration|domain|dns)\b/i.test(matchText);
        if (isRepoAuditOrReview && !hasCloudDeployAction) {
          score -= 12;
          signals.push('audit penalty (non-deploy)');
        }
      }
    }

    // ── Signal 5: Live MCP connection awareness ──
    const hasVideoAttachment = attachedFileKinds.includes('video') || attachedFileKinds.includes('audio');
    if (connectedMcps.size > 0) {
      if (
        domainKwHits > 0 &&
        entry.id === 'deploy-cloud-helper' &&
        (connectedMcps.has('github') || connectedMcps.has('vercel') || connectedMcps.has('supabase'))
      ) {
        score += 2.0;
        signals.push('live MCP connected');
      } else if (domainKwHits > 0 && entry.id === 'browser-ui-agent' && connectedMcps.has('playwright')) {
        score += 2.0;
        signals.push('live MCP connected');
      } else if (
        connectedMcps.has('gravity-tools') &&
        entry.id === 'video-director' &&
        (domainKwHits > 0 || hasVideoAttachment || hasMediaExtMention)
      ) {
        score += 2.5;
        signals.push('live gravity-tools MCP connected');
      } else if (
        connectedMcps.has('gravity-tools') &&
        entry.agent?.scope === 'studio' &&
        (domainKwHits > 0 || hasVideoAttachment || hasMediaExtMention)
      ) {
        score += 2.0;
        signals.push('live gravity-tools MCP connected');
      }
    }

    // ── Signal 6: Multi-turn follow-up continuity ──
    if (
      isFollowUpPrompt &&
      previousAgentId &&
      previousAgentId !== 'everyday-coder' &&
      entry.id === previousAgentId &&
      negHits === 0
    ) {
      score += 4.5;
      signals.push('follow-up continuity');
    }

    // File extension alignment
    let fileBonus = 0;
    if (mentionedFiles.length > 0) {
      for (const fp of mentionedFiles) {
        const normPath = String(fp || '').replace(/\\/g, '/');
        for (const rule of FILE_EXT_BOOSTS) {
          if (rule.agentId === entry.id && rule.rx.test(normPath)) {
            fileBonus = Math.max(fileBonus, rule.score);
          }
        }
      }
      if (fileBonus > 0) {
        score += fileBonus;
        signals.push('file type match');
      }
    }
    if (fileBonus === 0 && entry.id === 'video-director' && MEDIA_VIDEO_EXT_RX.test(matchText)) {
      score += 6;
      signals.push('media extension match');
    }

    // Subtle bonus for custom/newly added specialists when tied closely on a real match
    if (!entry.isBuiltin && score >= MIN_SPECIALIST_SCORE) {
      score += 1.0;
    }

    const roundedScore = Math.round(score * 10) / 10;
    return {
      entry,
      score: roundedScore,
      explicitMatch,
      signals
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Prefer non-everyday specialists on an exact non-zero tie
    if (a.entry.id === 'everyday-coder' && b.entry.id !== 'everyday-coder') return 1;
    if (b.entry.id === 'everyday-coder' && a.entry.id !== 'everyday-coder') return -1;
    // Prefer custom agents over built-ins if tied at high score
    if (a.entry.isBuiltin !== b.entry.isBuiltin) return a.entry.isBuiltin ? 1 : -1;
    return 0;
  });

  const best = scored[0];
  const fallbackEntry = scored.find((s) => s.entry.id === 'everyday-coder') || best;
  const topCandidates = scored.slice(0, 3).map((s) => ({
    id: s.entry.id,
    name: s.entry.name,
    score: s.score,
    signals: s.signals
  }));

  // Clean confidence threshold: if no specialist earned enough signal, use Everyday Coder
  const useFallback =
    !best ||
    (!best.explicitMatch &&
      (best.score < MIN_SPECIALIST_SCORE || best.entry.id === 'everyday-coder'));

  if (useFallback) {
    let picked = null;
    let fallbackReason = 'General coding & implementation (default fallback)';
    if (conversationKind === 'quick') {
      const hasSheet = attachedFileKinds.some((k) => k === 'xlsx' || k === 'csv');
      const hasRichDoc = attachedFileKinds.some((k) => k === 'docx' || k === 'pdf' || k === 'pptx');
      if (hasSheet && findById('data-doc-analyst')) {
        picked = findById('data-doc-analyst');
        fallbackReason = 'Spreadsheet & data analysis (Quick Chat default)';
      } else if (hasRichDoc && hasDocBusinessCue && findById('business-consultant')) {
        picked = findById('business-consultant');
        fallbackReason = 'Functional & strategy consulting (Quick Chat default)';
      } else if (hasCreativeCue && findById('creative-director')) {
        picked = findById('creative-director');
        fallbackReason = 'Creative & content strategy (Quick Chat default)';
      } else if (findById('research-synthesizer')) {
        picked = findById('research-synthesizer');
        fallbackReason = 'General analysis & synthesis (Quick Chat default)';
      }
    }
    if (!picked) {
      picked = findById('everyday-coder') || fallbackEntry?.entry?.agent || list[0] || fallbackAgentObject();
    }
    const runnerUpCandidate = scored.find((s) => s.entry.id !== picked.id && s.score > 0);
    const fallbackIsVideo = isVideoTaskSignal(rawPrompt, {
      agentId: picked?.id,
      agentScope: picked?.scope,
      attachedFileKinds,
      mentionedFiles,
      projectDir: opts.projectDir
    });
    return {
      agent: picked,
      reason: fallbackReason,
      confidence: 'fallback',
      score: best ? best.score : 0,
      consideredCount: list.length,
      runnerUp: runnerUpCandidate
        ? { id: runnerUpCandidate.entry.id, name: runnerUpCandidate.entry.name, score: runnerUpCandidate.score }
        : null,
      candidates: topCandidates,
      isVideoTask: fallbackIsVideo,
      maxAutoSkills: fallbackIsVideo ? VIDEO_AUTO_SKILL_CAP : DEFAULT_AUTO_SKILL_CAP,
      recommendedMcps: fallbackIsVideo ? ['gravity-tools'] : []
    };
  }

  const runnerUpItem = scored.find((s) => s.entry.id !== best.entry.id);
  const margin = runnerUpItem ? best.score - Math.max(0, runnerUpItem.score) : best.score;
  const confidence =
    best.explicitMatch || (best.score >= HIGH_CONFIDENCE_SCORE && margin >= 3)
      ? 'high'
      : 'medium';

  const profile = BUILTIN_ROUTING_PROFILES[best.entry.id];
  const whyTag = best.signals.length > 0 ? best.signals.slice(0, 2).join(', ') : 'best domain match';
  const reason = best.explicitMatch
    ? `Selected directly (${whyTag})`
    : profile
      ? `${profile.label} (${whyTag})`
      : `Matched ${best.entry.name} (${whyTag})`;

  const routedIsVideo = isVideoTaskSignal(rawPrompt, {
    agentId: best.entry.id,
    agentScope: best.entry.agent?.scope,
    attachedFileKinds,
    mentionedFiles,
    projectDir: opts.projectDir
  });

  return {
    agent: best.entry.agent,
    reason,
    confidence,
    score: best.score,
    consideredCount: list.length,
    runnerUp: runnerUpItem
      ? { id: runnerUpItem.entry.id, name: runnerUpItem.entry.name, score: runnerUpItem.score }
      : null,
    candidates: topCandidates,
    isVideoTask: routedIsVideo,
    maxAutoSkills: routedIsVideo ? VIDEO_AUTO_SKILL_CAP : DEFAULT_AUTO_SKILL_CAP,
    recommendedMcps: routedIsVideo ? ['gravity-tools'] : []
  };
}

function explainRoutingDecision(result) {
  if (!result || !result.agent) return 'Using Everyday Coder (default fallback)';
  const total = Number(result.consideredCount || 0);
  const countText = total > 0 ? ` across ${total} specialists` : '';
  if (result.confidence === 'fallback') {
    return `Using ${result.agent.name} (general fallback${countText})`;
  }
  return `Picked ${result.agent.name} (${result.confidence || 'medium'} confidence${countText})`;
}

module.exports = {
  selectAutoAgent,
  buildAgentRoutingIndex,
  explainRoutingDecision,
  extractInlineNegativeClauses,
  isVideoTaskSignal,
  getAutoSkillCap,
  BUILTIN_ROUTING_PROFILES,
  MEDIA_VIDEO_EXT_RX,
  DEFAULT_AUTO_SKILL_CAP,
  VIDEO_AUTO_SKILL_CAP,
  normalizeToken,
  MIN_SPECIALIST_SCORE
};
