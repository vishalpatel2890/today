import { defineConfig } from 'vite'

/** Builds the MCP server into the app's output folder, as a Cloudflare Pages worker */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'mcp/worker.ts',
    outDir: 'dist',
    emptyOutDir: false,
    target: 'es2022',
    minify: true,
    rollupOptions: { output: { entryFileNames: '_worker.js', inlineDynamicImports: true } },
  },
  ssr: { target: 'webworker', noExternal: true },
})
