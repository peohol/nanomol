import { defineConfig } from 'vite'
import hoved from './vite.config'

/**
 * Serverkoden som kjøres i Vercels funksjoner og bruker domenet i
 * `supabase/functions/_delt` (gjennom `@delt`, med `.ts` i importene), som
 * Vercel ikke kan oversette selv. Den bygges her til én fil per endepunkt i
 * `bygg/server/` (ikke i Git), som `api/<navn>.js` henter. Avhengighetene i
 * `node_modules` bygges ikke inn; Vercel tar dem med fra importene.
 * Kjøres av `npm run build`, også på Vercel, før funksjonene pakkes.
 */
export const SERVERENDEPUNKTER = {
  'personal-fordeling': 'src/personal/fordeling/endepunkt.ts',
}

export default defineConfig({
  resolve: hoved.resolve,
  logLevel: 'warn',
  publicDir: false,
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'bygg/server',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: SERVERENDEPUNKTER,
      output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
    },
  },
})
