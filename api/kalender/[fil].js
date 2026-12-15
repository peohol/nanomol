/**
 * Kalenderabonnementet (#993, docs/personal-kalenderabonnement.md):
 * `GET /api/kalender/<fil>.ics`, adressen kalenderappene abonnerer på.
 * Logikken står i `src/personal/abonnement/endepunkt.ts`, som `npm run build`
 * bygger til `bygg/server/` (`vite.server.config.ts`): domenet den bruker, kan
 * Vercel ikke oversette selv. Derfor er denne fila JavaScript.
 */
import { behandleKalender } from '../../bygg/server/kalender.mjs'

export function GET(request) {
  return behandleKalender(request, process.env)
}

export function HEAD(request) {
  return behandleKalender(request, process.env)
}
