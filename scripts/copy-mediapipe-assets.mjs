import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const srcWasmDir = join(rootDir, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const destWasmDir = join(rootDir, 'public', 'mediapipe', 'wasm');

if (existsSync(srcWasmDir)) {
  mkdirSync(destWasmDir, { recursive: true });
  for (const file of readdirSync(srcWasmDir)) {
    copyFileSync(join(srcWasmDir, file), join(destWasmDir, file));
  }
  console.log(`[mediapipe] Copied WASM runtime files to ${destWasmDir}`);
} else {
  console.warn('[mediapipe] node_modules/@mediapipe/tasks-vision/wasm not found.');
}
