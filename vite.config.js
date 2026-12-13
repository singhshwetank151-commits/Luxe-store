import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const DEFAULT_SITEMAP_ORIGIN = 'https://singhshwetank151-commits.github.io/Luxe-store';

function sitemapOriginPlugin() {
  let outDir = 'dist';
  return {
    name: 'luxe-sitemap-origin',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    closeBundle() {
      const configuredOrigin = (
        process.env.VITE_SITE_URL ||
        process.env.CF_PAGES_URL ||
        ''
      )
        .trim()
        .replace(/\/+$/, '');
      if (!configuredOrigin || configuredOrigin === DEFAULT_SITEMAP_ORIGIN) return;

      for (const fileName of ['sitemap.xml', 'robots.txt']) {
        const target = path.resolve(outDir, fileName);
        if (!fs.existsSync(target)) continue;
        const raw = fs.readFileSync(target, 'utf8');
        fs.writeFileSync(target, raw.replaceAll(DEFAULT_SITEMAP_ORIGIN, configuredOrigin), 'utf8');
      }
    },
  };
}

const baseSecurityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const productionCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "media-src 'self' https: blob:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

// https://vite.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), sitemapOriginPlugin()],
  server: {
    headers: baseSecurityHeaders,
  },
  preview: {
    headers: {
      ...baseSecurityHeaders,
      'Content-Security-Policy': productionCsp,
    },
  },
});
