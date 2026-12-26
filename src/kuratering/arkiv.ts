/**
 * Arkivet for avsluttede kurateringer (`docs/kurateringsgrener.md`,
 * «Arkivet»): tilstandene og arbeidsdokumentene i de avsluttede grenene ligger
 * som én komprimert fil per gren i en privat bøtte i Storage, ikke i
 * databasen. Databasen svarer da på `les` og `les_dokument` med en henvisning
 * (`arkiv`) der innholdet sto, og `medArkivet` fyller det inn, så den som
 * spør, får det samme svaret som før grenen ble arkivert.
 *
 * Brukes av serveren for agentene (`endepunkt.ts`), av appen (`klient.ts`) og
 * av nattjobben som arkiverer (`src/drift/kurateringsarkiv.ts`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const ARKIVBOTTE = 'kurateringsarkiv'

/** Hvor innholdet ligger, slik databasen viser til det (`kuratering.arkivhenvisning`). */
export interface Arkivhenvisning {
  sti: string
  /** Summen av teksten i fila; den eneste fila som godtas. */
  sha256: string
  /** Feltene i revisjonen databasen holder tilbake for den som leser (blindfasen); de fylles ikke inn. */
  uten?: string[]
}

interface Arkivrevisjon {
  revisjon: number
  innhold: unknown
  forhandsvisning: unknown
}

interface Arkivdokument {
  art: string
  versjon: number
  innhold: unknown
}

/** Innholdet i en arkivfil (`kuratering.arkivtekst`). */
export interface Arkivinnhold {
  format: 1
  gren: { id: string }
  revisjoner: Arkivrevisjon[]
  dokumenter: Arkivdokument[]
}

/** Arkivet svarte ikke, eller fila var ikke den databasen viser til. */
export class Arkivfeil extends Error {
  constructor(grunn: string) {
    super(`Kurateringen er arkivert, og arkivet kunne ikke leses nå (${grunn}). Ingenting er borte; prøv igjen om litt.`)
    this.name = 'Arkivfeil'
  }
}

export async function sha256(data: Uint8Array): Promise<string> {
  const sum = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Pakker ut en arkivfil og krever at teksten er nøyaktig den henvisningen gjelder. */
export async function apneArkivfil(fil: Blob, sum: string): Promise<Arkivinnhold> {
  let tekst: Uint8Array
  try {
    tekst = new Uint8Array(await new Response(fil.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  } catch {
    throw new Arkivfeil('fila kan ikke pakkes ut')
  }
  if ((await sha256(tekst)) !== sum) throw new Arkivfeil('fila har et annet innhold')
  const innhold = JSON.parse(new TextDecoder().decode(tekst)) as Arkivinnhold
  if (innhold.format !== 1) throw new Arkivfeil('fila har en ukjent form')
  return innhold
}

/** Som `jsonb_strip_nulls`, som databasen bruker på revisjonen: felter med `null` tas bort, `null` i lister står. */
function utenNuller(verdi: unknown): unknown {
  if (Array.isArray(verdi)) return verdi.map(utenNuller)
  if (verdi === null || typeof verdi !== 'object') return verdi
  return Object.fromEntries(Object.entries(verdi).filter(([, v]) => v !== null).map(([k, v]) => [k, utenNuller(v)]))
}

type Arkivert = { arkiv: Arkivhenvisning } & Record<string, unknown>

const erArkivert = (svar: unknown): svar is Arkivert =>
  svar !== null && typeof svar === 'object' && typeof (svar as { arkiv?: { sti?: unknown } }).arkiv?.sti === 'string'

/** Svaret med innholdet fra arkivet på plass, i samme form som databasen gir for en gren som ikke er arkivert. */
export function fyllInn({ arkiv, ...svar }: Arkivert, innhold: Arkivinnhold): Record<string, unknown> {
  if ('grenrevisjon' in svar) {
    const revisjon = svar.grenrevisjon as { revisjon: number }
    const rad = innhold.revisjoner.find((r) => r.revisjon === revisjon.revisjon)
    if (!rad) throw new Arkivfeil('revisjonen mangler i fila')
    const felter = Object.entries({ tilstand: rad.innhold, forhandsvisning: rad.forhandsvisning }).filter(([felt]) => !arkiv.uten?.includes(felt))
    return { ...svar, grenrevisjon: { ...revisjon, ...(utenNuller(Object.fromEntries(felter)) as object) } }
  }
  const rad = innhold.dokumenter.find((d) => d.art === svar.art && d.versjon === svar.versjon)
  if (!rad?.innhold) throw new Arkivfeil('dokumentet mangler i fila')
  return { ...svar, innhold: rad.innhold }
}

/**
 * Svaret fra databasen, med innholdet hentet fra arkivet når det ligger der.
 * Klienten må ha lov til å lese bøtta: tjenesterollen, eller en
 * systemarkitekt. Kan arkivet ikke leses, kastes en `Arkivfeil`, så et svar
 * uten innholdet aldri ser ut som et dokument uten innhold.
 */
export async function medArkivet<T>(klient: Pick<SupabaseClient, 'storage'>, svar: T): Promise<T> {
  if (!erArkivert(svar)) return svar
  const { data, error } = await klient.storage.from(ARKIVBOTTE).download(svar.arkiv.sti)
  if (error || !data) throw new Arkivfeil('lagringen svarte ikke')
  return fyllInn(svar, await apneArkivfil(data, svar.arkiv.sha256)) as T
}
