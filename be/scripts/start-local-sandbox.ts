import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  sandboxDatabaseUrl,
  validateLocalSandbox,
  assertSandboxDatabase,
} from '../src/config/local-sandbox.js';
import { createDatabase } from '../src/database/pool.js';

try {
  const env = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? 'development',
    LUMORA_LOCAL_SANDBOX: 'true',
    DATABASE_URL: sandboxDatabaseUrl(process.env.DATABASE_URL!),
    LOCAL_SANDBOX_ADMIN_URL: undefined,
  };
  validateLocalSandbox(env);
  const db = createDatabase(env.DATABASE_URL);
  try {
    await assertSandboxDatabase(db.pool);
  } finally {
    await db.close();
  }
  const root = fileURLToPath(new URL('../../', import.meta.url)),
    require = createRequire(import.meta.url);
  const frontendEnv: NodeJS.ProcessEnv = Object.fromEntries(
    [
      'PATH',
      'Path',
      'SystemRoot',
      'WINDIR',
      'ComSpec',
      'PATHEXT',
      'HOME',
      'USERPROFILE',
      'TEMP',
      'TMP',
      'APPDATA',
      'LOCALAPPDATA',
      'SystemDrive',
      'HOMEDRIVE',
      'HOMEPATH',
      'LANG',
      'LC_ALL',
    ]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  const children = [
    spawn(process.execPath, ['--import', 'tsx', 'be/src/server.ts'], {
      cwd: root,
      env,
      stdio: 'inherit',
      windowsHide: true,
    }),
    spawn(
      process.execPath,
      [
        require.resolve('next/dist/bin/next'),
        'dev',
        '--hostname',
        '127.0.0.1',
        '--port',
        '3000',
      ],
      {
        cwd: fileURLToPath(new URL('../../fe', import.meta.url)),
        env: {
          ...frontendEnv,
          NODE_ENV: 'development',
          NEXT_TELEMETRY_DISABLED: '1',
          NEXT_PUBLIC_LUMORA_SANDBOX: 'true',
          LUMORA_DEV_API_ORIGIN: 'http://127.0.0.1:3001',
        },
        stdio: 'inherit',
        windowsHide: true,
      },
    ),
  ];
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    for (const child of children)
      if (child.exitCode === null && child.pid) {
        if (process.platform === 'win32')
          spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
        else child.kill('SIGTERM');
      }
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  for (const child of children) {
    child.on('error', () => {
      process.exitCode = 1;
      stop();
    });
    child.on('exit', (code) => {
      if (!stopped) {
        process.exitCode = code ?? 1;
        stop();
      }
    });
  }
  console.log(
    'SANDBOX ONLY: http://127.0.0.1:3000 — use synthetic customer data. Stop with Ctrl+C.',
  );
} catch {
  console.error(
    'Local sandbox refused to start. Run setup first and use development/loopback/sandbox credentials only.',
  );
  process.exitCode = 1;
}
