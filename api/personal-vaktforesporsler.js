/**
 * Vaktforespørslene i personalkalenderen, «Gi bort vakten» og «Bytt vakt»
 * (#1242, docs/personal.md §6.7): `POST` fra appen og `GET` fra Vercels klokke.
 * Logikken står i `src/personal/foresporsler/endepunkt.ts`, som `npm run build`
 * bygger til `bygg/server/` (`vite.server.config.ts`): domenet den bruker, kan
 * Vercel ikke oversette selv. Derfor er denne fila JavaScript.
 */
import { behandleVaktforesporsler } from '../bygg/server/personal-vaktforesporsler.mjs'

export function POST(request) {
  return behandleVaktforesporsler(request, process.env)
}

export function GET(request) {
  return behandleVaktforesporsler(request, process.env)
}
