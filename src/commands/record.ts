/**
 * `tracepaper record` — flag parsing + proxy lifecycle. [T2]
 */

import { defaultConfig } from '../config.js';
import * as log from '../log.js';
import { resolvePaths } from '../paths.js';
import { startRecorder } from '../record.js';

export interface RecordCommandOptions {
  target: string;
  port?: string;
  sheets?: string;
  skip?: string;
}

/** Start the proxy, log one line per captured sheet, summarize on SIGINT. */
export function runRecordCommand(options: RecordCommandOptions): Promise<number> {
  const config = defaultConfig();
  config.target = options.target;

  const port = options.port ? Number(options.port) : config.port;
  const paths = resolvePaths(process.cwd(), options.sheets);
  const skip = options.skip ? options.skip.split(',').map((s) => s.trim()).filter(Boolean) : [];

  return new Promise((resolve, reject) => {
    startRecorder({
      target: options.target,
      port,
      sheetsDir: paths.sheets,
      skip,
      config,
      routesFile: paths.routes,
    })
      .then((handle) => {
        log.info(`tracepaper: recording ${options.target} -> http://localhost:${handle.port}`);

        const onSigint = (): void => {
          process.off('SIGINT', onSigint);
          handle
            .close()
            .then((summary) => {
              log.info(`tracepaper: ${summary.sheets} sheets, ${summary.routes} routes`);
              resolve(0);
            })
            .catch(reject);
        };
        process.on('SIGINT', onSigint);
      })
      .catch(reject);
  });
}
