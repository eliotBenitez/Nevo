import { configDefaults, defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite'

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// Vendor chunk for a module id, or null to leave it to default code splitting.
function vendorChunk(id: string): string | null {
  if (!id.includes("node_modules")) return null
  // mermaid / vega / markmap intentionally omitted: they are already
  // split into their own chunks via dynamic import().
  if (id.includes("/prosemirror-")) return "vendor-prosemirror"
  if (/\/(yjs|y-prosemirror|y-protocols|y-websocket)\//.test(id)) return "vendor-yjs"
  // Anchored to the package directory: a loose `/vue/` segment would
  // also capture `@lucide/vue`, whose star-imported icon catalogue
  // (~1 MiB) must stay in the lazy icon-picker chunk, not this one.
  if (/\/node_modules\/(vue|vue-router|@vue|pinia|@vueuse|vue-i18n)\//.test(id)) return "vendor-vue"
  if (/\/(unified|remark-[^/]+|mdast-[^/]+|micromark[^/]*|unist-[^/]+)\//.test(id)) return "vendor-unified"
  if (id.includes("/katex/")) return "vendor-katex"
  if (/\/(@codemirror\/(state|view|language|commands|autocomplete)|@lezer\/(common|highlight|lr))\//.test(id)) return "vendor-codemirror"
  if (/\/d3-(force|zoom|drag|selection|dispatch|timer|quadtree|transition|interpolate|color|ease)\//.test(id)) return "vendor-d3"
  return null
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [
    vue(),
    tailwindcss(),
    vueDevTools()
  ],
  test: {
    environment: "jsdom",
    globals: true,
    globalSetup: ["./vitest.global-setup.ts"],
    // tools/ and build-tools/ tests use node:test; they run via `pnpm test:node`.
    exclude: [...configDefaults.exclude, "tools/**", "build-tools/**", ".qa/**", ".worktrees/**", ".claude/**"],
  },

  build: {
    // MathJax's lazy SVG output module (1.3 MiB) and Mermaid's lazy ELK layout
    // (1.5 MiB) have separate budgets; all other chunks are checked against
    // 1.1 MiB by build-tools/check-bundle-size.mjs.
    chunkSizeWarningLimit: 1300,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: vendorChunk, debugName: "vendor" }] },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
