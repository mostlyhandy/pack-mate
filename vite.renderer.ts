import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { PluginOption } from 'vite';

export const rendererPlugins: PluginOption[] = [
  {
    name: 'pack-mate-development-csp',
    apply: 'serve',
    transformIndexHtml: html => html
      .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
      .replace("connect-src 'self'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*"),
  },
  react(),
  tailwindcss(),
];
