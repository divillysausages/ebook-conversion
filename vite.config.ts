import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'
import { licences } from './scripts/licences.ts'

/** Typst's JavaScript can load its own .wasm file. The page loads a compressed one itself, so the 28 MB one stays out. */
const withoutRawTypst: Plugin = {
  name: 'without-raw-typst',
  transform: (code, id) => id.includes('typst_ts_web_compiler.mjs') ? code.replace(/new URL\([^)]*\.wasm[^)]*\)/, 'undefined') : undefined,
}

/** Tells the browser that the page only talks to its own site. Only in the build, as Vite's own scripts wouldn't work. */
const securityPolicy: Plugin = {
  name: 'security-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta', injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      'content': 'default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\'; worker-src \'self\'; connect-src \'self\'; style-src \'self\'; img-src \'self\' blob: data:; base-uri \'none\'; form-action \'none\'',
    },
  }],
}

const licencesFile: Plugin = {
  name: 'licences',
  configureServer: server => void server.middlewares.use('/licences.txt', (_, response) => response.setHeader('Content-Type', 'text/plain; charset=utf-8').end(licences())),
  generateBundle() {
    // With a byte order mark, as a web server may not say it's UTF-8
    this.emitFile({ type: 'asset', fileName: 'licences.txt', source: `\uFEFF${licences()}` })
  },
}

export default defineConfig({
  root: 'src/web',
  base: './', // So that it works in any folder of any site
  plugins: [svelte(), withoutRawTypst, securityPolicy, licencesFile],
  worker: { format: 'es', plugins: () => [withoutRawTypst] },
  optimizeDeps: { exclude: ['@myriaddreamin/typst-ts-web-compiler'] },
  server: { fs: { allow: ['../..'] } },
  build: {
    outDir: '../../dist', emptyOutDir: true, assetsInlineLimit: 0, target: ['chrome137', 'firefox131', 'safari18.4'], chunkSizeWarningLimit: 2000,
    // Not every web server knows that .mjs files are scripts
    rollupOptions: { output: { assetFileNames: ({ names: [name] }) => `assets/[name]-[hash]${name?.endsWith('.mjs') ? '.js' : '[extname]'}` } },
  },
})
