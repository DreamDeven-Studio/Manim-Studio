import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // The public "formal source" path is a Windows junction. Rollup compares
  // real paths, so pin the root to the config's physical directory instead of
  // deriving an invalid ../../../ entry name from process.cwd().
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  base: "./",
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          editor: ["@monaco-editor/react"],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
