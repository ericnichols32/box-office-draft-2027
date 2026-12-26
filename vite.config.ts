import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/box-office-draft-2027/',
  server: { port: 5227 },
})
