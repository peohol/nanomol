/**
 * De felles aktivitetene i kalenderen (#701, §4.1 og §10.4 i
 * docs/personal-aktiviteter.md): en egen flate i hver visning, aldri en
 * medarbeiderrad, og uten å røre statusene, dekningen eller flyttingen.
 *
 * - **Dag:** en egen seksjon med synlig overskrift under medarbeiderne, med
 *   beskrivelsene og «Ny aktivitet» (ikke i fortiden); statusfiltrene
 *   gjelder ikke aktivitetene.
 * - **Uke og helår:** en egen rad øverst i rutenettet, alltid. Uka viser én
 *   eller to aktiviteter som piller og ellers ikon og antall per kategori
 *   (eller totalantallet når heller ikke det får plass); helåret
 *   totalantallet. «+» står også på dager med aktiviteter.
 * - **Måned:** det samme under datolinjen i hver dag, med «+» for en aktivitet
 *   skilt fra datolinjens «+» for en status.
 *
 * Den felles boblen (`kalender/Aktivitetsboble.tsx`) viser dagens aktiviteter
 * ved peker og fokus; en pille åpner aktiviteten, og en samlet indikator
 * dagslista (`kalender/Dagliste.tsx`). Formen i cellen står i
 * `kalender/komprimering.ts`.
 *
 * Vinduet og dagslista tas vare på over en oppdatering av appen med
 * fagmiljøet i navnet, og vinduet holder bare identiteten
 * (`Aktivitetsvindu`). En utført kommando står i kalenderens angreliste
 * (`useAktivitetsangring`).
 *
 * `Aktivitetskilde` henter forekomstene som angår den innloggede for
 * tidsrommet kalenderen viser, bare med funksjonen `personal-aktiviteter`,
 * og indekserer dem per dato én gang, så visningene slår opp en dag uten å
 * gå gjennom alle (A-AKT-09). Uten funksjonen, eller når databasen svarer
 * at den ikke finnes, vises ingenting av dette.
 */
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { sammenlignForekomster, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Personalgrunnlag } from '../grunnlag'
import { tidssoneFor } from '../kalender/data'
import { KIkon, Knapp } from '../kalender/deler'
import { useDagensDato } from '../kalender/klokke'
import { aktivitetslabel, useAktivitetsangring } from './angring'
import { AKTIVITETSFUNKSJON, endreAktivitet, hentAdministrasjon, type Kommandosvar } from './api'
import { Aktivitetsrad } from './Aktivitetsrad'
import { Aktivitetsvindu, delerAv, forekomstvalg, raden, type Aktivitetsvalg } from './Aktivitetsvindu'
import { useAktiviteter } from './hent'
import { omfangForEndring, tilLagring, utkastFraSerie } from './modell'
import { useAktivitetsboble } from './kalender/Aktivitetsboble'
import { Aktivitetsdag } from './kalender/Aktivitetsdag'
import { Dagliste } from './kalender/Dagliste'
import { Aktivitetskontekst, useAktivitetsflate, type Aktivitetsflate } from './kalender/flate'
import './kalender/kalenderaktiviteter.css'

export { useAktivitetsflate }

const TOM: readonly Aktivitetsforekomst[] = []

/**
 * Flytter forekomsten `f` til `start` (#828): raden med den siste revisjonen hentes, og forekomsten lagres med
 * den nye datoen og alt annet som før, bare den i en serie («Bare denne»), ellers hele.
 */
async function flyttForekomst(fagmiljo: string, f: Aktivitetsforekomst, start: IsoDate, iDag: IsoDate): Promise<Kommandosvar> {
  const { rot, opprinnelig } = delerAv(f.id)
  const serie = raden((await hentAdministrasjon(fagmiljo, f.dato, f.dato)).serier, rot, opprinnelig, f.dato)
  if (!serie) throw new Error('Aktiviteten kan ikke flyttes. Last kalenderen på nytt.')
  const utkast = { ...utkastFraSerie(serie, opprinnelig), start }
  const omfang = omfangForEndring(serie, opprinnelig, utkast, iDag).find((o) => o === 'bare_denne' || o === 'hele')
  if (!omfang) throw new Error('Aktiviteten er passert og kan ikke flyttes.')
  return endreAktivitet(fagmiljo, { serie: serie.id, revisjon: serie.revisjon }, omfang, opprinnelig, tilLagring(utkast, omfang))
}

/** Forekomstene per dato, også hver dag en forekomst over flere dager pågår. */
export function perDato(forekomster: readonly Aktivitetsforekomst[]): Map<IsoDate, Aktivitetsforekomst[]> {
  const m = new Map<IsoDate, Aktivitetsforekomst[]>()
  for (const f of [...forekomster].sort(sammenlignForekomster)) {
    for (let d = f.dato; d <= f.sluttdato; d = addDays(d, 1)) {
      const liste = m.get(d)
      if (liste) liste.push(f)
      else m.set(d, [f])
    }
  }
  return m
}

type Kildeprops = { fagmiljo: string; grunnlag: Personalgrunnlag; children: ReactNode }

/** Aktivitetene for kalenderen, bare med funksjonen; uten den hentes og lyttes det ikke på noe. */
export function Aktivitetskilde(props: Kildeprops) {
  const har = harFunksjon(useRettigheter(), AKTIVITETSFUNKSJON, props.fagmiljo)
  return har ? <Kilde {...props} /> : <>{props.children}</>
}

function Kilde({ fagmiljo, grunnlag, children }: Kildeprops) {
  const [tidsrom, settTidsrom] = useState<{ fra: IsoDate; til: IsoDate } | null>(null)
  const tilstand = useAktiviteter(fagmiljo, tidsrom?.fra ?? null, tidsrom?.til ?? null)
  const iDag = useDagensDato(useMemo(() => tidssoneFor(grunnlag, fagmiljo), [grunnlag, fagmiljo]))
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`kalenderaktiviteter/${fagmiljo}/vindu`, null)
  const [dagliste, settDagliste] = useBevart<IsoDate | null>(`kalenderaktiviteter/${fagmiljo}/dagliste`, null)
  const forekomster = tilstand.status === 'klar' ? tilstand.forekomster : TOM
  const indeks = useMemo(() => perDato(forekomster), [forekomster])
  const paDag = useCallback((dag: IsoDate) => indeks.get(dag) ?? TOM, [indeks])
  const vis = useCallback((fra: IsoDate, til: IsoDate) => settTidsrom((t) => (t?.fra === fra && t.til === til ? t : { fra, til })), [])
  const hentPaNytt = tilstand.hentPaNytt
  const endret = useCallback(() => void hentPaNytt(), [hentPaNytt])
  const { utfort, melding } = useAktivitetsangring(fagmiljo, endret)
  const flytt = useCallback(
    async (f: Aktivitetsforekomst, start: IsoDate) => {
      const svar = await flyttForekomst(fagmiljo, f, start, iDag)
      endret()
      utfort(svar, aktivitetslabel('Flyttet', f.tittel), 'Aktiviteten er flyttet.')
    },
    [fagmiljo, iDag, endret, utfort],
  )
  const verdi = useMemo<Aktivitetsflate>(
    () => ({ iDag, paDag, apne: settVindu, visDag: settDagliste, vis, flytt }),
    [iDag, paDag, vis, settVindu, settDagliste, flytt],
  )
  useAktivitetsboble(paDag)
  const lukk = useCallback(() => settVindu(null), [settVindu])
  if (tilstand.status === 'skjult') return <>{children}</>
  return (
    <Aktivitetskontekst.Provider value={verdi}>
      {children}
      {dagliste && !vindu && (
        <Dagliste
          dag={dagliste}
          iDag={iDag}
          forekomster={paDag(dagliste)}
          onApne={(f) => settVindu(forekomstvalg(f))}
          onNy={() => settVindu({ slag: 'ny', dato: dagliste })}
          onLukk={() => settDagliste(null)}
        />
      )}
      {vindu && <Aktivitetsvindu fagmiljo={fagmiljo} grunnlag={grunnlag} valg={vindu} onEndret={endret} onUtfort={utfort} onLukk={lukk} />}
      {melding}
    </Aktivitetskontekst.Provider>
  )
}

/**
 * Dagsvisningen: en egen seksjon under medarbeiderne, også uten aktiviteter,
 * med overskrift, beskrivelsene og «Ny aktivitet» for dagen fra i dag.
 */
export function AktiviteterForDag({ dag, iDag }: { dag: IsoDate; iDag: IsoDate }) {
  const flate = useAktivitetsflate()
  const id = useId()
  if (!flate) return null
  const liste = flate.paDag(dag)
  return (
    <section className="kalakt kalakt--dag" aria-labelledby={id}>
      <div className="kalakt__topp">
        <h3 className="dag__gruppenavn kalakt__overskrift" id={id}>
          <KIkon navn="aktiviteter" storrelse="ui" />
          Aktiviteter {liste.length ? <small>{liste.length}</small> : null}
        </h3>
        {dag >= iDag ? (
          <Knapp ikon="plus" variant="subtle" onClick={() => flate.apne({ slag: 'ny', dato: dag })}>
            Ny aktivitet
          </Knapp>
        ) : null}
      </div>
      {liste.length ? (
        <ul className="aktiviteter__liste kalakt__dagliste">
          {liste.map((f) => (
            <Aktivitetsrad key={f.id} forekomst={f} dag={dag} onApne={(x) => flate.apne(forekomstvalg(x))} />
          ))}
        </ul>
      ) : (
        <p className="kalakt__ingen">Ingen aktiviteter denne dagen.</p>
      )}
    </section>
  )
}

/**
 * Raden øverst i rutenettet for uka (piller eller kategorier) og helåret
 * (totalantallet, `kompakt`), alltid, så en ny aktivitet kan legges inn
 * også fra en tom dag. `klasse` gir cellene dagens klasser (`idag`,
 * `denne-uka`, `ukestart`), så markeringene i rutenettet gjelder raden.
 */
export function AktivitetsradRutenett({ dager, kompakt, klasse }: { dager: readonly IsoDate[]; kompakt?: boolean; klasse?: (dag: IsoDate) => string }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  return (
    <tr className={`kalakt kalakt--rad${kompakt ? ' kalakt--kompakt' : ''}`}>
      <th scope="row" className="radhode kalakt__hode">
        <span className="kalakt__hodenavn">
          <KIkon navn="aktiviteter" storrelse="ui" />
          <span className={kompakt ? 'kun-skjermleser' : undefined}>Aktiviteter</span>
        </span>
      </th>
      {dager.map((d) => (
        // Dagen tar imot en aktivitet som dras (#828), men ikke en status.
        <td key={d} className={klasse?.(d) || undefined} data-mal-aktivitet={d}>
          <Aktivitetsdag dag={d} form={kompakt ? 'ar' : 'uke'} />
        </td>
      ))}
    </tr>
  )
}

/** Måneden: aktivitetene under datolinjen i dagen, med «+» for en ny aktivitet fra i dag. */
export function AktiviteterIManed({ dag }: { dag: IsoDate }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  if (!flate.paDag(dag).length && dag < flate.iDag) return null
  return (
    <div className="kalakt kalakt--maned">
      <Aktivitetsdag dag={dag} form="maned" />
    </div>
  )
}
