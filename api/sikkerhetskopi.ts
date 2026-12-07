/**
 * Nattens sikkerhetskopi av produksjonen, laget på en midlertidig maskin hos
 * Vercel i Stockholm. Bare nattjobben i GitHub Actions
 * (`.github/workflows/sikkerhetskopi.yml`) slipper inn. Logikken står i
 * `src/drift/sikkerhetskopi/stockholm.ts`.
 */
import { behandleKopijobb } from '../src/drift/sikkerhetskopi/stockholm.js'

export function POST(request: Request): Promise<Response> {
  return behandleKopijobb(request)
}
