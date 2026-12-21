import { defineConfig } from 'vite'
import hoved from './vite.config'

/**
 * Serverkoden som kjøres i Vercels funksjoner og bruker domenet i
 * `supabase/functions/_delt` (gjennom `@delt`, med `.ts` i importene), som
 * Vercel ikke kan oversette selv. Den bygges her til én fil per endepunkt i
 * `bygg/server/` (ikke i Git), som `api/<navn>.js` henter. Kjøres av
 * `npm run build`, også på Vercel, før funksjonene pakkes, og
 * `scripts/kontroller-serverbygg.mjs` laster hvert endepunkt slik Vercel gjør.
 *
 * Avhengighetene i `node_modules` bygges vanligvis ikke inn; Vercel tar dem med
 * fra importene. Et endepunkt med `innebygd` får dem bygd inn, i et eget
 * bygg (`--mode innebygd`): for pakker der CommonJS henter ES-moduler med
 * `require()`, som Vercels funksjoner ikke tillater (`ERR_REQUIRE_ESM`), som
 * Vercels SDK for maskinene (`@vercel/sandbox`).
 */
export const SERVERENDEPUNKTER: Record<string, { kilde: string; innebygd?: boolean }> = {
  'personal-fordeling': { kilde: 'src/personal/fordeling/endepunkt.ts' },
  'personal-vaktforesporsler': { kilde: 'src/personal/foresporsler/endepunkt.ts' },
  kalender: { kilde: 'src/personal/abonnement/endepunkt.ts' },
  sikkerhetskopi: { kilde: 'src/drift/sikkerhetskopi/stockholm.ts', innebygd: true },
}

/**
 * Topp på hver fil i det innebygde bygget: en ekte `require`. CommonJS-kode som
 * kaller `require()` inne i try/catch (som undici for `node:http2`), blir stående
 * som et bart kall, og uten denne ville det stille falle tilbake (HTTP/2 av, med
 * feil ved første kall). `scripts/kontroller-serverbygg.mjs` krever den.
 */
export const REQUIRE_TOPP =
  "import { createRequire as __serverbyggRequire } from 'node:module'; const require = __serverbyggRequire(import.meta.url);"

export default defineConfig(({ mode }) => {
  const innebygd = mode === 'innebygd'
  const input = Object.fromEntries(
    Object.entries(SERVERENDEPUNKTER)
      .filter(([, e]) => Boolean(e.innebygd) === innebygd)
      .map(([navn, e]) => [navn, e.kilde]),
  )
  return {
    resolve: hoved.resolve,
    logLevel: 'warn',
    publicDir: false,
    ssr: innebygd ? { noExternal: true } : undefined,
    build: {
      ssr: true,
      target: 'node22',
      outDir: 'bygg/server',
      // Det vanlige bygget går først og tømmer mappa; det innebygde legger til.
      emptyOutDir: !innebygd,
      sourcemap: true,
      rollupOptions: {
        input,
        output: {
          entryFileNames: '[name].mjs',
          chunkFileNames: innebygd ? 'innebygd/[name]-[hash].mjs' : '[name]-[hash].mjs',
          banner: innebygd ? REQUIRE_TOPP : undefined,
        },
      },
    },
  }
})
