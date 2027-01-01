import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Compile the same controls for Studio and the standalone server. Only the
// build reads executable code. No runtime evaluation or framed workspace.
const source = fileURLToPath(new URL('../studio.html', import.meta.url))
export default defineConfig({
  plugins: [
    {
      name: 'proof-controls',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/panels.tsx')) return
        this.addWatchFile(source)
        const html = readFileSync(source, 'utf8')
        const [markup, script] = html.split('<script>')
        if (!script || !script.includes('</script>') ||
            !code.includes('/* shared controls */') ||
            !code.includes("/* shared markup */ ''"))
          throw Error('Missing proof controls')
        const template = markup
          .slice(markup.indexOf('<style>'))
          .replaceAll(':root', ':host')
        return code
          .replace('/* shared controls */', () => script.split('</script>')[0])
          .replace("/* shared markup */ ''", () => JSON.stringify(template))
      },
    },
  ],
  build: {
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app.js',
        assetFileNames: 'assets/app.[ext]',
      },
    },
  },
})
