import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { klient } from '../../auth/klient'
import { kanGiRedaktoransvar, useRettigheter } from '../../auth/rettigheter'
import { useBevart } from '../../oppdatering/Bevaring'
import { kilderSomBorSesOver, lagDatakildeleser, type Datakildeleser } from '../../datakilder/status'
import { useBareNyeste } from '../../hooks/useBareNyeste'
import { SJEKK_HVER, SJELDEN_HVER } from '../../hooks/useJevnligSjekk'
import { useStatussjekk } from '../../hooks/useStatussjekk'
import { useErLedig, useNaarLedig } from '../../hooks/useNaarLedig'
import { senere } from '../../oppdatering/senere'
import { NarApnet } from '../Senere'
import { adminstatus, adminvalg, datakildemarkeringer, kildemarkeringer, lyttEtterAdminpanel, ADMINVALG, type Adminpanel } from './adminvisning'
import type { Kurateringsklient } from '../../kuratering/klient'
import { redaktorvarsel, type Fagsaklager } from '../../verktoy/overvaking/fagsak'
import type { Kildeovervakingslager } from '../../verktoy/overvaking/varsling'
import { fagsaklager } from './fagsaklager'

// Vinduene hentes første gang de åpnes; sjekkene under går uansett. Kildeovervåkingen
// og nødstoppen tar med seg reglene til verktøyene, som ingen andre trenger ved oppstart.
const Autoerstattregler = senere(() => import('./Autoerstattregler'), 'Autoerstattregler')
const Brukerliste = senere(() => import('./Brukerliste'), 'Brukerliste')
const Datakilder = senere(() => import('./Datakilder'), 'Datakilder')
const Redaktorer = senere(() => import('./Redaktorer'), 'Redaktorer')
const Stillinger = senere(() => import('./Stillinger'), 'Stillinger')
const Funksjoner = senere(() => import('./Funksjoner'), 'Funksjoner')
const Kurateringsoversikt = senere(() => import('../kuratering/Utgavelister'), 'Kurateringsoversikt')
const Kildeovervaking = senere(() => import('./Kildeovervaking'), 'Kildeovervaking')
const Verktoysperrer = senere(() => import('./Verktoysperrer'), 'Verktoysperrer')

interface Tilsyn {
  meldinger: string[]
  feilet: boolean
}
const INTET_TILSYN: Tilsyn = { meldinger: [], feilet: false }

/**
 * Det som bør ses over, sjekket når appen er åpnet og ledig, og når et av
 * administrasjonens vinduer åpnes eller lukkes. Ellers står det i
 * statusrunden (`useStatussjekk`), men spør bare når svaret er en halvtime
 * gammelt ({@link SJELDEN_HVER}): datakildene synkroniseres daglig eller
 * ukentlig og kildesakene kommer fra planlagte jobber, så det som bør ses
 * over, endrer seg sjelden, og sjekkene er blant de tyngste appen gjør i
 * bakgrunnen (#1076). `hent` gir det i korte tekster (tomt når ingenting
 * venter), og bør ha fast identitet. En sjekk som feiler, lar de forrige
 * meldingene stå og setter `feilet`, så «kunne ikke sjekkes» aldri ser ut
 * som «ingenting venter», og prøves igjen i neste runde.
 */
function useTilsyn(admin: boolean, hent: () => Promise<string[]>) {
  const [svar, setSvar] = useState<Tilsyn>(INTET_TILSYN)
  // Første sjekk venter til appen er vist og ledig: markøren er ingen grunn
  // til å konkurrere med det brukeren skal se først.
  const ledig = useErLedig()
  // Bare den nyeste sjekken teller: en eldre som kommer sist, skal verken
  // bringe tilbake en sak som er håndtert eller gjøre en vellykket sjekk til en feil.
  const { start, forkast } = useBareNyeste()
  /** Når det sist kom et svar; 0 før det første og etter en feil. */
  const fersktFra = useRef(0)
  const spor = useCallback(() => {
    if (!admin || !ledig) return
    const gjelder = start()
    return hent().then(
      (meldinger) => {
        if (!gjelder()) return
        fersktFra.current = Date.now()
        setSvar({ meldinger, feilet: false })
      },
      () => {
        if (!gjelder()) return
        fersktFra.current = 0
        setSvar((forrige) => ({ ...forrige, feilet: true }))
      },
    )
  }, [admin, ledig, hent, start])
  // Uten rettighetene (også etter at de er tatt fra en) gjelder ingenting som var sjekket eller er i gang.
  useEffect(() => {
    if (admin) return
    forkast()
    fersktFra.current = 0
    setSvar(INTET_TILSYN)
  }, [admin, forkast])
  // Runden som kommer nærmest en halvtime etter svaret, spør; ikke den etter.
  const iRunden = useCallback(() => (Date.now() - fersktFra.current >= SJELDEN_HVER - SJEKK_HVER / 2 ? spor() : undefined), [spor])
  useStatussjekk(iRunden)
  const sjekk = useCallback(() => void spor(), [spor])
  return { ...svar, sjekk }
}

/**
 * Administrasjonens vinduer, etter rettighetene databasen gir den innloggede
 * (`useRettigheter`), ikke den gamle adminrollen. Veien inn er «Administrasjon»
 * i hovedmenyen (`adminvisning.ts`, D6). Systemarkitektene får brukerne,
 * driftstatusen for datakildene, kurateringene, kildeovervåkingen og
 * nødstoppen for de kliniske verktøyene, autoerstatt-reglene i
 * teksteditorene, stillingslista (docs/stillinger.md) og funksjonsbryterne per fagmiljø (#598). En lokal administrator får «Brukere», der vedkommende kan
 * gi nytt passord og opprette brukere etter myndigheten sin, og «Redaktører»,
 * der vedkommende gir og tar tilbake redaktøransvar i eget fagmiljø (P5).
 * Andre får ingenting. Det er et grensesnitt, ikke en tilgangskontroll:
 * databasen og Edge-funksjonene kontrollerer selv.
 *
 * Bør en datakilde ses over, eller venter en faglig kildesak på beslutning
 * (eller et mulig sikkerhetsproblem vurderes), meldes det i `adminstatus` som
 * noe som krever oppfølging, og hovedmenyen viser det ved valget, på
 * «Administrasjon» og på menyknappen. Det samme gjør en sjekk som feilet.
 * Tekniske avvik i kildeovervåkingen gir ingen markør; de følges opp i det
 * tekniske sporet.
 */
export function Administrasjon({
  leser,
  kuratering,
  kildelager,
  fagsaker,
}: {
  leser?: Datakildeleser
  kuratering?: Kurateringsklient
  kildelager?: Kildeovervakingslager
  fagsaker?: Fagsaklager
} = {}) {
  const rettigheter = useRettigheter()
  const admin = rettigheter.systemarkitekt
  const redaktorer = kanGiRedaktoransvar(rettigheter)
  const tillatt = useMemo(() => new Set<Adminpanel>(adminvalg(rettigheter).map((v) => v.panel)), [rettigheter])
  // Nøkkelen er den gamle fra adminmenyen i toppmenyen, så et åpent vindu overlever oppdateringen.
  const [panel, setPanel] = useBevart<Adminpanel | null>('adminmeny', null)
  // Bare én endring per datakilde hentes; vurderingen er den samme som i panelet.
  const datakilder = useTilsyn(
    admin,
    useCallback(async () => kilderSomBorSesOver(await (leser ?? lagDatakildeleser(klient())).status(1)), [leser]),
  )
  // Bare de faglige sakene som venter på redaktøren; ingen frister.
  // Kildeovervåkingen er en sikkerhetskontroll, så en lesing som feiler, vises.
  const kilder = useTilsyn(
    admin,
    useCallback(async () => redaktorvarsel(await (fagsaker ?? fagsaklager()).les()), [fagsaker]),
  )
  const { sjekk: sjekkDatakilder } = datakilder
  const { sjekk: sjekkKilder } = kilder

  const datakildestatus = useMemo(() => datakildemarkeringer(datakilder.meldinger, datakilder.feilet), [datakilder.meldinger, datakilder.feilet])
  const kildestatus = useMemo(() => kildemarkeringer(kilder.meldinger, kilder.feilet), [kilder.meldinger, kilder.feilet])
  useEffect(() => {
    adminstatus.sett(admin ? { datakilder: datakildestatus, kildeovervaking: kildestatus } : {})
  }, [admin, datakildestatus, kildestatus])
  // Ingen gammel status henger igjen etter utlogging.
  useEffect(() => () => adminstatus.sett({}), [])

  // Et vindu åpnes bare for den som har valget. Den som åpner administrasjonen, ser det som gjelder nå.
  useEffect(
    () =>
      lyttEtterAdminpanel((neste) => {
        if (!tillatt.has(neste)) return
        setPanel(neste)
        sjekkDatakilder()
        sjekkKilder()
      }),
    [tillatt, setPanel, sjekkDatakilder, sjekkKilder],
  )

  // Hvert vindu lukker bare seg selv: når ett vindu åpner et annet (kildeovervåkingen
  // åpner nødstoppen), lukkes det første etterpå, og det skal ikke lukke det nye.
  const lukk = useMemo(
    () =>
      Object.fromEntries(
        ADMINVALG.map(({ panel: navn }) => [
          navn,
          () => {
            setPanel((naa) => (naa === navn ? null : naa))
            sjekkDatakilder()
            sjekkKilder()
          },
        ]),
      ) as Record<Adminpanel, () => void>,
    [setPanel, sjekkDatakilder, sjekkKilder],
  )

  // «Brukere» er vinduet administratorene bruker mest: koden hentes når appen er
  // ledig, så vinduet ikke venter på den første gang det åpnes.
  const brukere = tillatt.has('brukere')
  useNaarLedig(useCallback(() => void (brukere && Brukerliste.forhandslast()), [brukere]))

  if (tillatt.size === 0) return null
  const apen = (navn: Adminpanel) => panel === navn && tillatt.has(navn)

  // Hvert vindu er med først når det har vært åpnet (`NarApnet`).
  const vindu = (navn: Adminpanel, innhold: ReactNode) => (
    <NarApnet key={navn} apen={apen(navn)}>
      {innhold}
    </NarApnet>
  )
  return (
    <>
      {vindu('brukere', <Brukerliste apen={apen('brukere')} onLukk={lukk.brukere} />)}
      {redaktorer && vindu('redaktorer', <Redaktorer apen={apen('redaktorer')} onLukk={lukk.redaktorer} />)}
      {admin && (
        <>
          {vindu('stillinger', <Stillinger apen={apen('stillinger')} onLukk={lukk.stillinger} />)}
          {vindu('funksjoner', <Funksjoner apen={apen('funksjoner')} onLukk={lukk.funksjoner} />)}
          {vindu('datakilder', <Datakilder apen={apen('datakilder')} onLukk={lukk.datakilder} />)}
          {vindu('autoerstatt', <Autoerstattregler apen={apen('autoerstatt')} onLukk={lukk.autoerstatt} />)}
          {vindu('kurateringer', <Kurateringsoversikt apen={apen('kurateringer')} klient={kuratering} onLukk={lukk.kurateringer} />)}
          {vindu(
            'kildeovervaking',
            <Kildeovervaking
              apen={apen('kildeovervaking')}
              lager={kildelager}
              fagsaker={fagsaker}
              onNodstopp={() => setPanel('verktoysperrer')}
              onLukk={lukk.kildeovervaking}
            />,
          )}
          {vindu('verktoysperrer', <Verktoysperrer apen={apen('verktoysperrer')} onLukk={lukk.verktoysperrer} />)}
        </>
      )}
    </>
  )
}
