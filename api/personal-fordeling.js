/**
 * Det automatiske forslaget i personalkalenderen (P4c, docs/personal.md §8.7).
 * Logikken står i `src/personal/fordeling/endepunkt.ts`, som `npm run build`
 * bygger til `bygg/server/` (`vite.server.config.ts`): domenet den bruker, kan
 * Vercel ikke oversette selv. Derfor er denne fila JavaScript.
 */
import { behandleFordeling } from '../bygg/server/personal-fordeling.mjs'

export function POST(request) {
  return behandleFordeling(request, process.env)
}
