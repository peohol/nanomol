/**
 * «Gjentakelser» i kalenderen (#701, #752, docs/personal-aktiviteter.md
 * §9.3–9.4): en oversikt over de gjentakende statusene som har datoer fra i
 * dag, med regelen, innholdet og datoene som er hoppet over, valgt bort eller
 * endret for seg. «Åpne» viser den neste datoen i kalenderen med statusboblen,
 * der serien endres og slettes som ellers; listen har ingen egen redigering.
 * Kollegaen ser sine egne, planleggerne alle i fagmiljøet (avgjort på
 * serveren). Vises bare med funksjonen `personal-gjentakelser`.
 */
import { useCallback, useEffect, useState } from 'react'
import { formatDateNo, formatTime } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { rulesForDate } from '@delt/personal/rules'
import { beskrivSerie, delenFor, erAktiv, forsteForekomst, heleFra, type Serieunntaksart, type Statusserie } from '@delt/personal/statusserier'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalender, useKalenderbilde } from '../kalender/Kalenderdata'
import { statusdef } from '../kalender/visning'
import { useHarGjentakelser } from './serieredigeringskontekst'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'
import { Ventefelt } from '../../components/venting/Ventefelt'

const ART: Record<Serieunntaksart, string> = {
  utelatt: 'valgt bort',
  hoppet_over: 'hoppet over',
  slettet: 'slettet',
  endret: 'endret for seg',
}

/** Knappen i kalenderens filterlinje, og listen den åpner. `onApne` viser en forekomst i kalenderen med boblen. */
export function Gjentakelsesknapp({ onApne }: { onApne: (medarbeider: string, dato: IsoDate) => void }) {
  const har = useHarGjentakelser()
  const { fagmiljo } = useKalenderbilde()
  const [apen, settApen] = useBevart(`gjentakelser/${fagmiljo}`, false)
  if (!har) return null
  return (
    <>
      <button type="button" className="filterpille" aria-haspopup="dialog" onClick={() => settApen(true)}>
        <KIkon navn="gjenta" /> Gjentakelser
      </button>
      {apen ? (
        <Gjentakelsesliste
          onLukk={() => settApen(false)}
          onApne={(medarbeider, dato) => {
            settApen(false)
            onApne(medarbeider, dato)
          }}
        />
      ) : null}
    </>
  )
}

export function Gjentakelsesliste({ onLukk, onApne }: { onLukk: () => void; onApne: (medarbeider: string, dato: IsoDate) => void }) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const [serier, settSerier] = useState<Statusserie[] | null>(null)
  const [feil, settFeil] = useState<string | null>(null)

  const hent = useCallback(() => {
    let aktiv = true
    hentStatusserier(fagmiljo)
      .then((alle) => {
        if (!aktiv) return
        settSerier(alle.filter((s) => erAktiv(s, today)))
        settFeil(null)
      })
      .catch((e: unknown) => aktiv && settFeil(e instanceof Error ? e.message : String(e)))
    return () => {
      aktiv = false
    }
  }, [fagmiljo, today])
  useEffect(hent, [hent])
  // Endringer i kalenderen (også fra andre) kan endre seriene: listen hentes på nytt.
  useEffect(() => {
    if (k.endringsklokke) hent()
  }, [k.endringsklokke]) // eslint-disable-line react-hooks/exhaustive-deps

  const navn = (id: string) => state.people.find((p) => p.id === id)?.name ?? 'Tidligere medarbeider'
  const sortert = (serier ?? []).slice().sort((a, b) => navn(a.medarbeider).localeCompare(navn(b.medarbeider), 'nb') || heleFra(a, today).localeCompare(heleFra(b, today)))

  return (
    <Modallag apen bred tittel="Gjentakelser" ikon="kalender" onLukk={onLukk}>
      {feil ? (
        <p className="gjenta__feil" role="alert">
          {feil}
        </p>
      ) : !serier ? (
        <Ventefelt tekst="Henter de gjentakende statusene …" />
      ) : !sortert.length ? (
        <p className="dempet">Ingen gjentakende statuser fra i dag.</p>
      ) : (
        <ul className="gjentakelser">
          {sortert.map((s) => {
            const fra = heleFra(s, today)
            // «Åpne» går til den første datoen som faktisk har en forekomst: en unntatt dato har ingen å redigere.
            const neste = forsteForekomst(s, today)
            const del = delenFor(s.deler, fra)
            const def = del ? statusdef(state, rulesForDate(state, fra, today), del.status) : undefined
            return (
              <li key={s.id} className="gjentakelser__rad">
                <div className="gjentakelser__hva">
                  <p className="gjentakelser__navn">
                    {navn(s.medarbeider)}: {def?.name ?? 'Ukjent status'}
                    {del?.tid ? ` kl. ${formatTime(del.tid.start)}–${formatTime(del.tid.end)}` : ''}
                  </p>
                  <p className="dempet">
                    {beskrivSerie(s, fra)}. {neste ? `Neste: ${formatDateNo(neste)}.` : 'Ingen flere datoer.'}
                    {del?.merknad ? ` Merknad: ${del.merknad}` : ''}
                  </p>
                  {s.unntak.length ? (
                    <details className="gjentakelser__unntak">
                      <summary>{s.unntak.length === 1 ? 'Én dato er unntatt' : `${s.unntak.length} datoer er unntatt`}</summary>
                      <ul>
                        {s.unntak.map((u) => (
                          <li key={u.dato}>
                            {formatDateNo(u.dato)}: {ART[u.art]}
                            {u.grunn ? ` (${u.grunn})` : ''}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
                {neste ? (
                  <div className="gjentakelser__knapper">
                    <Knapp variant="subtle" onClick={() => onApne(s.medarbeider, neste)} aria-label={`Åpne ${navn(s.medarbeider)} ${formatDateNo(neste)}`}>
                      Åpne
                    </Knapp>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </Modallag>
  )
}
