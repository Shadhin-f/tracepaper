/**
 * Zero-dependency HTML template. [T8]
 *
 * Inline CSS and inline JS only — no CDN links, no external fonts, no build
 * step — so the report opens straight off the filesystem and can be attached
 * to a pull request.
 */

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape `& < > " '` for safe interpolation into HTML text or attributes. */
export function escapeHtml(value: unknown): string {
  const str =
    value === undefined
      ? 'undefined'
      : value === null
        ? 'null'
        : typeof value === 'string'
          ? value
          : JSON.stringify(value);
  return str.replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]!);
}

export interface TemplateData {
  title: string;
  target: string;
  generatedAt: string;
  startedAt: string;
  summary: { passed: number; drifted: number; errored: number };
  /** Pre-rendered, already-escaped section markup. */
  sections: string[];
}

/** Inline stylesheet for the whole document. */
export const STYLES = `
  :root { color-scheme: light dark; }
  body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 2rem; background: #f6f7f9; color: #1a1a1a; }
  h1 { font-size: 1.4rem; margin: 0 0 0.25rem; }
  .meta { color: #555; font-size: 0.85rem; margin-bottom: 1.5rem; }
  .summary { display: flex; gap: 1rem; margin-bottom: 2rem; }
  .summary .stat { padding: 0.75rem 1.25rem; border-radius: 8px; font-weight: 600; }
  .stat.passed { background: #dcf5e3; color: #146c2e; }
  .stat.drifted { background: #fff0cc; color: #8a5a00; }
  .stat.errored { background: #fde2e1; color: #9b1c1c; }
  section { margin-bottom: 2rem; }
  section > h2 { font-size: 1.1rem; border-bottom: 1px solid #ddd; padding-bottom: 0.4rem; }
  .card { border: 1px solid #ddd; border-radius: 8px; margin-bottom: 0.75rem; background: #fff; overflow: hidden; }
  .card-header { padding: 0.6rem 1rem; cursor: pointer; display: flex; justify-content: space-between; gap: 1rem; font-family: monospace; }
  .card.status-drifted .card-header { background: #fff7e0; }
  .card.status-errored .card-header { background: #fdeceb; }
  .card.status-passed .card-header { background: #effaf0; }
  .card-body { padding: 0 1rem 0.75rem; display: none; }
  .card.open .card-body { display: block; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; margin-top: 0.5rem; }
  th, td { text-align: left; padding: 0.35rem 0.5rem; border-bottom: 1px solid #eee; vertical-align: top; word-break: break-word; }
  th { color: #555; font-weight: 600; }
  .badge { font-size: 0.7rem; padding: 0.1rem 0.5rem; border-radius: 10px; text-transform: uppercase; }
  .badge.drifted { background: #fff0cc; color: #8a5a00; }
  .badge.errored { background: #fde2e1; color: #9b1c1c; }
  .badge.passed { background: #dcf5e3; color: #146c2e; }
  .error-text { color: #9b1c1c; font-family: monospace; white-space: pre-wrap; }
  .blind-route { font-family: monospace; padding: 0.3rem 0; border-bottom: 1px solid #eee; }
  .empty { color: #777; font-style: italic; }
`;

/** Inline script: collapsible cards only, no framework. */
export const SCRIPT = `
  document.addEventListener('click', function (event) {
    var header = event.target.closest('.card-header');
    if (!header) return;
    var card = header.closest('.card');
    if (card) card.classList.toggle('open');
  });
`;

/** Wrap pre-rendered sections in the full HTML document. */
export function renderDocument(data: TemplateData): string {
  const { passed, drifted, errored } = data.summary;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(data.title)}</title>
<style>${STYLES}</style>
</head>
<body>
<h1>${escapeHtml(data.title)}</h1>
<div class="meta">
  target: <strong>${escapeHtml(data.target)}</strong> &middot;
  run started: ${escapeHtml(data.startedAt)} &middot;
  report generated: ${escapeHtml(data.generatedAt)}
</div>
<div class="summary">
  <div class="stat passed">${passed} passed</div>
  <div class="stat drifted">${drifted} drifted</div>
  <div class="stat errored">${errored} errored</div>
</div>
${data.sections.join('\n')}
<script>${SCRIPT}</script>
</body>
</html>
`;
}
