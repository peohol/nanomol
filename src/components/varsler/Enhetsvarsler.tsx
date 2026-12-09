import { Suspense, useEffect, useId, useMemo, useState } from 'react'
import { useProfil } from '../../auth/okt'
import { useArbeidskontekst, useRettigheter } from '../../auth/rettigheter'
import { chatvarsler as standard } from '../../chatvarsler/api'
import { IKKE_PROVEVARSEL, type Chatvarsler, type Varseltilstand } from '../../chatvarsler/enhet'
import { VARSELFORMAL } from '../../enhetsvarsler/formal'
import { enhetslager, formallager, FORMALTJENESTE, INGEN_ENHET, INGEN_FORMAL, type Formaltjeneste } from '../../enhetsvarsler/lager'
import { useDeltlager } from '../../hooks/deltlager'
import { Bryter } from '../Bryter'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Uavklartevarsler } from './Uavklartevarsler'
import { APPNAVN } from '@delt/identitet'

export type { Formaltjeneste } from '../../enhetsvarsler/lager'

/** Hva varslene viser (#805, docs/chatvarsler.md, «Hva varselet viser»). */
export const LASESKJERM = 'Varslene sier hva de gjelder, som hvem som har skrevet, men aldri hva som står i en melding. De kan vises på låseskjermen.'

/** Hva bryteren for enheten betyr, og hvorfor den er låst når den er det. */
export const VARSELTEKST: Record<Varseltilstand, string> = {
  pa: `Du får varsler her om det du har valgt under. ${LASESKJERM}`,
  av: `Ingen varsler på denne enheten. ${LASESKJERM}`,
  blokkert: `Varsler er blokkert for ${APPNAVN} i nettleseren. Tillat varsler for siden i nettleserens innstillinger, og prøv igjen.`,
  hjemskjerm:
    `På iPhone og iPad: legg ${APPNAVN} til på Hjem-skjermen (Del → Legg til på Hjem-skjerm), åpne appen derfra og slå på varsler her.`,
  ustottet: `Denne nettleseren kan ikke vise varsler fra ${APPNAVN}.`,
}

/** Hvor appen kjører: i en fane i nettleseren, eller installert (lagt til på startskjermen). */
export type Visningsform = 'fane' | 'installert'

/** `installert` når appen er åpnet fra startskjermen (`display-mode: standalone`). */
export function visningsform(vindu: Pick<Window, 'matchMedia'> = window): Visningsform {
  return vindu.matchMedia?.('(display-mode: standalone)').matches ? 'installert' : 'fane'
}

/**
 * Android viser varsler fra nettsider bare øverst i varsellisten til brukeren
 * slår på «sprettopp» for kategorien varslene kommer i. Det kan ikke appen
 * gjøre (docs/chatvarsler.md, «Tydelige varsler på Android»). I en fane
 * kommer de fra nettleseren, i nettstedets egen kategori (`vert`), og
 * innstillingen for hele nettleseren er ikke nok. Installert kommer de fra
 * appen (APPNAVN), med sine egne appvarsler.
 */
export function androidTydelig(form: Visningsform, vert: string): string {
  const start = 'Send et prøvevarsel, hold fingeren på det og trykk Innstillinger.'
  const valg = '«Vis som sprettoppmelding» (på noen telefoner «Sprettopp», «Vis på skjermen» eller «Pop-up»)'
  return form === 'installert'
    ? `På Android dukker varslene opp på skjermen først når du slår det på for ${APPNAVN}. ${start} Slå på ${valg}, også under Varselskategorier hvis den finnes.`
    : `På Android dukker varslene opp på skjermen først når du slår det på for ${vert}. Det holder ikke at det er på for nettleseren. ${start} Åpne Varselskategorier, velg ${vert} og slå på ${valg}.`
}

/**
 * Tilgangskonteksten formålene gjelder: arbeidsfagmiljøet og funksjonene.
 * Endres den, hentes formålene på nytt, så et formål man har mistet, ikke
 * blir stående.
 */
export function useTilgangskontekst(): string {
  const kontekst = useArbeidskontekst()
  const { funksjoner } = useRettigheter()
  return useMemo(
    () => [kontekst ?? '', ...funksjoner.map((f) => `${f.funksjon}@${f.fagmiljo}`).sort()].join('|'),
    [kontekst, funksjoner],
  )
}

/**
 * «Varsler på denne enheten» øverst i varselinnstillingene
 * (docs/enhetsvarsler.md): bryteren for enheten, og under den hva man vil ha
 * varsel om, ett valg per formål man har (som «Chatmeldinger»). Bryteren
 * gjelder bare nettleseren den slås på i; valgene under gjelder alle enhetene
 * man har slått på. Vises ikke når man ikke har noe formål. Kalenderen viser
 * sine to formål på egen måte i «Mine vakter» (`Kalendervarsler`), med de
 * samme lagrene.
 */
export function Enhetsvarsler({
  varsler = standard,
  tjeneste = FORMALTJENESTE,
}: {
  varsler?: Chatvarsler | null
  tjeneste?: Formaltjeneste
}) {
  const bruker = useProfil().id
  const kontekst = useTilgangskontekst()
  // Det samme lageret som de andre stedene valgene vises (`enhetsvarsler/lager.ts`).
  const lager = useMemo(() => formallager(tjeneste, bruker, ''), [tjeneste, bruker])
  useEffect(() => lager.kontekst(kontekst), [lager, kontekst])
  const { valg, feil, henterPaNytt } = useDeltlager(lager, INGEN_FORMAL)
  const id = useId()

  // Uten valgene (de kunne ikke hentes på nytt) vises bare feilen og «Prøv igjen».
  if (!valg?.length && !(valg === null && feil)) return null

  return (
    <section className="varselinnstillinger__gruppe enhetsvarsler" aria-labelledby={`${id}-tittel`} aria-busy={henterPaNytt}>
      <h3 id={`${id}-tittel`} className="varselinnstillinger__overskrift">
        <span className="varselinnstillinger__ikon" aria-hidden="true">
          <Ikon navn="skjerm" storrelse="ui" />
        </span>
        På denne enheten
      </h3>
      <ul className="varselinnstillinger__liste">
        <li className="varselinnstilling">
          <Enhetsbryter varsler={varsler} />
        </li>
        {valg?.map(({ formal, pa }) => {
          const { tittel, forklaring, Innstillinger } = VARSELFORMAL[formal]!
          return (
            <li key={formal} className="varselinnstilling">
              <Bryter pa={pa} laast={henterPaNytt} onEndre={(ny) => void lager.endre(formal, ny)}>
                <span className="varselinnstilling__tittel">{tittel}</span>
                <span className="varselinnstilling__forklaring">{forklaring}</span>
              </Bryter>
              {pa && Innstillinger && (
                <Suspense fallback={null}>
                  <Innstillinger />
                </Suspense>
              )}
            </li>
          )
        })}
      </ul>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
      {valg === null && (
        <div>
          <Button variant="kant" onClick={() => lager.provIgjen()}>
            Prøv igjen
          </Button>
        </div>
      )}
    </section>
  )
}

/**
 * Bryteren for selve enheten (docs/chatvarsler.md, «Abonnementet»): av til den
 * enkelte slår den på, og bare for nettleseren den slås på i.
 */
export function Enhetsbryter({ varsler = standard }: { varsler?: Chatvarsler | null }) {
  const bruker = useProfil().id
  // Det samme lageret for alle brytere for enheten som vises samtidig (`enhetsvarsler/lager.ts`).
  const lager = useMemo(() => (varsler ? enhetslager(varsler, bruker, '') : null), [varsler, bruker])
  const vist = useDeltlager(lager, INGEN_ENHET)
  const { lagrer, feil } = vist
  const tilstand = varsler ? vist.tilstand : 'ustottet'

  if (tilstand === null) return null
  const kanEndres = lager !== null && (tilstand === 'pa' || tilstand === 'av')

  return (
    <>
      <Bryter pa={tilstand === 'pa'} laast={lagrer || !kanEndres} onEndre={(ny) => void lager?.endre(ny)}>
        <span className="varselinnstilling__tittel">Varsler på denne enheten</span>
        <span className="varselinnstilling__forklaring">{VARSELTEKST[tilstand]}</span>
      </Bryter>
      {tilstand === 'pa' && varsler?.android() && <Provevarsel varsler={varsler} />}
      <Uavklartevarsler konto={bruker} varsler={varsler} />
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
    </>
  )
}

/** Hjelpen på Android: forklaringen for fanen eller den installerte appen, og prøvevarselet (`androidTydelig`). */
function Provevarsel({ varsler }: { varsler: Chatvarsler }) {
  const [sender, setSender] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  const send = async () => {
    setSender(true)
    setFeil(null)
    try {
      await varsler.provevarsel()
    } catch {
      setFeil(IKKE_PROVEVARSEL)
    } finally {
      setSender(false)
    }
  }
  return (
    <div className="varselinnstilling__provevarsel">
      <p className="varselinnstilling__forklaring">{androidTydelig(visningsform(), window.location.host)}</p>
      <Button variant="kant" disabled={sender} onClick={() => void send()}>
        Send et prøvevarsel
      </Button>
      {feil && (
        <p className="skjemafeil" role="alert">
          {feil}
        </p>
      )}
    </div>
  )
}
