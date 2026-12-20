/**
 * Flervalget (A-FLT-01): antall valgte, «Sett status» og «Fjern status» med
 * forhåndsvisning av statusene som forsvinner og vaktene som blir udekket, og
 * én endring med én Angre. Uten slike følger, og når alle de valgte cellene
 * endres, lagres en status med en gang (P7c, `Forhandsvisning.direkte`). En
 * kollega bruker det bare på egne celler (A-NY-17/18); de andre står i
 * forhåndsvisningen med årsaken.
 *
 * En periode er én status (#900, `perioder/utvalg.ts`): antallet teller de
 * logiske statusene, og når en periode er med, fjernes de gjennom den felles
 * periodeendringen (`apnePeriodeendring` med `flere`), lagret og angret som
 * ett steg. En delvis valgt periode viser hvor mange dager som er valgt, og
 * fjerner bare dem, med mindre «Hele perioden» velges uttrykkelig. Er bare
 * hele perioder valgt, gir «Sett status» hver av dem den nye statusen som én
 * periode. Ellers er alt som før, dag for dag.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BulkOperation } from '@delt/personal/commands'
import { datospenn, kortDato } from '@delt/personal/forlop'
import { PERIODESPERRE, type Enkeltoperasjon } from '@delt/personal/periodeplan'
import { rulesForDate, statusIndex, type Cell } from '@delt/personal/rules'
import type { IsoDate } from '@delt/personal/types'
import { Button } from '../../components/Button'
import { Trinnbryter } from '../../components/Trinnbryter'
import { usePeriodeflyt } from '../perioder/Periodeflyt'
import { bytteoperasjoner, fjerneoperasjoner, grupperUtvalg, type Fjerneomfang, type Utvalgsdel } from '../perioder/utvalg'
import { Boble, KIkon, Knapp, StatusIkon } from './deler'
import type { Forlopsoppslag } from './forlop'
import { useKalender, useKalenderbilde } from './Kalenderdata'
import { udekketListe } from './meldingstekst'
import { AVLEDET_SLETTES, useFlervalg, type Forhandsvisning } from './redigering'
import { Statusvalgliste } from './Statusboble'
import { dato, kortnavn, toneKlasse } from './visning'
import './statusboble.css'

export interface FlervalgslinjeProps {
  valgte: Cell[]
  /** Tømmer utvalget. */
  tom: () => void
  /** Avslutter flervalget. */
  avslutt: () => void
  /** Forløpene i visningen: periodene de valgte cellene er en del av (#900). Uten: dag for dag som før. */
  forlop?: Forlopsoppslag | undefined
  /** Vises dagen (ikke en skjult helg)? En periode er hel når alle dagene som vises, er valgt. */
  vises?: ((d: IsoDate) => boolean) | undefined
}

/** Det en periodehandling i flervalget gjelder: fjerne, eller gi hele perioder en annen status. */
type Periodehandling = { type: 'fjern' } | { type: 'bytt'; status: string }

export function Flervalgslinje({ valgte, tom, avslutt, forlop, vises }: FlervalgslinjeProps) {
  const f = useFlervalg(valgte)
  const k = useKalender()
  const flyt = usePeriodeflyt()
  const [velger, settVelger] = useState(false)
  const [op, settOp] = useState<BulkOperation | null>(null)
  const [periodehandling, settPeriodehandling] = useState<Periodehandling | null>(null)
  const [feil, settFeil] = useState<string | null>(null)
  const settKnapp = useRef<HTMLButtonElement>(null)
  const fjernKnapp = useRef<HTMLButtonElement>(null)
  const { state, today, hentet } = k
  const serier = flyt.serier
  // Periodene i utvalget kjennes på statusseriene, som hentes når flervalget åpnes.
  const { trengSerier } = flyt
  useEffect(() => trengSerier?.(), [trengSerier])
  // De logiske statusene, når periodene kan kjennes (forløpene og seriene er der).
  const deler = useMemo(
    () => (forlop && serier && flyt.forhandsvis ? grupperUtvalg({ state, today, forlop, serier, hentet, vises: vises ?? (() => true) }, valgte) : null),
    [forlop, serier, flyt.forhandsvis, state, today, hentet, vises, valgte],
  )
  const medPeriode = !!deler?.some((d) => d.periode)
  const n = deler ? deler.length : valgte.length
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

  /** Sett status: hele perioder får den nye statusen som periode (#900); ellers dag for dag. */
  const velgStatus = (statusId: string) => {
    if (medPeriode && deler && bytteoperasjoner(deler, statusId)) {
      settFeil(null)
      settVelger(false)
      settOp(null)
      return settPeriodehandling({ type: 'bytt', status: statusId })
    }
    apne({ type: 'set', statusId })
  }

  return (
    <div className="flervalg" role="region" aria-label="Flervalg">
      <strong className="flervalg__antall" aria-live="polite">
        {n} valgt
        {n !== valgte.length ? <span className="flervalg__dager"> ({dager(valgte.length)})</span> : null}
      </strong>
      {/* Knappene boblene står ved, med ref (OUSFARs `Button`). */}
      <Button
        ref={settKnapp}
        variant="primary"
        icon={<KIkon navn="utvalg" storrelse="ui" />}
        disabled={!n}
        onClick={() => (settOp(null), settPeriodehandling(null), settVelger(true))}
      >
        Sett status
      </Button>
      <Button
        ref={fjernKnapp}
        variant="kant"
        icon={<KIkon navn="trash" storrelse="ui" />}
        disabled={!n}
        onClick={() => (medPeriode ? (settOp(null), settVelger(false), settPeriodehandling({ type: 'fjern' })) : apne({ type: 'clear' }))}
      >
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
            onVelg={(s) => velgStatus(s.id)}
          />
        </Boble>
      ) : null}
      {periodehandling && deler ? (
        <Boble
          anker={(periodehandling.type === 'bytt' ? settKnapp : fjernKnapp).current}
          etikett="Før lagring"
          onLukk={() => settPeriodehandling(null)}
          bred
          klasse="statusboble"
        >
          <Periodeforhandsvisning
            deler={deler}
            handling={periodehandling}
            anker={(periodehandling.type === 'bytt' ? settKnapp : fjernKnapp).current}
            avbryt={() => settPeriodehandling(null)}
            lagret={() => (settPeriodehandling(null), tom())}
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
  const { state } = useKalenderbilde()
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
        <p>
          Forsvinner:{' '}
          {v.forsvinner
            .flatMap((r) => (r.removed ?? (r.replaced ? [r.replaced] : [])).map((e) => `${statuses.get(e.statusId)?.name ?? 'Status'} (${celle(r.cell)})`))
            .join(', ')}
        </p>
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

const dager = (n: number) => (n === 1 ? '1 dag' : `${n} dager`)

/** En del som ikke kan endres av den innloggede, med årsaken (en kollegas celle, en status fra en aktivitet). */
function hindringFor(d: Utvalgsdel, sperre: (personId: string, dag: IsoDate) => string | null): string | null {
  if (d.entry?.activity) return AVLEDET_SLETTES
  for (const x of d.valgte) {
    const g = sperre(d.medarbeider, x)
    if (g) return g
  }
  return null
}

/**
 * Forhåndsvisningen når en periode er med (#900): de logiske statusene som
 * fjernes eller får en annen status, hver med datoene og antallet dager, valget
 * for en delvis valgt periode, følgene (udekkede vakter, dager som har vært) og
 * det som hoppes over. Lagres gjennom den felles periodeendringen som ett steg.
 */
function Periodeforhandsvisning({
  deler: alle,
  handling,
  anker,
  avbryt,
  lagret,
}: {
  deler: Utvalgsdel[]
  handling: Periodehandling
  anker: HTMLElement | null
  avbryt: () => void
  lagret: () => void
}) {
  const { state, today } = useKalenderbilde()
  const flyt = usePeriodeflyt()
  const f = useFlervalg([])
  const [omfang, settOmfang] = useState<Record<string, Fjerneomfang>>({})
  const [lagrer, settLagrer] = useState(false)
  const navn = useMemo(() => kortnavn(state.people), [state.people])
  const statusdef = (id: string, d: IsoDate) => statusIndex(rulesForDate(state, d, today)).get(id)
  const fjern = handling.type === 'fjern'
  // Tomme celler er ingenting å fjerne; en del den innloggede ikke kan endre, hoppes over med årsaken.
  const medStatus = alle.filter((d) => d.status)
  const hoppes = medStatus.flatMap((d) => {
    const h = hindringFor(d, f.rett.sperreCelle)
    return h ? [{ d, h }] : []
  })
  const deler = medStatus.filter((d) => !hoppes.some((x) => x.d === d))
  const { operasjoner, tidligere } = fjern
    ? fjerneoperasjoner(deler, (d) => omfang[d.nokkel] ?? 'valgte', today)
    : { operasjoner: bytteoperasjoner(deler, handling.status) ?? ([] as Enkeltoperasjon[]), tidligere: [] }
  const plan = operasjoner.length && flyt.forhandsvis ? flyt.forhandsvis({ art: 'flere', operasjoner }) : null
  const henter = !!plan?.sperret.some((x) => x.grunn === PERIODESPERRE.hentes.grunn || x.grunn === PERIODESPERRE.serien.grunn)
  const sperre = plan?.sperret.find((x) => x.grunn !== PERIODESPERRE.hentes.grunn && x.grunn !== PERIODESPERRE.serien.grunn)
  const flereFolk = new Set(deler.map((d) => d.medarbeider)).size > 1
  const ny = fjern ? null : statusdef(handling.status, today)
  const antall = fjern ? deler.length : operasjoner.length
  const tittel = fjern ? `Fjern ${antall} ${antall === 1 ? 'status' : 'statuser'}?` : `${ny?.name ?? 'Ny status'} på ${antall} ${antall === 1 ? 'periode' : 'perioder'}?`

  const lagre = async () => {
    settLagrer(true)
    const u = await flyt.apnePeriodeendring({ art: 'flere', operasjoner }, { kilde: 'flervalg', anker })
    settLagrer(false)
    if (u === 'lagret') lagret()
  }

  return (
    <div className="statusboble__forhandsvisning flervalg__perioder">
      <p>
        <strong>{tittel}</strong>
      </p>
      <ul className="flervalg__liste">
        {deler.map((d) => {
          const def = statusdef(d.status!, d.valgte[0]!)
          const p = d.periode
          const delvis = !!p && !d.hel
          const hele = delvis && (omfang[d.nokkel] ?? 'valgte') === 'hele'
          const spenn = p ? (p.ref.til ? datospenn(p.ref.fra, p.ref.til, today) : `fra ${kortDato(p.ref.fra, today)}, inntil videre`) : kortDato(d.valgte[0]!, today)
          return (
            <li key={d.nokkel} className="flervalg__del" data-del={d.hel ? 'hel' : delvis ? 'delvis' : 'dag'}>
              <span className={`flervalg__ikon ${def ? toneKlasse(def) : ''}`}>{def ? <StatusIkon def={def} /> : null}</span>
              <span className="flervalg__hva">
                <span>
                  {flereFolk ? <span className="flervalg__navn">{navn.get(d.medarbeider)}: </span> : null}
                  <strong>{def?.name ?? 'Status'}</strong>, {spenn}
                  {p && p.ref.til ? <span className="dempet"> ({dager(p.dager.length)})</span> : null}
                  {!fjern && ny ? <span className="dempet"> blir {ny.name}</span> : null}
                </span>
                {p?.blokk ? <span className="flervalg__meta dempet">Gjentas: bare denne perioden</span> : null}
                {delvis ? (
                  <>
                    <span className="flervalg__meta">
                      {hele
                        ? 'Hele perioden fjernes'
                        : p.ref.til
                          ? `${d.valgte.length} av ${dager(p.dager.length)} valgt`
                          : `${dager(d.valgte.length)} valgt`}
                    </span>
                    <span className="flervalg__omfang">
                      <Trinnbryter
                        etikett={`Hva som fjernes av ${def?.name ?? 'perioden'}`}
                        valg={[
                          { verdi: 'valgte' as const, merke: 'Valgte dager' },
                          { verdi: 'hele' as const, merke: 'Hele perioden' },
                        ]}
                        verdi={omfang[d.nokkel] ?? 'valgte'}
                        onVelg={(v) => settOmfang((x) => ({ ...x, [d.nokkel]: v }))}
                        disabled={lagrer}
                      />
                    </span>
                  </>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
      {tidligere.length ? (
        <p className="dempet">
          Dager som har vært, står: {tidligere.map((t) => `${statusdef(t.del.status!, t.datoer[0]!)?.name ?? 'Status'} ${t.datoer.map((x) => dato.dagMnd(x)).join(', ')}`).join('; ')}.
        </p>
      ) : null}
      {plan?.udekket.length ? (
        <p className="statusboble__udekket">
          <KIkon navn="udekket" /> {udekketListe(plan.udekket)} blir udekket.
        </p>
      ) : null}
      {hoppes.length ? (
        <p className="dempet">
          Hoppes over: {hoppes.map((x) => `${statusdef(x.d.status!, x.d.valgte[0]!)?.name ?? 'Status'} (${navn.get(x.d.medarbeider) ?? ''}, ${dato.dagMnd(x.d.valgte[0]!)}): ${x.h.replace(/\.$/, '')}`).join('; ')}
        </p>
      ) : null}
      {sperre ? (
        <p className="statusboble__melding" role="alert">
          {sperre.grunn} {sperre.hva}
        </p>
      ) : henter ? (
        <p className="dempet" role="status">
          Henter perioden …
        </p>
      ) : null}
      <div className="statusboble__knapper">
        <Knapp variant="subtle" onClick={avbryt} disabled={lagrer}>
          Avbryt
        </Knapp>
        <Knapp variant="primary" disabled={!operasjoner.length || !plan || !!sperre || henter || lagrer} onClick={() => void lagre()} data-autofocus="">
          {fjern ? 'Fjern' : `Sett ${ny?.name ?? 'status'}`}
        </Knapp>
      </div>
    </div>
  )
}
