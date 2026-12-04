/**
 * De felles aktivitetene i kalenderen (#701, B4, §4.1 i
 * docs/personal-aktiviteter.md): en egen flate i hver visning, aldri en
 * medarbeiderrad, og uten å røre statusene, dekningen eller flyttingen.
 *
 * - **Dag:** en egen seksjon med ikon, tittel og tid, «Ny aktivitet» for
 *   dagen, og vinduet med hele beskrivelsen.
 * - **Uke og helår:** en egen rad øverst i rutenettet, med titlene i uka og
 *   antallet i helåret; forklaringen (`data-hint`) og et trykk viser lista.
 * - **Måned:** titlene under datolinjen i hver dag.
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
import { KIkon, Knapp } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { AKTIVITETSFUNKSJON } from './api'
import { Aktivitetsrad } from './Aktivitetsrad'
import { Aktivitetsvindu, type Aktivitetsvalg } from './Aktivitetsvindu'
import { useAktiviteter } from './hent'
import { kategoriikon } from './visning'
import './aktiviteter.css'

interface Aktivitetsflate {
  /** Forekomstene som pågår på datoen, i fast rekkefølge. */
  paDag: (dag: IsoDate) => readonly Aktivitetsforekomst[]
  /** Om noen forekomst pågår i dagene. */
  noenI: (dager: readonly IsoDate[]) => boolean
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
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>('kalenderaktiviteter/vindu', null)
  const [dagliste, settDagliste] = useBevart<IsoDate | null>('kalenderaktiviteter/dagliste', null)
  const forekomster = tilstand.status === 'klar' ? tilstand.forekomster : TOM
  const indeks = useMemo(() => perDato(forekomster), [forekomster])
  const vis = useCallback((fra: IsoDate, til: IsoDate) => settTidsrom((t) => (t?.fra === fra && t.til === til ? t : { fra, til })), [])
  const hentPaNytt = tilstand.hentPaNytt
  const verdi = useMemo<Aktivitetsflate>(
    () => ({
      paDag: (dag) => indeks.get(dag) ?? TOM,
      noenI: (dager) => dager.some((d) => indeks.has(d)),
      apne: settVindu,
      visDag: settDagliste,
      vis,
    }),
    [indeks, vis],
  )
  const endret = useCallback(() => void hentPaNytt(), [hentPaNytt])
  if (tilstand.status === 'skjult') return <>{children}</>
  return (
    <Kontekst.Provider value={verdi}>
      {children}
      {dagliste && !vindu && (
        <Dagliste
          dag={dagliste}
          forekomster={verdi.paDag(dagliste)}
          onApne={(f) => settVindu({ slag: 'forekomst', forekomst: f })}
          onNy={() => settVindu({ slag: 'ny', dato: dagliste })}
          onLukk={() => settDagliste(null)}
        />
      )}
      {vindu && <Aktivitetsvindu fagmiljo={fagmiljo} grunnlag={grunnlag} valg={vindu} onEndret={endret} onLukk={() => settVindu(null)} />}
    </Kontekst.Provider>
  )
}

/** Lista for en dag fra uka eller helåret: hver aktivitet åpnes, og en ny kan lages for dagen. */
function Dagliste({
  dag,
  forekomster,
  onApne,
  onNy,
  onLukk,
}: {
  dag: IsoDate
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
      <div className="aktiviteter__ny">
        <Knapp ikon="aktiviteter" onClick={onNy}>
          Ny aktivitet
        </Knapp>
      </div>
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
            <Aktivitetsrad key={f.id} forekomst={f} onApne={(x) => flate.apne({ slag: 'forekomst', forekomst: x })} />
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
 * Raden øverst i rutenettet for uka (titlene) og helåret (antallet, `kompakt`).
 * Vises bare når noe pågår i dagene, så den ikke tar plass ellers.
 */
export function AktivitetsradRutenett({ dager, kompakt, klasse }: { dager: readonly IsoDate[]; kompakt?: boolean; klasse?: (dag: IsoDate) => string }) {
  const flate = useAktivitetsflate()
  if (!flate || !flate.noenI(dager)) return null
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
                onClick={() => (liste.length === 1 && !kompakt ? flate.apne({ slag: 'forekomst', forekomst: liste[0]! }) : flate.visDag(d))}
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
            ) : null}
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
  if (!liste.length) return null
  return (
    <button
      type="button"
      className="kalakt kalakt--maned"
      data-hint={forklaring(dag, liste)}
      aria-label={`${liste.length} ${liste.length === 1 ? 'aktivitet' : 'aktiviteter'}, ${dato.langAar(dag)}`}
      onClick={() => (liste.length === 1 ? flate.apne({ slag: 'forekomst', forekomst: liste[0]! }) : flate.visDag(dag))}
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
