import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: {
    host:'127.0.0.1', port:5173, strictPort:true,
    proxy: { '/api': { target:'http://127.0.0.1:8787', ws:true, changeOrigin:false }},
    fs: {allow: [".."], deny:["**/.env*", "**/*.local.*", "**/*.{crt,pem,key}", "**/.git/**", "**/private/**", "**/server/**"]}
  },
  build: {outDir:'../dist', emptyOutDir:true}
})
