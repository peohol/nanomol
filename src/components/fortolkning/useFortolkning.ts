import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Rettigheter } from '../../auth/rettigheter'
import { kanRedigereKodene, type Redigeringsrett } from '../../faginnhold/redigeringsrett'
import { klient } from '../../auth/klient'
import type { Faginnholdskilde } from '../stoffside/Faginnholdskilde'
import { useHentScenarioregler } from '../regler/Scenarioreglerkilde'
import { ruteAv } from '../Kopibevis'
import { filtrertPool } from '../../domain/analysemetoder'
import { erEtgAnalytt, etgTilfeller, type EtgAlternativ, type Etgtilfeller } from '../../domain/etg'
import type { Rute } from '../../domain/flytting'
import { fortolkningsnokkel, fortolkningsrute } from '../../domain/rute'
import { rusModulFor } from '../../domain/rus'
import { erThcAnalytt } from '../../domain/thc'
import { search } from '../../domain/search'
import { CUTOFF_NOKKEL, cutoffvalg, regelsettvalg, type Kommentarvalg } from '../../domain/valg'
import { analytterForFortolkning, referanseomraderI, type Analyttkatalog } from '../../domain/analyttkatalog'
import { lesScenarioregler, reglerForModul } from '../../faginnhold/scenarioregler'
import { thcReglerFra } from '../../faginnhold/thcregler'
import { lesBeUrinModell } from '../../katalog/beUrinModell'
import { useClipboard } from '../../hooks/useClipboard'
import { useCopyFlash } from '../../hooks/useCopyFlash'
import { useHenting } from '../../hooks/useHenting'
import { usePubliserteRegler } from '../../hooks/usePubliserteRegler'
import { digitToIndex, erBekreftelse, lagOverSiden, useKeyboard } from '../../hooks/useKeyboard'
import { lesPubliserteRegelsett } from '../../regler/kommentarer'
import { slaOpp } from '../../regler/publiserte'
import { useBevart } from '../../oppdatering/Bevaring'
import { roligOyeblikk } from '../../oppdatering/sider'
import { fortolkningsform, initialState, reducer, stageOf, type Action, type Stage } from '../../state'
import type { Analyte } from '../../types'
import type { Ruteveier } from '../../hooks/useRute'

/**
 * Kvitteringen for kopieringen, i millisekunder.
 *
 * `BLINK` er hele blinket. `STEGBYTTE` er hvor lenge båndknappene blir stående
 * etterpå, så blinket rekker å starte ved knappen som ble brukt før limsteget
 * overtar; resten av blinket går der. Begge er korte med vilje — kvitteringen
 * skal rekke å bli sett uten å legge seg i veien for neste svar.
 *
 * `STEGBYTTE` holder bare igjen bildet. Tilstanden går videre med én gang
 * kommentaren er kopiert, slik at et tastetrykk i mellomtiden gjør det samme
 * som ellers i limsteget i stedet for å falle på gulvet.
 */
export const BLINK = 500
const INGEN_ALTERNATIVER: EtgAlternativ[] = []
const STEGBYTTE = 130

/** Enter og mellomrom skal ikke både trykke en fokusert knapp og utløse stegets handling. */
function buttonHasFocus(): boolean {
  return document.activeElement?.tagName === 'BUTTON'
}

/**
 * Fortolkningsflyten: tilstandsmaskinen, reglene den fortolker med,
 * tastaturet og kopieringen.
 *
 * Tilstanden står i `useBevart('fortolkning', …)` og overlever både sidebytte
 * og en oppdatering av appen. Kroken kalles av arbeidsflaten (`src/App.tsx`),
 * som holder fortolkningen montert bak de andre sidene
 * (`Fortolkningsscene`), så arbeidet ikke går tapt når brukeren slår
 * opp noe.
 */
export function useFortolkning({
  katalog,
  rettigheter,
  arbeidskontekst,
  faginnhold,
  rute,
  gaaTil,
  redigering,
}: {
  /** Fagmiljøets analyttkatalog, med alt fortolkningen kan fortolke. */
  katalog: Analyttkatalog
  rettigheter: Rettigheter
  /** Fagmiljøet fortolkningen gjelder (`arbeidskontekst`). */
  arbeidskontekst: string | null
  faginnhold: Faginnholdskilde
  rute: Ruteveier[0]
  gaaTil: Ruteveier[1]
  redigering: Redigeringsrett
}) {
  // Fortolkningen overlever en oppdatering av appen, med analytten lest tilbake etter koden.
  const fortolkningsformen = useMemo(() => fortolkningsform(katalog.fortolkninger), [katalog])
  // Analyttene etter nøkkelen fortolkningssiden deres har i adressen.
  const analyttEtterNokkel = useMemo(
    () => new Map(katalog.fortolkninger.map((a) => [fortolkningsnokkel(a.kode), a])),
    [katalog],
  )
  const [state, setState] = useBevart('fortolkning', initialState, fortolkningsformen)
  const dispatch = useCallback((action: Action) => setState((forrige) => reducer(forrige, action)), [setState])
  const [failedCopy, setFailedCopy] = useState<string | null>(null)
  const copy = useClipboard()
  const { flash, show } = useCopyFlash(BLINK)
  /**
   * Steget bildet henger igjen i mens kvitteringen starter der knappen sto —
   * det steget kopieringen gikk ut fra. `null` når ingenting dveler. Se
   * `STEGBYTTE` og `vist`.
   */
  const [dveler, setDveler] = useState<Stage | null>(null)
  const stegbytte = useRef<number>()
  /** Ruten båndknappen sto i — beviset i limsteget flyter opp fra den. */
  const [bevisFra, setBevisFra] = useState<Rute | null>(null)

  const stage = stageOf(state)
  // Kopieringen svarer først etter en tur innom nettleseren, og skal legge
  // kvitteringen i det steget den gikk ut fra. Refen holder det steget uten å
  // binde `kopierOgGaaVidere` til en ny utgave for hver rendring.
  const staaende = useRef(stage)
  staaende.current = stage
  // Søket dekker alt fagmiljøet kan fortolke, og filteret på hovedsiden
  // smalner inn hva det kan finne.
  const pool = useMemo(
    () => filtrertPool(katalog.fortolkninger, state.metodefilter),
    [katalog, state.metodefilter],
  )

  // Fortolkningsreglene databasen gir, er fagmiljøets fortolkningen gjelder
  // (arbeidskonteksten, P4b). Byttes det, også til ingen, tømmes reglene før de nye hentes.
  const regelkontekst = arbeidskontekst
  const regelfagmiljo = rettigheter.arbeidsfagmiljo?.navn ?? null
  // Reglene rusmiddelmodulene fortolkes med, hentet én gang for hele appen.
  const scenarioregler = useHentScenarioregler(
    useCallback(() => lesScenarioregler(klient()), []),
    regelkontekst,
  )
  const hits = useMemo(() => search(state.query, pool), [state.query, pool])
  // Tilfellene EtG-modulen velger mellom: scenariene i modulens regelsett.
  const etgtilfeller = useMemo<Etgtilfeller | null>(() => {
    const analytt = state.analyte
    if (!analytt?.modul || !erEtgAnalytt(analytt)) return null
    const modul = { id: analytt.modul.id, navn: analytt.navn }
    return etgTilfeller(analytt, reglerForModul(scenarioregler.tilstand, modul, scenarioregler.provIgjen, regelfagmiljo))
  }, [state.analyte, scenarioregler, regelfagmiljo])
  const etgAlternativer = etgtilfeller?.status === 'klar' ? etgtilfeller.alternativer : INGEN_ALTERNATIVER

  // Fortolkningsreglene er de publiserte regelsettene i databasen, hentet
  // når appen åpnes. Referanseområdet for hver analytt står i fagmiljøets
  // egen katalog. Steg 2 og tastene bruker det som gjelder analytten.
  const hentRegler = useCallback(
    async () => ({ regelsett: await lesPubliserteRegelsett(faginnhold.leser), referanseomrader: referanseomraderI(katalog) }),
    [faginnhold.leser, katalog],
  )
  const regler = usePubliserteRegler(hentRegler, regelkontekst)

  // THC-syremodulen fortolker med regelsettet og tekstene som er publisert.
  const thc = useHenting(
    useCallback(() => faginnhold.leser.lesThcRegelsett('publisert'), [faginnhold.leser]),
    regelkontekst,
  )
  const { hentPaNytt: hentThcPaNytt } = thc
  const thcRegler = useMemo(
    () => thcReglerFra(thc.tilstand, hentThcPaNytt, regelfagmiljo),
    [thc.tilstand, hentThcPaNytt, regelfagmiljo],
  )
  // Modellen for benzoylekgonin i urin hentes av modulen selv, når den åpnes.
  const hentBeUrinModell = useCallback(() => lesBeUrinModell(klient()), [])
  const regeloppslag = useMemo(
    () => (state.analyte ? slaOpp(regler.tilstand, state.analyte.kode) : null),
    [regler.tilstand, state.analyte],
  )
  const regelsett = regeloppslag?.status === 'klar' ? regeloppslag.regelsett : null
  const valgene = useMemo(() => (regelsett ? regelsettvalg(regelsett) : []), [regelsett])
  const { hentPaNytt } = regler

  // Etter en publisering i redigeringen bruker fortolkningen de nye reglene med en gang.
  const { provIgjen: hentScenarioreglerPaNytt } = scenarioregler
  const reglerPublisert = useCallback(() => {
    hentPaNytt()
    hentThcPaNytt()
    hentScenarioreglerPaNytt()
  }, [hentPaNytt, hentThcPaNytt, hentScenarioreglerPaNytt])

  // Tilstandsmaskinen trenger alternativene det nye søket gir for å se om det
  // smalner inn til én analytt, så søket kjøres her og ikke først når steget
  // tegnes opp. Datasettet er lite nok til at det ikke merkes.
  const setQuery = useCallback(
    (value: string) => {
      const matches = search(value, pool).map((hit) => hit.analyte)
      dispatch({ type: 'sett-sok', value, matches })
    },
    [pool],
  )

  const slippBildet = useCallback(() => {
    window.clearTimeout(stegbytte.current)
    setDveler(null)
  }, [])

  /**
   * Kopierer kommentaren knappen bærer og går videre til limsteget.
   *
   * Knappen står i bildet bare så lenge steget foran vises, enten den ble
   * klikket eller valgt med et tastetrykk. Blinket legges der den står nå, og
   * ruten følger med til limsteget, der beviset flyter opp fra den. Veien er
   * den samme for konsentrasjonsbåndene, for cut-off-valget og for EtG og
   * EtS.
   */
  const kopierOgGaaVidere = useCallback(
    async (tekst: string, velger: string, videre: Action) => {
      if (!(await copy(tekst))) {
        setFailedCopy(tekst)
        return
      }
      setFailedCopy(null)
      const knapp = document.querySelector(velger)
      show(knapp)
      setBevisFra(ruteAv(knapp))
      dispatch(videre)
      setDveler(staaende.current)
      window.clearTimeout(stegbytte.current)
      stegbytte.current = window.setTimeout(() => setDveler(null), STEGBYTTE)
    },
    [copy, show],
  )

  const kopierValg = useCallback(
    (valg: Kommentarvalg) =>
      kopierOgGaaVidere(valg.kommentar, `[data-band="${valg.key}"]`, {
        type: 'velg-band',
        key: valg.key,
      }),
    [kopierOgGaaVidere],
  )

  /**
   * Et valg i steg 2. De fleste kopierer kommentaren med én gang; cut-off-valget
   * går innom kontrollspørsmålet først, siden funnet må være bekreftet av
   * laboratoriet før kommentaren gjelder.
   */
  const velgValg = useCallback(
    (valg: Kommentarvalg) => {
      if (valg.key === CUTOFF_NOKKEL) {
        dispatch({ type: 'spor', kontroll: 'cutoff' })
        return
      }
      void kopierValg(valg)
    },
    [kopierValg],
  )

  /** Hovedkommentaren for tilfellet kopieres straks; resten hører til limsteget. */
  const pickEtg = useCallback(
    (alternativ: EtgAlternativ) => {
      const forste = alternativ.plasseringer[0]
      if (!forste) return
      return kopierOgGaaVidere(forste.tekst, `[data-etg="${alternativ.id}"]`, {
        type: 'velg-etg',
        valg: alternativ.id,
      })
    },
    [kopierOgGaaVidere],
  )

  const back = useCallback(() => {
    slippBildet()
    setFailedCopy(null)
    dispatch({ type: 'tilbake' })
  }, [slippBildet])

  const velgAnalytt = useCallback(
    (analyte: Analyte) => {
      slippBildet()
      setFailedCopy(null)
      dispatch({ type: 'velg-analytt', analyte })
    },
    [slippBildet],
  )

  /**
   * Fortolkningen av en analytt har sin egen adresse (`#/fortolkning/<nøkkel>`),
   * og adressen og analytten følger hverandre. Velges en analytt i appen, går
   * adressen dit, så tilbakeknappen i nettleseren går til der man var. Endres
   * adressen utenfra — tilbake- og framknappen, et bokmerke, en lenke fra et
   * varsel — åpnes analytten den peker på, eller søket når den ikke peker på
   * noen. Det gjelder også når brukeren kommer til søket (`#/fortolkning`) fra
   * en annen side, som forsiden eller menyen: da åpnes søket, og analytten som
   * sto, ligger igjen i historikken. Ved oppstart vinner adressen når den har
   * en analytt; ellers skrives den om til analytten som alt er åpen
   * (fortolkningen overlevde en oppdatering av appen).
   */
  const analyttnokkel = state.analyte ? fortolkningsnokkel(state.analyte.kode) : undefined
  const startet = useRef(false)
  const forrigeAdresse = useRef<string | null>(null)
  const forrigeAnalytt = useRef(analyttnokkel)
  useEffect(() => {
    const oppstart = !startet.current
    startet.current = true
    const adresseEndret = !oppstart && forrigeAdresse.current !== (rute.side === 'fortolkning' ? (rute.analytt ?? '') : null)
    const analyttEndret = analyttnokkel !== forrigeAnalytt.current
    forrigeAdresse.current = rute.side === 'fortolkning' ? (rute.analytt ?? '') : null
    forrigeAnalytt.current = analyttnokkel
    if (rute.side !== 'fortolkning' || rute.analytt === analyttnokkel) return
    if ((oppstart && rute.analytt) || (adresseEndret && !analyttEndret)) {
      const analytt = rute.analytt ? analyttEtterNokkel.get(rute.analytt) : undefined
      if (analytt) velgAnalytt(analytt)
      else if (rute.analytt) gaaTil(fortolkningsrute(state.analyte?.kode), { erstatt: true })
      else {
        slippBildet()
        setFailedCopy(null)
        dispatch({ type: 'forlat-analytt' })
      }
      return
    }
    gaaTil(fortolkningsrute(state.analyte?.kode), { erstatt: oppstart })
  }, [rute, analyttnokkel, state.analyte, velgAnalytt, gaaTil, slippBildet, dispatch, analyttEtterNokkel])

  // Analyttene fortolkningen gjelder, for «Foreslå endring» i reglene og redigeringsretten.
  const fortolkningsanalytter = useMemo(
    () => (state.analyte ? analytterForFortolkning(state.analyte, katalog) : []),
    [state.analyte, katalog],
  )
  /**
   * Fortolkningen har regler og kommentarer: en modul med scenarioregler,
   * THC-syre, eller en kode med et publisert regelsett. EtG og EtS har ingen.
   * Alle kan foreslå endringer i dem. Administratorene kan redigere dem, og en
   * redaktør for ett regelsett bare fortolkningen for kodene i det.
   */
  const harRegler = useMemo(() => {
    const analytt = state.analyte
    if (!analytt) return false
    if (rusModulFor(analytt) || erThcAnalytt(analytt)) return true
    const { tilstand } = regler
    return tilstand.status === 'klar' && fortolkningsanalytter.some((a) => tilstand.etterKode.has(a.kode))
  }, [state.analyte, regler, fortolkningsanalytter])
  const kanRedigeres = useMemo(
    () =>
      harRegler &&
      !!state.analyte &&
      kanRedigereKodene(redigering, [state.analyte.kode, ...fortolkningsanalytter.map((a) => a.kode)]),
    [harRegler, redigering, state.analyte, fortolkningsanalytter],
  )

  const settMetodefilter = useCallback((metode: string | null) => {
    dispatch({ type: 'sett-metodefilter', metode })
  }, [])

  const reset = useCallback(() => {
    slippBildet()
    setFailedCopy(null)
    dispatch({ type: 'nullstill' })
    // En fortolkning som er nullstilt, har ingenting å miste.
    roligOyeblikk()
  }, [slippBildet])

  useEffect(() => () => window.clearTimeout(stegbytte.current), [])

  /**
   * Valget kontrollsteget spør om. Det leses av regelsettet og ikke av
   * spørsmålet som står, så bildet kan bli stående det korte øyeblikket etter
   * at spørsmålet er besvart — se `dveler`.
   */
  const kontrollvalg = useMemo(() => (regelsett ? cutoffvalg(regelsett) : null), [regelsett])

  /** Ja: kommentaren kopieres, og flyten går videre som ellers. */
  const bekreftKontroll = useCallback(() => {
    if (!state.kontroll || !kontrollvalg) return
    void kopierValg(kontrollvalg)
  }, [state.kontroll, kontrollvalg, kopierValg])

  /**
   * Alt + 1, Alt + 2 osv. setter filteret på hver sin analysemetode, i den
   * rekkefølgen filterraden viser dem. Alt + 0 velger «Alle»: null hører ikke
   * til noen metode, og står derfor for «ingen av dem».
   *
   * Snarveien ligger utenom `useKeyboard`, som med vilje slipper alle
   * modifikatorkombinasjoner gjennom til nettleseren. Den leser `event.code`
   * og ikke `event.key`, siden Alt gjør om tegnet på flere tastaturoppsett —
   * det er den fysiske talltasten som gjelder.
   *
   * Ligger et lag over siden (`lagOverSiden`), hviler snarveien: endringsloggen
   * fanger tastaturet for seg, sidemenyen — stoffregisteret — filtrerer ikke
   * søket, og i fagsøket og diskusjonene skriver Alt + et tall et tegn (som en klamme)
   * på flere tastaturoppsett.
   */
  useEffect(() => {
    function paaTast(event: KeyboardEvent) {
      if (!event.altKey || event.ctrlKey || event.metaKey) return
      const truffet = /^Digit(\d)$/.exec(event.code)
      if (!truffet?.[1]) return
      const tall = Number(truffet[1])
      if (tall > katalog.metoder.length || lagOverSiden()) return
      event.preventDefault()
      dispatch({
        type: 'sett-metodefilter',
        metode: tall === 0 ? null : (katalog.metoder[tall - 1]?.kode ?? null),
      })
    }
    window.addEventListener('keydown', paaTast)
    return () => window.removeEventListener('keydown', paaTast)
  }, [katalog, dispatch])

  // Enter og mellomrom bekrefter det samme, overalt i appen.
  const confirm = useCallback(
    (event: KeyboardEvent) => {
      if (buttonHasFocus()) return
      if (stage === 'search') {
        // Bare når det ikke er noe å velge mellom. Ellers får mellomrom
        // skrives inn i søkefeltet som vanlig. Det ene alternativet velger som
        // regel seg selv i det søket smalner inn til det; her står det igjen
        // fordi brukeren nettopp kom tilbake fra den analytten.
        if (hits.length !== 1 || !hits[0]) return
        event.preventDefault()
        dispatch({ type: 'velg-analytt', analyte: hits[0].analyte })
      } else if (stage === 'paste') {
        // Mellomrom skal ikke avslutte fra et sted der tasten alt har en jobb
        // — som feltet for manuell kopiering, der teksten skal kunne markeres
        // og kopieres i fred.
        if (!erBekreftelse(event)) return
        event.preventDefault()
        reset()
      }
    },
    [stage, hits, reset],
  )

  useKeyboard({
    Escape: (e) => {
      e.preventDefault()
      back()
    },
    Enter: confirm,
    ' ': confirm,

    ...Object.fromEntries(
      '0123456789'.split('').map((digit) => [
        digit,
        (e: KeyboardEvent) => {
          const index = digitToIndex(digit)
          if (index === null) return

          if (stage === 'search' && state.query !== '') {
            const hit = hits[index]
            if (!hit) return
            e.preventDefault()
            dispatch({ type: 'velg-analytt', analyte: hit.analyte })
          } else if (stage === 'band') {
            const valg = valgene[index]
            if (!valg) return
            e.preventDefault()
            velgValg(valg)
          } else if (stage === 'kontroll') {
            // 1 er ja, 2 er nei — i den rekkefølgen knappene står.
            const svar = [bekreftKontroll, back][index]
            if (!svar) return
            e.preventDefault()
            svar()
          } else if (stage === 'etg') {
            const alternativ = etgAlternativer[index]
            if (!alternativ) return
            e.preventDefault()
            void pickEtg(alternativ)
          } else if (stage === 'paste') {
            // Alle sifre avslutter, slik at man kan bruke samme talltast som i
            // forrige bilde for å komme raskt videre.
            e.preventDefault()
            reset()
          }
        },
      ]),
    ),
  })

  const valgtValg = state.bandKey ? valgene.find((v) => v.key === state.bandKey) : undefined
  const rusModul = state.analyte ? rusModulFor(state.analyte) : undefined
  const etgAlternativ = state.etgValg ? etgAlternativer.find((a) => a.id === state.etgValg) : undefined
  // Et valgt tilfelle reglene ikke har: mens de hentes eller ikke kunne
  // hentes, vises valget av tilfelle med statusen deres, og har de det ikke
  // (lenger), for eksempel etter en oppdatering, velges det på nytt.
  const etgValgUtenTilfelle = state.etgValg !== null && !etgAlternativ
  useEffect(() => {
    if (etgValgUtenTilfelle && etgtilfeller?.status === 'klar') dispatch({ type: 'velg-etg', valg: null })
  }, [etgValgUtenTilfelle, etgtilfeller, dispatch])

  /**
   * Steget som vises. Det henger etter `stage` i det korte øyeblikket knappene
   * i steget foran blir stående, så kvitteringen rekker å starte der knappen
   * sto. Tastene følger `stage` og venter ikke på bildet.
   */
  const vist = dveler ?? stage

  return {
    state,
    vist,
    hits,
    failedCopy,
    regelfagmiljo,
    regelkontekst,
    regeloppslag,
    valgene,
    kontrollvalg,
    thcRegler,
    scenarioregler,
    etgtilfeller,
    etgAlternativ,
    etgValgUtenTilfelle,
    rusModul,
    valgtValg,
    bevisFra,
    flash,
    copy,
    show,
    hentPaNytt,
    hentBeUrinModell,
    reglerPublisert,
    fortolkningsanalytter,
    harRegler,
    kanRedigeres,
    settMetodefilter,
    setQuery,
    velgAnalytt,
    velgValg,
    bekreftKontroll,
    pickEtg,
    back,
    reset,
  }
}

/** Fortolkningen slik {@link useFortolkning} gir den: tilstanden, det som vises, og handlingene. */
export type Fortolkning = ReturnType<typeof useFortolkning>
