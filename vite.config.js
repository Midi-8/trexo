import { defineConfig } from 'vite';

export default defineConfig({
    base: './',
    server: {
        port: 8080,
        open: false
    },
    preview: {
        port: 8080
    },
    build: {
        outDir: 'dist',
        target: 'es2020',
        sourcemap: false,
        cssCodeSplit: true,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes('node_modules/@supabase') || id.includes('node_modules/tslib')) {
                        return 'vendor-supabase';
                    }
                    if (id.includes('node_modules/qrcode')) {
                        return 'vendor-qrcode';
                    }
                }
            }
        }
    }
});
