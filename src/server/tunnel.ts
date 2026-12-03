import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type TunnelProvider = 'auto' | 'cloudflared' | 'localhost-run' | 'pinggy';

export interface ActiveTunnel {
  provider: Exclude<TunnelProvider, 'auto'>;
  url: string;
  stop: () => Promise<void>;
}

function findExecutable(name: string, extraPaths: string[] = []): string | null {
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  for (const candidate of extraPaths) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findCloudflared(): string | null {
  return findExecutable('cloudflared', [
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    '/opt/homebrew/bin/cloudflared',
    '/usr/local/bin/cloudflared',
    '/usr/bin/cloudflared',
  ]);
}

function findSsh(): string | null {
  return findExecutable('ssh', [
    'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    '/usr/bin/ssh',
  ]);
}

function spawnTunnelProcess(
  command: string,
  args: string[],
  provider: Exclude<TunnelProvider, 'auto'>,
  urlRegex: RegExp,
  timeoutMs = 20000,
): Promise<ActiveTunnel> {
  return new Promise<ActiveTunnel>((resolve, reject) => {
    const child: ChildProcess = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let settled = false;
    let outputBuffer = '';

    const stopProcess = async () => {
      if (child.killed || child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((res) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          res();
        }, 1500);
        child.once('exit', () => {
          clearTimeout(killTimer);
          res();
        });
      });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void stopProcess();
      reject(
        new Error(
          `Timed out waiting for ${provider} tunnel URL. Output: ${outputBuffer.slice(-300)}`,
        ),
      );
    }, timeoutMs);

    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      outputBuffer += text;
      if (settled) return;

      const match = text.match(urlRegex) ?? outputBuffer.match(urlRegex);
      if (match && match[0]) {
        settled = true;
        clearTimeout(timer);
        resolve({
          provider,
          url: match[0].trim(),
          stop: stopProcess,
        });
      }
    };

    child.stdout?.on('data', handleChunk);
    child.stderr?.on('data', handleChunk);

    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Failed to start ${provider}: ${err.message}`));
    });

    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          `${provider} exited unexpectedly (code ${code ?? 'unknown'}): ${outputBuffer.slice(-300)}`,
        ),
      );
    });
  });
}

async function startCloudflaredTunnel(localPort: number): Promise<ActiveTunnel> {
  const bin = findCloudflared();
  if (!bin) {
    throw new Error('cloudflared binary not found on PATH');
  }
  return spawnTunnelProcess(
    bin,
    ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${localPort}`],
    'cloudflared',
    /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i,
  );
}

async function startLocalhostRunTunnel(localPort: number): Promise<ActiveTunnel> {
  const bin = findSsh();
  if (!bin) {
    throw new Error('OpenSSH client (ssh) not found on PATH');
  }
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return spawnTunnelProcess(
    bin,
    [
      '-o',
      'StrictHostKeyChecking=no',
      '-o',
      `UserKnownHostsFile=${nullTarget}`,
      '-o',
      'ServerAliveInterval=30',
      '-o',
      'ExitOnForwardFailure=yes',
      '-N',
      '-R',
      `80:127.0.0.1:${localPort}`,
      'nokey@localhost.run',
    ],
    'localhost-run',
    /https:\/\/[a-z0-9-]+\.lhr\.life/i,
  );
}

async function startPinggyTunnel(localPort: number): Promise<ActiveTunnel> {
  const bin = findSsh();
  if (!bin) {
    throw new Error('OpenSSH client (ssh) not found on PATH');
  }
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return spawnTunnelProcess(
    bin,
    [
      '-p',
      '443',
      '-o',
      'StrictHostKeyChecking=no',
      '-o',
      `UserKnownHostsFile=${nullTarget}`,
      '-o',
      'ServerAliveInterval=30',
      '-R',
      `0:127.0.0.1:${localPort}`,
      'a.pinggy.io',
    ],
    'pinggy',
    /https:\/\/[a-z0-9-]+\.a\.free\.pinggy\.link/i,
  );
}

export async function startOnlineTunnel(
  localPort: number,
  provider: TunnelProvider = 'auto',
): Promise<ActiveTunnel> {
  if (provider === 'cloudflared') {
    return startCloudflaredTunnel(localPort);
  }
  if (provider === 'localhost-run') {
    return startLocalhostRunTunnel(localPort);
  }
  if (provider === 'pinggy') {
    return startPinggyTunnel(localPort);
  }

  // Auto mode: try cloudflared -> localhost.run -> pinggy
  const errors: string[] = [];
  if (findCloudflared()) {
    try {
      return await startCloudflaredTunnel(localPort);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }
  if (findSsh()) {
    try {
      return await startLocalhostRunTunnel(localPort);
    } catch (err) {
      errors.push((err as Error).message);
    }
    try {
      return await startPinggyTunnel(localPort);
    } catch (err) {
      errors.push((err as Error).message);
    }
  }

  throw new Error(
    `Could not start an online tunnel automatically. ${errors.join(' | ') || 'Install cloudflared or OpenSSH.'}`,
  );
}
