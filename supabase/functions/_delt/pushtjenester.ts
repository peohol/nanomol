/**
 * Push-tjenestene appen sender varsler gjennom, og nettleserne den ikke tilbyr
 * varsler i. Egen, liten modul fordi appen trenger den før innlogging
 * (`src/chatvarsler/enhet.ts`), og serveren når den sender
 * (`supabase/functions/_edge/enhetsvarsler.ts`).
 */

/**
 * Push-tjenestene som har et dokumentert grunnlag for overføringen
 * (`docs/databehandlere.md` §2.4). Et abonnement med et annet endepunkt får
 * ingen varsler, så funksjonen aldri sender noe til en adresse en bruker har
 * funnet på, eller til en tjeneste uten grunnlag.
 */
export const PUSHTJENESTER = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.apple.com',
  'notify.windows.com',
] as const

/**
 * Nettlesere med en push-tjeneste uten dokumentert grunnlag for overføringen
 * (`docs/databehandlere.md` §2.4). Appen tilbyr ikke varsler i dem, og
 * tjenesten står ikke i `PUSHTJENESTER`.
 */
export const NETTLESERE_UTEN_GRUNNLAG = [{ navn: 'Firefox', brukeragent: /\bFirefox\//, tjeneste: 'push.services.mozilla.com' }] as const

/** Om nettleseren bruker en push-tjeneste uten dokumentert grunnlag. */
export function utenGrunnlag(brukeragent: string): boolean {
  return NETTLESERE_UTEN_GRUNNLAG.some((n) => n.brukeragent.test(brukeragent))
}

/** Om endepunktet er en HTTPS-adresse hos en av push-tjenestene. */
export function erPushtjeneste(endepunkt: string): boolean {
  let url: URL
  try {
    url = new URL(endepunkt)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false
  const vert = url.hostname.toLowerCase()
  return PUSHTJENESTER.some((t) => vert === t || vert.endsWith(`.${t}`))
}
