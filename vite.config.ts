import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isSingleFile = process.env.SINGLEFILE === 'true';

export default defineConfig({
  base: isSingleFile ? './' : '/',
  plugins: isSingleFile
    ? [react(), tailwindcss(), viteSingleFile()]
    : [react(), tailwindcss()],
  build: isSingleFile
    ? undefined
    : {
        rollupOptions: {
          output: {
            manualChunks: {
              'vendor-react': ['react', 'react-dom'],
              'vendor-supabase': ['@supabase/supabase-js'],
              'vendor-icons': ['lucide-react'],
            },
          },
        },
      },
  server: {
    host: true,
    port: 5173,
    open: false,
  },
});
