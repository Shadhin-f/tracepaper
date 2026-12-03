/**
 * `tracepaper record` — flag parsing + proxy lifecycle. [T2]
 */

import { loadConfig } from '../config.js';
import * as log from '../log.js';
import { resolvePaths } from '../paths.js';
import { startRecorder } from '../record.js';

export interface RecordCommandOptions {
  target: string;
  port?: string;
  host?: string;
  sheets?: string;
  skip?: string;
  overwrite?: boolean;
}

/** Start the proxy, log one line per captured sheet, summarize on SIGINT. */
export function runRecordCommand(options: RecordCommandOptions): Promise<number> {
  const config = loadConfig(process.cwd(), {
    target: options.target,
    ...(options.port ? { port: Number(options.port) } : {}),
  });

  const port = config.port;
  const sheetsDir = options.sheets ?? config.sheetsDir;
  const paths = resolvePaths(process.cwd(), sheetsDir);
  const skip = options.skip ? options.skip.split(',').map((s) => s.trim()).filter(Boolean) : [];

  return new Promise((resolve, reject) => {
    startRecorder({
      target: options.target,
      port,
      host: options.host,
      sheetsDir: paths.sheets,
      skip,
      config,
      routesFile: paths.routes,
      overwrite: options.overwrite,
    })
      .then((handle) => {
        log.info(`tracepaper: recording ${options.target} -> http://localhost:${handle.port}`);

        const onSigint = (): void => {
          process.off('SIGINT', onSigint);
          handle
            .close()
            .then((summary) => {
              const skippedMsg = summary.skipped > 0 ? `, ${summary.skipped} skipped` : '';
              log.info(`tracepaper: ${summary.sheets} sheets${skippedMsg}, ${summary.routes} routes`);
              resolve(0);
            })
            .catch(reject);
        };
        process.on('SIGINT', onSigint);
      })
      .catch(reject);
  });
}
