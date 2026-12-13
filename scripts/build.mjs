import { build } from 'vite';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { cpSync, existsSync, mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

async function main() {
  console.log('[1/3] Building React extension pages (popup, editor, recorder)...');
  await build({
    configFile: resolve(rootDir, 'vite.config.ts'),
  });

  console.log('[2/3] Building MV3 background service worker (ESM)...');
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      lib: {
        entry: resolve(rootDir, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('[3/3] Building MV3 content script (self-contained IIFE)...');
  await build({
    configFile: false,
    root: rootDir,
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      lib: {
        entry: resolve(rootDir, 'src/content/index.ts'),
        name: 'SnapCastContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Ensure manifest and icons are present in dist
  const publicDir = resolve(rootDir, 'public');
  const distDir = resolve(rootDir, 'dist');
  if (existsSync(publicDir)) {
    mkdirSync(distDir, { recursive: true });
    cpSync(publicDir, distDir, { recursive: true });
  }

  console.log('Build complete! Load dist/ as an unpacked extension in chrome://extensions');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
