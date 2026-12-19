import { cpSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

// The server serves `public/` at /signalk-dive-sites/ (the package is a
// signalk-webapp), so a production build carries that base. In
// dev, `vite` serves from / and proxies to a Signal K server on :3000.
//
// `signalk.appIcon` is the committed `assets/icon.png`, where the App Store
// looks. The Webapps page loads it from the served root, `public/`, so the
// build copies it there too.
const copyIcon = {
  name: 'copy-app-icon',
  closeBundle() {
    cpSync(resolve(__dirname, 'assets/icon.png'), resolve(__dirname, 'public/assets/icon.png'))
  }
}

export default defineConfig(({ command }) => ({
  root: 'web',
  plugins: [copyIcon],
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
