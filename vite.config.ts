import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname;

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            maxSize: 400_000,
            groups: [
              {name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 40},
              {name: 'vendor-katex', test: /node_modules[\\/]katex[\\/]/, priority: 35},
              {name: 'vendor-supabase', test: /node_modules[\\/](@supabase|firebase|@firebase)[\\/]/, priority: 30, maxSize: 360_000},
              {name: 'vendor-pdf', test: /node_modules[\\/](jspdf|html2canvas|pdfjs-dist|jszip|mammoth)[\\/]/, priority: 30, maxSize: 360_000},
              {name: 'vendor-math', test: /node_modules[\\/](d3|d3-[a-z]+|recharts|victory-vendor)[\\/]/, priority: 25, maxSize: 360_000},
              {name: 'vendor-icons', test: /node_modules[\\/]lucide-react[\\/]/, priority: 20},
              {name: 'vendor', test: /node_modules[\\/]/, priority: 1, minSize: 20_000, maxSize: 360_000},
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      // HMR_PORT lets a second dev server run alongside another one on the same machine.
      hmr:
        process.env.DISABLE_HMR === 'true'
          ? false
          : process.env.HMR_PORT
            ? { port: Number(process.env.HMR_PORT) }
            : true,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
