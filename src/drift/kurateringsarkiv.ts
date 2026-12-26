/**
 * Arkiveringen av avsluttede kurateringer (#1284, docs/kurateringsgrener.md,
 * «Arkivet»). Kjøres på maskinen i Stockholm rett etter nattens kopi
 * (`scripts/sikkerhetskopi.ts`, `natt`), som alt har nøklene til Storage og
 * kopilageret. Ingen fagtekst passerer GitHub, og loggen har bare tall.
 *
 * For hver pakke med kurateringer:
 *
 * 1. Databasen gir teksten som skal arkiveres, og summen av den.
 * 2. Teksten komprimeres og legges i den private bøtta, én fil per kuratering
 *    med summen i navnet, og leses tilbake: den må kunne pakkes ut, leses og ha
 *    den samme summen.
 * 3. Filene, slik de ble lest tilbake, pakkes og krypteres til de samme
 *    nøklene som de nattlige kopiene, og legges låst i kopilageret under
 *    `arkiv/`. Pakken hentes tilbake, dekrypteres med en engangsnøkkel og
 *    sammenlignes fil for fil.
 * 4. Først da tømmer databasen innholdet, og bare når den selv regner ut den
 *    samme summen av det som står der (`kuratering.arkiver`).
 *
 * Stopper noe underveis, står innholdet i databasen, og neste kjøring begynner
 * på nytt med de samme kurateringene; en fil eller pakke som ble liggende, gjør
 * ingen skade. Det samme gjelder om to kjøringer går samtidig.
 *
 * Før det tas en ny kopi av arkiverte kurateringer som mangler en gyldig pakke
 * i kopilageret: den er borte, eller den er kryptert til nøkler som er byttet.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { ARKIVBOTTE, apneArkivfil } from '../kuratering/arkiv'
import { hent } from './managementApi'
import { ARKIV, KVOTER } from './sikkerhetskopi/drift'
import { OffentligStopp } from './sikkerhetskopi/feil'
import { filsum, pakk, pakkUt, summerAv } from './sikkerhetskopi/kopi'
import { arkivnavn, arkivpakker, lasTil } from './sikkerhetskopi/lager'
import { feiltekst, lagLogg } from './sikkerhetskopi/logg'
import type { S3 } from './sikkerhetskopi/s3'

const logg = lagLogg('kurateringsarkivet')

/** Etter så mange feil gir kjøringen seg: da er det noe galt med mer enn én kuratering. */
const MAKS_FEIL = 5

/** Tjenesterollen, med tidsfrist på hvert kall. */
export const arkivklient = (apiUrl: string, nokkel: string): SupabaseClient =>
  createClient(apiUrl, nokkel, {
    auth: { autoRefreshToken: false, persistSession: false },
    // Ingen gjentakelse her: et brutt kall kan ha virket, og neste kjøring ser det.
    global: { fetch: (url, init) => hent(String(url), init, 1) },
  })

/** Hvordan det står til med arkivet (`public.kuratering_arkiv_status`). */
interface Arkivstatus {
  arkivert: number
  bytes: number
  venter: number
  uten_fil: number
  uten_gren: number
}

/** Kommandoene som krypterer en strøm til mottakerne, og som åpner en fil igjen i denne kjøringen. */
export type Kryptering = (mottakere: readonly string[], mappe: string) => { krypter: readonly string[]; dekrypter: readonly string[] }

/**
 * Jobben har bare de offentlige nøklene. En engangsnøkkel i tillegg gjør at
 * pakken kan prøves her; den ligger i den midlertidige mappen og slettes med den.
 */
const medAge: Kryptering = (mottakere, mappe) => {
  const engangs = join(mappe, 'engangs.txt')
  execFileSync('age-keygen', ['-o', engangs], { stdio: 'ignore' })
  const kontroll = execFileSync('age-keygen', ['-y', engangs], { encoding: 'utf8' }).trim()
  return { krypter: ['age', ...[...mottakere, kontroll].flatMap((m) => ['-r', m])], dekrypter: ['age', '-d', '-i', engangs] }
}

export interface ArkivValg {
  s3: S3
  klient: SupabaseClient
  /** De offentlige age-nøklene pakkene krypteres til. */
  mottakere: readonly string[]
  /** Krypteringen; `age` når den ikke er satt. */
  kryptering?: Kryptering
  naa?: () => Date
  perPakke?: number
  maksMinutter?: number
}

export interface Arkivresultat {
  arkivert: number
  /** Arkiverte kurateringer som fikk en ny kopi i kopilageret. */
  nyKopi: number
  status: Arkivstatus
  varsler: string[]
}

interface Arkivfil {
  gren: string
  sti: string
  /** Summen av teksten i fila. */
  sha256: string
  data: Buffer
}

const sum = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** Kjennetegnet på nøklene en pakke er kryptert til, i navnet på pakken. */
export const mottakermerke = (mottakere: readonly string[]) => sum(Buffer.from([...mottakere].sort().join('\n'))).slice(0, 12)

async function kall<T>(klient: SupabaseClient, funksjon: string, argumenter: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await klient.rpc(funksjon, argumenter)
  // Meldingen kan ha noe fra databasen og skrives ikke; koden er trygg.
  if (error) throw new OffentligStopp(`${funksjon} feilet${/^[A-Z0-9]{5}$/.test(error.code ?? '') ? ` (${error.code})` : ''}.`)
  return data as T
}

/** Leser en fil fra arkivet og krever at den kan åpnes og har teksten med summen. */
async function lesTilbake(klient: SupabaseClient, fil: Omit<Arkivfil, 'data'>): Promise<Arkivfil> {
  const { data, error } = await klient.storage.from(ARKIVBOTTE).download(fil.sti)
  if (error || !data) throw new OffentligStopp('En fil i kurateringsarkivet kunne ikke leses tilbake.')
  const innhold = await apneArkivfil(data, fil.sha256)
  if (innhold.gren.id !== fil.gren) throw new OffentligStopp('En fil i kurateringsarkivet gjelder en annen kuratering.')
  return { ...fil, data: Buffer.from(await data.arrayBuffer()) }
}

/** Legger en kuratering i arkivet, og gir fila slik den ble lest tilbake. */
async function leggIArkivet(klient: SupabaseClient, gren: string): Promise<Arkivfil> {
  const { tekst, sha256 } = await kall<{ tekst: string; sha256: string }>(klient, 'kuratering_arkiv_tekst', { gren })
  const data = Buffer.from(tekst, 'utf8')
  if (sum(data) !== sha256) throw new OffentligStopp('Teksten fra databasen kom ikke fram uendret.')
  const sti = `${gren}/${sha256}.json.gz`
  // Fila kan ligge der fra en avbrutt kjøring; navnet er summen, og innholdet kontrolleres uansett når den leses tilbake.
  const { error } = await klient.storage.from(ARKIVBOTTE).upload(sti, gzipSync(data, { level: 9 }), { contentType: 'application/gzip', upsert: true })
  if (error) throw new OffentligStopp('En fil kunne ikke legges i kurateringsarkivet.')
  return lesTilbake(klient, { gren, sti, sha256 })
}

/**
 * Pakker og krypterer filene, legger pakken låst i kopilageret, henter den
 * tilbake og krever at hver fil kommer uendret ut av den. Gir navnet på pakken.
 */
async function leggIKopilageret({ s3, mottakere, kryptering = medAge }: ArkivValg, filer: readonly Arkivfil[], naa: Date): Promise<string> {
  const mappe = mkdtempSync(join(tmpdir(), 'ousfar-arkiv-'))
  chmodSync(mappe, 0o700)
  try {
    const inn = join(mappe, 'inn')
    const ut = join(mappe, 'ut')
    for (const f of filer) {
      mkdirSync(join(inn, dirname(f.sti)), { recursive: true })
      writeFileSync(join(inn, f.sti), f.data)
    }
    mkdirSync(ut)
    const { krypter, dekrypter } = kryptering(mottakere, mappe)

    const pakke = `${naa.toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}-${mottakermerke(mottakere)}.tar.age`
    const fil = join(mappe, 'pakke')
    await pakk(inn, fil, krypter)
    const versjon = await s3.leggInn(arkivnavn(pakke), { fil, ...(await summerAv(fil)) }, lasTil(naa, ARKIV.lasDogn))

    const tilbake = join(mappe, 'tilbake')
    await s3.hent(arkivnavn(pakke), versjon, tilbake)
    await pakkUt(tilbake, ut, dekrypter)
    for (const f of filer) if ((await filsum(join(ut, f.sti))) !== sum(f.data)) throw new OffentligStopp('En fil i arkivpakken er ikke lik den som ble pakket.')
    return pakke
  } finally {
    rmSync(mappe, { recursive: true, force: true })
  }
}

/** Arkiverer kurateringene som venter, til det ikke er flere eller tiden er ute. */
export async function arkiverKurateringer(valg: ArkivValg): Promise<Arkivresultat> {
  const { klient, s3 } = valg
  const naa = valg.naa ?? (() => new Date())
  const perPakke = valg.perPakke ?? ARKIV.perPakke
  const frist = Date.now() + (valg.maksMinutter ?? ARKIV.maksMinutter) * 60_000
  const varsler: string[] = []
  let feilet = 0

  /** Filene `les` gir; en som feiler, hoppes over til neste kjøring, så den ikke stopper de andre. */
  const les = async <T>(poster: readonly T[], en: (post: T) => Promise<Arkivfil>): Promise<Arkivfil[]> => {
    const filer: Arkivfil[] = []
    for (const post of poster) {
      if (feilet >= MAKS_FEIL) break
      try {
        filer.push(await en(post))
      } catch (e) {
        feilet++
        logg(`hoppet over en kuratering: ${feiltekst(e)}`)
      }
    }
    return filer
  }

  const merke = `-${mottakermerke(valg.mottakere)}.tar.age`
  const gyldige = async () => arkivpakker(await s3.versjoner(ARKIV.prefiks)).map((v) => v.navn.slice(ARKIV.prefiks.length)).filter((n) => n.endsWith(merke))
  let pakker = await gyldige()
  let nyKopi = 0
  while (Date.now() < frist && !feilet) {
    const uten = await kall<Omit<Arkivfil, 'data'>[]>(klient, 'kuratering_arkiv_uten_kopi', { gyldige: pakker, antall: perPakke })
    if (!uten.length) break
    const filer = await les(uten, (fil) => lesTilbake(klient, fil))
    if (!filer.length) break
    const pakke = await leggIKopilageret(valg, filer, naa())
    nyKopi += await kall<number>(klient, 'kuratering_arkiv_ny_kopi', { grener: filer.map((f) => f.gren), kopi: pakke })
    pakker = [...pakker, pakke]
    logg(`${filer.length} arkiverte kurateringer har fått en ny kopi i kopilageret`)
  }

  const provd = new Set<string>()
  let arkivert = 0
  while (Date.now() < frist && feilet < MAKS_FEIL) {
    // De som feilet i denne kjøringen, står først i køen og hentes med, så resten også kommer fram.
    const grener = (await kall<string[]>(klient, 'kuratering_arkiv_neste', { antall: Math.min(100, perPakke + feilet) })).filter((g) => !provd.has(g)).slice(0, perPakke)
    if (!grener.length) break
    for (const g of grener) provd.add(g)
    const filer = await les(grener, (gren) => leggIArkivet(klient, gren))
    if (!filer.length) continue
    const pakke = await leggIKopilageret(valg, filer, naa())
    const ferdige = await les(filer, async (f) => {
      await kall<boolean>(klient, 'kuratering_arkiver', { gren: f.gren, sha256: f.sha256, fil_sha256: sum(f.data), bytes: f.data.length, kopi: pakke })
      return f
    })
    arkivert += ferdige.length
    logg(`${arkivert} kurateringer arkivert`)
  }

  const status = await kall<Arkivstatus>(klient, 'kuratering_arkiv_status')
  if (feilet) varsler.push(`${feilet} kurateringer kunne ikke arkiveres eller kopieres. Innholdet står der det sto, og det prøves igjen neste natt.`)
  if (status.uten_fil) varsler.push(`${status.uten_fil} arkiverte kurateringer mangler fila i arkivet. Den ligger kryptert i kopilageret (docs/drift-gjenoppretting.md, «Kurateringsarkivet»).`)
  if (status.bytes >= KVOTER.filomradeBytes * KVOTER.lagerVarsel) varsler.push(`Kurateringsarkivet bruker ${mb(status.bytes)} av ${mb(KVOTER.filomradeBytes)} uten kostnad.`)
  return { arkivert, nyKopi, status, varsler }
}

const mb = (b: number) => `${(b / 1000 ** 2).toFixed(1)} MB`

/** Rapporten til oppsummeringen av jobben: bare tall. */
export function arkivrapport({ arkivert, nyKopi, status, varsler }: Arkivresultat): string {
  return [
    '## Kurateringsarkivet',
    '',
    `- Arkivert i natt: ${arkivert}.${nyKopi ? ` Ny kopi i kopilageret: ${nyKopi}.` : ''}`,
    `- I arkivet: ${status.arkivert} kurateringer, ${mb(status.bytes)} av ${mb(KVOTER.filomradeBytes)} uten kostnad. Venter: ${status.venter}.`,
    ...(status.uten_gren ? [`- ${status.uten_gren} filer hører ikke til noen kuratering i databasen; de er ikke rørt.`] : []),
    ...varsler.map((v) => `- **Varsel:** ${v}`),
    '',
  ].join('\n')
}
