/**
 * Det de lokale kontrollene av innloggingen med engangskode deler
 * (`engangskodeflyt.ts`, `innloggingnettleser.ts`): klientene, Mailpit, som
 * tar imot e-posten fra Auth lokalt, syntetiske kontoer med ekte adresse og
 * innloggingsmodusen. Bare det lokale testmiljøet; aldri produksjonen.
 */
import { createClient } from '@supabase/supabase-js'
import { KODELENGDE, type Innloggingsmodus } from '@delt/engangskode'
import { lokalSql, type Status } from './lokalmiljo'

export const vent = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

export const anonym = (s: Status) => createClient(s.API_URL, s.PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
export const admin = (s: Status) => createClient(s.API_URL, s.SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

export interface Epost {
  emne: string
  fra: { Name: string; Address: string }
  html: string
  kode: string
}

/** Mailpit, som tar imot e-posten fra Auth lokalt. */
export function postkasse(s: Status) {
  const base = ((s as unknown as Record<string, string>).MAILPIT_URL ?? (s as unknown as Record<string, string>).INBUCKET_URL ?? 'http://127.0.0.1:54324').replace(/\/$/, '')
  type Melding = { ID: string; Subject: string; From: Epost['fra']; Created: string }
  return {
    /** Den nyeste e-posten til adressen sendt etter `etter` (ms), eller `null`. */
    async siste(adresse: string, etter: number): Promise<Epost | null> {
      const svar = await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:${adresse}`)}`)
      const { messages = [] } = (await svar.json()) as { messages?: Melding[] }
      const ny = messages.find((m) => Date.parse(m.Created) >= etter - 1000)
      if (!ny) return null
      const hel = (await (await fetch(`${base}/api/v1/message/${ny.ID}`)).json()) as { HTML: string }
      const kode = new RegExp(`>(\\d{${KODELENGDE}})<`).exec(hel.HTML)?.[1] ?? ''
      return { emne: ny.Subject, fra: ny.From, html: hel.HTML, kode }
    },
  }
}

/** Venter på koden i e-posten til adressen, sendt etter `etter` (ms). */
export async function ventPaaKode(s: Status, adresse: string, etter: number): Promise<Epost> {
  for (let i = 0; i < 50; i++) {
    const e = await postkasse(s).siste(adresse, etter)
    if (e?.kode) return e
    await vent(200)
  }
  throw new Error(`Ingen kode kom til ${adresse}`)
}

/** En syntetisk konto med ekte adresse, opprettet slik `opprett-bruker` gjør det. */
export async function nyKonto(s: Status, aktor: string, brukernavn: string, epost: string, fagmiljo: string | null = null): Promise<string> {
  const a = admin(s)
  const { error: klarering } = await a.rpc('kontooperasjon_klarer_konto', { aktor, brukernavn, fagmiljo, epost })
  if (klarering) throw klarering
  const { data, error } = await a.auth.admin.createUser({ email: epost, email_confirm: true })
  if (error) throw error
  await a.from('profiles').update({ first_name: 'QA', last_name: brukernavn, must_change_password: false, onboarding_completed: true }).eq('id', data.user.id)
  return data.user.id
}

export function lesModus(s: Status): Innloggingsmodus {
  return lokalSql(s, 'select intern.innloggingsmodus()') as Innloggingsmodus
}

export function settModus(s: Status, modus: string): void {
  lokalSql(s, `select set_config('ousfar.tilgangsgrunn', 'QA: innlogging med engangskode', false); update intern.innloggingsmodus set modus = '${modus}';`)
}
