import { defineConfig } from 'vite'
import { resolve } from 'node:path'

// The server serves `public/` at /signalk-dive-sites/ (the package is a
// signalk-webapp), so a production build carries that base. In
// dev, `vite` serves from / and proxies to a Signal K server on :3000.
export default defineConfig(({ command }) => ({
  root: 'web',
  base: command === 'build' ? '/signalk-dive-sites/' : '/',
  build: {
    outDir: '../public',
    emptyOutDir: true,
    // index.html: the same page full-screen, from the server's Webapps list
    rollupOptions: {
      input: { index: resolve(__dirname, 'web/index.html'), panel: resolve(__dirname, 'web/panel.html') }
    }
  },
  server: {
    proxy: {
      '/plugins': 'http://localhost:3000',
      '/signalk': 'http://localhost:3000',
      '/skServer': 'http://localhost:3000'
    }
  }
}))
