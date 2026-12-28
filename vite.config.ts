import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

// Strict Content Security Policy for the production build. It is added only at build time,
// because the Vite dev server injects inline scripts for hot reload.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = (): Plugin => ({
  name: "collideicator-security-headers",
  apply: "build",
  transformIndexHtml(html) {
    return html.replace(
      "<head>",
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`,
    );
  },
});

const backendProxy = {
  "/api": { target: "http://127.0.0.1:8787" },
  "/ws": { target: "ws://127.0.0.1:8787", ws: true },
};

export default defineConfig({
  plugins: [react(), securityHeaders()],
  server: {
    host: "127.0.0.1",
    proxy: backendProxy,
  },
  preview: {
    host: "127.0.0.1",
    proxy: backendProxy,
  },
});
