/**
 * Agendaen dag for dag (#1007): det samme visuelle språket i forsidepanelet
 * «Ukens aktiviteter» og fanen «Min plan».
 *
 * - En smal kolonne til venstre med ukedag og dato, én gang per dag, og «I dag»
 *   i aksentfargen. Datoen er en lenke til dagen i kalenderen.
 * - Oppføringene ved siden av: ikonet (statusens eget ikon og farge fra
 *   oppsettet, eller aktivitetens kategoriikon), overskriften, en dempet
 *   undertekst og klokkeslettet til høyre (under overskriften når det er
 *   smalt). Fargen står i ikonene og dagens dato; resten er typografi og luft.
 * - Et trykk på en status viser detaljene på stedet: statustypen, merknaden,
 *   perioden og lenken til dagen. Et trykk på en aktivitet åpner det samme
 *   aktivitetsvinduet som i kalenderen.
 * - Med `begrens` (forsiden) står høyst tre oppføringer for en dag; ellers de
 *   to viktigste (egne registreringer foldes aldri bort) og «Vis N til», som
 *   kan foldes sammen igjen.
 */
import { useId, useState, type ReactNode } from 'react'
import { formatRange } from '@delt/personal/dates'
import { datospenn, kortDato } from '@delt/personal/forlop'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { personaladresse } from '../../domain/rute'
import { KIkon, StatusIkon } from '../kalender/deler'
import { dato } from '../kalender/visning'
import { kategoriikon } from '../aktiviteter/visning'
import { sammenfoldet, type Agendadag, type Agendapost, type Statuspost } from './agenda'
import './agenda.css'

export interface Agendaprops {
  dager: readonly Agendadag[]
  iDag: IsoDate
  onApneAktivitet: (f: Aktivitetsforekomst) => void
  /** Forsiden: høyst tre oppføringer per dag før «Vis N til» (ikke i dag). */
  begrens?: boolean
  /** Overskriftsnivået for dagene (3 under panelets og ukenes overskrift). */
  niva?: 3 | 4
}

/** Dagene med oppføringene, med et diskret skille mellom dagene. */
export function Agenda({ dager, iDag, onApneAktivitet, begrens = false, niva = 3 }: Agendaprops) {
  return (
    <ol className="agenda">
      {dager.map((d) => (
        <Dag key={d.dag} dag={d} iDag={iDag} onApneAktivitet={onApneAktivitet} begrens={begrens && d.dag !== iDag} niva={niva} />
      ))}
    </ol>
  )
}

function Dag({ dag, iDag, onApneAktivitet, begrens, niva }: { dag: Agendadag; iDag: IsoDate; onApneAktivitet: (f: Aktivitetsforekomst) => void; begrens: boolean; niva: 3 | 4 }) {
  const [alle, settAlle] = useState(false)
  const id = useId()
  const { synlige, skjult } = begrens ? sammenfoldet(dag.poster) : { synlige: dag.poster, skjult: 0 }
  const vist = alle ? dag.poster : synlige
  const iDagen = dag.dag === iDag
  const Overskrift = niva === 3 ? 'h3' : 'h4'
  return (
    <li className="agenda__dag" data-idag={iDagen ? '' : undefined}>
      <Overskrift className="agenda__dato">
        <a href={personaladresse('kalender', dag.dag)} className="agenda__datolenke" title="Vis dagen i kalenderen">
          {/* I dag står «I dag» der ukedagen ellers står; skjermlesere får begge. */}
          {iDagen ? (
            <>
              <span className="agenda__idag">I dag</span>
              <span className="kun-skjermleser">{dato.ukedag(dag.dag).toLowerCase()} </span>
            </>
          ) : (
            <span className="agenda__ukedag">{dato.ukedagKort(dag.dag)}</span>
          )}
          <span className="agenda__dagnr">{kortDato(dag.dag, dag.dag)}</span>
          <span className="kun-skjermleser">, vis dagen i kalenderen</span>
        </a>
      </Overskrift>
      <div className="agenda__innhold">
        {dag.poster.length ? (
          <ul className="agenda__poster" id={`${id}-poster`}>
            {vist.map((p) => (
              <Post key={p.id} post={p} iDag={iDag} onApneAktivitet={onApneAktivitet} />
            ))}
          </ul>
        ) : (
          <p className="agenda__tomdag">Ingenting registrert.</p>
        )}
        {skjult > 0 ? (
          <button type="button" className="agenda__flere" aria-expanded={alle} aria-controls={`${id}-poster`} onClick={() => settAlle((a) => !a)}>
            <KIkon navn="chev" storrelse="ui" className="agenda__flereikon" />
            {alle ? 'Vis færre' : `Vis ${skjult} til`}
          </button>
        ) : null}
      </div>
    </li>
  )
}

/** Klokkeslettet slik det står til høyre: «09:00–10:00». */
const tidstekst = (p: Agendapost): string | null => (p.tid ? formatRange(p.tid) : null)

function Post({ post: p, iDag, onApneAktivitet }: { post: Agendapost; iDag: IsoDate; onApneAktivitet: (f: Aktivitetsforekomst) => void }) {
  const [apen, settApen] = useState(false)
  const id = useId()
  const tid = tidstekst(p)
  const linje = (ikon: ReactNode, skjult: string | null) => (
    <>
      <span className="agenda__ikon">{ikon}</span>
      <span className="agenda__tekst">
        <span className="agenda__overskrift">
          {skjult ? <span className="kun-skjermleser">{skjult}: </span> : null}
          {p.overskrift}
        </span>
        {p.undertekst ? <span className="agenda__undertekst">{p.undertekst}</span> : null}
      </span>
      {tid ? <span className="agenda__tid">{tid}</span> : null}
    </>
  )
  if (p.slag === 'aktivitet') {
    return (
      <li className="agenda__post" data-slag="aktivitet">
        <button type="button" className="agenda__rad" aria-haspopup="dialog" onClick={() => onApneAktivitet(p.forekomst)}>
          {linje(<KIkon navn={kategoriikon(p.forekomst.kategori)} storrelse="ui" />, p.forekomst.kategori.navn)}
        </button>
      </li>
    )
  }
  // Statustypen står for skjermlesere når merknaden er overskriften.
  const type = p.overskrift === p.status.name ? null : p.status.name
  return (
    <li className="agenda__post" data-slag={p.slag}>
      <button type="button" className="agenda__rad" aria-expanded={apen} aria-controls={`${id}-detaljer`} onClick={() => settApen((a) => !a)}>
        {linje(<StatusIkon def={p.status} />, type)}
      </button>
      {apen ? <Statusdetaljer id={`${id}-detaljer`} post={p} iDag={iDag} /> : null}
    </li>
  )
}

/** Det som ikke står i raden: statustypen, merknaden, perioden og klokkeslettene, og lenken til dagen. */
function Statusdetaljer({ id, post: p, iDag }: { id: string; post: Statuspost; iDag: IsoDate }) {
  const flere = p.spenn.fra < p.spenn.til || p.apen
  const periode = !flere ? null : p.apen ? `Fra ${datospenn(p.spenn.fra, p.spenn.fra, iDag)}, inntil videre` : datospenn(p.spenn.fra, p.spenn.til, iDag)
  return (
    <div className="agenda__detaljer" id={id}>
      <dl>
        <div>
          <dt>Status</dt>
          <dd>{p.status.name}</dd>
        </div>
        {p.merknad ? (
          <div>
            <dt>Merknad</dt>
            <dd>{p.merknad}</dd>
          </div>
        ) : null}
        {periode ? (
          <div>
            <dt>Periode</dt>
            <dd>{periode}</dd>
          </div>
        ) : null}
        {p.tider ? (
          <div>
            <dt>Klokkeslett</dt>
            <dd>{p.tider}</dd>
          </div>
        ) : null}
      </dl>
      <a className="agenda__kalenderlenke" href={personaladresse('kalender', p.dag)}>
        <KIkon navn="kalender" storrelse="ui" />
        Vis dagen i kalenderen
      </a>
    </div>
  )
}
