/**
 * Serverendepunktet for vaktforespørslene (`/api/personal-vaktforesporsler`,
 * #1242, docs/personal.md §6.7). Hvem som spørres, svarfristene og om et
 * bytte er lovlig, regnes her og ikke i nettleseren, fordi det bruker
 * vaktfritaket og kvalifikasjonene, som medarbeiderne ikke skal se.
 *
 * - `POST` med den innloggedes token: `ny` (gi bort eller foreslå et bytte),
 *   `byttemal` (vaktene den egne kan byttes mot nå) og `svar` (godta eller
 *   avslå). Rekkefølgen er den samme som i fordelingen: den innloggede
 *   autentiseres, det som er sendt inn, kontrolleres, og først da brukes
 *   tjenesterollen, mot funksjoner som kontrollerer funksjonen og tilgangen
 *   på nytt som den innloggede.
 * - `GET` fra Vercels klokke (`CRON_SECRET`, hvert femte minutt): fristene
 *   som er ute, forespørslene som skal vurderes på nytt (avslag, skjerming,
 *   endringer i kalenderen), og e-postkøen. Alt går uten at noen har appen åpen.
 *
 * En feil i e-posten eller varslene påvirker aldri planen eller forespørselen.
 */
import { randomUUID } from 'node:crypto'
import { DomainError } from '@delt/personal/commands'
import { isIsoDate } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { bearer, svar, type Miljo } from '../../server/tilgang'
import { resendsender, sendEposter, type Epostsender } from '../../server/epost'
import { objekt, tekst } from '../kalender/data'
import { Avvist, kall, supabaseoppsett, UUID, type Rpc, type Serveroppsett } from '../server/rpc'
import { byttehorisont, byttemal, dekker, godtaKontroll, Ikke, IkkeAktiv, lesForesporselgrunnlag, nesteSteg, nyOvertakelse, nyttBytte, tidsrom, type Foresporselgrunnlag } from './motor'

/** Handlingene endepunktet tar imot fra nettleseren; tilgangsmatrisen prøver hver av dem. */
export const HANDLINGER = ['ny', 'byttemal', 'svar', 'hopp'] as const

/** Tidspunktene prøvehjelpen kan hoppe til (bare systemarkitekter i et testmiljø, `personal_vaktforesporsel_hopp`). */
export const HOPP = ['varsling', 'svarfrist', 'sluttfrist'] as const

/** Hvor lenge klokken arbeider før den lar resten stå til neste gang (Vercels grense er 60 s). */
const KLOKKETID = 40_000

type Foresporsel =
  | { handling: 'ny'; fagmiljo: string; art: 'overtakelse' | 'bytte'; oppforing: string; dato: IsoDate; motpart: string | null; motpartDato: IsoDate | null }
  | { handling: 'byttemal'; fagmiljo: string; oppforing: string; dato: IsoDate }
  | { handling: 'svar'; fagmiljo: string; foresporsel: string; svar: 'godta' | 'avsla' }
  | { handling: 'hopp'; fagmiljo: string; foresporsel: string; til: (typeof HOPP)[number] }

const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

async function lesForesporsel(r: Request): Promise<Foresporsel> {
  const o = objekt(await r.json().catch(() => null))
  const { fagmiljo, handling } = o
  if (!uuid(fagmiljo)) throw new Avvist(400, 'Ukjent fagmiljø.')
  if (handling === 'svar') {
    if (!uuid(o.foresporsel) || (o.svar !== 'godta' && o.svar !== 'avsla')) throw new Avvist(400, 'Ukjent forespørsel.')
    return { handling, fagmiljo, foresporsel: o.foresporsel, svar: o.svar }
  }
  if (handling === 'hopp') {
    if (!uuid(o.foresporsel) || !HOPP.includes(o.til as never)) throw new Avvist(400, 'Ukjent forespørsel.')
    return { handling, fagmiljo, foresporsel: o.foresporsel, til: o.til as (typeof HOPP)[number] }
  }
  if (!uuid(o.oppforing) || !isIsoDate(o.dato)) throw new Avvist(400, 'Ukjent vakt.')
  if (handling === 'byttemal') return { handling, fagmiljo, oppforing: o.oppforing, dato: o.dato }
  if (handling !== 'ny' || (o.art !== 'overtakelse' && o.art !== 'bytte')) throw new Avvist(400, 'Ukjent forespørsel.')
  if (o.art === 'bytte' && (!uuid(o.motpart) || !isIsoDate(o.motpartDato))) throw new Avvist(400, 'Ukjent vakt å bytte med.')
  return {
    handling,
    fagmiljo,
    art: o.art,
    oppforing: o.oppforing,
    dato: o.dato,
    motpart: o.art === 'bytte' ? (o.motpart as string) : null,
    motpartDato: o.art === 'bytte' ? (o.motpartDato as IsoDate) : null,
  }
}

/**
 * Grunnlaget for forespørselen (eller vaktene), lest med tjenesterollen.
 * Med `rangering` (en overtakelse) leses det på nytt når det ikke dekker
 * tidsrommet rangeringen bruker.
 */
async function grunnlag(
  tjeneste: Rpc,
  fagmiljo: string,
  bruker: string | null,
  { foresporsel = null, datoer = [], rangering = false }: { foresporsel?: string | null; datoer?: IsoDate[]; rangering?: boolean },
): Promise<Foresporselgrunnlag> {
  const les = async (t: { fra: IsoDate; til: IsoDate } | null) =>
    lesForesporselgrunnlag(await kall(tjeneste, 'personal_vaktforesporsel_grunnlag', { fagmiljo, bruker, foresporsel, fra: t?.fra ?? null, til: t?.til ?? null }), fagmiljo)
  // Uten forespørsel regnes det romslige tidsrommet her, fra datoene; med forespørselen gjør databasen det.
  const g = await les(foresporsel ? null : tidsrom(null, datoer, new Date().toISOString().slice(0, 10)))
  const vakter = g.foresporsel ? [g.foresporsel.dato, ...(g.foresporsel.motpartDato ? [g.foresporsel.motpartDato] : [])] : datoer
  if (!rangering || dekker(g, vakter)) return g
  return les(tidsrom(g.state, vakter, g.iDag))
}

/**
 * Det neste steget for forespørselen, etter grunnlaget nå. Er den endret
 * imens (en annen kjøring, et svar), gjøres ingenting: den vurderes da på
 * nytt neste gang. Med `tilbake` (prøvehjelpen) regnes kollegaen i et bytte
 * som venter, som tilbake nå.
 */
export async function behandle(tjeneste: Rpc, fagmiljo: string, id: string, { tilbake = false }: { tilbake?: boolean } = {}): Promise<void> {
  const g = await grunnlag(tjeneste, fagmiljo, null, { foresporsel: id, rangering: true })
  const s = nesteSteg(g, { tilbake })
  if (!s) return
  const { error } = await tjeneste('personal_vaktforesporsel_steg', { fagmiljo, foresporsel: s.foresporsel ?? id, forventet: s.forventet, steg: s.steg })
  if (error && error.code !== 'PT409') throw new Error(`Databasen svarte ${error.code ?? 'uten kode'}.`)
}

/** Sender e-postene som venter, uten at en feil der påvirker svaret. */
async function eposter(tjeneste: Rpc, sender: Epostsender | null): Promise<number> {
  return sendEposter(
    {
      hent: () => kall(tjeneste, 'epost_hent'),
      kvitter: async (utfall) => void (await kall(tjeneste, 'epost_kvitter', { utfall })),
    },
    sender,
  ).catch((e) => {
    console.error('E-postene ble ikke sendt nå:', e instanceof Error ? e.message : 'ukjent')
    return 0
  })
}

/** Klokken: fristene, forespørslene som skal vurderes, og e-postene. */
export async function klokke(tjeneste: Rpc, sender: Epostsender | null, naa: () => number = Date.now): Promise<{ vurdert: number; feilet: number; sendt: number }> {
  const start = naa()
  const forfalt = await kall(tjeneste, 'personal_vaktforesporsler_forfalt')
  let vurdert = 0
  let feilet = 0
  for (const x of Array.isArray(forfalt) ? forfalt : []) {
    if (naa() - start > KLOKKETID) break
    const o = objekt(x)
    const fagmiljo = tekst(o.fagmiljo)
    const id = tekst(o.id)
    if (!fagmiljo || !id) continue
    try {
      await behandle(tjeneste, fagmiljo, id)
      vurdert++
    } catch (e) {
      feilet++
      // Bare meldingen i loggen, aldri grunnlaget eller hvem som er spurt.
      console.error('En vaktforespørsel ble ikke vurdert nå:', e instanceof Error ? e.message : 'ukjent')
    }
  }
  return { vurdert, feilet, sendt: await eposter(tjeneste, sender) }
}

/** Forespørslene om å gi bort og bytte vakter, svarene, og klokken. */
export async function behandleVaktforesporsler(
  foresporsel: Request,
  miljo: Miljo,
  oppsett: Serveroppsett = supabaseoppsett(miljo),
  sender: Epostsender | null = resendsender(miljo),
): Promise<Response> {
  try {
    const token = bearer(foresporsel)
    if (foresporsel.method === 'GET') {
      if (!token || !miljo.CRON_SECRET || token !== miljo.CRON_SECRET) throw new Avvist(401, 'Ukjent kaller.')
      const tjeneste = oppsett.tjeneste()
      if (!tjeneste) throw new Error('Den hemmelige nøkkelen mangler i miljøet.')
      return svar(200, await klokke(tjeneste, sender))
    }
    if (foresporsel.method !== 'POST') throw new Avvist(405, 'Ukjent forespørsel.')
    const bruker = token ? await oppsett.innlogget(token).catch(() => null) : null
    if (!token || !bruker) throw new Avvist(401, 'Du er ikke logget inn.')
    const f = await lesForesporsel(foresporsel)
    const { fagmiljo } = f
    const somBruker = oppsett.somBruker(token)
    const tjeneste = oppsett.tjeneste()
    if (!tjeneste) throw new Error('Den hemmelige nøkkelen mangler i miljøet.')

    if (f.handling === 'byttemal') {
      // Kollegaenes vakter ut den publiserte perioden, ikke bare nær den egne vakten.
      const forst = await grunnlag(tjeneste, fagmiljo, bruker, { datoer: [f.dato] })
      const slutt = byttehorisont(forst)
      const g = slutt > forst.til ? await grunnlag(tjeneste, fagmiljo, bruker, { datoer: [f.dato, slutt] }) : forst
      return svar(200, { mal: byttemal(g, f.oppforing) })
    }

    if (f.handling === 'ny') {
      const datoer = [f.dato, ...(f.motpartDato ? [f.motpartDato] : [])]
      let g = await grunnlag(tjeneste, fagmiljo, bruker, { datoer, rangering: f.art === 'overtakelse' })
      // Eldre forespørsler om den samme vakten som ventet på kollegaen, går foran når hen er tilbake.
      const ventende = f.art === 'bytte' ? g.ventende.filter((x) => x.motpartOppforing === f.motpart) : []
      if (ventende.length) {
        for (const x of ventende) await behandle(tjeneste, fagmiljo, x.id)
        g = await grunnlag(tjeneste, fagmiljo, bruker, { datoer })
      }
      const ny = f.art === 'overtakelse' ? nyOvertakelse(g, f.oppforing, randomUUID()) : nyttBytte(g, f.oppforing, f.motpart!)
      const laget = await kall(tjeneste, 'personal_opprett_vaktforesporsel', { fagmiljo, bruker, foresporsel: ny })
      await eposter(tjeneste, sender)
      return svar(200, { foresporsel: laget })
    }

    // Prøvehjelpen: databasen slipper bare en systemarkitekt i et testmiljø gjennom; klokken går med en gang.
    if (f.handling === 'hopp') {
      await kall(tjeneste, 'personal_vaktforesporsel_hopp', { fagmiljo, bruker, foresporsel: f.foresporsel, til: f.til })
      if (f.til === 'varsling') await behandle(tjeneste, fagmiljo, f.foresporsel, { tilbake: true })
      return svar(200, await klokke(tjeneste, sender))
    }

    // Svaret: databasen kontrollerer at den er aktiv og den innloggedes, før fristen.
    if (f.svar === 'avsla') {
      const r = await kall(somBruker, 'personal_avsla_vaktforesporsel', { fagmiljo, foresporsel: f.foresporsel })
      // Neste kandidat spørres med en gang, ikke først når klokken kommer.
      await behandle(tjeneste, fagmiljo, f.foresporsel).catch((e) => console.error('Neste kandidat ble ikke spurt nå:', e instanceof Error ? e.message : 'ukjent'))
      await eposter(tjeneste, sender)
      return svar(200, { foresporsel: r })
    }
    const g = await grunnlag(tjeneste, fagmiljo, bruker, { foresporsel: f.foresporsel })
    let kontroll: ReturnType<typeof godtaKontroll>
    try {
      kontroll = godtaKontroll(g)
    } catch (e) {
      // Kan hen ikke ta vakten lenger, går forespørselen videre (eller avsluttes), uten at det regnes som et avslag.
      if (e instanceof Ikke) await behandle(tjeneste, fagmiljo, f.foresporsel).catch(() => {})
      throw e
    }
    const godtatt = await kall(tjeneste, 'personal_godta_vaktforesporsel', { fagmiljo, bruker, foresporsel: f.foresporsel, avtrykk: kontroll.avtrykk })
    await eposter(tjeneste, sender)
    return svar(200, { foresporsel: godtatt })
  } catch (e) {
    if (e instanceof Avvist) return svar(e.status, { feil: e.message, ...(e.konflikt ? { konflikt: true } : {}) })
    if (e instanceof IkkeAktiv) return svar(409, { feil: e.message, konflikt: true })
    if (e instanceof Ikke || e instanceof DomainError) return svar(422, { feil: e.message })
    // Uventet: bare meldingen i loggen, aldri grunnlaget eller hvem som er spurt.
    console.error('Uventet feil i vaktforespørslene:', e instanceof Error ? e.message : 'ukjent')
    return svar(500, { feil: 'Noe gikk galt. Prøv igjen.' })
  }
}
