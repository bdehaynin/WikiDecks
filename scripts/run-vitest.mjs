import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };

// The Windows desktop sandbox can delete its per-command TEMP directory while
// Vite is still loading transformed modules. Keep Vitest's temporary modules
// in the ignored project temp folder for the duration of the run.
const sandboxTempPattern =
  /[\\/]AppData[\\/]Local[\\/]Packages[\\/]sandbox\.[^\\/]+[\\/]AC[\\/]Temp(?:[\\/]|$)/i;
const hasEphemeralSandboxTemp = [env.TEMP, env.TMP].some(
  (tempPath) => tempPath && sandboxTempPattern.test(tempPath),
);
if (process.platform === 'win32' && hasEphemeralSandboxTemp) {
  const stableTempPath = path.join(projectRoot, '.tmp-run', 'vitest-temp');
  await mkdir(stableTempPath, { recursive: true });
  env.TEMP = stableTempPath;
  env.TMP = stableTempPath;
  env.TMPDIR = stableTempPath;
}

const vitestCli = path.join(projectRoot, 'node_modules', 'vitest', 'vitest.mjs');
const child = spawn(process.execPath, [vitestCli, ...process.argv.slice(2)], {
  cwd: projectRoot,
  env,
  stdio: 'inherit',
});

child.on('error', (error) => {
  console.error(`Could not start Vitest: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
