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
        sourcemap: false,
        rollupOptions: {
            output: {
                manualChunks(id) {
                    if (id.includes('node_modules/@supabase')) {
                        return 'vendor-supabase';
                    }
                    if (id.includes('node_modules/@capacitor')) {
                        return 'vendor-capacitor';
                    }
                }
            }
        }
    }
});
