/**
 * Flervalget (A-FLT-01): antall valgte celler, «Sett status» og «Fjern status»
 * med forhåndsvisning av statusene som forsvinner og vaktene som blir
 * udekket, og én endring med én Angre. Uten slike følger, og når alle de
 * valgte cellene endres, lagres en status med en gang (P7c,
 * `Forhandsvisning.direkte`). En kollega bruker det bare på egne celler
 * (A-NY-17/18); de andre står i forhåndsvisningen med årsaken.
 */
import { useMemo, useRef, useState } from 'react'
import type { BulkOperation } from '@delt/personal/commands'
import { statusIndex, type Cell } from '@delt/personal/rules'
import { Button } from '../../components/Button'
import { Boble, KIkon, Knapp } from './deler'
import { useKalender } from './Kalenderdata'
import { udekketListe } from './meldingstekst'
import { useFlervalg, type Forhandsvisning } from './redigering'
import { Statusvalgliste } from './Statusboble'
import { dato, kortnavn } from './visning'
import './statusboble.css'

export interface FlervalgslinjeProps {
  valgte: Cell[]
  /** Tømmer utvalget. */
  tom: () => void
  /** Avslutter flervalget. */
  avslutt: () => void
}

export function Flervalgslinje({ valgte, tom, avslutt }: FlervalgslinjeProps) {
  const f = useFlervalg(valgte)
  const [velger, settVelger] = useState(false)
  const [op, settOp] = useState<BulkOperation | null>(null)
  const [feil, settFeil] = useState<string | null>(null)
  const settKnapp = useRef<HTMLButtonElement>(null)
  const fjernKnapp = useRef<HTMLButtonElement>(null)
  const n = valgte.length
  const visning = op ? f.forhandsvis(op) : null

  const lagre = (v: Forhandsvisning) => {
    const tekst = f.lagre(v)
    settFeil(tekst)
    if (tekst) return
    settOp(null)
    tom()
  }
  const apne = (ny: BulkOperation) => {
    settFeil(null)
    settVelger(false)
    const v = f.forhandsvis(ny)
    // Ingenting å ta stilling til: lagres med en gang. Avvises den likevel, står forhåndsvisningen med feilen.
    if (typeof v !== 'string' && v.direkte) {
      const tekst = f.lagre(v)
      if (!tekst) return tom()
      settFeil(tekst)
    }
    settOp(ny)
  }

  return (
    <div className="flervalg" role="region" aria-label="Flervalg">
      <strong className="flervalg__antall" aria-live="polite">
        {n} valgt
      </strong>
      {/* Knappene boblene står ved, med ref (OUSFARs `Button`). */}
      <Button ref={settKnapp} variant="primary" icon={<KIkon navn="utvalg" storrelse="ui" />} disabled={!n} onClick={() => (settOp(null), settVelger(true))}>
        Sett status
      </Button>
      <Button ref={fjernKnapp} variant="kant" icon={<KIkon navn="trash" storrelse="ui" />} disabled={!n} onClick={() => apne({ type: 'clear' })}>
        Fjern status
      </Button>
      <Knapp variant="subtle" disabled={!n} onClick={tom}>
        Tøm
      </Knapp>
      <Knapp variant="subtle" ikon="close" onClick={avslutt}>
        Avslutt
      </Knapp>
      {velger ? (
        <Boble anker={settKnapp.current} etikett="Sett status" onLukk={() => settVelger(false)} klasse="statusboble">
          <Statusvalgliste
            grupper={f.grupper.map((g) => ({ ...g, items: g.items.map((status) => ({ status, valgt: false, hindring: null })) }))}
            onVelg={(s) => apne({ type: 'set', statusId: s.id })}
          />
        </Boble>
      ) : null}
      {op && visning ? (
        <Boble anker={(op.type === 'set' ? settKnapp : fjernKnapp).current} etikett="Før lagring" onLukk={() => settOp(null)} bred klasse="statusboble">
          {typeof visning === 'string' ? (
            <p className="statusboble__melding" role="alert">
              {visning}
            </p>
          ) : (
            <Forhandsvis v={visning} antallValgt={n} feil={feil} avbryt={() => settOp(null)} lagre={() => lagre(visning)} />
          )}
        </Boble>
      ) : null}
    </div>
  )
}

function Forhandsvis({
  v,
  antallValgt,
  feil,
  avbryt,
  lagre,
}: {
  v: Forhandsvisning
  antallValgt: number
  feil: string | null
  avbryt: () => void
  lagre: () => void
}) {
  const { state } = useKalender()
  const statuses = statusIndex(state.rules)
  const navn = useMemo(() => kortnavn(state.people), [state.people])
  const celle = (c: Cell) => `${navn.get(c.personId) ?? ''}, ${dato.dagMnd(c.date)}`
  const statusnavn = v.op.type === 'set' ? (statuses.get(v.op.statusId)?.name ?? 'Status') : null
  const hindring = feil ?? v.hindring
  return (
    <div className="statusboble__forhandsvisning">
      <p>
        <strong>{statusnavn ? `${statusnavn} på ${v.antall} av ${antallValgt}` : `Fjern ${v.antall} ${v.antall === 1 ? 'status' : 'statuser'}`}</strong>
      </p>
      {v.forsvinner.length ? (
        <p>Forsvinner: {v.forsvinner.map((r) => `${statuses.get(r.replaced!.statusId)?.name ?? 'Status'} (${celle(r.cell)})`).join(', ')}</p>
      ) : null}
      {v.udekket.length ? (
        <p className="statusboble__udekket">
          <KIkon navn="udekket" /> {udekketListe(v.udekket)} blir udekket.
        </p>
      ) : null}
      {v.hoppesOver.length ? (
        <p className="dempet">Hoppes over: {v.hoppesOver.map((h) => `${celle(h.cell)} (${h.reason.replace(/\.$/, '')})`).join(', ')}</p>
      ) : null}
      {hindring ? (
        <p className="statusboble__melding" role="alert">
          {hindring}
        </p>
      ) : null}
      <div className="statusboble__knapper">
        <Knapp variant="subtle" onClick={avbryt}>
          Avbryt
        </Knapp>
        <Knapp variant="primary" disabled={!v.antall || !!v.hindring} onClick={lagre} data-autofocus="">
          {statusnavn ? `Sett ${statusnavn}` : 'Fjern'}
        </Knapp>
      </div>
    </div>
  )
}
