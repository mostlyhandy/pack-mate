import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { defineConfig } from 'vite';
import { rendererPlugins } from './vite.renderer';

const output = resolve('dist/web');

export default defineConfig({
  root: 'src/renderer',
  base: './',
  publicDir: resolve('web'),
  build: { outDir: output, emptyOutDir: true },
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  plugins: [...rendererPlugins, {
    name: 'pack-mate-offline',
    transformIndexHtml(html) {
      return html.replace("connect-src 'self'", "connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com")
        .replace('</head>', '  <link rel="manifest" href="./manifest.webmanifest">\n    <link rel="apple-touch-icon" href="./icon-180.png">\n  </head>');
    },
  }, {
    name: 'pack-mate-precache',
    apply: 'build',
    closeBundle() {
      const worker = ts.transpileModule(readFileSync('scripts/offline.ts', 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText;
      const files = readdirSync(output, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name !== 'sw.js')
        .map(entry => relative(output, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
      const hash = createHash('sha256').update(worker);
      for (const file of files) hash.update(file).update(readFileSync(join(output, file)));
      const header = 'const assets = ' + JSON.stringify(files) + ', version = "' + hash.digest('hex') + '";\n';
      writeFileSync(join(output, 'sw.js'), header + worker);
    },
  }],
});
