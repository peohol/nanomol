/**
 * De felles aktivitetene i kalenderen (#701, B4, §4.1 i
 * docs/personal-aktiviteter.md): en egen flate i hver visning, aldri en
 * medarbeiderrad, og uten å røre statusene, dekningen eller flyttingen.
 *
 * - **Dag:** en egen seksjon med ikon, tittel og tid, «Ny aktivitet» for
 *   dagen, og vinduet med hele beskrivelsen.
 * - **Uke og helår:** en egen rad øverst i rutenettet, alltid, med titlene i
 *   uka og antallet i helåret; forklaringen (`data-hint`) og et trykk viser
 *   lista. En tom dag fra i dag har «+» for en ny aktivitet den dagen.
 * - **Måned:** titlene under datolinjen i hver dag, og «+» i en tom dag fra
 *   i dag.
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
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { aktivitetstid, sammenlignForekomster, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { addDays } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { harFunksjon, useRettigheter } from '../../auth/rettigheter'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import type { Personalgrunnlag } from '../grunnlag'
import { tidssoneFor } from '../kalender/data'
import { KIkon, Knapp } from '../kalender/deler'
import { useDagensDato } from '../kalender/klokke'
import { dato } from '../kalender/visning'
import { useAktivitetsangring } from './angring'
import { AKTIVITETSFUNKSJON } from './api'
import { Aktivitetsrad } from './Aktivitetsrad'
import { Aktivitetsvindu, forekomstvalg, type Aktivitetsvalg } from './Aktivitetsvindu'
import { useAktiviteter } from './hent'
import { kategoriikon } from './visning'
import './aktiviteter.css'

interface Aktivitetsflate {
  /** I dag i fagmiljøets tidssone: en ny aktivitet kan legges inn fra da. */
  iDag: IsoDate
  /** Forekomstene som pågår på datoen, i fast rekkefølge. */
  paDag: (dag: IsoDate) => readonly Aktivitetsforekomst[]
  apne: (v: Aktivitetsvalg) => void
  /** Lista for en dag (uke og helår), med åpning av hver. */
  visDag: (dag: IsoDate) => void
  /** Tidsrommet kalenderen viser; hentes når det endres. */
  vis: (fra: IsoDate, til: IsoDate) => void
}

const TOM: readonly Aktivitetsforekomst[] = []
const Kontekst = createContext<Aktivitetsflate | null>(null)

/** Aktivitetene i kalenderen, eller `null` uten funksjonen. */
export const useAktivitetsflate = () => useContext(Kontekst)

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
  const vis = useCallback((fra: IsoDate, til: IsoDate) => settTidsrom((t) => (t?.fra === fra && t.til === til ? t : { fra, til })), [])
  const hentPaNytt = tilstand.hentPaNytt
  const verdi = useMemo<Aktivitetsflate>(
    () => ({
      iDag,
      paDag: (dag) => indeks.get(dag) ?? TOM,
      apne: settVindu,
      visDag: settDagliste,
      vis,
    }),
    [iDag, indeks, vis, settVindu, settDagliste],
  )
  const endret = useCallback(() => void hentPaNytt(), [hentPaNytt])
  const { utfort, melding } = useAktivitetsangring(fagmiljo, endret)
  const lukk = useCallback(() => settVindu(null), [settVindu])
  if (tilstand.status === 'skjult') return <>{children}</>
  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {dagliste && !vindu && (
        <Dagliste
          dag={dagliste}
          iDag={iDag}
          forekomster={verdi.paDag(dagliste)}
          onApne={(f) => settVindu(forekomstvalg(f))}
          onNy={() => settVindu({ slag: 'ny', dato: dagliste })}
          onLukk={() => settDagliste(null)}
        />
      )}
      {vindu && <Aktivitetsvindu fagmiljo={fagmiljo} grunnlag={grunnlag} valg={vindu} onEndret={endret} onUtfort={utfort} onLukk={lukk} />}
      {melding}
    </Kontekst.Provider>
  )
}

/** Lista for en dag fra uka eller helåret: hver aktivitet åpnes, og en ny kan lages for dagen. */
function Dagliste({
  dag,
  iDag,
  forekomster,
  onApne,
  onNy,
  onLukk,
}: {
  dag: IsoDate
  iDag: IsoDate
  forekomster: readonly Aktivitetsforekomst[]
  onApne: (f: Aktivitetsforekomst) => void
  onNy: () => void
  onLukk: () => void
}) {
  return (
    <Modallag apen tittel="Aktiviteter" meta={dato.langAar(dag)} ikon="kalender" onLukk={onLukk}>
      {forekomster.length ? (
        <ul className="aktiviteter__liste">
          {forekomster.map((f) => (
            <Aktivitetsrad key={f.id} forekomst={f} onApne={onApne} />
          ))}
        </ul>
      ) : (
        <p className="oppsummering__tom">Ingen aktiviteter denne dagen.</p>
      )}
      {dag >= iDag ? (
        <div className="aktiviteter__ny">
          <Knapp ikon="aktiviteter" onClick={onNy}>
            Ny aktivitet
          </Knapp>
        </div>
      ) : null}
    </Modallag>
  )
}

/** Dagsvisningen: en egen seksjon over medarbeiderne, også uten aktiviteter, med «Ny aktivitet» for dagen. */
export function AktiviteterForDag({ dag, iDag }: { dag: IsoDate; iDag: IsoDate }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  const liste = flate.paDag(dag)
  return (
    <section className="kalakt kalakt--dag" aria-label="Aktiviteter">
      {liste.length ? (
        <ul className="aktiviteter__liste">
          {liste.map((f) => (
            <Aktivitetsrad key={f.id} forekomst={f} onApne={(x) => flate.apne(forekomstvalg(x))} />
          ))}
        </ul>
      ) : null}
      {dag >= iDag ? (
        <Knapp ikon="aktiviteter" variant="subtle" onClick={() => flate.apne({ slag: 'ny', dato: dag })}>
          Ny aktivitet
        </Knapp>
      ) : null}
    </section>
  )
}

/** Forklaringen for en dag: tittel og tid for hver aktivitet. */
const forklaring = (dag: IsoDate, liste: readonly Aktivitetsforekomst[]) =>
  [dato.langAar(dag), ...liste.map((f) => `${f.tittel} (${aktivitetstid(f, dag).toLowerCase()})`)].join('\n')

/**
 * «+» for en ny aktivitet i en tom dag fra i dag. I helåret og måneden kan
 * den ikke tas med Tab (der er det mange; dagsvisningen og dagslista har
 * knappen), men pekeren og et trykk når den.
 */
function NyIDag({ dag, mange }: { dag: IsoDate; mange?: boolean }) {
  const flate = useAktivitetsflate()
  if (!flate || dag < flate.iDag) return null
  return (
    <button
      type="button"
      className="kalakt__ny"
      tabIndex={mange ? -1 : undefined}
      data-hint={`Ny aktivitet ${dato.langAar(dag)}`}
      aria-label={`Ny aktivitet, ${dato.langAar(dag)}`}
      onClick={(e) => {
        e.stopPropagation()
        flate.apne({ slag: 'ny', dato: dag })
      }}
    >
      <span aria-hidden="true">+</span>
    </button>
  )
}

/**
 * Raden øverst i rutenettet for uka (titlene) og helåret (antallet, `kompakt`),
 * alltid, så en ny aktivitet kan legges inn fra en tom dag.
 */
export function AktivitetsradRutenett({ dager, kompakt, klasse }: { dager: readonly IsoDate[]; kompakt?: boolean; klasse?: (dag: IsoDate) => string }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  return (
    <tr className={`kalakt kalakt--rad${kompakt ? ' kalakt--kompakt' : ''}`}>
      <th scope="row" className="radhode kalakt__hode">
        <KIkon navn="aktiviteter" storrelse="ui" />
        <span className={kompakt ? 'kun-skjermleser' : undefined}>Aktiviteter</span>
      </th>
      {dager.map((d) => {
        const liste = flate.paDag(d)
        return (
          <td key={d} className={klasse?.(d)}>
            {liste.length ? (
              <button
                type="button"
                className="kalakt__dag"
                data-hint={forklaring(d, liste)}
                aria-label={`${liste.length} ${liste.length === 1 ? 'aktivitet' : 'aktiviteter'}, ${dato.langAar(d)}`}
                onClick={() => (liste.length === 1 && !kompakt ? flate.apne(forekomstvalg(liste[0]!)) : flate.visDag(d))}
              >
                {kompakt ? (
                  <span className="kalakt__antall">{liste.length}</span>
                ) : (
                  liste.slice(0, 2).map((f) => (
                    <span key={f.id} className="kalakt__brikke">
                      <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
                      <span className="kalakt__tittel">{f.tittel}</span>
                    </span>
                  ))
                )}
                {!kompakt && liste.length > 2 ? <span className="kalakt__mer">+{liste.length - 2}</span> : null}
              </button>
            ) : (
              <NyIDag dag={d} mange={kompakt} />
            )}
          </td>
        )
      })}
    </tr>
  )
}

/** Måneden: titlene under datolinjen i dagen, høyst to og så antallet til. */
export function AktiviteterIManed({ dag }: { dag: IsoDate }) {
  const flate = useAktivitetsflate()
  if (!flate) return null
  const liste = flate.paDag(dag)
  if (!liste.length) return <NyIDag dag={dag} mange />
  return (
    <button
      type="button"
      className="kalakt kalakt--maned"
      data-hint={forklaring(dag, liste)}
      aria-label={`${liste.length} ${liste.length === 1 ? 'aktivitet' : 'aktiviteter'}, ${dato.langAar(dag)}`}
      onClick={() => (liste.length === 1 ? flate.apne(forekomstvalg(liste[0]!)) : flate.visDag(dag))}
    >
      {liste.slice(0, 2).map((f) => (
        <span key={f.id} className="kalakt__brikke">
          <KIkon navn={kategoriikon(f.kategori)} storrelse="ui" />
          <span className="kalakt__tittel">{f.tittel}</span>
        </span>
      ))}
      {liste.length > 2 ? <span className="kalakt__mer">+{liste.length - 2}</span> : null}
    </button>
  )
}
