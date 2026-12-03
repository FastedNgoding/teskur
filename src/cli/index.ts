import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import pc from 'picocolors';
import { diffResponses, runRequest } from '../engine/index.js';
import {
  exportEnvironmentToPostman,
  exportToPostmanCollection,
  importFromOpenApi,
  importFromPostmanCollection,
  importFromPostmanEnvironment,
  parseCurl,
  toCurl,
} from '../interop/index.js';
import { startMockServer, startUiServer, type TunnelProvider } from '../server/index.js';
import {
  findWorkspaceRoot,
  getHistoryEntry,
  initWorkspace,
  loadWorkspace,
  saveCollection,
  saveEnvironment,
  saveRequest,
  workspaceExists,
} from '../storage/index.js';
import type { ExecutionResult, RequestSpec } from '../types/index.js';

function openBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function formatMethodBadge(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return pc.green(pc.bold(method.padEnd(7)));
    case 'POST':
      return pc.blue(pc.bold(method.padEnd(7)));
    case 'PUT':
    case 'PATCH':
      return pc.yellow(pc.bold(method.padEnd(7)));
    case 'DELETE':
      return pc.red(pc.bold(method.padEnd(7)));
    default:
      return pc.cyan(pc.bold(method.padEnd(7)));
  }
}

function formatStatus(status: number): string {
  if (status >= 200 && status < 300) return pc.green(pc.bold(String(status)));
  if (status >= 300 && status < 400) return pc.cyan(pc.bold(String(status)));
  if (status >= 400 && status < 500) return pc.yellow(pc.bold(String(status)));
  return pc.red(pc.bold(String(status)));
}

function printExecutionResult(res: ExecutionResult, verbose = false): boolean {
  const passedAssertions = res.assertions.filter((a) => a.passed).length;
  const totalAssertions = res.assertions.length;
  const allPassed = passedAssertions === totalAssertions && !res.error;

  const badge = allPassed ? pc.green('PASS') : pc.red('FAIL');
  console.log(
    `${badge}  ${formatMethodBadge(res.request.method)} ${formatStatus(res.response.status)} ${pc.bold(res.requestName)} ${pc.dim(`(${res.response.durationMs}ms, ${res.response.bodySizeBytes}B)`)}`,
  );

  if (res.refreshedAuth) {
    console.log(pc.cyan('       ↻ Auth refreshed automatically after 401'));
  }

  if (res.error) {
    console.log(pc.red(`       Error: ${res.error}`));
  }

  for (const a of res.assertions) {
    if (!a.passed || verbose) {
      const icon = a.passed ? pc.green('✓') : pc.red('✗');
      console.log(`       ${icon} ${a.message}`);
    }
  }

  for (const ex of res.extracted) {
    console.log(pc.magenta(`       → extracted {{${ex.var}}} = ${ex.value}`));
  }

  if (verbose && res.response.body) {
    console.log(pc.dim('--- Response Body ---'));
    console.log(res.response.body.slice(0, 2000));
  }

  return allPassed;
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('teskur')
    .description(
      'Ultra-lightweight, Git-first collaborative backend API & protocol testing tool',
    )
    .version('0.1.0');

  program
    .command('init')
    .description('Initialize a .teskur/ workspace in the current directory')
    .argument('[name]', 'Workspace name')
    .option('-f, --force', 'Reinitialize workspace configuration')
    .action(async (name: string | undefined, opts: { force?: boolean }) => {
      const rootDir = process.cwd();
      const ws = await initWorkspace(rootDir, { name, force: opts.force });
      console.log(pc.green(`Initialized teskur workspace "${ws.config.name}" in .teskur/`));
      console.log(pc.dim(`  Collections: ${ws.collections.length}, Requests: ${ws.requests.length}`));
      console.log(pc.dim(`  Environments: ${ws.environments.map((e) => e.name).join(', ')}`));
    });

  program
    .command('run')
    .description('Run a request, collection, or entire workspace')
    .argument('[target]', 'Request ID (e.g. health-check or core/health-check)')
    .option('-e, --env <name>', 'Environment name (default from workspace)')
    .option('-c, --collection <id>', 'Run all requests in a collection')
    .option('-a, --all', 'Run all requests in the workspace')
    .option('--var <pairs...>', 'Override runtime variables (key=value)')
    .option('-v, --verbose', 'Show response bodies and all assertion details')
    .option('--json', 'Output raw JSON execution results')
    .option('--bail', 'Stop on first failure')
    .option('--timeout <ms>', 'Request timeout in milliseconds', '30000')
    .action(
      async (
        target: string | undefined,
        opts: {
          env?: string;
          collection?: string;
          all?: boolean;
          var?: string[];
          verbose?: boolean;
          json?: boolean;
          bail?: boolean;
          timeout: string;
        },
      ) => {
        const rootDir = await findWorkspaceRoot();
        if (!(await workspaceExists(rootDir))) {
          console.error(pc.red('No .teskur/ workspace found. Run `teskur init` first.'));
          process.exitCode = 1;
          return;
        }

        const ws = await loadWorkspace(rootDir);
        const envName = opts.env ?? ws.config.defaultEnvironment ?? 'local';
        const runtimeVars: Record<string, string> = {};
        for (const pair of opts.var ?? []) {
          const eq = pair.indexOf('=');
          if (eq !== -1) {
            runtimeVars[pair.slice(0, eq)] = pair.slice(eq + 1);
          }
        }

        let toRun: RequestSpec[] = [];
        if (opts.all) {
          toRun = ws.requests;
        } else if (opts.collection) {
          toRun = ws.requests.filter((r) => r.collection === opts.collection);
        } else if (target) {
          toRun = ws.requests.filter(
            (r) => r.id === target || `${r.collection}/${r.id}` === target,
          );
        } else {
          toRun = ws.requests;
        }

        if (toRun.length === 0) {
          console.error(pc.red(`No matching requests found for target "${target ?? ''}"`));
          process.exitCode = 1;
          return;
        }

        const results: ExecutionResult[] = [];
        let failures = 0;

        for (const req of toRun) {
          const result = await runRequest(req, {
            environment: envName,
            runtimeVars,
            workspace: ws,
            rootDir,
            timeoutMs: Number.parseInt(opts.timeout, 10) || 30000,
          });
          results.push(result);

          if (!opts.json) {
            const ok = printExecutionResult(result, opts.verbose);
            if (!ok) {
              failures++;
              if (opts.bail) break;
            }
          } else if (result.error || result.assertions.some((a) => !a.passed)) {
            failures++;
            if (opts.bail) break;
          }
        }

        if (opts.json) {
          console.log(JSON.stringify(results, null, 2));
        } else {
          console.log(
            `\n${pc.bold('Summary:')} ${results.length - failures}/${results.length} passed (${pc.dim(`env=${envName}`)})`,
          );
        }

        if (failures > 0) process.exitCode = 1;
      },
    );

  program
    .command('export')
    .description('Export workspace or environment to Postman v2.1 or cURL')
    .option('-f, --format <format>', 'Output format: postman | curl', 'postman')
    .option('-c, --collection <id>', 'Filter by collection ID')
    .option('-e, --env <name>', 'Export specific environment to .postman_environment.json')
    .option('-r, --request <id>', 'Request ID (for curl format)')
    .option('-o, --output <file>', 'Write output to file')
    .option('--include-secrets', 'Include local secret variables in Postman env export')
    .action(
      async (opts: {
        format: string;
        collection?: string;
        env?: string;
        request?: string;
        output?: string;
        includeSecrets?: boolean;
      }) => {
        const rootDir = await findWorkspaceRoot();
        const ws = await loadWorkspace(rootDir);

        let outputText = '';
        if (opts.format === 'curl') {
          const req = ws.requests.find(
            (r) => !opts.request || r.id === opts.request || `${r.collection}/${r.id}` === opts.request,
          );
          if (!req) {
            console.error(pc.red('Request not found for cURL export'));
            process.exitCode = 1;
            return;
          }
          const envData = opts.env ? ws.environments.find((e) => e.name === opts.env) : undefined;
          outputText = toCurl(req, envData?.merged ?? {});
        } else if (opts.env) {
          const env = ws.environments.find((e) => e.name === opts.env);
          if (!env) {
            console.error(pc.red(`Environment "${opts.env}" not found`));
            process.exitCode = 1;
            return;
          }
          outputText = JSON.stringify(
            exportEnvironmentToPostman(env, { includeLocalSecrets: opts.includeSecrets }),
            null,
            2,
          );
        } else {
          outputText = JSON.stringify(
            exportToPostmanCollection(ws, { collectionId: opts.collection }),
            null,
            2,
          );
        }

        if (opts.output) {
          await fs.mkdir(path.dirname(path.resolve(opts.output)), { recursive: true });
          await fs.writeFile(opts.output, outputText, 'utf8');
          console.log(pc.green(`Exported ${opts.format} output to ${opts.output}`));
        } else {
          console.log(outputText);
        }
      },
    );

  program
    .command('import')
    .description('Import Postman v2.1 collection/environment, OpenAPI 3.x spec, or cURL command')
    .argument('<source>', 'File path or cURL command string')
    .option('-f, --format <format>', 'auto | postman | postman-env | openapi | curl', 'auto')
    .option('-c, --collection <id>', 'Target collection ID (for cURL imports)')
    .action(async (source: string, opts: { format: string; collection?: string }) => {
      const rootDir = await findWorkspaceRoot();
      if (!(await workspaceExists(rootDir))) {
        await initWorkspace(rootDir);
      }

      if (opts.format === 'curl' || source.trim().toLowerCase().startsWith('curl ')) {
        const req = parseCurl(source, { collection: opts.collection ?? 'default' });
        await saveRequest(rootDir, req);
        console.log(pc.green(`Imported cURL request "${req.name}" into ${req.collection}/${req.id}`));
        return;
      }

      const raw = await fs.readFile(source, 'utf8');
      let detectedFormat = opts.format;
      let parsedJson: Record<string, unknown> | null = null;
      try {
        parsedJson = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        parsedJson = null;
      }

      if (detectedFormat === 'auto') {
        if (parsedJson?._postman_variable_scope === 'environment' || Array.isArray(parsedJson?.values)) {
          detectedFormat = 'postman-env';
        } else if (parsedJson?.item && parsedJson?.info) {
          detectedFormat = 'postman';
        } else {
          detectedFormat = 'openapi';
        }
      }

      if (detectedFormat === 'postman-env') {
        const env = importFromPostmanEnvironment(parsedJson);
        await saveEnvironment(rootDir, env.name, 'shared', env.shared, {
          allowSecretsInShared: true,
        });
        if (Object.keys(env.local).length > 0) {
          await saveEnvironment(rootDir, env.name, 'local', env.local);
        }
        console.log(pc.green(`Imported Postman environment "${env.name}"`));
        return;
      }

      if (detectedFormat === 'postman') {
        const imported = importFromPostmanCollection(parsedJson);
        for (const col of imported.collections) await saveCollection(rootDir, col);
        for (const r of imported.requests) await saveRequest(rootDir, r);
        console.log(
          pc.green(
            `Imported ${imported.requests.length} requests across ${imported.collections.length} collections from Postman v2.1`,
          ),
        );
        return;
      }

      const imported = importFromOpenApi(raw);
      for (const col of imported.collections) await saveCollection(rootDir, col);
      for (const r of imported.requests) await saveRequest(rootDir, r);
      console.log(
        pc.green(
          `Imported ${imported.requests.length} endpoints from OpenAPI (base URL: ${imported.baseUrl})`,
        ),
      );
    });

  program
    .command('mock')
    .description('Start a local HTTP mock server from saved request response examples')
    .option('-p, --port <port>', 'Port to listen on', '4010')
    .option('--host <host>', 'Host to bind', '127.0.0.1')
    .option('-c, --collection <id>', 'Filter mock routes to a collection')
    .option('-s, --status <code>', 'Default HTTP status example to serve (e.g. 200, 401, 422)')
    .action(
      async (opts: { port: string; host: string; collection?: string; status?: string }) => {
        const rootDir = await findWorkspaceRoot();
        const defaultStatus = opts.status ? Number.parseInt(opts.status, 10) : undefined;
        const mock = await startMockServer(rootDir, {
          port: Number.parseInt(opts.port, 10) || 4010,
          host: opts.host,
          collection: opts.collection,
          defaultStatus,
          onRequestLog: ({ method, path: p, status, requestId }) => {
            console.log(
              `${pc.dim(new Date().toLocaleTimeString())} ${formatMethodBadge(method)} ${p} → ${formatStatus(status)} ${pc.dim(requestId ?? 'unmatched')}`,
            );
          },
        });

        console.log(pc.green(pc.bold(`teskur mock server running at ${mock.url}`)));
        console.log(pc.dim(`Loaded ${mock.routes.length} mock routes:`));
        for (const route of mock.routes) {
          const statuses = route.examples.map((e) => e.status).join(', ');
          console.log(`  ${formatMethodBadge(route.method)} ${route.pattern} ${pc.dim(`[${statuses}]`)}`);
        }
      },
    );

  program
    .command('diff')
    .description('Compare two recorded history runs side-by-side in the terminal')
    .argument('<leftId>', 'Left run ID')
    .argument('<rightId>', 'Right run ID')
    .action(async (leftId: string, rightId: string) => {
      const rootDir = await findWorkspaceRoot();
      const [left, right] = await Promise.all([
        getHistoryEntry(rootDir, leftId),
        getHistoryEntry(rootDir, rightId),
      ]);
      if (!left || !right) {
        console.error(pc.red('One or both run IDs were not found in .teskur/history/'));
        process.exitCode = 1;
        return;
      }

      const diff = diffResponses(left, right);
      console.log(
        pc.bold(`Diff ${left.id} (${left.environment}) vs ${right.id} (${right.environment})`),
      );
      console.log(
        `Status: ${formatStatus(diff.leftStatus)} → ${formatStatus(diff.rightStatus)}  |  Latency delta: ${diff.durationDeltaMs >= 0 ? '+' : ''}${diff.durationDeltaMs}ms`,
      );
      for (const line of diff.lineDiff) {
        if (line.type === 'added') console.log(pc.green(`+ ${line.text}`));
        else if (line.type === 'removed') console.log(pc.red(`- ${line.text}`));
        else console.log(pc.dim(`  ${line.text}`));
      }
    });

  program
    .command('ui')
    .description('Launch the local teskur Web UI workbench')
    .option('-p, --port <port>', 'Port to serve UI on', '4020')
    .option('--host <host>', 'Host to bind', '127.0.0.1')
    .option('--share', 'Expose workbench online via zero-config public tunnel for pair-debugging')
    .option('--tunnel <provider>', 'Tunnel provider: auto | cloudflared | localhost-run | pinggy', 'auto')
    .option('--collaborative', 'Allow remote viewers to save/edit requests while sharing online')
    .option('--share-token <token>', 'Custom access token for online share session')
    .option('--no-open', 'Do not open browser automatically')
    .action(
      async (opts: {
        port: string;
        host: string;
        share?: boolean;
        tunnel: string;
        collaborative?: boolean;
        shareToken?: string;
        open: boolean;
      }) => {
        const rootDir = await findWorkspaceRoot();
        const server = await startUiServer(rootDir, {
          port: Number.parseInt(opts.port, 10) || 4020,
          host: opts.host,
          share: opts.share,
          tunnelProvider: opts.tunnel as TunnelProvider,
          shareMode: opts.collaborative ? 'collaborative' : 'readonly',
          shareToken: opts.shareToken,
        });

        console.log(pc.green(pc.bold(`teskur UI running at ${server.localUrl}`)));
        if (opts.share) {
          if (server.shareUrl) {
            console.log(
              pc.cyan(
                pc.bold(`\nOnline Pair-Debugging Active (${server.tunnelProvider}, ${opts.collaborative ? 'collaborative' : 'read-only'}):`),
              ),
            );
            console.log(`  Share Link: ${pc.underline(pc.cyan(server.shareUrl))}`);
            console.log(`  Token:      ${pc.dim(server.shareToken)}`);
          } else if (server.shareError) {
            console.log(pc.yellow(`\nOnline tunnel could not start: ${server.shareError}`));
            console.log(pc.dim('You can retry or switch providers inside the Web UI Share modal.'));
          }
        }

        if (opts.open) {
          openBrowser(server.localUrl);
        }
      },
    );

  return program;
}

function isCliEntrypoint(): boolean {
  if (!process.argv[1]) return false;
  try {
    const currentFile = realpathSync(fileURLToPath(import.meta.url));
    const invokedFile = realpathSync(process.argv[1]);
    return currentFile === invokedFile;
  } catch {
    return (
      process.argv[1].endsWith('cli.js') || process.argv[1].endsWith(path.join('cli', 'index.ts'))
    );
  }
}

if (isCliEntrypoint()) {
  createProgram().parseAsync(process.argv).catch((err) => {
    console.error(pc.red(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}
