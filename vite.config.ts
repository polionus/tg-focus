import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    nodePolyfills({
      include: [
        'buffer',
        'crypto',
        'events',
        'fs',
        'net',
        'os',
        'path',
        'process',
        'stream',
        'timers',
        'util',
      ],
      globals: {
        Buffer: true,
        global: true,
        process: true,
      },
      protocolImports: true,
    }),
  ],
  build: {
    target: 'es2022',
  },
});
