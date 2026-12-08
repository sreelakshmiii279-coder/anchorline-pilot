// Starts the dev server from the project folder (so .env is found), on the port given (default 3700).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] || '3700';
const next = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
spawn(process.execPath, ['--use-system-ca', next, 'dev', '-p', port], { cwd: root, stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 0));
