/**
 * «Gjentakelser» i kalenderen (#701, A2, docs/personal-aktiviteter.md §9.3):
 * de gjentakende statusene som har datoer fra i dag, med regelen, innholdet
 * og datoene som er hoppet over, valgt bort eller endret for seg, og «Endre»
 * og «Stopp» for hele serien fra den neste datoen. Kollegaen ser sine egne,
 * planleggerne alle i fagmiljøet (avgjort på serveren). Vises bare med
 * funksjonen `personal-gjentakelser`.
 */
import { useCallback, useEffect, useState } from 'react'
import { formatDateNo, formatTime } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import { beskrivSerie, delenFor, erAktiv, heleFra, type Serieunntaksart, type Statusserie } from '@delt/personal/statusserier'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { KIkon, Knapp } from '../kalender/deler'
import { useKalender } from '../kalender/Kalenderdata'
import { statusdef } from '../kalender/visning'
import { Serieendring } from './Serieendring'
import { useSerieoperasjon } from './serieoperasjon'
import { gjentakbareStatuser, serieendring, useHarGjentakelser } from './Statusgjentakelse'
import { hentStatusserier } from './statusserieapi'
import './gjentakelse.css'

const ART: Record<Serieunntaksart, string> = {
  utelatt: 'valgt bort',
  hoppet_over: 'hoppet over',
  slettet: 'slettet',
  endret: 'endret for seg',
}

/** Knappen i kalenderens filterlinje, og listen den åpner. */
export function Gjentakelsesknapp() {
  const har = useHarGjentakelser()
  const { fagmiljo } = useKalender()
  const [apen, settApen] = useBevart(`gjentakelser/${fagmiljo}`, false)
  if (!har) return null
  return (
    <>
      <button type="button" className="filterpille" aria-haspopup="dialog" onClick={() => settApen(true)}>
        <KIkon navn="gjenta" /> Gjentakelser
      </button>
      {apen ? <Gjentakelsesliste onLukk={() => settApen(false)} /> : null}
    </>
  )
}

type Arbeid = { t: 'endre'; id: string } | null

export function Gjentakelsesliste({ onLukk }: { onLukk: () => void }) {
  const k = useKalender()
  const { fagmiljo, today, state } = k
  const [serier, settSerier] = useState<Statusserie[] | null>(null)
  const [feil, settFeil] = useState<string | null>(null)
  const [arbeid, settArbeid] = useBevart<Arbeid>(`gjentakelser/${fagmiljo}/arbeid`, null)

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

  const op = useSerieoperasjon(`gjentakelser/${fagmiljo}`, () => {
    settArbeid(null)
    hent()
  })
  const navn = (id: string) => state.people.find((p) => p.id === id)?.name ?? 'Tidligere medarbeider'
  const sortert = (serier ?? []).slice().sort((a, b) => navn(a.medarbeider).localeCompare(navn(b.medarbeider), 'nb') || heleFra(a, today).localeCompare(heleFra(b, today)))
  const endres = arbeid ? sortert.find((s) => s.id === arbeid.id) : undefined
  const endresFra = endres ? heleFra(endres, today) : undefined
  const grunn = endres && endresFra ? delenFor(endres.deler, endresFra) : undefined

  return (
    <Modallag apen bred tittel="Gjentakelser" ikon="kalender" onLukk={onLukk}>
      {feil ? (
        <p className="gjenta__feil" role="alert">
          {feil}
        </p>
      ) : !serier ? (
        <p className="dempet">Henter …</p>
      ) : !sortert.length ? (
        <p className="dempet">Ingen gjentakende statuser fra i dag.</p>
      ) : (
        <ul className="gjentakelser">
          {sortert.map((s) => {
            const fra = heleFra(s, today)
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
                    {beskrivSerie(s, fra)}. Neste: {formatDateNo(fra)}.{del?.merknad ? ` Merknad: ${del.merknad}` : ''}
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
                <div className="gjentakelser__knapper">
                  <Knapp variant="subtle" disabled={op.opptatt} onClick={() => settArbeid({ t: 'endre', id: s.id })}>
                    Endre
                  </Knapp>
                  <Knapp variant="subtle" disabled={op.opptatt} onClick={() => void op.utfor(serieendring(s, fra, null))}>
                    Stopp
                  </Knapp>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {endres && endresFra && grunn ? (
        <Serieendring
          apen
          navn={`liste/${endres.id}/${endresFra}`}
          fra={endresFra}
          innhold={grunn}
          regel={grunn.regel}
          anker={grunn.anker}
          statuser={gjentakbareStatuser(rulesForDate(state, endresFra, today))}
          opptatt={op.opptatt}
          onLukk={() => settArbeid(null)}
          onLagre={(x) => void op.utfor(serieendring(endres, endresFra, x))}
        />
      ) : null}
      {op.vindu}
    </Modallag>
  )
}
