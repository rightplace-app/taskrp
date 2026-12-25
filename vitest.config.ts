// Test-only resolution: one React for the page and the linked packages it imports.
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { server: { deps: { inline: [/@tanstack/, /file-navigator/, /@radix-ui/, /@floating-ui/, /@tiptap/, /markdown-editor/] } } },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      react: path.resolve(__dirname, "node_modules/react"),
      "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
      "react-remove-scroll": path.resolve(__dirname, "tests/support/remove-scroll.ts"),
    },
  },
});
