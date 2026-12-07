/**
 * Det de lokale kontrollene av innloggingen med tilgangsnøkkel og mobil
 * (`tilgangsnokkelflyt.ts`, `mobilinnloggingflyt.ts`) har felles: enhetene,
 * de virtuelle nøkkelringene, økten appen har lagret, og bildene.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { combineChunks, stringFromBase64URL } from '@supabase/ssr'

type Pw = any

export const PC = { viewport: { width: 1300, height: 1000 } }
export const MOBIL = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 }

export const BILDER = process.env.QA_BILDER
export async function bilde(side: Pw, navn: string) {
  if (!BILDER) return
  mkdirSync(BILDER, { recursive: true })
  await side.screenshot({ path: join(BILDER, `${navn}.png`) })
}

export interface Okt {
  access_token: string
  refresh_token: string
}

/** Økten appen har lagret i informasjonskapslene (delt i `.0`, `.1` … når den er lang). */
export async function lagretOkt(k: Pw): Promise<Okt> {
  const kaker = (await k.cookies()) as { name: string; value: string }[]
  const navn = kaker.find((c) => /^sb-.+-auth-token(\.0)?$/.test(c.name))?.name.replace(/\.0$/, '')
  if (!navn) throw new Error('Fant ingen lagret økt.')
  const verdi = await combineChunks(navn, (n) => kaker.find((c) => c.name === n)?.value)
  if (!verdi) throw new Error('Fant ingen lagret økt.')
  return JSON.parse(verdi.startsWith('base64-') ? stringFromBase64URL(verdi.slice('base64-'.length)) : verdi) as Okt
}

/** En virtuell nøkkelring på siden, med brukerbekreftelse (fingeravtrykk/PIN) og som svarer av seg selv. */
export async function nokkelring(side: Pw) {
  const cdp = await side.context().newCDPSession(side)
  await cdp.send('WebAuthn.enable', { enableUI: false })
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return {
    async antall(): Promise<number> {
      return ((await cdp.send('WebAuthn.getCredentials', { authenticatorId })) as { credentials: unknown[] }).credentials.length
    },
  }
}
