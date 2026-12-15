import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { visningsnavn, type Profilkort } from '@delt/profil'
import { hentProfilkort } from '../../auth/api'
import { useProfil } from '../../auth/okt'
import { ENDRINGSREGISTER, VARSLEDE_ENDRINGER } from '../../data/endringslogg'
import { gruppeadresse } from '../../domain/rute'
import { useFavoritter } from '../../favoritter/Favorittkilde'
import { hentOppsummering, type Databasemodul } from '../../forside/api'
import { erInnebygd, FORSIDEMODULER, type Forsidemodul, type Innebygdmodul } from '../../forside/moduler'
import { RADER_PER_PANEL, type Oppsummering } from '../../forside/oppsummering'
import { erObjekt } from '../../ideer/lesing'
import { useAnalyttkatalog } from '../../katalog/Analyttkatalogkilde'
import { useStoffregisterkilde } from '../../stoffregister/Stoffregisterkilde'
import { hentEndringsloggstatus, merkVarslerLest, oppfriskVarsler } from '../../varsler/api'
import { apneVarsler, merkEndringerLestIBjella } from '../../varsler/bjella'
import { endringsvarsler, startstatus, type Endringsloggstatus, type Endringsvarsel } from '../../varsler/modell'
import { visEndringslogg } from '../endringsloggvisning'
import type { Hendelse } from '../oppsummering/hendelse'
import { Oppsummeringskort, type OppsummeringskortProps, type Panelinnhold } from '../oppsummering/Oppsummeringskort'
import {
  endringsrad,
  fagsiderad,
  favorittrad,
  grupperad,
  invitasjonsrad,
  oppgaverad,
  varselrad,
  type Radkontekst,
} from './hendelser'
import { senere } from '../../oppdatering/senere'
import { Panelfeil, Registrertmodul } from './Registrertmodul'
import { usePanelhenting, type Panellagring } from './usePanelhenting'

/**
 * Det et panel fra databasen har hentet: oppsummeringen, og for «Viktig nytt»
 * hvor langt brukeren er kommet i endringsloggen (`null`: ikke hentet, så
 * starten for en ny bruker gjelder). Føringene selv står i appen og regnes ut
 * når panelet tegnes, så det lagrede følger versjonen som kjører.
 */
interface Panelsvar {
  oppsummering: Oppsummering
  endringslogg: Endringsloggstatus | null
}

/** Panelene fra databasen legges i nettleserens mellomlager og vises med en gang ved neste oppstart (docs/forside.md). */
const LAGRING: Panellagring<Panelsvar> = { les: (lagret) => (erPanelsvar(lagret) ? lagret : undefined) }

/** Listene i en oppsummering. */
const LISTER = ['varsler', 'invitasjoner', 'grupper', 'fagsider', 'oppgaver'] as const

/**
 * Om det lagrede har formen et svar har. Det er lagret av det samme bygget
 * (`usePanelhenting`), så formen kontrolleres bare overfladisk; databasens
 * leser (`lesOppsummering`) passer ikke, for den leser databasens felt.
 */
function erPanelsvar(lagret: unknown): lagret is Panelsvar {
  if (!erObjekt(lagret) || !erObjekt(lagret.oppsummering)) return false
  const o = lagret.oppsummering
  return typeof o.lest_kl === 'string' && LISTER.every((l) => Array.isArray(o[l])) && (lagret.endringslogg === null || erObjekt(lagret.endringslogg))
}

/** Teksten når panelet er tomt, og knappen til resten. */
const TOMTEKST = 'Ingen nye hendelser.'
const ALLE_VARSLER = { tekst: 'Alle varsler', ved: () => apneVarsler() }

const PANELTEKST: Record<Exclude<Innebygdmodul, 'nanomeldinger'>, { tomtekst: string; visAlle?: OppsummeringskortProps['visAlle'] }> = {
  viktig_nytt: { tomtekst: TOMTEKST, visAlle: ALLE_VARSLER },
  aktuelt: { tomtekst: TOMTEKST, visAlle: ALLE_VARSLER },
  grupper: { tomtekst: 'Du er ikke med i noen grupper ennå.', visAlle: { tekst: 'Gå til gruppeoversikten', til: gruppeadresse() } },
  fagsider: { tomtekst: TOMTEKST },
  ideer: { tomtekst: 'Ingen nye idéer.' },
  oppgaver: { tomtekst: 'Ingen åpne oppgaver.' },
  diskusjoner: { tomtekst: TOMTEKST },
  favoritter: { tomtekst: 'Ingen favoritter ennå. Trykk på stjernen på en fagside.' },
}

/** Uleste først, så det nyeste. */
const etterUlestOgTid = (a: Hendelse, b: Hendelse) => Number(!!b.ulest) - Number(!!a.ulest) || (b.tid ?? '').localeCompare(a.tid ?? '')

/**
 * Hentingen til ett panel. «Viktig nytt» henter også hvor langt brukeren er
 * kommet i endringsloggen, som bjella; uten svar derfra gjelder starten for
 * en ny bruker, så panelet aldri feiler for det.
 */
function hentPanel(modul: Databasemodul): Promise<Panelsvar> {
  if (modul !== 'viktig_nytt') return hentOppsummering(modul).then((oppsummering) => ({ oppsummering, endringslogg: null }))
  return Promise.all([hentOppsummering(modul), hentEndringsloggstatus().catch(() => null)]).then(([oppsummering, endringslogg]) => ({
    oppsummering,
    endringslogg,
  }))
}

/** Føringene i endringsloggen «Viktig nytt» viser. */
const endringerI = (svar: Panelsvar): Endringsvarsel[] =>
  endringsvarsler(VARSLEDE_ENDRINGER, svar.endringslogg ?? startstatus(ENDRINGSREGISTER)).filter((v) => !v.arkivert)

/** Om raden har et merke som kan være utdatert når den er fra forrige gang: prikken for ulest eller antallet nye. */
const harMerke = (h: Hendelse): boolean => !!h.ulest || h.merknad !== undefined

/** Det en rad gjør når den trykkes, ut over å føre brukeren dit: merke det lest. */
interface Lesing {
  varsel: (id: string, lest_kl: string) => void
  endring: (varsel: Endringsvarsel) => void
}

/** Radene i et panel, i rekkefølgen panelet viser dem, høyst tre. */
function rader(modul: Databasemodul, svar: Panelsvar, kontekst: Radkontekst, lest: Lesing): Hendelse[] {
  const { oppsummering: o } = svar
  const varsler = () => o.varsler.map((v) => varselrad(v, kontekst, () => !v.lest && lest.varsel(v.id, o.lest_kl)))
  switch (modul) {
    case 'viktig_nytt':
      return [
        ...endringerI(svar).map((v) =>
          endringsrad(v, () => {
            visEndringslogg(v.endring.versjon)
            if (!v.lest) lest.endring(v)
          }),
        ),
        ...varsler(),
      ]
        .sort(etterUlestOgTid)
        .slice(0, RADER_PER_PANEL)
    case 'aktuelt':
      return [...o.invitasjoner.map(invitasjonsrad), ...varsler()].slice(0, RADER_PER_PANEL)
    case 'grupper':
      return o.grupper.map(grupperad)
    case 'fagsider':
      return o.fagsider.map(fagsiderad)
    case 'oppgaver':
      return o.oppgaver.map(oppgaverad)
    case 'ideer':
    case 'diskusjoner':
      return varsler()
  }
}

/** Navnene på brukerne, hentet én gang når forsiden trenger dem, og holdt mens appen står åpen. */
let profiler: Promise<Profilkort[]> | null = null
function useNavn(): (id: string) => string {
  const meg = useProfil()
  const [kort, setKort] = useState<Profilkort[]>([])
  useEffect(() => {
    let gjelder = true
    profiler ??= hentProfilkort().catch((feil: unknown) => {
      profiler = null
      throw feil
    })
    profiler.then((p) => gjelder && setKort(p), () => undefined)
    return () => {
      gjelder = false
    }
  }, [])
  return useMemo(() => {
    const oppslag = new Map([...kort, meg].map((p) => [p.id, visningsnavn(p)]))
    return (id: string) => oppslag.get(id) ?? 'Noen'
  }, [kort, meg])
}

/**
 * Ett panel på forsiden, som laster, feiler og er tomt for seg selv
 * (`Oppsummeringskort`). En feil her lar resten av forsiden virke.
 */
export function Forsidepanel({ modul }: { modul: Forsidemodul }) {
  if (!erInnebygd(modul)) return <Registrertmodul modul={modul} />
  if (modul === 'nanomeldinger') return <Nanomodul />
  return modul === 'favoritter' ? <Favorittpanel /> : <Databasepanel modul={modul} />
}

/** Nanomeldingene hentes for seg når panelet vises, så forsiden og fortolkningen ikke venter på dem (docs/nanomeldinger.md). */
const Nanopanel = senere(() => import('../nanomeldinger/Nanopanel'), 'Nanopanel')

function Nanomodul() {
  const { tittel, ikon } = FORSIDEMODULER.nanomeldinger
  return (
    <div className="forside__modul">
      <Panelfeil vis={(provIgjen) => <Oppsummeringskort tittel={tittel} ikon={ikon} innhold={{ status: 'feil', provIgjen }} />}>
        <Suspense fallback={<Oppsummeringskort tittel={tittel} ikon={ikon} innhold={{ status: 'laster' }} />}>
          <Nanopanel />
        </Suspense>
      </Panelfeil>
    </div>
  )
}

function Databasepanel({ modul }: { modul: Databasemodul }) {
  const meg = useProfil()
  const katalog = useAnalyttkatalog()
  const navn = useNavn()
  const henting = usePanelhenting(modul, () => hentPanel(modul), undefined, LAGRING)
  /** Varslene som er merket lest herfra, så prikken går bort med en gang. */
  const [leste, setLeste] = useState<ReadonlySet<string>>(new Set())
  const lesteNa = useRef(leste)

  const lest: Lesing = useMemo(() => {
    /** Gir `true` første gang, så det samme ikke lagres to ganger. */
    const merk = (id: string) => {
      if (lesteNa.current.has(id)) return false
      lesteNa.current = new Set(lesteNa.current).add(id)
      setLeste(lesteNa.current)
      return true
    }
    return {
      varsel: (id, lest_kl) => {
        if (merk(id)) merkVarslerLest([id], lest_kl).then(oppfriskVarsler, () => undefined)
      },
      // Bjella eier hvor langt brukeren er kommet i endringsloggen, og lagrer det.
      endring: (varsel) => {
        if (merk(varsel.id)) merkEndringerLestIBjella([varsel.endring.versjon])
      },
    }
  }, [])

  const [innhold, oppdateres]: [Panelinnhold, boolean] = useMemo(() => {
    if (henting.status !== 'klar') return [henting, false]
    const hendelser = rader(modul, henting.svar, { meg: meg.id, navn, katalog }, lest).map((h) => (leste.has(h.id) ? { ...h, ulest: false } : h))
    if (!henting.fraLager) return [{ status: 'klar', hendelser }, false]
    // Fra forrige gang (docs/forside.md, «Ved oppstart»): merkene venter til panelet er hentet, og panelet sier at det oppdateres.
    return [{ status: 'klar', hendelser: hendelser.map((h) => ({ ...h, ulest: false, merknad: undefined })) }, hendelser.some(harMerke)]
  }, [henting, modul, meg.id, navn, katalog, lest, leste])

  const { tittel, ikon } = FORSIDEMODULER[modul]
  return <Oppsummeringskort tittel={tittel} ikon={ikon} innhold={innhold} oppdateres={oppdateres} {...PANELTEKST[modul]} />
}

/** Favorittene har appen alt; de nyeste står først. */
function Favorittpanel() {
  const favoritter = useFavoritter()
  const register = useStoffregisterkilde()?.register
  const innhold: Panelinnhold = useMemo(() => {
    if (!favoritter || !register) return { status: 'laster' }
    const hendelser = [...favoritter.stoffer]
      .reverse()
      .filter((slug) => register.status(slug) !== 'papirkurv')
      .slice(0, RADER_PER_PANEL)
      .map((slug) => favorittrad(slug, register.menystoff(slug)?.navn ?? slug))
    return { status: 'klar', hendelser }
  }, [favoritter, register])
  const { tittel, ikon } = FORSIDEMODULER.favoritter
  return <Oppsummeringskort tittel={tittel} ikon={ikon} innhold={innhold} {...PANELTEKST.favoritter} />
}
