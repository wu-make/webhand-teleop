import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const notices = join(rootDir, 'public', 'licenses');
mkdirSync(notices, { recursive: true });
for (const [pkg, filename] of Object.entries({
  'three/LICENSE': 'three.txt',
  'fflate/LICENSE': 'fflate.txt',
  '@mediapipe/tasks-vision/LICENSE': 'apache-2.0.txt',
  '@mediapipe/tasks-vision/NOTICE': 'mediapipe-notice.txt',
  '@fontsource-variable/space-grotesk/LICENSE': 'space-grotesk.txt',
  '@fontsource/ibm-plex-mono/LICENSE': 'plex-mono.txt',
}))
  copyFileSync(join(rootDir, 'node_modules', pkg), join(notices, filename));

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
