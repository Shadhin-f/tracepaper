/**
 * Zero-dependency HTML template. [T8]
 *
 * Inline CSS and inline JS only — no CDN links, no external fonts, no build
 * step — so the report opens straight off the filesystem and can be attached
 * to a pull request.
 */

/** Escape `& < > " '` for safe interpolation into HTML text or attributes. */
export function escapeHtml(_value: unknown): string {
  throw notImplemented('escapeHtml');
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
export const STYLES: string = '';

/** Inline script: collapsible cards only, no framework. */
export const SCRIPT: string = '';

/** Wrap pre-rendered sections in the full HTML document. */
export function renderDocument(_data: TemplateData): string {
  throw notImplemented('renderDocument');
}

function notImplemented(name: string): Error {
  return new Error(`report-template.${name}() is not implemented yet (see task T8)`);
}
