import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Si l'on lance « npx vite » à part : on garde l'en-tête Host d'origine pour la protection anti-CSRF.
  server: { watch: { ignored: ['**/data/**'] }, fs: { deny: ['.env', '.env.*', '**/data/**', '**/.git/**'] }, proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false, xfwd: true } } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 700 },
});
