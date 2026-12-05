import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// The app calls the backend through same-origin /api and /uploads paths.
// In Docker, nginx forwards them. For local runs (vite dev or preview), forward them to the backend on port 3000.
const backend = process.env.BACKEND_URL || 'http://localhost:3000';
const proxy = {
  '/api': { target: backend, changeOrigin: true },
  '/uploads': { target: backend, changeOrigin: true },
};

export default defineConfig({
  plugins: [sveltekit()],
  server: { proxy },
  preview: { proxy },
});
