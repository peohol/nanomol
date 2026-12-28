/**
 * Søket i hele kunnskapsbasen: lesingen av alle stoffsidene i én omgang,
 * prøvd mot en ekte database med migrasjonene og FEST-utdraget, og
 * rangeringen og stedene treffene peker på.
 *
 * Det viktigste som prøves, er at søket i kunnskapsbasen finner det samme som
 * søket på hver side — de samme tekstene, på de samme stedene — selv om alt
 * leses i tre kall i stedet for tre per side, og at hvert treff er et stoff:
 * kodene og navnene til laboratorieanalyttene stoffet er koblet til, er bare
 * andre veier til den samme stoffsiden (`#/stoff/<slug>`).
 *
 * Navnene på sidene er ekte virkestoff fordi FEST-utdraget og stoffregisteret
 * er ekte, men tekstene og tallene på sidene er syntetiske. Ingen kliniske
 * verdier inngår.
 */
import type { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { manglertekst, visTreff } from '../components/sok/treffvisning'
import type { Cypinfoutvalg } from '../cypinfo/lesing'
import type { Labsokedata } from '../farmakologiportalen/lesing'
import { alleLabkomponenter, labsted } from '../farmakologiportalen/stoffside'
import { FORBINDELSER } from '../kjemi/forbindelser'
import { grenserFor, grensesoketekster } from '../kjoreevne/fasteGrenser'
import { KJOREEVNEPANEL } from '../faginnhold/paneler'
import { konsentrasjonstekst } from '../faginnhold/riktekst'
import { STOFFREGISTERDATA, STOFFREGISTER, byggStoffregister, stoffbeskrivelse, stoffslug, type Registerdata, type Stoffoppforing } from '../domain/stoffregister'
import { GRUNNSTRUKTUR } from './hjelp/registerstruktur'
import { LAGERFORMER } from './data/lagerformer'
import { byggSidemodell, publiseringsplan } from '../faginnhold/stoffside'
import {
  indekserKunnskapsbase,
  indekserStykkevis,
  lagSideleser,
  lagVersjonsleser,
  SIDER_PER_KALL,
  lesKunnskapsbase,
  lesSokeindeks,
  HVILETID_MS,
  LAGERFORMAT,
  type Hvilende,
  type Kunnskapsindeks,
  type Sideleser,
  type Sokekilder,
} from '../faginnhold/globaltSok'
import type { Mellomlager } from '../auth/mellomlager'
import { lagFaginnholdslager } from '../faginnhold/lagring'
import { lagRegisterlager } from '../stoffregister/api'
import { lagFaginnholdsleser, type Faginnholdsleser, type Stoffsidedata } from '../faginnhold/lesing'
import type { Tilstand } from '../faginnhold/modell'
import { SITERING } from '../faginnhold/referanser'
import {
  indekserSide,
  lagSokeindeks,
  sok,
  sokeord,
  sokGlobalt,
  sokeadresse,
  stedsnokkel,
  sti,
  stoffidentitet,
  type Sokedokument,
  type Sokefelt,
  type Sokeindeks,
} from '../faginnhold/sok'
import { byggInteraksjoner } from '../legemiddeldata/interaksjoner'
import {
  lagLegemiddelleser,
  lagLegemiddelsok,
  MAKS_SOKESIDER,
  type Legemiddelleser,
  type Legemiddelsok,
} from '../legemiddeldata/lesing'
import { byggPreparatvisning } from '../legemiddeldata/preparatmodell'
import {
  interaksjonstekster,
  koblede,
  preparatformer,
  preparatkort,
  preparattekster,
} from '../legemiddeldata/stoffside'
import { AMITRIPTYLIN, KODEIN, synkroniserUtdrag } from './hjelp/fest'
import { faginnholdskall, nyDatabase, opprettBruker, type Faginnholdskall } from './hjelp/testdatabase'

function dokument(...innhold: unknown[]) {
  return { type: 'doc', content: [{ type: 'paragraph', content: innhold }] }
}

const tekst = (text: string) => ({ type: 'text', text })

let db: PGlite
let kall: Faginnholdskall
let admin: string
let bruker: string
let brukerklient: SupabaseClient
let sideleser: Sideleser
let faginnhold: Faginnholdsleser
let legemidler: Legemiddelleser
let legemiddelsok: Legemiddelsok
const ider = { kilde: '', metabolisme: '', fjernet: '' }

/** Oppretter en stoffside med innholdet, og publiserer alt. Nøkkelen er den navnet gir. */
async function publisertSide(
  navn: string,
  elementer: { panel: string; elementtype: string; data: Record<string, unknown>; referanser?: string[] }[],
): Promise<Record<string, string>> {
  const lager = lagFaginnholdslager(kall.klientFor(admin))
  const side = (await lager.opprettUtkast('infoside', { navn })).id
  const laget: Record<string, string> = {}
  for (const [posisjon, e] of elementer.entries()) {
    laget[`${e.panel}:${posisjon}`] = (
      await lager.opprettUtkast('innholdselement', { infoside: side, posisjon, ...e })
    ).id
  }
  const leser = lagFaginnholdsleser(kall.klientFor(admin))
  for (const steg of publiseringsplan(await leser.lesStoffside(stoffslug(navn), 'utkast'))) {
    await lager.publiserUtkast(steg.id, steg.revisjon)
  }
  return { side, ...laget }
}

beforeAll(async () => {
  db = await nyDatabase()
  await synkroniserUtdrag(db)
  admin = await opprettBruker(db, { brukernavn: 'redaktor', fornavn: 'Rita', etternavn: 'Redaktør', rolle: 'admin', systemarkitekt: true })
  bruker = await opprettBruker(db, { brukernavn: 'leser', fornavn: 'Lars', etternavn: 'Leser', rolle: 'user' })
  kall = faginnholdskall(db, admin)
  const lager = lagFaginnholdslager(kall.klientFor(admin))

  ider.kilde = (await lager.opprettUtkast('referanse', { tittel: 'Syntetisk lærebok', forfattere: 'Nordmann O', aar: '2020', lenke: '' })).id

  await publisertSide('Nortriptylin', [
    {
      panel: 'farmakodynamikk',
      elementtype: 'riktekst',
      data: { dokument: dokument(tekst('Syntetisk: hemmer reopptaket av noradrenalin.'), { type: SITERING, attrs: { referanser: [ider.kilde] } }) },
    },
  ])
  const amitriptylin = await publisertSide('Amitriptylin', [
    { panel: 'preparater', elementtype: 'legemiddelkobling', data: { virkestoff: [{ fest_id: AMITRIPTYLIN, navn: 'Amitriptylin' }] } },
    {
      panel: 'farmakokinetikk',
      elementtype: 'kinetikkort',
      data: { tittel: 'Metabolisme', dokument: dokument(tekst('Syntetisk: omdannes i leveren.')) },
      referanser: [ider.kilde],
    },
    { panel: 'dosering', elementtype: 'riktekst', data: { dokument: dokument(tekst('Syntetisk doseringstekst.')) } },
    { panel: 'fjernet', elementtype: 'riktekst', data: { dokument: dokument(tekst('Fjernettekst som ikke skal finnes.')) } },
  ])
  ider.metabolisme = amitriptylin['farmakokinetikk:1']!
  await publisertSide('Kodein', [
    { panel: 'preparater', elementtype: 'legemiddelkobling', data: { virkestoff: [{ fest_id: KODEIN, navn: 'Kodein' }] } },
  ])
  // En gammel komponentside for en metabolitt: nøkkelen er et alias for Bupropion i registeret.
  await publisertSide('Hydroksybupropion', [
    { panel: 'dosering', elementtype: 'riktekst', data: { dokument: dokument(tekst('Gammel komponenttekst.')) } },
  ])
  // En side som bare finnes som utkast.
  await lager.opprettUtkast('infoside', { navn: 'Upublisertmiddel' })

  brukerklient = kall.klientFor(bruker)
  sideleser = lagSideleser(brukerklient)
  faginnhold = lagFaginnholdsleser(brukerklient)
  legemidler = lagLegemiddelleser(brukerklient)
  legemiddelsok = lagLegemiddelsok(brukerklient)
}, 120_000)

/** Et mellomlager i minnet, som i nettleseren. */
function minnelager(): Mellomlager & { innhold: Map<string, unknown> } {
  const innhold = new Map<string, unknown>()
  return {
    innhold,
    les: async (nokkel) => structuredClone(innhold.get(nokkel)),
    skriv: async (nokkel, verdi) => void innhold.set(nokkel, structuredClone(verdi)),
  }
}

/** En klient som noterer hvilke funksjoner som kalles, og kan få noen av dem til å feile. */
function tellendeKlient(feiler: (funksjon: string) => boolean = () => false) {
  const kalt: string[] = []
  const klient = {
    rpc: async (funksjon: string, argumenter?: Record<string, unknown>) => {
      kalt.push(funksjon)
      if (feiler(funksjon)) return { data: null, error: { message: `${funksjon} svarer ikke` } }
      return brukerklient.rpc(funksjon, argumenter)
    },
  } as unknown as SupabaseClient
  return { kalt, klient }
}

/** Alle stoffsidene i én tilstand, lest som søket leser dem: bolk for bolk. */
async function lesAlleStoffsider(leser: Sideleser, tilstand: Tilstand): Promise<Stoffsidedata[]> {
  const base = await lesKunnskapsbase({ sider: leser, ventetider: [] }, tilstand)
  expect(base.mangler).toBeUndefined()
  return base.sider
}

/** En sideleser over sidene `alle` gir, med revisjonen av siden som versjon. */
function sideleserAv(alle: (tilstand: Tilstand) => Promise<Stoffsidedata[]>): Sideleser {
  return {
    lesVersjoner: async (tilstand) => (await alle(tilstand)).map((s) => ({ id: s.stoff!.id, versjon: String(s.infoside!.revisjon) })),
    lesSider: async (tilstand, ider) => (await alle(tilstand)).filter((s) => ider.includes(s.stoff!.id)),
  }
}

/**
 * Fører feltene i `verdi` og typene de har, inn i `felt`, etter stien til
 * dem. Lister er `[]`, og et dokument (rik tekst) er ett felt: innholdet i
 * det er ikke en del av formen.
 */
function formen(verdi: unknown, sti: string, felt: Map<string, Set<string>>) {
  const noter = (type: string) => void felt.set(sti, (felt.get(sti) ?? new Set()).add(type))
  if (Array.isArray(verdi)) {
    noter('liste')
    for (const v of verdi) formen(v, `${sti}[]`, felt)
  } else if (verdi instanceof Map) {
    noter('Map')
    for (const v of verdi.values()) formen(v, `${sti}{}`, felt)
  } else if (verdi === null || typeof verdi !== 'object') {
    noter(verdi === null ? 'null' : typeof verdi)
  } else if ((verdi as { type?: unknown }).type === 'doc') {
    noter('dokument')
  } else {
    noter('objekt')
    for (const [nokkel, v] of Object.entries(verdi)) formen(v, `${sti}.${nokkel}`, felt)
  }
}

/** Kildene appen leser fra, mot klienten. */
function kilderFor(klient: SupabaseClient, ekstra: Partial<Sokekilder> = {}): Sokekilder {
  return { sider: lagSideleser(klient), legemidler: lagLegemiddelsok(klient), versjoner: lagVersjonsleser(klient), ventetider: [], ...ekstra }
}

describe('lesingen av alle fagsidene', () => {
  it('gir hver stoffside på samme form som les_stoff', async () => {
    const sider = await lesAlleStoffsider(sideleser, 'publisert')
    expect(sider.map((s) => s.stoff?.slug)).toEqual(['amitriptylin', 'hydroksybupropion', 'kodein', 'nortriptylin'])
    for (const side of sider) {
      expect(side.stoff).toMatchObject({ id: side.infoside!.id, navn: side.infoside!.innhold.navn })
      expect(side).toEqual(await faginnhold.lesStoffside(side.stoff!.slug, 'publisert'))
    }
  })

  it('gir en vanlig bruker bare det publiserte, og ingenting uten innlogging', async () => {
    expect(await lesAlleStoffsider(sideleser, 'utkast')).toEqual([])
    const utkast = await lesAlleStoffsider(lagSideleser(kall.klientFor(admin)), 'utkast')
    expect(utkast.map((s) => s.stoff?.slug)).toContain('upublisertmiddel')
    await expect(kall.rpc(null, 'les_stoffer_utvalg', { sidetilstand: 'publisert', sider: [] })).rejects.toThrow(/permission denied/)
  })
})

describe('lesingen av kunnskapsbasen', () => {
  it('leser sidene i bolker etter versjonene, og FEST i ett kall per kilde', async () => {
    const { kalt, klient } = tellendeKlient()
    const base = await lesKunnskapsbase(kilderFor(klient))
    // Sidene leses etter stoffet, aldri gjennom en analyttkode, og FEST bare med navnene søket trenger.
    expect(kalt).toEqual(['sokedata_versjoner', 'les_stoffsideversjoner', 'les_stoffer_utvalg', 'les_preparatsok', 'les_interaksjonssok'])
    expect(base.sider).toHaveLength(4)
    expect(base.mangler).toBeUndefined()
  })

  it('finner stoffene i registeret også når databasen ikke har noen sider', async () => {
    const tom = sideleserAv(async () => [])
    const base = await lesKunnskapsbase({ sider: tom })
    expect(base.sider).toEqual([])
    const [treff] = sokGlobalt(lagSokeindeks(indekserKunnskapsbase(base)), 'kvetiapin')
    expect(treff!.dokument).toMatchObject({ felt: 'navn', sted: { side: { stoff: 'kvetiapin', navn: 'Kvetiapin' } } })
    expect(sokeadresse(treff!.dokument.sted)).toBe('#/stoff/kvetiapin')
  })

  it('bygger den samme indeksen i strekk som i ett, også når hvert stoff er et eget strekk', async () => {
    const base = await lesKunnskapsbase({ sider: sideleser, legemidler: legemiddelsok })
    const iEtt = lagSokeindeks(indekserKunnskapsbase(base))
    const vent = vi.spyOn(globalThis, 'setTimeout')
    const iStrekk = await indekserStykkevis(base, {}, 0)
    // Nettleseren slapp til mellom stoffene.
    expect(vent.mock.calls.length).toBeGreaterThan(10)
    vent.mockRestore()
    expect(iStrekk.dokumenter).toEqual(iEtt.dokumenter)
    expect(iStrekk.foldet).toEqual(iEtt.foldet)
    expect(iStrekk.nokler).toEqual(iEtt.nokler)
    expect(iStrekk.identitet).toEqual(iEtt.identitet)
    expect(sokGlobalt(iStrekk, 'sarotex')).toEqual(sokGlobalt(iEtt, 'sarotex'))
  })

  it('venter på at nettleseren blir ledig mellom strekkene, men ikke når noen venter på indeksen', async () => {
    const base = await lesKunnskapsbase({ sider: sideleser, legemidler: legemiddelsok })
    const iEtt = lagSokeindeks(indekserKunnskapsbase(base))
    const ledig = vi.fn((ferdig: () => void) => (setTimeout(ferdig, 0), 0))
    vi.stubGlobal('requestIdleCallback', ledig)
    try {
      await indekserStykkevis(base, {}, 0)
      const pauser = ledig.mock.calls.length
      expect(pauser).toBeGreaterThan(10)
      // Noen venter: ingen av pausene venter på ledig tid, men nettleseren slipper fortsatt til.
      const vent = vi.spyOn(globalThis, 'setTimeout')
      expect((await indekserStykkevis(base, { haster: () => true }, 0, 0)).dokumenter).toEqual(iEtt.dokumenter)
      expect(vent.mock.calls.length).toBeGreaterThan(10)
      vent.mockRestore()
      expect(ledig).toHaveBeenCalledTimes(pauser)
      // Strekkene er lengre når noen venter: den lille indeksen her blir ferdig i ett.
      const utenPause = vi.spyOn(globalThis, 'setTimeout')
      await indekserStykkevis(base, { haster: () => true }, 0, 60_000)
      expect(utenPause).not.toHaveBeenCalled()
      utenPause.mockRestore()
      // Det spørres før hvert strekk: den som begynner å søke underveis, slipper å vente på resten.
      let strekk = 0
      await indekserStykkevis(base, { haster: () => (strekk += 1) > 3 }, 0, 0)
      expect(ledig).toHaveBeenCalledTimes(pauser + 3)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('gir hver side de samme søkedokumentene som søket på siden selv', async () => {
    const base = await lesKunnskapsbase({ sider: sideleser, legemidler: legemiddelsok })
    const globale = indekserKunnskapsbase(base)

    for (const slug of ['amitriptylin', 'kodein', 'nortriptylin']) {
      // Slik siden selv gjør det (Stoffside.tsx): én side og legemidlene for koblingen den har.
      const data = await faginnhold.lesStoffside(slug, 'publisert')
      const modell = byggSidemodell(data)
      const koblet = koblede(modell)
      const tillegg = []
      if (koblet.length > 0) {
        const [utvalg, interaksjoner] = await Promise.all([legemidler.les(koblet), legemidler.interaksjoner(koblet)])
        tillegg.push(
          ...preparattekster(preparatformer(byggPreparatvisning(utvalg, koblet))),
          ...interaksjonstekster(byggInteraksjoner(interaksjoner, interaksjoner.nokler).interaksjoner),
        )
      }
      tillegg.push(...grensesoketekster(grenserFor(slug), null, konsentrasjonstekst))
      const paSiden = indekserSide(stoffidentitet(STOFFREGISTER.finn(slug)!), modell, tillegg)
      expect(globale.filter((d) => d.sted.side.stoff === slug), slug).toEqual(paSiden)
    }
    // Kodeinsiden fikk ikke amitriptylinpreparatene, selv om alt ble lest sammen.
    expect(globale.filter((d) => d.sted.side.stoff === 'kodein' && d.felt === 'preparat').map((d) => d.tekst)).toEqual([
      'Kodimagnyl Ikke-stoppende dak',
    ])
  })

  it('indekserer alt det andre når en kilde ikke kan leses, og sier hvilken', async () => {
    const nede: Legemiddelsok = {
      preparater: async () => {
        throw new Error('Preparatene svarer ikke')
      },
      interaksjoner: legemiddelsok.interaksjoner,
    }
    const indeks = await lesSokeindeks({ sider: sideleser, legemidler: nede, ventetider: [] })
    expect(indeks.mangler).toEqual({ preparater: 'Preparatene svarer ikke' })
    expect(sokGlobalt(indeks, 'sarotex')).toEqual([])
    expect(sokGlobalt(indeks, 'terbinafin')).not.toEqual([])
    expect(sokGlobalt(indeks, 'doseringstekst')).toHaveLength(1)
  })

  it('finner registeret når sidene ikke kan leses, og sier fra', async () => {
    const nede = sideleserAv(async () => {
      throw new Error('Sidene svarer ikke')
    })
    const indeks = await lesSokeindeks({ sider: nede, legemidler: legemiddelsok, ventetider: [] })
    expect(indeks.mangler).toEqual({ sider: 'Sidene svarer ikke' })
    expect(sokGlobalt(indeks, 'kvetiapin').map((t) => t.dokument.sted.side.stoff)).toEqual(['kvetiapin'])
  })

  it('leser de andre kildene én om gangen, og venter høyst fristen på en som ikke svarer', async () => {
    const logg: string[] = []
    const kl = new Map<string, number>()
    const merk = (hva: string) => (logg.push(hva), kl.set(hva, performance.now()))
    let slipp: () => void = () => {}
    const henger = new Promise<void>((ok) => (slipp = ok))
    const sakte: Legemiddelsok = {
      preparater: async (sider) => {
        merk('preparater start')
        await henger
        logg.push('preparater ferdig')
        return legemiddelsok.preparater(sider)
      },
      interaksjoner: async (sider) => {
        merk('interaksjoner start')
        const svar = await legemiddelsok.interaksjoner(sider)
        logg.push('interaksjoner ferdig')
        return svar
      },
    }
    const lesing = lesSokeindeks({ sider: sideleser, legemidler: sakte, ventetider: [], kildefrist: 20 })
    // Preparatene svarer ikke: interaksjonene starter når fristen er ute, ikke samtidig.
    await vi.waitFor(() => expect(logg).toContain('interaksjoner ferdig'))
    expect(logg).toEqual(['preparater start', 'interaksjoner start', 'interaksjoner ferdig'])
    expect(kl.get('interaksjoner start')! - kl.get('preparater start')!).toBeGreaterThanOrEqual(15)
    // Svaret fra preparatene tas med når det kommer.
    slipp()
    const indeks = await lesing
    expect(logg.at(-1)).toBe('preparater ferdig')
    expect(indeks.mangler).toBeUndefined()
    expect(sokGlobalt(indeks, 'sarotex')).not.toEqual([])
    expect(sokGlobalt(indeks, 'terbinafin')).not.toEqual([])

    // Svarer kildene, venter hver på den forrige.
    logg.length = 0
    await lesSokeindeks({
      sider: sideleser,
      legemidler: {
        ...sakte,
        preparater: async (s) => {
          logg.push('preparater start')
          const svar = await legemiddelsok.preparater(s)
          logg.push('preparater ferdig')
          return svar
        },
      },
      ventetider: [],
    })
    expect(logg).toEqual(['preparater start', 'preparater ferdig', 'interaksjoner start', 'interaksjoner ferdig'])
  })

  it('prøver en kilde igjen før den gir opp', async () => {
    let forsok = 0
    const ustabil: Legemiddelsok = {
      ...legemiddelsok,
      preparater: async (sider) => {
        forsok += 1
        if (forsok < 3) throw new Error('Tidsavbrudd')
        return legemiddelsok.preparater(sider)
      },
    }
    const indeks = await lesSokeindeks({ sider: sideleser, legemidler: ustabil, ventetider: [0, 0] })
    expect(forsok).toBe(3)
    expect(indeks.mangler).toBeUndefined()
    expect(sokGlobalt(indeks, 'sarotex')).not.toEqual([])
  })

  it.each(['les_stoffsideversjoner', 'les_stoffer_utvalg'])(
    'prøver ikke igjen når databasen ikke rakk å svare, og lar kilden hvile (%s)',
    async (tung) => {
      // Tidsavbrudd (57014) og 5xx: en database som ikke rekker å svare, hjelpes ikke av flere spørsmål (#696).
      for (const svar of [
        { error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 },
        { error: { message: 'upstream request timeout' }, status: 504 },
      ]) {
        const kalt: string[] = []
        let nede = true
        const klient = {
          rpc: async (funksjon: string, argumenter?: Record<string, unknown>) => {
            kalt.push(funksjon)
            return funksjon === tung && nede ? { data: null, ...svar } : brukerklient.rpc(funksjon, argumenter)
          },
        } as unknown as SupabaseClient
        const hviler: Hvilende = new Map()
        const kilder = { ...kilderFor(klient), ventetider: [0, 0], hviler }
        const antall = () => kalt.filter((f) => f === tung).length

        const start = Date.now()
        const forste = await lesSokeindeks(kilder)
        expect(antall()).toBe(1)
        expect(forste.mangler?.sider).toContain(svar.error.message)
        expect([...hviler.keys()]).toEqual(['sider'])
        expect(hviler.get('sider')!.til).toBeGreaterThanOrEqual(start + HVILETID_MS)

        // Senere lesinger spør ikke databasen om sidene mens kilden hviler, heller ikke når den svarer igjen.
        nede = false
        const andre = await lesSokeindeks(kilder)
        expect(antall()).toBe(1)
        expect(andre.mangler).toEqual(forste.mangler)

        // Når hviletiden er ute, leses sidene igjen. «Prøv igjen» tømmer listen og gjør det samme med én gang.
        hviler.get('sider')!.til = Date.now()
        const tredje = await lesSokeindeks(kilder)
        expect(antall()).toBe(2)
        expect(tredje.mangler).toBeUndefined()
        expect(sokGlobalt(tredje, 'doseringstekst')).toHaveLength(1)
      }
    },
  )

  it('prøver igjen etter en feil som ikke skyldes at databasen ikke rakk å svare', async () => {
    const kalt: string[] = []
    const klient = {
      rpc: async (funksjon: string, argumenter?: Record<string, unknown>) => {
        kalt.push(funksjon)
        // Nettet falt ut: klienten gir status 0 og ingen kode.
        if (funksjon === 'les_stoffer_utvalg' && kalt.filter((f) => f === funksjon).length < 3)
          return { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }
        return brukerklient.rpc(funksjon, argumenter)
      },
    } as unknown as SupabaseClient
    const hviler: Hvilende = new Map()
    const indeks = await lesSokeindeks({ ...kilderFor(klient), ventetider: [0, 0], hviler })
    expect(kalt.filter((f) => f === 'les_stoffer_utvalg')).toHaveLength(3)
    expect(indeks.mangler).toBeUndefined()
    expect(hviler.size).toBe(0)
  })

  it('bruker det som er lagret, mens kilden hviler, og ser etter endringer igjen når hviletiden er ute', async () => {
    const lager = minnelager()
    await lesSokeindeks(kilderFor(brukerklient, { mellomlager: lager }))
    // Versjonen er endret siden sist, og databasen rekker ikke å svare.
    const lagret = lager.innhold.get('sok:sider') as { versjon: string }
    lager.innhold.set('sok:sider', { ...lagret, versjon: 'eldre' })
    const kalt: string[] = []
    let nede = true
    const klient = {
      rpc: async (funksjon: string, argumenter?: Record<string, unknown>) => {
        kalt.push(funksjon)
        return funksjon === 'les_stoffsideversjoner' && nede
          ? { data: null, error: { code: '57014', message: 'tidsavbrudd' }, status: 500 }
          : brukerklient.rpc(funksjon, argumenter)
      },
    } as unknown as SupabaseClient
    const hviler: Hvilende = new Map()
    const antall = () => kalt.filter((f) => f === 'les_stoffsideversjoner').length
    for (let gang = 0; gang < 2; gang += 1) {
      const indeks = await lesSokeindeks(kilderFor(klient, { mellomlager: lager, hviler }))
      // Alle sidene finnes fra før, så søket mangler ingenting.
      expect(indeks.mangler).toBeUndefined()
      expect(sokGlobalt(indeks, 'doseringstekst')).toHaveLength(1)
    }
    expect(antall()).toBe(1)
    // Hvilen er tidsbegrenset: det lagrede blir ikke stående lenger enn til neste gang søket ellers ser etter endringer.
    nede = false
    hviler.get('sider')!.til = Date.now()
    await lesSokeindeks(kilderFor(klient, { mellomlager: lager, hviler }))
    expect(antall()).toBe(2)
    expect((lager.innhold.get('sok:sider') as { versjon: string }).versjon).toBe(lagret.versjon)
  })

  it('gir indekser over det som er lest, før de andre kildene er der', async () => {
    const delvise: Kunnskapsindeks[] = []
    const indeks = await lesSokeindeks({ sider: sideleser, legemidler: legemiddelsok }, {}, (d) =>
      delvise.push(d),
    )
    // Registeret, sidene, og så preparatene og interaksjonene hver for seg.
    expect(delvise).toHaveLength(4)
    const [forst, sa] = delvise as [Kunnskapsindeks, Kunnskapsindeks]
    // Først bare stoffene i registeret, uten å vente på noe.
    expect(sokGlobalt(forst, 'kvetiapin').map((t) => t.dokument.sted.side.stoff)).toEqual(['kvetiapin'])
    expect(sokGlobalt(forst, 'doseringstekst')).toEqual([])
    // Så faginnholdet på sidene, men ikke preparatene.
    expect(sokGlobalt(sa, 'doseringstekst')).toHaveLength(1)
    expect(sokGlobalt(sa, 'sarotex')).toEqual([])
    // Til sist alt, med de samme treffene på sidene som før.
    expect(sokGlobalt(indeks, 'sarotex')).not.toEqual([])
    expect(sokGlobalt(indeks, 'doseringstekst')).toEqual(sokGlobalt(sa, 'doseringstekst'))
    expect(sokGlobalt(indeks, 'kvetiapin')).toEqual(sokGlobalt(forst, 'kvetiapin'))
  })

  it('bygger ikke indeksen én gang per kilde når kildene kommer tett', async () => {
    // Indekseringen slipper nettleseren til mellom hvert stoff, og kildene svarer imens.
    let klokke = 0
    const tid = vi.spyOn(performance, 'now').mockImplementation(() => (klokke += 100))
    try {
      const tett: Sokekilder = {
        sider: sideleser,
        legemidler: { preparater: async (sider) => sider.map(() => []), interaksjoner: async (sider) => sider.map(() => []) },
        laboratorier: { les: async () => ({ komponenter: [], analyser: [], laboratorier: [] }) },
        ventetider: [],
      }
      const delvise: Kunnskapsindeks[] = []
      const indeks = await lesSokeindeks(tett, {}, (d) => delvise.push(d))
      // Registeret, sidene, og så alt: de tre kildene som kom mens sidene ble indeksert, ga én indeks, ikke tre.
      expect(delvise).toHaveLength(3)
      expect(delvise[2]).toBe(indeks)
      expect(sokGlobalt(delvise[1]!, 'doseringstekst')).toHaveLength(1)
      tid.mockRestore()
      expect(indeks.dokumenter).toEqual((await lesSokeindeks(tett)).dokumenter)
    } finally {
      tid.mockRestore()
    }
  })

  it('finner fagsidene i databasen på navnet før sidene selv er lest, og bare de publiserte', async () => {
    const registerlager = lagRegisterlager(kall.klientFor(admin))
    // Utkastet står i registeret for en systemarkitekt, men ikke blant de publiserte.
    expect((await registerlager.les('utkast')).sider.map((s) => s.slug)).toContain('upublisertmiddel')
    let slipp = () => {}
    const sene: Sideleser = {
      lesVersjoner: async (tilstand) => {
        await new Promise<void>((ok) => (slipp = ok))
        return sideleser.lesVersjoner(tilstand)
      },
      lesSider: sideleser.lesSider,
    }
    const delvise: Kunnskapsindeks[] = []
    const ferdig = lesSokeindeks(
      { sider: sene, stoffer: async () => (await registerlager.les('publisert')).sider, ventetider: [] },
      // Uten datafilen: navnet kan bare komme fra databasen.
      { registerdata: { stoffer: [] } },
      (d) => delvise.push(d),
    )
    const stoffer = (indeks: Kunnskapsindeks | undefined, q: string) => (indeks ? sokGlobalt(indeks, q).map((t) => t.dokument.sted.side.stoff) : [])
    await vi.waitFor(() => expect(stoffer(delvise.at(-1), 'nortriptylin')).toEqual(['nortriptylin']))
    expect(stoffer(delvise.at(-1), 'upublisertmiddel')).toEqual([])
    // Innholdet kommer først med sidene.
    expect(stoffer(delvise.at(-1), 'noradrenalin')).toEqual([])
    slipp()
    const indeks = await ferdig
    expect(stoffer(indeks, 'nortriptylin')).toEqual(['nortriptylin'])
    expect(stoffer(indeks, 'noradrenalin')).toEqual(['nortriptylin'])
    expect(stoffer(indeks, 'upublisertmiddel')).toEqual([])
  })

  it('bruker sidene når de kommer før navnene, og et navn som feiler, endrer ingenting', async () => {
    const forsinket = lesSokeindeks({ sider: sideleser, stoffer: () => new Promise(() => {}), ventetider: [] })
    expect(sokGlobalt(await forsinket, 'noradrenalin')).toHaveLength(1)
    const feiler = await lesSokeindeks({ sider: sideleser, stoffer: async () => Promise.reject(new Error('nede')), ventetider: [] })
    expect(feiler.mangler).toBeUndefined()
    expect(sokGlobalt(feiler, 'noradrenalin')).toHaveLength(1)
  })

  it('venter på navnene når sidene feilet, så sidene finnes med navnet, og gir ingen delvis indeks etter den endelige', async () => {
    let gi: (stoffer: Stoffoppforing[]) => void = () => {}
    const navn = new Promise<Stoffoppforing[]>((ok) => (gi = ok))
    const nede = sideleserAv(async () => Promise.reject(new Error('nede')))
    const delvise: Kunnskapsindeks[] = []
    const lesing = lesSokeindeks({ sider: nede, stoffer: () => navn, ventetider: [] }, {}, (d) => delvise.push(d))
    // Sidene har feilet lenge før navnene kommer; en side utenfor det medfølgende registeret finnes bare med dem.
    await new Promise((ok) => setTimeout(ok, 20))
    expect(delvise.at(-1)?.mangler?.sider).toBe('nede')
    gi([{ id: 'syntetisk', slug: 'syntetiskmetabolitt', navn: 'Syntetiskmetabolitt' }])
    const indeks = await lesing
    expect(indeks.mangler?.sider).toBe('nede')
    expect(sokGlobalt(indeks, 'syntetiskmetabolitt').map((t) => t.dokument.sted.side.stoff)).toEqual(['syntetiskmetabolitt'])
    // Søket er ferdig; ingenting kommer etter den endelige indeksen.
    const forEtter = delvise.length
    await new Promise((ok) => setTimeout(ok, 20))
    expect(delvise).toHaveLength(forEtter)
    // Kan heller ikke navnene leses, er søket ferdig med feilen for sidene.
    const uten = await lesSokeindeks({ sider: nede, stoffer: () => Promise.reject(new Error('nede')), ventetider: [] })
    expect(uten.mangler).toEqual({ sider: 'nede' })
  })

  it('leser søkedataene for mange sider i deler, med ett svar per side', async () => {
    const kall: number[] = []
    const klient = {
      rpc: async (_funksjon: string, { sider }: { sider: string[][] }) => {
        kall.push(sider.length)
        return { data: sider.map((s) => [[null, null, s[0]]]), error: null }
      },
    } as unknown as SupabaseClient
    const sider = Array.from({ length: MAKS_SOKESIDER + 20 }, (_, i) => [`V${i}`])
    const svar = await lagLegemiddelsok(klient).preparater(sider)
    expect(kall).toEqual([MAKS_SOKESIDER, 20])
    expect(svar.map((s) => s[0]![2])).toEqual(sider.map((s) => s[0]))
    // Et svar som ikke har én liste per side, er en feil, ikke tomme sider.
    const feil = { rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient
    await expect(lagLegemiddelsok(feil).interaksjoner([['V1']])).rejects.toThrow(/uventet svar/)
  })
})

describe('mellomlagringen', () => {
  it('viser det lagrede med én gang, og leser bare versjonene når ingenting er endret', async () => {
    const lager = minnelager()
    const forste = tellendeKlient()
    const ny = await lesSokeindeks(kilderFor(forste.klient, { mellomlager: lager }))
    // Listen over sidene under `sok:sider`, og hver side for seg.
    const sidene = await sideleser.lesVersjoner('publisert')
    expect([...lager.innhold.keys()].sort()).toEqual(
      ['sok:interaksjoner', 'sok:preparater', 'sok:sider', ...sidene.map((v) => `sok:side:publisert:${v.id}`)].sort(),
    )
    expect(lager.innhold.get('sok:sider')).toMatchObject({ format: LAGERFORMAT, inndata: 'publisert', data: sidene })

    const andre = tellendeKlient()
    const delvise: Kunnskapsindeks[] = []
    const lagret = await lesSokeindeks(kilderFor(andre.klient, { mellomlager: lager }), {}, (d) =>
      delvise.push(d),
    )
    expect(andre.kalt).toEqual(['sokedata_versjoner'])
    // Registeret, så navnene på de lagrede sidene, og så alt fra lageret i
    // én omgang, før noe er spurt om.
    expect(delvise).toHaveLength(3)
    // Navnene finnes før innholdet er indeksert, og treffet på dem står fast.
    const navnetreff = (indeks: Kunnskapsindeks) =>
      sokGlobalt(indeks, 'amitriptylin').filter((t) => t.dokument.felt === 'navn')
    expect(navnetreff(delvise[1]!)).toHaveLength(1)
    expect(navnetreff(delvise[1]!).map((t) => t.dokument)).toEqual(navnetreff(ny).map((t) => t.dokument))
    expect(sokGlobalt(delvise[1]!, 'sarotex')).toEqual([])
    expect(sokGlobalt(delvise[2]!, 'sarotex')).toEqual(sokGlobalt(ny, 'sarotex'))
    expect(delvise[2]!.dokumenter).toEqual(ny.dokumenter)
    expect(lagret.dokumenter).toEqual(ny.dokumenter)
  })

  it('leser på nytt bare kildene som er endret', async () => {
    const lager = minnelager()
    await lesSokeindeks(kilderFor(tellendeKlient().klient, { mellomlager: lager }))
    // En ny FEST-synkronisering gir en ny versjon for preparatene og interaksjonene.
    const { kalt, klient } = tellendeKlient()
    const versjoner = lagVersjonsleser(klient)
    await lesSokeindeks(
      kilderFor(klient, { mellomlager: lager, versjoner: async () => ({ ...(await versjoner()), fest: 'ny' }) }),
      {},
    )
    expect(kalt).toEqual(['sokedata_versjoner', 'les_preparatsok', 'les_interaksjonssok'])
  })

  it('bruker det lagrede når en kilde ikke kan leses, og ser etter endrede sider når versjonene ikke kan leses', async () => {
    const lager = minnelager()
    const ny = await lesSokeindeks(kilderFor(tellendeKlient().klient, { mellomlager: lager }))
    const { kalt, klient } = tellendeKlient((f) => f !== 'les_stoffsideversjoner' && f !== 'les_stoffer_utvalg')
    const indeks = await lesSokeindeks(kilderFor(klient, { mellomlager: lager }))
    // Ingen side har fått ny versjon, så ingen av dem leses.
    expect(kalt).toEqual(['sokedata_versjoner', 'les_stoffsideversjoner', 'les_preparatsok', 'les_interaksjonssok'])
    expect(indeks.mangler).toBeUndefined()
    expect(indeks.dokumenter).toEqual(ny.dokumenter)
  })

  it('bruker ikke det som er lagret for andre koblinger', async () => {
    const lager = minnelager()
    await lesSokeindeks(kilderFor(tellendeKlient().klient, { mellomlager: lager }))
    const bareAmitriptylin = sideleserAv(async (t) => (await lesAlleStoffsider(sideleser, t)).filter((s) => s.stoff?.slug !== 'kodein'))
    const { klient } = tellendeKlient((f) => f.startsWith('les_'))
    const indeks = await lesSokeindeks({ ...kilderFor(klient, { mellomlager: lager }), sider: bareAmitriptylin, versjoner: null })
    // Preparatene som var lagret, gjaldt også Kodein, og brukes ikke.
    expect(indeks.mangler).toEqual({ preparater: 'les_preparatsok svarer ikke', interaksjoner: 'les_interaksjonssok svarer ikke' })
  })

  it('leser sidene i bolker, og gir det samme som alle sidene lest i ett', async () => {
    const alle = await faginnhold.lesStoffliste('publisert')
    const { data, error } = await brukerklient.rpc('stoffsider_som_json', { sider: alle.map((s) => s.id), sidetilstand: 'publisert' })
    expect(error).toBeNull()
    const samlet = data as { sider: { stoff: { id: string }; referanser: string[] }[]; referanser: { id: string }[] }
    const referanse = new Map(samlet.referanser.map((r) => [r.id, r]))
    const iBolker = await lesAlleStoffsider(sideleser, 'publisert')
    expect(iBolker).toEqual(samlet.sider.map((side) => ({ ...side, referanser: side.referanser.map((id) => referanse.get(id)) })))
    expect(iBolker.length).toBeGreaterThan(1)
  })

  /** `antall` sider med hver sin ID og sitt navn, laget av en publisert side, og en leser over dem som kan styres. */
  async function mangeSider(antall: number) {
    const [mal] = await lesAlleStoffsider(sideleser, 'publisert')
    const sider = Array.from({ length: antall }, (_, i): Stoffsidedata => {
      const nr = String(i).padStart(2, '0')
      const id = `00000000-0000-4000-8000-0000000000${nr}`
      const navn = `Syntetisk${nr}`
      return {
        ...structuredClone(mal!),
        stoff: { id, slug: `syntetisk${nr}`, navn },
        infoside: { ...mal!.infoside!, id, innhold: { ...mal!.infoside!.innhold, navn } },
      }
    })
    const versjon = new Map(sider.map((s) => [s.stoff!.id, 'v1']))
    const lest: string[][] = []
    let feilerFra = Infinity
    const leser: Sideleser = {
      lesVersjoner: async () => sider.map((s) => ({ id: s.stoff!.id, versjon: versjon.get(s.stoff!.id)! })),
      lesSider: async (_tilstand, ider) => {
        if (lest.length >= feilerFra) throw new Error('Sidene svarer ikke')
        lest.push([...ider])
        return sider.filter((s) => ider.includes(s.stoff!.id))
      },
    }
    return {
      sider,
      leser,
      lest,
      nyVersjon: (side: Stoffsidedata) => versjon.set(side.stoff!.id, `v${Math.random()}`),
      /** Lesingen feiler etter så mange bolker til. */
      feilEtter: (bolker: number) => (feilerFra = lest.length + bolker),
    }
  }

  it('leser bare sidene som har fått ny versjon, og aldri flere enn noen få om gangen', async () => {
    const { sider, leser, lest, nyVersjon } = await mangeSider(2 * SIDER_PER_KALL + 3)
    const lager = minnelager()
    let globalt = 'a'
    const kilder = (): Sokekilder => ({ sider: leser, mellomlager: lager, versjoner: async () => ({ sider: globalt }), ventetider: [] })
    const forste = await lesSokeindeks(kilder())
    expect(lest.map((b) => b.length)).toEqual([SIDER_PER_KALL, SIDER_PER_KALL, 3])
    expect(lest.flat()).toEqual(sider.map((s) => s.stoff!.id))

    // Ingenting er endret: ingen side leses.
    lest.length = 0
    await lesSokeindeks(kilder())
    expect(lest).toEqual([])

    // Én publisering: akkurat den siden leses, og resten er det lagrede.
    nyVersjon(sider[11]!)
    globalt = 'b'
    const etter = await lesSokeindeks(kilder())
    expect(lest).toEqual([[sider[11]!.stoff!.id]])
    expect(etter.dokumenter).toEqual(forste.dokumenter)
    expect(lager.innhold.get('sok:sider')).toMatchObject({ versjon: 'b' })

    // En side som er borte, tas ut av søket og av lageret.
    const borte = sider.pop()!
    globalt = 'c'
    lest.length = 0
    const uten = await lesSokeindeks(kilder())
    expect(lest).toEqual([])
    expect(sokGlobalt(uten, borte.stoff!.navn)).toEqual([])
    expect(sokGlobalt(uten, sider[0]!.stoff!.navn)).not.toEqual([])
    expect(lager.innhold.get(`sok:side:publisert:${borte.stoff!.id}`)).toBeNull()
  })

  it('beholder det som er lest når resten feiler, og fortsetter der neste gang', async () => {
    const { sider, leser, lest, feilEtter } = await mangeSider(2 * SIDER_PER_KALL + 3)
    const lager = minnelager()
    const kilder = (): Sokekilder => ({
      sider: leser,
      stoffer: async () => sider.map((s) => s.stoff!),
      mellomlager: lager,
      versjoner: async () => ({ sider: 'a' }),
      ventetider: [],
    })
    feilEtter(1)
    const delvis = await lesSokeindeks(kilder())
    expect(delvis.mangler).toEqual({ sider: 'Sidene svarer ikke' })
    // Innholdet på sidene som ble lest, er søkbart; de andre finnes med navnet.
    const innhold = (indeks: Kunnskapsindeks) => new Set(sokGlobalt(indeks, 'doseringstekst').map((t) => t.dokument.sted.side.stoff))
    expect(innhold(delvis).size).toBe(SIDER_PER_KALL)
    expect(sokGlobalt(delvis, sider.at(-1)!.stoff!.navn).map((t) => t.dokument.sted.side.stoff)).toEqual([sider.at(-1)!.stoff!.slug])
    // Listen gjelder ikke for versjonen før alle sidene er lest.
    expect(lager.innhold.get('sok:sider')).toMatchObject({ versjon: null })

    // Feiler resten også neste gang, finnes de manglende sidene fortsatt med navnet, selv om noen sider nå er lagret.
    feilEtter(0)
    const igjen = await lesSokeindeks(kilder())
    expect(igjen.mangler).toEqual({ sider: 'Sidene svarer ikke' })
    expect(innhold(igjen).size).toBe(SIDER_PER_KALL)
    expect(sokGlobalt(igjen, sider.at(-1)!.stoff!.navn).map((t) => t.dokument.sted.side.stoff)).toEqual([sider.at(-1)!.stoff!.slug])
    // Det samme mens kilden hviler.
    const hviler: Hvilende = new Map([['sider', { feil: 'Databasen rakk ikke å svare', til: Date.now() + HVILETID_MS }]])
    const hvilende = await lesSokeindeks({ ...kilder(), hviler })
    expect(hvilende.mangler).toEqual({ sider: 'Databasen rakk ikke å svare' })
    expect(sokGlobalt(hvilende, sider.at(-1)!.stoff!.navn)).toHaveLength(1)

    // Neste forsøk leser bare det som mangler.
    feilEtter(Infinity)
    lest.length = 0
    const hel = await lesSokeindeks(kilder())
    expect(lest.flat()).toEqual(sider.slice(SIDER_PER_KALL).map((s) => s.stoff!.id))
    expect(hel.mangler).toBeUndefined()
    expect(innhold(hel).size).toBe(sider.length)
    expect(lager.innhold.get('sok:sider')).toMatchObject({ versjon: 'a' })
    expect(hel.dokumenter).toEqual((await lesSokeindeks({ sider: leser, ventetider: [] })).dokumenter)
  })

  it('leser alt på nytt når det lagrede ikke lar seg bruke, og når formen er en annen', async () => {
    const lager = minnelager()
    const ny = await lesSokeindeks(kilderFor(brukerklient, { mellomlager: lager }))
    const [forste] = await sideleser.lesVersjoner('publisert')
    const nokkel = `sok:side:publisert:${forste!.id}`
    const riktig = lager.innhold.get(nokkel) as { data: Stoffsidedata }

    // En side lagret i en form indekseringen ikke kan lese.
    lager.innhold.set(nokkel, { ...riktig, data: { ...riktig.data, elementer: 'ikke en liste' } })
    const { kalt, klient } = tellendeKlient()
    const indeks = await lesSokeindeks(kilderFor(klient, { mellomlager: lager }))
    expect(kalt).toContain('les_stoffer_utvalg')
    expect(indeks.dokumenter).toEqual(ny.dokumenter)
    expect(lager.innhold.get(nokkel)).toEqual(riktig)

    // En feil som består, skyldes ikke det lagrede: alt leses ikke fra databasen én gang til.
    const lagret = lager.innhold.get(nokkel)
    const odelagt: Sideleser = {
      lesVersjoner: sideleser.lesVersjoner,
      lesSider: async (t, ider) => (await sideleser.lesSider(t, ider)).map((s) => ({ ...s, elementer: 'ikke en liste' as never })),
    }
    const lest: string[] = []
    const tellende: Sideleser = {
      lesVersjoner: (t) => (lest.push('versjoner'), odelagt.lesVersjoner(t)),
      lesSider: (t, ider) => (lest.push('sider'), odelagt.lesSider(t, ider)),
    }
    const bestar = (l: Mellomlager) => lesSokeindeks({ sider: tellende, mellomlager: l, versjoner: lagVersjonsleser(brukerklient), ventetider: [] })
    // Dette lageret har alt lest utenom én gang: feilen kastes, og ingenting leses på nytt.
    lager.innhold.set(nokkel, { ...riktig, data: { ...riktig.data, elementer: 'ikke en liste' } })
    await expect(bestar(lager)).rejects.toThrow()
    expect(lest).toEqual([])
    lager.innhold.set(nokkel, lagret)
    // Et nytt lager uten noe lagret: feilen kommer fra databasen, og gir ingen ny lesing.
    const tomt = minnelager()
    await expect(bestar(tomt)).rejects.toThrow()
    expect(lest).toEqual(['versjoner', 'sider'])
    // Nå er det ødelagte lagret. Én lesing utenom lageret, og så ingen flere.
    lest.length = 0
    await expect(bestar(tomt)).rejects.toThrow()
    expect(lest).toEqual(['versjoner', 'sider'])
    lest.length = 0
    await expect(bestar(tomt)).rejects.toThrow()
    expect(lest).toEqual([])

    // Et annet format: ingenting av det lagrede brukes.
    for (const [n, verdi] of lager.innhold) lager.innhold.set(n, { ...(verdi as object), format: LAGERFORMAT + 1 })
    const annet = tellendeKlient()
    await lesSokeindeks(kilderFor(annet.klient, { mellomlager: lager }))
    expect(annet.kalt).toEqual(['sokedata_versjoner', 'les_stoffsideversjoner', 'les_stoffer_utvalg', 'les_preparatsok', 'les_interaksjonssok'])
    expect(lager.innhold.get(nokkel)).toEqual(riktig)
  })

  it('prøver utenom lageret igjen når databasen ikke svarte den første gangen', async () => {
    const lager = minnelager()
    const ny = await lesSokeindeks(kilderFor(brukerklient, { mellomlager: lager }))
    const [forste] = await sideleser.lesVersjoner('publisert')
    const nokkel = `sok:side:publisert:${forste!.id}`
    const riktig = lager.innhold.get(nokkel) as { data: Stoffsidedata }
    const ubrukelig = { ...riktig, data: { ...riktig.data, elementer: 'ikke en liste' } }
    lager.innhold.set(nokkel, ubrukelig)

    // Det lagrede lar seg ikke bruke, og sidene kan ikke leses: ingenting kan skrives over nå.
    const nede = async (): Promise<never> => {
      throw new Error('Databasen svarer ikke.')
    }
    const uten = await lesSokeindeks({ sider: { lesVersjoner: nede, lesSider: nede }, mellomlager: lager, ventetider: [] })
    expect(uten.mangler?.sider).toBeDefined()
    expect(lager.innhold.get(nokkel)).toEqual(ubrukelig)

    // Forsøket er ikke brukt opp: neste gang skrives det ubrukelige over, og søket er helt igjen.
    const indeks = await lesSokeindeks(kilderFor(brukerklient, { mellomlager: lager }))
    expect(indeks.mangler).toBeUndefined()
    expect(indeks.dokumenter).toEqual(ny.dokumenter)
    expect(lager.innhold.get(nokkel)).toEqual(riktig)
  })

  it('lagrer i formen LAGERFORMAT står for', async () => {
    const lager = minnelager()
    await lesSokeindeks(kilderFor(brukerklient, { mellomlager: lager }))
    const felt = new Map<string, Set<string>>()
    for (const [nokkel, verdi] of lager.innhold) {
      formen(verdi, nokkel.startsWith('sok:side:') ? 'sok:side' : nokkel, felt)
    }
    const form = [...felt].map(([sti, typer]) => `${sti}: ${[...typer].sort().join(' | ')}`).sort()
    // Endres dette, er formen på det som ligger lagret i nettleserne, en annen
    // enn koden venter: øk LAGERFORMAT i globaltSok.ts og før den nye formen
    // inn under det nye tallet i data/lagerformer.ts.
    expect({ [LAGERFORMAT]: form }).toEqual({ [LAGERFORMAT]: LAGERFORMER[LAGERFORMAT] })
    expect(new Set(Object.values(LAGERFORMER).map((f) => f.join())).size).toBe(Object.keys(LAGERFORMER).length)
  })
})

describe('laboratorieanalysene fra Farmakologiportalen', () => {
  const amitriptylin = FORBINDELSER.fpId(FORBINDELSER.forStoff('amitriptylin')[0]!)!
  // Syntetiske navn; bare formen er som i `les_laboratoriesok`.
  const sokedata: Labsokedata = {
    komponenter: [{ id: amitriptylin, data: { navn: 'Amitriptylin', gruppe: [] } }],
    analyser: [
      { id: 'syn1', data: { komponent_id: amitriptylin, laboratorium_id: 'l1', metode: 'Syntetisk kromatografi', status: 'Active', synlighet: null } },
      { id: 'syn2', data: { komponent_id: amitriptylin, laboratorium_id: 'l1', metode: 'Skjult metode', status: 'Active', synlighet: 'Hidden' } },
      { id: 'syn3', data: { komponent_id: amitriptylin, laboratorium_id: 'l2', metode: 'Nedlagt metode', status: 'Active', synlighet: null } },
    ],
    laboratorier: [
      { id: 'l1', data: { navn: 'Syntetisk laboratorium' } },
      { id: 'l2', data: { navn: 'Nedlagt laboratorium', aktiv: false } },
    ],
  }

  it('finner laboratoriet og metoden på fagsiden, og bare det seksjonen viser', async () => {
    const les = vi.fn(async () => sokedata)
    const indeks = await lesSokeindeks({ sider: sideleser, laboratorier: { les }, ventetider: [] })
    expect(les).toHaveBeenCalledOnce()
    expect(les).toHaveBeenCalledWith(alleLabkomponenter())
    expect(indeks.mangler).toBeUndefined()
    for (const ord of ['syntetisk laboratorium', 'syntetisk kromatografi']) {
      const treff = sokGlobalt(indeks, ord)
      expect(treff.map((t) => sti(t.dokument.sted)), ord).toEqual([['Amitriptylin', 'Analyse ved norske laboratorier', 'Amitriptylin · Syntetisk laboratorium']])
      // Som søket på siden: lenken åpner seksjonen, og stedet har raden.
      expect(sokeadresse(treff[0]!.dokument.sted)).toBe('#/stoff/amitriptylin/laboratorieanalyser')
      expect(treff[0]!.dokument.sted.element?.id).toBe(labsted('syn1'))
    }
    expect(sokGlobalt(indeks, 'skjult metode')).toEqual([])
    expect(sokGlobalt(indeks, 'nedlagt')).toEqual([])
  })

  it('finner analysene også for et stoff i registeret uten publisert side, der seksjonen vises likevel', async () => {
    const citalopram = FORBINDELSER.fpId(FORBINDELSER.forStoff('citalopram')[0]!)!
    const medCitalopram: Labsokedata = {
      ...sokedata,
      komponenter: [...sokedata.komponenter, { id: citalopram, data: { navn: 'Citalopram', gruppe: [] } }],
      analyser: [
        ...sokedata.analyser,
        { id: 'syn4', data: { komponent_id: citalopram, laboratorium_id: 'l1', metode: 'Syntetisk elektroforese', status: 'Active', synlighet: null } },
      ],
    }
    const indeks = await lesSokeindeks({ sider: sideleser, laboratorier: { les: async () => medCitalopram }, ventetider: [] })
    expect((await lesAlleStoffsider(sideleser, 'publisert')).some((s) => s.stoff?.slug === 'citalopram')).toBe(false)
    expect(sokGlobalt(indeks, 'syntetisk elektroforese').map((t) => sti(t.dokument.sted))).toEqual([
      ['Citalopram', 'Analyse ved norske laboratorier', 'Citalopram · Syntetisk laboratorium'],
    ])
  })

  it('indekserer resten og sier fra når analysene ikke kan leses', async () => {
    const nede = { les: async () => Promise.reject(new Error('Analysene svarer ikke')) }
    const indeks = await lesSokeindeks({ sider: sideleser, legemidler: legemiddelsok, laboratorier: nede, ventetider: [] })
    expect(indeks.mangler).toEqual({ laboratorier: 'Analysene svarer ikke' })
    expect(manglertekst(indeks.mangler)).toBe('Søket mangler nå laboratorieanalysene fra Farmakologiportalen, som ikke kunne hentes.')
    expect(sokGlobalt(indeks, 'sarotex')).not.toEqual([])
  })

  it('leser analysene på nytt bare når versjonen er endret', async () => {
    const lager = minnelager()
    const les = vi.fn(async () => sokedata)
    const kilder = (versjon: string): Sokekilder => ({
      sider: sideleser,
      laboratorier: { les },
      versjoner: async () => ({ sider: 's', laboratorier: versjon }),
      mellomlager: lager,
      ventetider: [],
    })
    await lesSokeindeks(kilder('1'))
    const igjen = await lesSokeindeks(kilder('1'))
    expect(les).toHaveBeenCalledOnce()
    expect(sokGlobalt(igjen, 'syntetisk laboratorium')).toHaveLength(1)
    await lesSokeindeks(kilder('2'))
    expect(les).toHaveBeenCalledTimes(2)
  })
})

describe('CYPinfo', () => {
  // Syntetiske tekster; bare formen er som i `les_cypinfo`.
  const fenotype = { gen: 'CYP2D6', gen_slug: 'cyp2d6', fenotype_id: 'r', fenotype: 'Syntetisk fenotype' }
  const utvalg: Cypinfoutvalg = {
    kilde: { navn: 'CYPinfo', endret_kl: '2026-11-18T03:47:00Z', kontrollert_kl: '2026-11-18T03:47:00Z' },
    legemidler: [
      {
        id: 'cyp-ami',
        data: { navn: 'amitriptylin', atc: [], fest: [AMITRIPTYLIN], varenavn: [], kategori: null, terapiomrade: null, uten_relevante_gener: null, gener: ['cyp2d6'], gensett: [['cyp2d6']] },
      },
      {
        id: 'cyp-annet',
        data: { navn: 'annetmiddel', atc: [], fest: ['ID_INGEN-SIDE'], varenavn: [], kategori: null, terapiomrade: null, uten_relevante_gener: null, gener: ['cyp2d6'], gensett: [['cyp2d6']] },
      },
    ],
    anbefalinger: [
      { id: 'a1', legemiddel_id: 'cyp-ami', kombinasjoner: [fenotype], niva: 'high', avsnitt: ['Syntetisk cypinfotekst om dosen.'] },
      { id: 'a2', legemiddel_id: 'cyp-annet', kombinasjoner: [fenotype], niva: 'high', avsnitt: ['Tekst for et legemiddel uten side.'] },
    ],
    genresultater: [{ id: 'g1', data: { gen: 'CYP2D6', gen_slug: 'cyp2d6', allel1: '*4', allel2: '*4', duplikasjon: false, fenotype_id: 'r', fenotype: 'Syntetisk fenotype' } }],
  }

  it('finner CYPinfos tekst på siden legemiddelet er koblet til, og peker på kortet', async () => {
    const les = vi.fn(async () => utvalg)
    const indeks = await lesSokeindeks({ sider: sideleser, cypinfo: { les }, ventetider: [] })
    expect(les).toHaveBeenCalledOnce()
    // FEST-ID-ene i sidenes koblinger, én gang og sortert.
    expect(les).toHaveBeenCalledWith([AMITRIPTYLIN, KODEIN].sort())
    expect(indeks.mangler).toBeUndefined()
    const [treff] = sokGlobalt(indeks, 'syntetisk cypinfotekst')
    expect(sti(treff!.dokument.sted)).toEqual(['Amitriptylin', 'Farmakogenetikk', 'amitriptylin'])
    expect(sokeadresse(treff!.dokument.sted)).toBe('#/stoff/amitriptylin/farmakogenetikk/cypinfo-amitriptylin')
    expect(sokGlobalt(indeks, 'syntetisk fenotype').map((t) => t.dokument.sted.side.stoff)).toEqual(['amitriptylin'])
    // Et legemiddel ingen side er koblet til, gir ingen treff.
    expect(sokGlobalt(indeks, 'uten side')).toEqual([])
  })

  it('er ikke med når kilden ikke er gitt (for den som ikke ser CYPinfo)', async () => {
    const indeks = await lesSokeindeks({ sider: sideleser, ventetider: [] })
    expect(sokGlobalt(indeks, 'syntetisk cypinfotekst')).toEqual([])
  })

  it('indekserer resten og sier fra når CYPinfo ikke kan leses', async () => {
    const nede = { les: async () => Promise.reject(new Error('CYPinfo svarer ikke')) }
    const indeks = await lesSokeindeks({ sider: sideleser, legemidler: legemiddelsok, cypinfo: nede, ventetider: [] })
    expect(indeks.mangler).toEqual({ cypinfo: 'CYPinfo svarer ikke' })
    expect(manglertekst(indeks.mangler)).toBe('Søket mangler nå anbefalingene fra CYPinfo, som ikke kunne hentes.')
    expect(sokGlobalt(indeks, 'sarotex')).not.toEqual([])
  })

  it('leser CYPinfo på nytt bare når versjonen er endret', async () => {
    const lager = minnelager()
    const les = vi.fn(async () => utvalg)
    const kilder = (versjon: string): Sokekilder => ({
      sider: sideleser,
      cypinfo: { les },
      versjoner: async () => ({ sider: 's', cypinfo: versjon }),
      mellomlager: lager,
      ventetider: [],
    })
    await lesSokeindeks(kilder('1'))
    const igjen = await lesSokeindeks(kilder('1'))
    expect(les).toHaveBeenCalledOnce()
    expect(sokGlobalt(igjen, 'syntetisk cypinfotekst')).toHaveLength(1)
    await lesSokeindeks(kilder('2'))
    expect(les).toHaveBeenCalledTimes(2)
  })
})

describe('søket i kunnskapsbasen', () => {
  let indeks: Awaited<ReturnType<typeof lesSokeindeks>>
  beforeAll(async () => {
    indeks = await lesSokeindeks({ sider: sideleser, legemidler: legemiddelsok })
  })

  it('finner et preparat og peker på detaljkortet for legemiddelformen', async () => {
    const [treff] = sokGlobalt(indeks, 'sarotex')
    expect(treff!.dokument.felt).toBe('preparat')
    expect(sti(treff!.dokument.sted)).toEqual(['Amitriptylin', 'Preparater', 'Tablett'])
    const formMed = async (koblet: string, navn: string) => {
      const visning = byggPreparatvisning(await legemidler.les([koblet]), [koblet])
      return visning.former.find((f) => f.styrker.some((s) => s.preparater.some((p) => p.navn === navn)))!
    }
    const tablett = await formMed(AMITRIPTYLIN, 'Sarotex')
    expect(tablett.form).toBe('Tablett')
    expect(sokeadresse(treff!.dokument.sted)).toBe(`#/stoff/amitriptylin/preparater/${preparatkort(tablett.id)}`)
    // Et preparat som krever godkjenningsfritak, står i kortet for sin form, som de andre.
    const [fritak] = sokGlobalt(indeks, 'kodimagnyl')
    const form = await formMed(KODEIN, fritak!.dokument.tekst)
    expect(sokeadresse(fritak!.dokument.sted)).toBe(`#/stoff/kodein/preparater/${preparatkort(form.id)}`)
  })

  it('finner en interaksjon og peker på kortet dens', () => {
    const [treff] = sokGlobalt(indeks, 'terbinafin')
    expect(sti(treff!.dokument.sted)).toEqual(['Amitriptylin', 'Interaksjoner', 'Terbinafin'])
    expect(sokeadresse(treff!.dokument.sted)).toMatch(/^#\/stoff\/amitriptylin\/interaksjoner\/interaksjon-ID_/)
  })

  it('peker på kortet i farmakokinetikken, og finner det med navnet på siden i søket', () => {
    const [treff] = sokGlobalt(indeks, 'amitriptylin metabolisme')
    expect(sti(treff!.dokument.sted)).toEqual(['Amitriptylin', 'Farmakokinetikk', 'Metabolisme'])
    expect(sokeadresse(treff!.dokument.sted)).toBe(`#/stoff/amitriptylin/farmakokinetikk/${ider.metabolisme}`)
    // Uten siden i søket finnes kortet fortsatt; med en annen side ikke.
    expect(sokGlobalt(indeks, 'metabolisme').map((t) => t.dokument.sted.side.stoff)).toEqual(['amitriptylin'])
    expect(sokGlobalt(indeks, 'kodein metabolisme')).toEqual([])
    // Fortolkningens analysekoder er ikke navn på fagsiden (docs/domener.md).
    expect(sokGlobalt(indeks, 'amtnorsum metabolisme')).toEqual([])
    // En tekst i seksjonen, og ikke i et kort, peker på seksjonen.
    const [dosering] = sokGlobalt(indeks, 'doseringstekst')
    expect(sokeadresse(dosering!.dokument.sted)).toBe('#/stoff/amitriptylin/dosering')
  })

  it('gir hvert stoff på navnet, uten analysene fortolkningen kobler det til', () => {
    expect(sokGlobalt(indeks, 'nortriptylin').map((t) => [t.dokument.sted.side.stoff, t.dokument.felt])).toEqual([
      ['nortriptylin', 'navn'],
    ])
    expect(sokGlobalt(indeks, 'amitriptylin').filter((t) => !t.dokument.sted.panel).map((t) => t.dokument.sted.side.stoff)).toEqual([
      'amitriptylin',
    ])
  })

  it('gir det beste treffet én gang per sted', () => {
    const treff = sokGlobalt(indeks, 'syntetisk')
    const steder = treff.map((t) => stedsnokkel(t.dokument.sted))
    expect(new Set(steder).size).toBe(steder.length)
    expect(treff.length).toBeGreaterThan(1)
    expect(sokGlobalt(indeks, 'syntetisk', 1)).toHaveLength(1)
  })

  it('finner verken det fjernede eller det upubliserte', () => {
    expect(sokGlobalt(indeks, 'fjernettekst')).toEqual([])
    expect(sokGlobalt(indeks, 'upublisertmiddel')).toEqual([])
  })

  it('indekserer ikke en side med et alias som nøkkel som et eget stoff', () => {
    // Teksten på den gamle komponentsiden hører ikke til noe stoff.
    expect(sokGlobalt(indeks, 'komponenttekst')).toEqual([])
    const treff = sokGlobalt(indeks, 'hydroksybupropion')
    expect(treff.map((t) => sokeadresse(t.dokument.sted))).toEqual(['#/stoff/bupropion'])
    expect(indeks.dokumenter.some((d) => d.sted.side.stoff === 'hydroksybupropion')).toBe(false)
  })

  it('finner referansene sist', () => {
    const treff = sokGlobalt(indeks, 'lærebok')
    expect(treff.map((t) => t.dokument.felt)).toEqual(['referanse', 'referanse'])
  })
})

/* --- Fagsøkets akseptansekrav, mot hele stoffregisteret --------------------- */

describe('hvert treff er et stoff', () => {
  /** Registeret med kategoriene, som i appen når inndelingen er hentet. */
  const MED_INNDELING = byggStoffregister([], STOFFREGISTERDATA, GRUNNSTRUKTUR)
  let indeks: Sokeindeks
  beforeAll(() => {
    // Som i databasen før migrasjonen: en gammel komponentside ved siden av stoffsiden.
    const sider = [
      side('bupropion', 'Bupropion', { tekst: 'Syntetisk tekst om bupropion.' }),
      side('hydroksybupropion', 'Hydroksybupropion', { tekst: 'Syntetisk tekst på den gamle komponentsiden.' }),
    ]
    indeks = lagSokeindeks(
      indekserKunnskapsbase({ sider }),
    )
  })

  /** Det øverste treffet og hvordan det vises, med linja under fra `stoffbeskrivelse`. */
  function forste(sporring: string) {
    const [treff] = sokGlobalt(indeks, sporring)
    expect(treff, sporring).toBeDefined()
    return { treff: treff!, visning: visTreff(treff!, sokeord(sporring), (stoff) => stoffbeskrivelse(stoff, MED_INNDELING)) }
  }

  it.each(['bupropion', 'hydroksybupropion'])('«%s» gir stoffet Bupropion på #/stoff/bupropion', (sporring) => {
    const { treff, visning } = forste(sporring)
    expect(treff.dokument.sted.side).toEqual({ stoff: 'bupropion', navn: 'Bupropion' })
    expect(visning.adresse).toBe('#/stoff/bupropion')
    expect(visning.tittel.tekst).toBe('Bupropion')
    expect(visning.sti).toEqual(['Antidepressiver › NDRI'])

    for (const t of sokGlobalt(indeks, sporring)) {
      const vist = visTreff(t, sokeord(sporring), (stoff) => stoffbeskrivelse(stoff, MED_INNDELING))
      expect(vist.tittel.tekst).not.toBe('Hydroksybupropion')
      expect(vist.adresse).not.toMatch(/HBUP/i)
      expect(vist.adresse).not.toMatch(/hydroksybupropion/i)
      expect(t.dokument.sted.side.stoff).toBe('bupropion')
    }
  })

  it('viser et annet navn stoffet ble funnet under, som utdrag under navnet', () => {
    const { treff, visning } = forste('hydroksybupropion')
    expect(treff.dokument.felt).toBe('alias')
    expect(visning.utdrag?.tekst).toMatch(/^Hydroksybupropion/)
  })

  it.each(['HBUP', 'AMTNORSUM', 'DMI', 'OTRAM', 'IRCAK', 'UETS'])('indekserer ikke analysekoden %s fra fortolkningen', (kode) => {
    expect(indeks.dokumenter.filter((d) => d.tekst.toUpperCase() === kode)).toEqual([])
  })

  it('finner et stoff i registeret som ikke har noen side, på navnet', () => {
    const { treff, visning } = forste('kvetiapin')
    expect(treff.dokument).toMatchObject({ felt: 'navn', sted: { side: { stoff: 'kvetiapin', navn: 'Kvetiapin' } } })
    expect(visning.adresse).toBe('#/stoff/kvetiapin')
    expect(visning.sti).toEqual([stoffbeskrivelse('kvetiapin', MED_INNDELING)])
  })

  it('indekserer innholdet på stoffsiden, men ikke på siden med et alias som nøkkel', () => {
    expect(sokGlobalt(indeks, 'syntetisk').map((t) => t.dokument.sted.side.stoff)).toEqual(['bupropion'])
    expect(sokGlobalt(indeks, 'komponentsiden')).toEqual([])
    expect(indeks.dokumenter.filter((d) => d.felt === 'navn' && d.tekst === 'Hydroksybupropion')).toEqual([])
  })
})

/* --- Rangeringen, uten database ------------------------------------------- */

function dok(felt: Sokefelt, tekst: string, stoff = 'testmiddel', navn = 'Testmiddel'): Sokedokument {
  return { sted: { side: { stoff, navn }, panel: { nokkel: felt, tittel: felt } }, felt, tekst }
}

/** Et lite stoffregister med de ekte analyttkodene, så dokumentene kan listes fullt ut. */
function register(stoffer: Registerdata['stoffer']): Registerdata {
  return { stoffer }
}

const utenTillegg = (sider: Stoffsidedata[]) => ({ sider })

describe('rangeringen', () => {
  it('følger planens rekkefølge av felt', () => {
    const rekkefolge: Sokefelt[] = ['referanse', 'fritekst', 'tabell', 'verdi', 'overskrift', 'preparat', 'alias', 'navn']
    const dokumenter = rekkefolge.map((felt) => dok(felt, `ordet ${felt}`))
    expect(sok(dokumenter, 'ordet').map((t) => t.dokument.felt)).toEqual([
      'navn',
      'alias',
      'preparat',
      'overskrift',
      'tabell',
      'verdi',
      'fritekst',
      'referanse',
    ])
  })

  it('setter teksten som begynner med søket, foran ordstart, foran treff inne i et ord', () => {
    const dokumenter = [dok('fritekst', 'Ekvetiapin'), dok('fritekst', 'Om kvetiapin'), dok('fritekst', 'Kvetiapin først')]
    expect(sok(dokumenter, 'kvetiapin').map((t) => t.dokument.tekst)).toEqual(['Kvetiapin først', 'Om kvetiapin', 'Ekvetiapin'])
  })

  it('ser bort fra aksenter og leser æ, ø og å som a, o og a', () => {
    expect(sok([dok('fritekst', 'Blodkonsentrasjon målt på sykehus')], 'MALT PA')).toHaveLength(1)
    expect(sok([dok('fritekst', 'Crème brûlée')], 'creme brulee')).toHaveLength(1)
  })

  it('krever på siden at alle ordene står i samme tekst', () => {
    const dokumenter = [dok('navn', 'Testmiddel'), dok('overskrift', 'Metabolisme')]
    expect(sok(dokumenter, 'testmiddel metabolisme')).toEqual([])
    const indeks = lagSokeindeks(dokumenter)
    expect(sokGlobalt(indeks, 'testmiddel metabolisme').map((t) => t.dokument.tekst)).toEqual(['Metabolisme'])
    // Utdraget fremhever bare det som står i teksten.
    expect(sokGlobalt(indeks, 'testmiddel metabolisme')[0]!.utdrag).toEqual({ tekst: 'Metabolisme', treff: [[0, 11]] })
  })

  it('indekserer ikke fortolkningens analysekoder på fagsidene', () => {
    const dokumenter = indekserKunnskapsbase(utenTillegg([side('diazepam', 'Diazepam')]), {
      registerdata: register([{ slug: 'diazepam', navn: 'Diazepam' }]),
    })
    // De faste grensene er forskriftens, og hører til fagsiden.
    const andre = dokumenter.filter((d) => d.sted.panel?.nokkel !== KJOREEVNEPANEL)
    expect(andre.map((d) => [d.felt, d.tekst, d.sted.side.stoff])).toEqual([['navn', 'Diazepam', 'diazepam']])
  })

  it('finner stoffene i registeret som ennå ikke har noen side', () => {
    const dokumenter = indekserKunnskapsbase(utenTillegg([side('citalopram', 'Citalopram')]), {
      registerdata: register([
        { slug: 'citalopram', navn: 'Citalopram' },
        { slug: 'kvetiapin', navn: 'Kvetiapin', aliaser: ['Norkvetiapin'] },
      ]),
    })
    expect(dokumenter.map((d) => [d.felt, d.tekst, d.sted.side.stoff])).toEqual([
      ['navn', 'Citalopram', 'citalopram'],
      ['navn', 'Kvetiapin', 'kvetiapin'],
      ['alias', 'Norkvetiapin', 'kvetiapin'],
    ])
    const indeks = lagSokeindeks(dokumenter)
    const [treff] = sokGlobalt(indeks, 'kvetiapin')
    expect(treff!.dokument).toMatchObject({ felt: 'navn', sted: { side: { stoff: 'kvetiapin', navn: 'Kvetiapin' } } })
    expect(sokeadresse(treff!.dokument.sted)).toBe('#/stoff/kvetiapin')
    // Aliaset fører til det samme stoffet.
    expect(sokGlobalt(indeks, 'norkvetiapin').map((t) => sokeadresse(t.dokument.sted))).toEqual(['#/stoff/kvetiapin'])
  })

  it('indekserer ikke en side med et alias som nøkkel som et eget stoff', () => {
    const dokumenter = indekserKunnskapsbase(
      utenTillegg([
        side('bupropion', 'Bupropion'),
        side('hydroksybupropion', 'Hydroksybupropion', { tekst: 'Gammel komponenttekst.' }),
      ]),
      {
        registerdata: register([{ slug: 'bupropion', navn: 'Bupropion', aliaser: ['Hydroksybupropion'] }]),
      },
    )
    expect(dokumenter.map((d) => [d.felt, d.tekst, d.sted.side.stoff])).toEqual([
      ['navn', 'Bupropion', 'bupropion'],
      ['alias', 'Hydroksybupropion', 'bupropion'],
    ])
  })

  it('indekserer en side registeret ikke kjenner, som et eget stoff', () => {
    const dokumenter = indekserKunnskapsbase(utenTillegg([side('nytt-stoff', 'Nytt stoff', { tekst: 'Syntetisk tekst.' })]), {
      registerdata: register([]),
    })
    expect(dokumenter.map((d) => [d.felt, d.tekst, d.sted.side.stoff])).toEqual([
      ['navn', 'Nytt stoff', 'nytt-stoff'],
      ['fritekst', 'Syntetisk tekst.', 'nytt-stoff'],
    ])
    expect(sokeadresse(dokumenter[1]!.sted)).toBe('#/stoff/nytt-stoff/dosering')
  })
})

function utgave<T>(id: string, innhold: T) {
  return { id, revisjon: 1, publisert_revisjon: 1, innhold, endret_av_fornavn: '', endret_av_etternavn: '', endret_kl: '' }
}

/**
 * En stoffside slik `les_stoffer` gir den, med en kobling til
 * legemiddeldataene når `koblet` er gitt og en tekst i doseringen når `tekst`
 * er det.
 */
function side(slug: string, navn: string, { koblet = [], tekst: t }: { koblet?: string[]; tekst?: string } = {}): Stoffsidedata {
  const sideId = `side-${slug}`
  return {
    stoff: { id: sideId, slug, navn },
    infoside: utgave(sideId, { navn }),
    elementer: [
      ...(koblet.length
        ? [
            utgave(`kobling-${slug}`, {
              infoside: sideId,
              panel: 'preparater',
              posisjon: 0,
              elementtype: 'legemiddelkobling',
              data: { virkestoff: koblet.map((fest_id) => ({ fest_id, navn: fest_id })) },
            }),
          ]
        : []),
      ...(t
        ? [
            utgave(`tekst-${slug}`, {
              infoside: sideId,
              panel: 'dosering',
              posisjon: 1,
              elementtype: 'riktekst',
              data: { dokument: dokument(tekst(t)) },
            }),
          ]
        : []),
    ],
    referanser: [],
  }
}
