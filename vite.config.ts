import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister:false,
      workbox: {
        importScripts: ["/erp-push-sw.js"],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        navigateFallback: null,
        globPatterns: ["**/*.{js,css,png,svg,ico,woff2,mp3}"],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      includeAssets: ["pwa-192x192.png", "pwa-512x512.png"],
      manifest: {
        name: "ERP система",
        short_name: "ERP",
        description: "ERP для производства одежды",
        theme_color: "#111827",
        background_color: "#f3f4f6",
        display: "standalone",
        id: "/",
        scope:"/",
        start_url: "/erp/",
        icons: [
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      },
    }),
  ],
});