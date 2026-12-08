/**
 * Nattens sikkerhetskopi av produksjonen, laget på en midlertidig maskin hos
 * Vercel i Stockholm. Bare nattjobben i GitHub Actions
 * (`.github/workflows/sikkerhetskopi.yml`) slipper inn. Logikken står i
 * `src/drift/sikkerhetskopi/stockholm.ts`, som `npm run build` bygger til
 * `bygg/server/` (`vite.server.config.ts`): Vercels SDK for maskinene kan ikke
 * lastes av funksjonene uten å bygges inn. Derfor er denne fila JavaScript.
 */
import { behandleKopijobb } from '../bygg/server/sikkerhetskopi.mjs'

export function POST(request) {
  return behandleKopijobb(request)
}
