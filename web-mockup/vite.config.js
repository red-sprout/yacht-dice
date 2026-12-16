import { defineConfig } from 'vite'

// The Kotlin server (server/) answers /api. Set YACHT_API to use another address.
const api = { '/api': { target: process.env.YACHT_API ?? 'http://127.0.0.1:8080', changeOrigin: false } }

export default defineConfig({ server: { proxy: api }, preview: { proxy: api } })
