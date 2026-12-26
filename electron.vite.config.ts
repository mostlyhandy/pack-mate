import { defineConfig } from 'electron-vite';
import { rendererPlugins } from './vite.renderer';

export default defineConfig({
  main: {},
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: { root: 'src/renderer', plugins: rendererPlugins, build: { minify: true } },
});
