import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'
import { licences } from './scripts/licences.ts'

/** The engines can load their own .wasm files. The page loads compressed ones itself, so the others stay out. */
const OWN_ENGINES = ['@myriaddreamin/typst-ts-web-compiler', '@jsquash/jpeg', '@jsquash/png', '@jsquash/webp']
const withoutRawEngines: Plugin = {
  name: 'without-raw-engines',
  transform: (code, id) => OWN_ENGINES.some(name => id.includes(name)) ? code.replaceAll(/new URL\([^)]*\.wasm[^)]*\)/g, 'new URL("about:blank")') : undefined,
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
  plugins: [svelte(), withoutRawEngines, securityPolicy, licencesFile],
  worker: { format: 'es', plugins: () => [withoutRawEngines] },
  optimizeDeps: { exclude: OWN_ENGINES },
  server: { fs: { allow: ['../..'] } },
  build: {
    outDir: '../../dist', emptyOutDir: true, assetsInlineLimit: 0, target: ['chrome137', 'firefox131', 'safari18.4'], chunkSizeWarningLimit: 2000,
    // Not every web server knows that .mjs files are scripts
    rollupOptions: { output: { assetFileNames: ({ names: [name] }) => `assets/[name]-[hash]${name?.endsWith('.mjs') ? '.js' : '[extname]'}` } },
  },
})
