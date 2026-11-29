/**
 * Library surface. Every CLI command and every MCP tool goes through these
 * same functions — there is exactly one implementation of each behavior.
 */

export * from './accept.js';
export * from './check.js';
export * from './config.js';
export * from './diff.js';
export * from './errors.js';
export * from './jsonpath.js';
export * from './normalize.js';
export * from './paths.js';
export * from './record.js';
export * from './replay.js';
export * from './report.js';
export * from './scrub.js';
export * from './sheet.js';
export * as log from './log.js';
