import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProfil } from './auth/okt'
import { RettigheterKilde, useArbeidskontekst, useMineRettigheter, useOppdaterRettigheter, type Rettigheter } from './auth/rettigheter'
import { redigeringsrett, useLokalEndringsrett } from './faginnhold/redigeringsrett'
import { redigerbareRegelsett } from './redaktorer/ansvar'
import { klient } from './auth/klient'
import { FaginnholdskildeProvider, type Faginnholdskilde } from './components/stoffside/Faginnholdskilde'
import { Sidemeny } from './components/Sidemeny'
import { CopyFlash } from './components/fortolkning/CopyFlash'
import { Senere } from './components/Senere'
import { Idelag } from './components/ideer/Idelag'
import { Administrasjon } from './components/konto/Administrasjon'
import { Kontomeny } from './components/konto/Kontomeny'
import { Varselknapp } from './components/varsler/Varselknapp'
import { Fagsok } from './components/sok/Fagsok'
import { Sokeside } from './components/sok/Sokeside'
import { Fagmiljomeny } from './components/toppmeny/Fagmiljomeny'
import { Toppmeny } from './components/toppmeny/Toppmeny'
import { ToppmenyInnhold, ToppmenyKilde } from './components/toppmeny/Toppmenykilde'
import { Ikonknapp } from './components/Ikonknapp'
import { Endringsloggvindu } from './components/Endringsloggvindu'
import { Chatmeny } from './components/chat/Chatmeny'
import { Chatvarselvakt } from './components/chat/Chatvarselvakt'
import { Mobilgodkjenningsvakt } from './components/konto/Mobilgodkjenning'
import { Chatknapp } from './components/chat/Chatknapp'
import { Direktelenkekilde } from './components/direktelenker/Direktelenkekilde'
import { Lenkemelding } from './components/direktelenker/Lenkemelding'
import { apneFraAdressen } from './components/direktelenker/navigasjon'
import {
  diskusjonssideFor,
  diskusjonssider,
  fortolkningsemne,
  fortolkningssidenavn,
  gruppeForSide,
  gruppesidenavn,
  PERSONALNAVN,
} from './diskusjoner/modell'
import { useMineGrupper, type Gruppekilde } from './grupper/kilde'
import { erRedigering, FORSIDE, fortolkningsrute, lesRute, redigeringsrute, sidesti } from './domain/rute'
import { Forside } from './components/forside/Forside'
import { useGlemPanelerUtenTilgang } from './components/forside/useForsideoppsett'
import { Ukjentside } from './components/forside/Ukjentside'
import { lagEndringsloggleser } from './endringslogg/api'
import { endringssideFor } from './endringslogg/sider'
import { stoffbeskrivelse } from './domain/stoffregister'
import { Innholdslogg } from './components/endringslogg/Innholdslogg'
import { Rikteksteditor } from './components/stoffside/rikteksteditorkode'
import { utenSider } from './faginnhold/sok'
import { arbeidsflate, flatebakgrunn } from './components/grupper/arbeidsflate'
import { ForslagskildeProvider } from './components/forslag/Forslagskilde'
import { Fortolkningsforslag } from './components/forslag/Fortolkningsforslag'
import { kallMot } from './legemiddeldata/lager'
import { oppover, useRute } from './hooks/useRute'
import {
  AnalyttkatalogKilde,
  katalogkildeFor,
  type Katalogkilde,
  lesAnalyttkatalog,
  useAnalyttkatalog,
  useHentAnalyttkatalog,
} from './katalog/Analyttkatalogkilde'
import { useNaarLedig } from './hooks/useNaarLedig'
import {
  Diskusjonsmeny,
  Forslagsside,
  Fortolkningsredigering,
  Gruppeflate,
  Grupperside,
  Kalenderbytte,
  Kurateringsside,
  Personalside,
  sidekodeFor,
  Stoffregisterside,
  Stoffside,
  Verktoyside,
  Versjonsside,
} from './sidekode'
import { meldSide } from './oppdatering/sider'
import { isIdle } from './state'
import { lagVerktoysperrelager } from './verktoy/sperrer'
import { lagRegelvarsellager } from './verktoy/overvaking/regelvarsler'
import { VerktoytilgangProvider, verktoyeneVisesFor } from './verktoy/synlighet'
import { kalenderbytte, personalfagmiljo, synligRute, utenPersonal } from './personaltilgang'
import { Oppstart } from './components/konto/Oppstart'
import { Kontoflate, type Konto } from './Kontoflate'
import { BLINK, useFortolkning } from './components/fortolkning/useFortolkning'
import { Fortolkningsscene } from './components/fortolkning/Fortolkningsscene'

// Åpnes appen på en slik side (en direkte lenke, eller siden som sto før en
// oppdatering), hentes koden til den sammen med appen, ikke etter den.
if (typeof window !== 'undefined') for (const kode of sidekodeFor(lesRute(window.location.hash))) kode.forhandslast()

/**
 * Appen, når analyttkatalogen til fagmiljøet fortolkningen gjelder
 * (arbeidskonteksten) er hentet.
 *
 * Katalogen er laboratoriets egen og står i databasen per fagmiljø; appen har
 * ingen i klientpakken. Til den er hentet, tegnes ingenting opp, så
 * fortolkningen aldri rekker å vise noe uten den. Byttes fagmiljøet, tas
 * arbeidsflaten ned i det samme rettighetene for det nye kommer, og settes
 * opp på nytt når det nye fagmiljøets katalog er hentet: ingenting fra det
 * forrige vises under det nye, og ingenting fra det blir stående. Det som
 * følger kontoen og ikke fagmiljøet
 * ({@link Kontoflate}), står gjennom byttet og hentes ikke på nytt. Kunne
 * katalogen ikke hentes, eller har fagmiljøet ingen, er den tom, og
 * fortolkningen sier fra i stedet for å fortolke.
 */
export default function App() {
  const profil = useProfil()
  // Det den innloggede får gjøre i administrasjonen og stoffregisteret, etter
  // rettighetene i databasen, ikke den gamle adminrollen (P2d).
  const { rettigheter, oppdater: oppdaterRettigheter, arbeidskontekst } = useMineRettigheter(profil.id)
  // Gruppene følger kontoen, ikke fagmiljøet fortolkningen gjelder (P6).
  const grupper = useMineGrupper(profil.id)
  const katalogtilstand = useHentAnalyttkatalog(
    useCallback(() => lesAnalyttkatalog(klient()), []),
    arbeidskontekst,
  )
  const kilde = useMemo(
    () => (katalogtilstand.status === 'laster' ? null : katalogkildeFor(katalogtilstand)),
    [katalogtilstand],
  )
  // Katalogen fra et annet fagmiljø enn det rettighetene nå gjelder, vises
  // ikke: til katalogen for det er hentet, står porten.
  const gjeldende = useKatalogkontekst(kilde, arbeidskontekst) === arbeidskontekst ? kilde : null
  // Kontoflaten settes opp sammen med den første arbeidsflaten, så det den
  // henter, ikke konkurrerer med rettighetene og katalogen når appen åpnes.
  const [kontoenVises, setKontoenVises] = useState(false)
  if (gjeldende && !kontoenVises) setKontoenVises(true)
  if (!kontoenVises) return <Oppstart />
  return (
    <Kontoflate rettigheter={rettigheter} oppdaterRettigheter={oppdaterRettigheter} arbeidskontekst={arbeidskontekst} grupper={grupper}>
      {(konto) =>
        gjeldende ? (
          <AnalyttkatalogKilde verdi={gjeldende}>
            <Arbeidsflate
              key={gjeldende.katalog.fagmiljo?.id ?? ''}
              rettigheter={rettigheter}
              arbeidskontekst={arbeidskontekst}
              grupper={grupper}
              konto={konto}
            />
          </AnalyttkatalogKilde>
        ) : (
          <Oppstart />
        )
      }
    </Kontoflate>
  )
}

/**
 * Arbeidskonteksten katalogen `kilde` ble hentet i: den som gjaldt da
 * katalogen kom. Byttes fagmiljøet, er den den forrige til katalogen for det
 * nye er hentet. En katalog som kom før rettighetene var kjent (`null`), er
 * hentet i den første kjente.
 */
function useKatalogkontekst(kilde: Katalogkilde | null, arbeidskontekst: string | null): string | null {
  const [fulgt, setFulgt] = useState({ kilde, kontekst: arbeidskontekst })
  if (fulgt.kilde !== kilde || (fulgt.kontekst === null && arbeidskontekst !== null)) {
    setFulgt({ kilde, kontekst: arbeidskontekst })
    return arbeidskontekst
  }
  return fulgt.kontekst
}

function Arbeidsflate({
  rettigheter,
  arbeidskontekst,
  grupper,
  konto,
}: {
  rettigheter: Rettigheter
  /** Fagmiljøet fortolkningen gjelder, som det hentede følger (`arbeidskontekst`). */
  arbeidskontekst: string | null
  grupper: Gruppekilde
  konto: Konto
}) {
  // Laboratorieanalyttene og alt fortolkningen kan fortolke, i fagmiljøets
  // egen katalog. Fagsidene er stoffenes, i stoffregisteret. De to er helt
  // adskilte domener (docs/domener.md): ingen av dem lenker til eller leser
  // fra den andre.
  const katalog = useAnalyttkatalog()
  const profil = useProfil()
  const { tema, bevegelse, thcVisualisering, faginnholdsklienter, stoffregister, sokeindeks, kanoniskStoff } = konto
  // Fagsøkets indeks hentes når appen har tid til overs etter at arbeidsflaten
  // er vist, også etter et fagmiljøbytte: et bytte rett etter oppstart skal ikke
  // vente på den. Den hentes ikke på nytt når den alt er hentet (`forbered`).
  useNaarLedig(sokeindeks.forbered)
  // Fagsidene er den vanligste veien videre fra forsiden og søket: koden
  // deres hentes når appen har tid til overs, så den første ikke venter på den.
  useNaarLedig(Stoffside.forhandslast)
  // Skjemaene på fagsidene, i diskusjonene, gruppene og idéene trenger
  // rikteksteditoren; lesingen gjør ikke det, og venter derfor ikke på den.
  useNaarLedig(Rikteksteditor.forhandslast)

  // Nødstoppen for de kliniske verktøyene, lest av verktøysidene.
  const verktoysperrer = useMemo(() => lagVerktoysperrelager(klient()), [])
  const regelvarsler = useMemo(() => lagRegelvarsellager(kallMot(klient())), [])
  // Hva den innloggede får redigere: fagsidene (felles) og fortolkningen
  // (lokalt), etter rettighetene i databasen (P2a), og regelsettene
  // den innloggede er redaktør for (P5).
  const lokalEndringsrett = useLokalEndringsrett(profil.id, rettigheter)
  const { mineRedaktoransvar } = konto
  const arbeidsfagmiljoId = rettigheter.arbeidsfagmiljo?.id ?? null
  const redaktorensRegelsett = useMemo(
    () => (mineRedaktoransvar === null ? null : redigerbareRegelsett(mineRedaktoransvar, arbeidsfagmiljoId)),
    [mineRedaktoransvar, arbeidsfagmiljoId],
  )
  const redigering = useMemo(
    () => redigeringsrett(rettigheter, lokalEndringsrett, redaktorensRegelsett),
    [rettigheter, lokalEndringsrett, redaktorensRegelsett],
  )
  const faginnhold = useMemo<Faginnholdskilde>(
    () => ({ ...faginnholdsklienter, kanRedigere: redigering.felles }),
    [faginnholdsklienter, redigering.felles],
  )
  const endringsloggleser = useMemo(() => lagEndringsloggleser(klient()), [])
  const { register, hentPaNytt: hentStoffsiderPaNytt } = stoffregister
  // En gammel adresse til en analytt fører til fortolkningen, etter katalogen.
  const adressegrunnlag = useMemo(() => ({ register, katalog }), [register, katalog])
  const [adresserute, gaaTil, opp] = useRute(apneFraAdressen, adressegrunnlag)
  // En arbeidsflate i en gruppe (idéene, oppgavene) legger seg over siden den
  // ble åpnet fra; appen viser den siden bak flaten (`components/grupper/arbeidsflate.ts`).
  const flate = arbeidsflate(adresserute)
  // Personalfunksjonene finnes bare for dem som har dem i fagmiljøet de
  // arbeider i; for alle andre er adressen en ukjent adresse (K-SKJ-2). Har
  // databasen avvist kalenderen (`avvisPersonal`), regner arbeidsflaten med
  // rettighetene uten personalfunksjonen, også i menyen, til fagmiljøet
  // byttes eller appen åpnes på nytt.
  const [personalAvvist, setPersonalAvvist] = useState(false)
  const synligeRettigheter = useMemo(
    () => (personalAvvist ? utenPersonal(rettigheter) : rettigheter),
    [personalAvvist, rettigheter],
  )
  const personal = personalfagmiljo(synligeRettigheter)
  // Det som er hentet til et forsidepanel brukeren mister, glemmes (#599).
  useGlemPanelerUtenTilgang(synligeRettigheter)
  const oppdaterRettigheter = useOppdaterRettigheter()
  const rettighetskontekst = useArbeidskontekst()
  const avvisPersonal = useCallback(() => {
    setPersonalAvvist(true)
    oppdaterRettigheter()
  }, [oppdaterRettigheter])
  const fraAdressen = flate ? flatebakgrunn(adresserute, oppover(adresserute), adressegrunnlag) : adresserute
  // Et varsel fra kalenderen i et annet fagmiljø enn det brukeren arbeider i (P6).
  const personalbytte = kalenderbytte(synligeRettigheter, fraAdressen)
  const rute = synligRute(fraAdressen, personal, personalbytte)
  // Fagsidene, også en tidligere versjon eller en kurateringsgren av en.
  const paaInfoside = rute.side === 'stoff' || rute.side === 'versjon' || rute.side === 'kuratering'
  // Siden brukeren er på, for meldingen om en ny versjon: den står bare når
  // versjonen berører siden, og å gå til en annen side er et rolig øyeblikk
  // der den kan tas i bruk i stillhet (`src/oppdatering/sider.ts`).
  const side = sidesti(rute)
  useEffect(() => meldSide(side), [side])
  useEffect(() => () => meldSide(null), [])

  // De arkiverte fagsidene og dem i papirkurven står ikke i søket.
  const sokbar = sokeindeks.tilstand
  const synligIndeks = useMemo(() => {
    if (sokbar.status !== 'klar') return sokbar
    const skjult = (stoff: string) => ['arkivert', 'papirkurv'].includes(register.status(stoff))
    return { ...sokbar, indeks: utenSider(sokbar.indeks, skjult) }
  }, [sokbar, register])
  const beskrivSide = useCallback((stoff: string) => stoffbeskrivelse(stoff, register), [register])
  const gaaTilAdresse = useCallback(
    (adresse: string) => gaaTil(lesRute(adresse, register, katalog)),
    [gaaTil, register, katalog],
  )

  // En administrator kan ha publisert endringer på en fagside. Stoffsidene
  // hentes på nytt når hen går fra den, og fagsøket henter indeksen på nytt
  // neste gang det brukes, eller med én gang når hen går rett til søkesiden:
  // den har alt bedt om indeksen før denne effekten kjører, og ber ikke igjen.
  const varPaInfoside = useRef(paaInfoside)
  const { foreld: foreldSokeindeks } = sokeindeks
  const paaSokeside = rute.side === 'sok'
  useEffect(() => {
    if (varPaInfoside.current && !paaInfoside && faginnhold.kanRedigere) {
      hentStoffsiderPaNytt()
      foreldSokeindeks(paaSokeside)
    }
    varPaInfoside.current = paaInfoside
  }, [
    paaInfoside,
    paaSokeside,
    faginnhold.kanRedigere,
    hentStoffsiderPaNytt,
    foreldSokeindeks,
  ])

  // Redigeringen er bare for dem med endringsrett; for andre er adressen fortolkningen.
  useEffect(() => {
    if (erRedigering(rute) && redigering.kjent && !redigering.lokalt && rute.side === 'fortolkning') {
      gaaTil({ side: 'fortolkning', analytt: rute.analytt }, { erstatt: true })
    }
  }, [rute, redigering.kjent, redigering.lokalt, gaaTil])

  // Verktøyene vises bare for dem som skal se dem (`src/verktoy/synlighet.ts`);
  // for andre er adressen forsiden.
  const visVerktoy = verktoyeneVisesFor(profil.role)
  useEffect(() => {
    if (rute.side === 'verktoy' && !visVerktoy) gaaTil(FORSIDE, { erstatt: true })
  }, [rute, visVerktoy, gaaTil])

  /**
   * Lukker siden som står: ett steg opp i hierarkiet, langs veien brukeren
   * gikk (`useRute`, `domain/hierarki.ts`). Nettleserens tilbake følger historikken.
   */
  const lukkInfoside = opp
  /** Forsidens hovedhandling: alltid søket, som snarveien i menyen. */
  const apneFortolkning = useCallback(() => gaaTil(fortolkningsrute()), [gaaTil])
  const tilForsiden = useCallback(() => gaaTil(FORSIDE), [gaaTil])
  /** Redigeringen av en fortolkning går opp til fortolkningen av analytten. */
  const avsluttRedigering = opp

  // Fortolkningsflyten: tilstanden, reglene, tastaturet og kopieringen (`components/fortolkning/`).
  const fortolkning = useFortolkning({ katalog, rettigheter, arbeidskontekst, faginnhold, rute, gaaTil, redigering })
  const { state, vist, flash, harRegler, kanRedigeres, fortolkningsanalytter, reglerPublisert } = fortolkning

  // Redigeringen av reglene og kommentarene en fortolkning gir, for
  // administratorene i fagmiljøet, på en egen adresse under fortolkningen.
  const redigererFortolkning = erRedigering(rute) && redigering.lokalt && state.analyte !== null
  // Stoffsidene, søkesiden, verktøyene og redigeringen legger seg over fortolkningen, som står skjult bak.
  const fortolkningSkjult = rute.side !== 'fortolkning' || redigererFortolkning

  // Diskusjonene hører til siden som står åpen: en fagside, fortolkningen
  // av én analytt, stoffregisteret, en gruppe den innloggede leser, eller
  // Personal i fagmiljøet (ett sett for alle sidene der, #970). Forsiden har
  // ingen.
  const sidensGruppe = rute.side === 'grupper' && rute.gruppe ? grupper.grupper.find((g) => g.id === rute.gruppe) : undefined
  const sidesDiskusjoner = diskusjonssideFor(rute, personalbytte ? null : (personal?.id ?? null))
  const diskusjonsside =
    sidesDiskusjoner && gruppeForSide(sidesDiskusjoner) && sidensGruppe?.status !== 'aktiv' ? null : sidesDiskusjoner
  const sidenavn =
    rute.side === 'stoff'
      ? (register.menystoff(rute.stoff)?.navn ?? rute.stoff)
      : rute.side === 'stoffregister'
        ? 'Stoffregisteret'
        : sidensGruppe
          ? gruppesidenavn(sidensGruppe)
          : state.analyte
            ? fortolkningssidenavn(state.analyte)
            : 'Fortolkningen'
  // Det diskusjonene handler om, til overskriften deres (`diskusjonsoverskrift`).
  // Til analytten er lest, står overskriften uten den.
  const diskusjonsemne = sidensGruppe
    ? sidensGruppe.navn
    : rute.side === 'personal'
      ? PERSONALNAVN
      : rute.side === 'fortolkning'
      ? state.analyte
        ? fortolkningsemne(state.analyte)
        : ''
      : sidenavn
  // Endringsloggen for innholdet på siden som står åpen.
  const endringsside = useMemo(
    () => endringssideFor(rute, { fortolkning: state.analyte, katalog, kanonisk: kanoniskStoff }),
    [rute, state.analyte, katalog, kanoniskStoff],
  )
  // Sidene en tråd kan flyttes til.
  const sider = useMemo(
    () => diskusjonssider(register.stoffer, katalog.fortolkninger, grupper.grupper),
    [register, katalog, grupper.grupper],
  )

  const app = (
    <ToppmenyKilde>
      <Direktelenkekilde sider={sider}>
        <VerktoytilgangProvider value={visVerktoy}>
          <div
            className="app"
            data-steg={vist}
            data-tomt={isIdle(state) && !fortolkningSkjult ? 'ja' : 'nei'}
            data-side={redigererFortolkning ? 'fortolkningsredigering' : rute.side}
          >
            <Toppmeny
              meny={
                <Sidemeny register={register} rute={rute} />
              }
              sok={
                <Fagsok
                  indeks={synligIndeks}
                  onKrev={sokeindeks.krev}
                  onProvIgjen={sokeindeks.provIgjen}
                  sporring={rute.side === 'sok' ? rute.q : undefined}
                  beskrivSide={beskrivSide}
                  onGaaTil={gaaTilAdresse}
                />
              }
              verktoy={
                <>
                  <Chatknapp />
                  <Varselknapp />
                </>
              }
              fagmiljo={<Fagmiljomeny />}
              konto={<Kontomeny tema={tema} bevegelse={bevegelse} />}
            />

            {!fortolkningSkjult && state.analyte && (
              <ToppmenyInnhold spor="redigering">
                {kanRedigeres && (
                  <Ikonknapp
                    ikon="edit"
                    etikett="Rediger fortolkningen"
                    onClick={() => state.analyte && gaaTil(redigeringsrute(state.analyte.kode))}
                  />
                )}
                {harRegler && (
                  <Fortolkningsforslag
                    key={state.analyte.kode}
                    sidenavn={fortolkningssidenavn(state.analyte)}
                    analytter={fortolkningsanalytter}
                    leser={faginnhold.leser}
                  />
                )}
              </ToppmenyInnhold>
            )}

            {redigererFortolkning && state.analyte && (
              <main className="scene scene--infoside">
                <FaginnholdskildeProvider kilde={faginnhold}>
                  <Senere>
                    <Fortolkningsredigering
                      key={state.analyte.kode}
                      fortolkning={state.analyte}
                      sted={rute.side === 'fortolkning' ? rute.sted : undefined}
                      katalog={katalog}
                      kanPublisere={redigering.publisere}
                      regelsett={redigering.regelsett}
                      onPublisert={reglerPublisert}
                      onAvslutt={avsluttRedigering}
                    />
                  </Senere>
                </FaginnholdskildeProvider>
              </main>
            )}

            {rute.side === 'forside' && (
              <main className="scene scene--forside">
                <Forside onApneFortolkning={apneFortolkning} />
              </main>
            )}

            {rute.side === 'ukjent' && (
              <main className="scene scene--forside">
                <Ukjentside onTilForsiden={tilForsiden} />
              </main>
            )}

            {rute.side === 'stoff' && (
              <main className="scene scene--infoside">
                <FaginnholdskildeProvider kilde={faginnhold}>
                  <Senere>
                    <Stoffside
                      stoff={rute.stoff}
                      sted={rute.sted}
                      register={register}
                      onLukk={lukkInfoside}
                    />
                  </Senere>
                </FaginnholdskildeProvider>
              </main>
            )}

            {(rute.side === 'versjon' || rute.side === 'kuratering') && (
              <main className="scene scene--infoside">
                <FaginnholdskildeProvider kilde={faginnhold}>
                  <Senere>
                    {rute.side === 'versjon' ? (
                      <Versjonsside stoff={rute.stoff} nr={rute.nr} register={register} onGaaTil={gaaTil} onLukk={lukkInfoside} />
                    ) : (
                      <Kurateringsside gren={rute.gren} register={register} onGaaTil={gaaTil} onLukk={lukkInfoside} />
                    )}
                  </Senere>
                </FaginnholdskildeProvider>
              </main>
            )}

            {rute.side === 'stoffregister' && (
              <main className="scene scene--stoffregister">
                <Senere>
                  <Stoffregisterside onLukk={lukkInfoside} kuratering={faginnhold.kuratering} />
                </Senere>
              </main>
            )}

            {rute.side === 'verktoy' && visVerktoy && (
              <main className="scene scene--verktoy">
                <Senere>
                  <Verktoyside verktoy={rute.verktoy} legemidler={faginnhold.legemidler} sperrer={verktoysperrer} regelvarsler={regelvarsler} onLukk={lukkInfoside} />
                </Senere>
              </main>
            )}

            {rute.side === 'grupper' && (
              <main className="scene scene--infoside">
                <Senere>
                  <Grupperside gruppe={rute.gruppe} fane={rute.fane} onLukk={lukkInfoside} />
                </Senere>
              </main>
            )}
            {flate && (
              <Suspense fallback={null}>
                <Gruppeflate key={flate.gruppe} {...flate} />
              </Suspense>
            )}

            {rute.side === 'forslag' && (
              <main className="scene scene--infoside">
                <FaginnholdskildeProvider kilde={faginnhold}>
                  <Senere>
                    <Forslagsside forslag={rute.forslag} fane={rute.fane} onLukk={lukkInfoside} />
                  </Senere>
                </FaginnholdskildeProvider>
              </main>
            )}

            {rute.side === 'personal' && personalbytte && (
              <main className="scene scene--infoside">
                <Senere>
                  <Kalenderbytte fagmiljo={personalbytte} gjeldende={synligeRettigheter.arbeidsfagmiljo} onLukk={lukkInfoside} />
                </Senere>
              </main>
            )}

            {rute.side === 'personal' && personal && !personalbytte && (
              <main className="scene scene--infoside">
                <Senere>
                  <Personalside
                    key={personal.id}
                    fagmiljo={personal}
                    fane={rute.fane}
                    dag={rute.dag}
                    foresporsel={rute.foresporsel}
                    onGaaTil={gaaTil}
                    onLukk={lukkInfoside}
                    onFinnesIkke={avvisPersonal}
                  />
                </Senere>
              </main>
            )}

            {rute.side === 'sok' && (
              <main className="scene scene--sokeside">
                <Sokeside
                  q={rute.q}
                  indeks={synligIndeks}
                  onKrev={sokeindeks.krev}
                  onProvIgjen={sokeindeks.provIgjen}
                  beskrivSide={beskrivSide}
                  onLukk={lukkInfoside}
                />
              </main>
            )}

            {/* Fortolkningen blir stående bak en åpen stoffside, så det
                brukeren har fylt inn, er der når hen kommer tilbake. Tastene dens
                gjelder bare mens den vises og fokus står i den eller ingen
                steder — se `tastenGjelderFortolkningen`. */}
            <Fortolkningsscene
              fortolkning={fortolkning}
              fortolkningSkjult={fortolkningSkjult}
              tilForsiden={tilForsiden}
              thcVisualisering={thcVisualisering}
            />

            {diskusjonsside && (
              <Suspense fallback={null}>
                <Diskusjonsmeny side={diskusjonsside} emne={diskusjonsemne} sider={sider} />
              </Suspense>
            )}
            <Chatmeny rute={rute} gaaTil={gaaTil} opp={opp} />
            <Chatvarselvakt brukerId={profil.id} />
            {/* Lenken fra QR-koden når en PC skal logges inn med mobilen (#757). */}
            <Mobilgodkjenningsvakt />
            {/* Vinduene hovedmenyen åpner under Apputvikling og Administrasjon. */}
            <Idelag />
            <Administrasjon />

            {endringsside && (
              <FaginnholdskildeProvider kilde={faginnhold}>
                <Innholdslogg
                  side={endringsside}
                  sidenavn={sidenavn}
                  leser={endringsloggleser}
                  admin={redigering.felles || redigering.lokalt}
                />
              </FaginnholdskildeProvider>
            )}

            {/* Endringsloggen, som åpnes fra bunnen av hovedmenyen. */}
            <Endringsloggvindu />

            {/* Kvitteringen ligger utenfor stegene, så den overlever stegbyttet. */}
            {flash && <CopyFlash key={flash.id} flash={flash} varighet={BLINK} />}
            {/* Blinket er visuelt; dette er den samme beskjeden for skjermlesere. */}
            <p className="kun-skjermleser" role="status">
              {flash ? 'Kommentaren er kopiert' : ''}
            </p>

            {/* Meldingen når en direktelenke ikke kunne åpnes. */}
            <Lenkemelding />
          </div>
        </VerktoytilgangProvider>
      </Direktelenkekilde>
    </ToppmenyKilde>
  )
  return (
    <RettigheterKilde verdi={synligeRettigheter} oppdater={oppdaterRettigheter} arbeidskontekst={rettighetskontekst}>
      <ForslagskildeProvider>{app}</ForslagskildeProvider>
    </RettigheterKilde>
  )
}
