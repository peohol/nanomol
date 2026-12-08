/**
 * Endepunktet `/api/sikkerhetskopi`, som lager nattens kopi av produksjonen
 * på en midlertidig maskin hos Vercel i Stockholm (`KJOREMILJO` i
 * `drift.ts`, `docs/sikkerhetskopi-personvern.md`). Kopien lages der og
 * krypteres der før noe forlater maskinen; GitHub-jobben ser bare den trygge
 * loggen (`logg.ts`).
 *
 * Bare nattjobben i `.github/workflows/sikkerhetskopi.yml` på `main`, i
 * miljøet `backup`, slipper inn, med et OIDC-token GitHub har utstedt for
 * kjøringen. Maskinen henter koden fra den samme commiten (`sha` i tokenet)
 * og får navnet etter kjøringen, så en kjøring bare kan se og stoppe sin
 * egen maskin. Hemmelighetene jobben sender med, legges i en fil bare
 * kopijobben kan lese, og den sletter fila når den har lest dem.
 *
 * Handlingene, alle med `POST`:
 *
 *   { handling: 'start', jobb, hemmeligheter, referanse }  lager maskinen og starter jobben
 *                                         (`natt`, med referansen, eller `kontroll`)
 *   { handling: 'status', kommando, fra } loggen fra byte `fra`, og om kopien er ferdig
 *   { handling: 'stopp' }                 sletter maskinen (når GitHub-jobben gir opp)
 *
 * Maskinen har ingen varig lagring. Når kopien er ferdig, slettes den i det
 * samme statuskallet; ellers stopper Vercel den etter `maksMinutter`, og
 * disken forsvinner med den.
 */
import { posix } from 'node:path'
import { APIError, Sandbox } from '@vercel/sandbox'
import { bearer, githubkrav, githubtoken, svar } from '../../server/tilgang.js'
import { I_STOCKHOLM, KJOREMILJO } from './drift.js'
import { lesHemmeligheter } from './stockholmJobb.js'

/** En maskin i Stockholm, slik endepunktet bruker den. Byttes ut i testene. */
export interface Maskin {
  skrivFil(sti: string, innhold: string, modus: number): Promise<void>
  /** Starter et skall-kommando i bakgrunnen og gir ID-en. */
  start(kommando: string, miljo: Record<string, string>): Promise<string>
  lesFil(sti: string): Promise<Uint8Array | null>
  /** Sletter maskinen med disken; ingenting av den tas vare på. */
  slett(): Promise<void>
}

export interface Maskiner {
  lag(valg: { navn: string; sha: string }): Promise<Maskin>
  /** Maskinen med navnet, eller `null` når den ikke finnes. */
  hent(navn: string): Promise<Maskin | null>
}

/** Mest logg i ett svar; resten kommer i neste. */
const MAKS_LOGG = 256 * 1024

const SHA = /^[0-9a-f]{40}$/
const KOMMANDO = /^[\w-]{1,100}$/

function vercelMaskin(s: Sandbox): Maskin {
  return {
    skrivFil: (sti, innhold, modus) => s.writeFiles([{ path: sti, content: innhold, mode: modus }]),
    // I mappa med koden fra `source`, så skriptets relative sti stemmer.
    start: async (kommando, miljo) =>
      (await s.runCommand({ cmd: 'bash', args: ['-c', kommando], env: miljo, cwd: kodemappe(s.cwd), detached: true })).cmdId,
    lesFil: (sti) => s.readFileToBuffer({ path: sti }),
    slett: () => s.delete({ deleteOrphanSnapshots: true }),
  }
}

/** Maskinene hos Vercel, med appens eget OIDC-token hos Vercel (ingen nøkkel å lagre). */
export const vercelMaskiner: Maskiner = {
  async lag({ navn, sha }) {
    const s = await Sandbox.create({
      name: navn,
      image: KJOREMILJO.bilde,
      source: { type: 'git', url: KJOREMILJO.repo, revision: sha, depth: 1 },
      region: KJOREMILJO.region,
      resources: { vcpus: KJOREMILJO.vcpuer },
      timeout: KJOREMILJO.maksMinutter * 60_000,
      tags: { formal: 'sikkerhetskopi' },
      // Uten varig lagring: disken, med den ukrypterte kopien under arbeid, tas aldri vare på,
      // heller ikke når maskinen når tidsfristen eller stoppes.
      persistent: false,
    })
    return vercelMaskin(s)
  },
  async hent(navn) {
    try {
      return vercelMaskin(await Sandbox.get({ name: navn }))
    } catch (e) {
      if (e instanceof APIError && e.response.status === 404) return null
      throw e
    }
  },
}

/** Kjøringen tokenet gjelder: maskinens navn og commiten, eller `null` når det ikke er nattjobben på `main` i miljøet `backup`. */
export function kopikjoring(krav: Record<string, unknown> | null): { navn: string; sha: string } | null {
  if (!krav || !githubkrav(krav, KJOREMILJO.arbeidsflyt) || krav.environment !== KJOREMILJO.miljo) return null
  const { run_id: id, run_attempt: forsok, sha } = krav
  if (typeof id !== 'string' || !/^\d+$/.test(id) || typeof forsok !== 'string' || !/^\d+$/.test(forsok)) return null
  if (typeof sha !== 'string' || !SHA.test(sha)) return null
  return { navn: `${KJOREMILJO.navnPrefiks}${id}-${forsok}`, sha }
}

/** Referansen GitHub-jobben bygde: et fingeravtrykk med versjoner og objekter (`Fingeravtrykk`), ingen data. */
export function erReferanse(v: unknown): boolean {
  const r = v as { versjoner?: unknown; objekter?: unknown } | null
  return typeof r === 'object' && r !== null && typeof r.versjoner === 'object' && r.versjoner !== null && Array.isArray(r.objekter)
}

/**
 * Mappa `source` legger koden i: Vercel kjører `git clone <repo>` i maskinens
 * arbeidsmappe, så den heter som repoet (prøvd 8.12.2026: `/vercel/nanomol`).
 */
export function kodemappe(arbeidsmappe: string): string {
  return posix.join(arbeidsmappe, posix.basename(KJOREMILJO.repo, '.git'))
}

/**
 * Skallkommandoen på maskinen: skriptet, med all utskrift i loggfila, og til
 * slutt utgangskoden i en egen fil (skrevet ferdig før den får navnet).
 */
export const KOMMANDOLINJE =
  `bash ${KJOREMILJO.skript} > ${KJOREMILJO.filer.logg} 2>&1; ` +
  `echo $? > ${KJOREMILJO.filer.utgang}.tmp && mv ${KJOREMILJO.filer.utgang}.tmp ${KJOREMILJO.filer.utgang}`

/** Utgangskoden fra fila, eller `null` mens skriptet kjører. */
export function tolkUtgang(fil: Uint8Array | null): number | null {
  const tekst = fil ? new TextDecoder().decode(fil).trim() : ''
  return /^\d{1,3}$/.test(tekst) ? Number(tekst) : null
}

/** Miljøet kopijobben på maskinen får (ingen hemmeligheter; de ligger i fila), i tillegg til `KOPI_JOBB`. */
export const MASKINMILJO = {
  [I_STOCKHOLM]: 'stockholm',
  KOPI_HEMMELIGHETER_FIL: KJOREMILJO.filer.hemmeligheter,
  KOPI_REFERANSE_FIL: KJOREMILJO.filer.referanse,
  KOPI_PG_HOVEDVERSJON: String(KJOREMILJO.postgres),
}

/** Loggen fra byte `fra` til siste hele linje (eller alt, når kopien er ferdig), og hvor neste del begynner. */
export function loggdel(logg: Uint8Array, fra: number, ferdig: boolean): { tekst: string; neste: number } {
  const start = Math.min(fra, logg.length)
  let slutt = Math.min(logg.length, start + MAKS_LOGG)
  if (!ferdig || slutt < logg.length) {
    const linjeskift = logg.subarray(start, slutt).lastIndexOf(0x0a)
    slutt = linjeskift === -1 ? start : start + linjeskift + 1
  }
  return { tekst: new TextDecoder().decode(logg.subarray(start, slutt)), neste: slutt }
}

export async function behandleKopijobb(
  foresporsel: Request,
  { maskiner = vercelMaskiner, sjekk = githubtoken }: { maskiner?: Maskiner; sjekk?: typeof githubtoken } = {},
): Promise<Response> {
  if (foresporsel.method !== 'POST') return svar(405, { feil: 'Bare POST.' })
  const token = bearer(foresporsel)
  const kjoring = token ? kopikjoring(await sjekk(token).catch(() => null)) : null
  if (!kjoring) return svar(401, { feil: 'Ikke tilgang.' })
  const innhold = (await foresporsel.json().catch(() => null)) as Record<string, unknown> | null
  const handling = innhold?.handling

  try {
    if (handling === 'start') {
      const hemmeligheter = lesHemmeligheter(innhold?.hemmeligheter)
      if (!hemmeligheter) return svar(400, { feil: 'Ukjente eller ugyldige hemmeligheter.' })
      const jobb = innhold?.jobb
      if (!KJOREMILJO.jobber.includes(jobb as never)) return svar(400, { feil: 'Ukjent jobb.' })
      if (jobb === 'natt' && !erReferanse(innhold?.referanse)) return svar(400, { feil: 'Mangler referansen.' })
      const maskin = await maskiner.lag(kjoring)
      try {
        await maskin.skrivFil(KJOREMILJO.filer.hemmeligheter, JSON.stringify(hemmeligheter), 0o600)
        if (jobb === 'natt') await maskin.skrivFil(KJOREMILJO.filer.referanse, JSON.stringify(innhold!.referanse), 0o644)
        const kommando = await maskin.start(KOMMANDOLINJE, { ...MASKINMILJO, KOPI_JOBB: jobb as string })
        return svar(200, { kommando })
      } catch (e) {
        await maskin.slett().catch(() => undefined)
        throw e
      }
    }
    if (handling === 'status') {
      const kommando = innhold?.kommando
      const fra = innhold?.fra ?? 0
      if (typeof kommando !== 'string' || !KOMMANDO.test(kommando) || typeof fra !== 'number' || !Number.isInteger(fra) || fra < 0) {
        return svar(400, { feil: 'Mangler kommandoen eller hvor loggen skal leses fra.' })
      }
      const maskin = await maskiner.hent(kjoring.navn)
      if (!maskin) return svar(404, { feil: 'Maskinen finnes ikke (lenger).' })
      // Utgangskoden før loggen: er kopien ferdig, er loggen også det.
      const utgang = tolkUtgang(await maskin.lesFil(KJOREMILJO.filer.utgang))
      const logg = (await maskin.lesFil(KJOREMILJO.filer.logg)) ?? new Uint8Array()
      const del = loggdel(logg, fra, utgang !== null)
      const ferdig = utgang !== null && del.neste >= logg.length
      if (ferdig) await maskin.slett()
      return svar(200, { ferdig, utgang, logg: del.tekst, neste: del.neste })
    }
    if (handling === 'stopp') {
      await (await maskiner.hent(kjoring.navn))?.slett()
      return svar(200, { stoppet: true })
    }
    return svar(400, { feil: 'Ukjent handling.' })
  } catch (e) {
    // Feilene fra Vercel gjelder maskinen, ikke dataene; navnet på feilen er nok i svaret.
    return svar(502, { feil: `Vercel Sandbox: ${e instanceof Error ? e.constructor.name : 'feil'}${e instanceof APIError ? ` ${e.response.status}` : ''}.` })
  }
}
