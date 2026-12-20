/**
 * Forsidepanelet «Ukens aktiviteter» (#1007, docs/personal.md §8.8,
 * personal-design.md §3): hva som skjer denne uka som angår den innloggede.
 * Erstatter panelene «Mine vakter» og «Dagens aktiviteter»; kategoripanelene
 * («Dagens møter» osv.) og «Dagen i dag» står som før.
 *
 * - En kompakt agenda gruppert på dag (`Agenda`), med uka mellom to like
 *   piler («Uke 51 · 14.–20. des.»), og «Denne uken» når en annen uke vises.
 *   Uka er panelets egen, uavhengig av datoen i «Dagen i dag» og kalenderen.
 * - I denne uka er dagene før i dag foldet sammen under «Tidligere i uken (N)»,
 *   i dag står alltid, og en annen dag med mer enn tre oppføringer viser de to
 *   viktigste og «Vis N til» (egne vakter og statuser står alltid). Andre uker
 *   viser alle dagene med noe. Tomme dager står ikke.
 * - «Neste vakt»: har den innloggede ingen flere vakter denne uka, men en
 *   senere i den publiserte planen, står den nederst og fører til uka. Planen
 *   for denne uka hentes derfor et år fram, som «Mine vakter» gjorde.
 * - «Min plan» nederst åpner fanen med det samme innholdet lenger fram.
 *
 * Ingen intern rulling: panelet vokser når noe åpnes. Bare den operative
 * planen, aldri kladden; svarer databasen at kalenderen ikke finnes, vises
 * ingenting (K-SKJ-2).
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { addDays, startOfWeek } from '@delt/personal/dates'
import type { Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import type { IsoDate } from '@delt/personal/types'
import { Knappelenke } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { PANELKNAPP, Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { Panelhode } from '../../components/Panelhode'
import { Ventedekke } from '../../components/venting/Ventedekke'
import { personaladresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import { useBevart } from '../../oppdatering/Bevaring'
import { useAktivitetsangring } from '../aktiviteter/angring'
import { forekomstvalg, type Aktivitetsvalg } from '../aktiviteter/aktivitetsvalg'
import { Aktivitetsvindulaster, useAktivitetsvinduKlart } from '../aktiviteter/Aktivitetsvindulaster'
import { KIkon, KIkonknapp, Knapp } from '../kalender/deler'
import { dato } from '../kalender/visning'
import type { Lesbarplan } from '../forside/plan'
import { Agenda } from './Agenda'
import { Agendabeskjed, Agendamodell } from './Agendamodell'
import { nesteVakt, ukeagenda, ukespenn, uketittel, type Agendapost, type Dagspenn, type Ukeagenda } from './agenda'
import { useAgendadata, useKalendergrunnlag } from './hent'
import '../kalender/kalender.css'
import './agenda.css'

/** Så langt fram planen hentes i denne uka, så den neste vakten er kjent. */
export const NESTE_VAKT_DAGER = 366

/** Planen for uka: i denne uka også et år fram, for «Neste vakt». */
export function planromFor(uke: Dagspenn, iDag: IsoDate): Dagspenn {
  if (iDag < uke.fra || iDag > uke.til) return uke
  const ar = addDays(iDag, NESTE_VAKT_DAGER - 1)
  return { fra: uke.fra, til: ar > uke.til ? ar : uke.til }
}

/** «Neste vakt · Vakt 2, tirsdag 29. desember», med året når det er et annet. */
export function nesteVakttekst(n: { dato: IsoDate; status: { name: string } }, iDag: IsoDate): string {
  const dag = n.dato.slice(0, 4) === iDag.slice(0, 4) ? dato.lang(n.dato) : dato.langAar(n.dato)
  return `${n.status.name}, ${dag.charAt(0).toLowerCase()}${dag.slice(1)}`
}

interface Ukemodell extends Ukeagenda {
  uke: Dagspenn
  neste: ReturnType<typeof nesteVakt>
}

export function Ukensaktiviteter({ fagmiljo, tittel, ikon }: Modulinnholdprops) {
  const tittelId = useId()
  const { grunnlag, iDag, mangler } = useKalendergrunnlag(fagmiljo.id)
  // Mandagen i uka som vises; `null` er denne uka, også når datoen skifter.
  const [valgt, settValgt] = useState<IsoDate | null>(null)
  const uke = useMemo(() => (iDag ? ukespenn(valgt ?? iDag) : null), [valgt, iDag])
  const planrom = useMemo(() => (uke && iDag ? planromFor(uke, iDag) : null), [uke, iDag])
  const data = useAgendadata(fagmiljo.id, 'ukens-aktiviteter', planrom, uke)
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`ukensaktiviteter/${fagmiljo.id}/vindu`, null)
  useAktivitetsvinduKlart()
  const { utfort, melding } = useAktivitetsangring(fagmiljo.id, data.aktiviteterEndret)
  const apne = useCallback((f: Aktivitetsforekomst) => settVindu(forekomstvalg(f)), [settVindu])
  const lukk = useCallback(() => settVindu(null), [settVindu])
  const ukenavn = useRef<HTMLParagraphElement>(null)

  const denne = !!iDag && !!uke && iDag >= uke.fra && iDag <= uke.til
  const tilUke = (dag: IsoDate, fokus = false) => {
    if (!iDag) return
    const mandag = startOfWeek(dag)
    settValgt(mandag === startOfWeek(iDag) ? null : mandag)
    // Knappen som ble trykket, forsvinner: fokus står på uka.
    if (fokus) requestAnimationFrame(() => ukenavn.current?.focus())
  }
  const lag = useCallback(
    (poster: Agendapost[], plan: Lesbarplan): Ukemodell => ({
      ...ukeagenda(poster, uke!, iDag!),
      uke: uke!,
      neste: denne ? nesteVakt(plan.state, plan.grunnlag.meg, iDag!, uke!.til) : null,
    }),
    [uke, iDag, denne],
  )

  if (data.plan.status === 'finnesIkke' || mangler?.status === 'finnesIkke') return null
  return (
    <>
      <section className="oppsummering ukeagenda" aria-labelledby={tittelId}>
        <Panelhode ikon={ikon} id={tittelId}>
          {tittel}
        </Panelhode>
        {uke && iDag ? (
          <div className="ukeagenda__nav">
            <KIkonknapp ikon="chev" data-pilretning="forrige" etikett="Forrige uke" onClick={() => tilUke(addDays(uke.fra, -7))} />
            <p className="ukeagenda__uke" aria-live="polite" tabIndex={-1} ref={ukenavn}>
              {uketittel(uke, iDag)}
            </p>
            <KIkonknapp ikon="chev" etikett="Neste uke" onClick={() => tilUke(addDays(uke.fra, 7))} />
            {!denne ? (
              <Knapp ikon="pil" data-pilretning={iDag < uke.fra ? 'forrige' : 'neste'} onClick={() => tilUke(iDag, true)}>
                Denne uken
              </Knapp>
            ) : null}
          </div>
        ) : null}
        {data.plan.status === 'klar' && uke && iDag ? (
          <>
            <Agendabeskjed utdatert={data.plan.utdatert} provIgjenPlan={data.plan.provIgjen} aktiviteter={data.aktiviteter} />
            <Agendamodell fagmiljo={fagmiljo.id} plan={data.plan.plan} aktiviteter={data.aktiviteter} rom={uke} iDag={iDag} lag={lag}>
              {(m, henter) => <Ukeinnhold modell={m} henter={henter} iDag={iDag} onApne={apne} onTilUke={(d) => tilUke(d, true)} />}
            </Agendamodell>
          </>
        ) : (
          <Panelstatus innhold={data.plan.status === 'feil' ? data.plan : mangler?.status === 'feil' ? mangler : { status: 'laster' }} />
        )}
        <Knappelenke variant={PANELKNAPP} className="oppsummering__alle" href={personaladresse('min-plan')} icon={<Ikon navn="chev" />}>
          Min plan
        </Knappelenke>
      </section>
      {vindu && grunnlag ? <Aktivitetsvindulaster fagmiljo={fagmiljo.id} grunnlag={grunnlag} valg={vindu} onEndret={data.aktiviteterEndret} onUtfort={utfort} onLukk={lukk} /> : null}
      {melding}
    </>
  )
}

function Ukeinnhold({ modell: m, henter, iDag, onApne, onTilUke }: { modell: Ukemodell; henter: boolean; iDag: IsoDate; onApne: (f: Aktivitetsforekomst) => void; onTilUke: (dag: IsoDate) => void }) {
  const id = useId()
  const [tidligere, settTidligere] = useState(false)
  const antallTidligere = m.tidligere.reduce((n, d) => n + d.poster.length, 0)
  const tom = !antallTidligere && m.dager.every((d) => !d.poster.length)
  return (
    <Ventedekke className="ukeagenda__innhold" henter={henter} tekst="Henter uken …">
      {tom ? (
        <p className="oppsummering__tom">Ingenting registrert denne uken.</p>
      ) : (
        <>
          {antallTidligere ? (
            <div className="ukeagenda__tidligere">
              <button type="button" className="agenda__flere ukeagenda__tidligereknapp" aria-expanded={tidligere} aria-controls={`${id}-tidligere`} onClick={() => settTidligere((t) => !t)}>
                <KIkon navn="chev" storrelse="ui" className="agenda__flereikon" />
                Tidligere i uken ({antallTidligere})
              </button>
              <div id={`${id}-tidligere`} hidden={!tidligere}>
                {tidligere ? <Agenda dager={m.tidligere} iDag={iDag} onApneAktivitet={onApne} begrens /> : null}
              </div>
            </div>
          ) : null}
          <Agenda dager={m.dager} iDag={iDag} onApneAktivitet={onApne} begrens />
        </>
      )}
      {m.neste ? (
        <button type="button" className="ukeagenda__neste" onClick={() => onTilUke(m.neste!.dato)}>
          <span className="ukeagenda__nesteetikett">Neste vakt</span>
          <span aria-hidden="true"> · </span>
          <span className="kun-skjermleser">: </span>
          {nesteVakttekst(m.neste, iDag)}
        </button>
      ) : null}
    </Ventedekke>
  )
}
