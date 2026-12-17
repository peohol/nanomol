/**
 * «Dagen i dag» øverst på forsiden (P5, A-NY-09, personal-design.md §3,
 * K-UI-4): en ren leseflate for alle roller i fagmiljøet brukeren arbeider i.
 * Datoen mellom to like piler, de fremhevede oppgavene som kort øverst, og så
 * alle andre én gang i visningsgruppene: til stede etter stilling, de andre
 * etter navn, med statusen under navnet. Bare den publiserte planen, aldri
 * kladden. Tomme plasser som i kalenderen (P7c, `visUdekket`): «Udekket» bare
 * for vaktplanansvarlige og lokale administratorer innen den publiserte
 * planen, ellers ingenting. Ingen redigering og ingen klikk på medarbeiderne:
 * bare en forklaring med statusen og merknaden der det finnes en merknad.
 *
 * Registrert på forsiden i `src/forside/registrerte.ts` med funksjonen
 * `personal`, så bare den som har den, ser den.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { addDays, endOfMonth, startOfMonth } from '@delt/personal/dates'
import { can } from '@delt/personal/permissions'
import { rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, PlannerState, StatusDefinition } from '@delt/personal/types'
import { Knappelenke } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { PANELKNAPP, Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { personaladresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import type { Kalendergrunnlag } from '../kalender/data'
import { Profilbilder } from '../profilbilder'
import { Avatar, Hint, KIkon, KIkonknapp, Knapp, Personnavn, StatusIkon } from '../kalender/deler'
import { dagsplan, dato, detaljtekst, etterStilling, kortnavn, tilstedegruppe, tomPlassKort, toneKlasse, type Dagsplan, type Personrad, type Plass, type Tilleggsstatus } from '../kalender/visning'
import { fortsetterEtter, sluttekst } from '@delt/personal/forlop'
import { useForlop } from '../kalender/forlop'
import { Foreldet } from './Foreldet'
import { useLesbarplan, type Tidsrom } from './plan'
import '../kalender/kalender.css'
import './forside.css'

/** Måneden dagen er i: navigeringen i den trenger ingen ny henting. */
const maneden = (dag: IsoDate): Tidsrom => ({ fra: startOfMonth(dag), til: endOfMonth(dag) })

export function Dagenidag({ fagmiljo }: Modulinnholdprops) {
  // `null`: dagen i dag, slik databasen sier den er (også etter midnatt).
  const [valgt, settValgt] = useState<IsoDate | null>(null)
  const tidsrom = useCallback((g: Kalendergrunnlag) => maneden(valgt ?? g.iDag), [valgt])
  const tilstand = useLesbarplan(fagmiljo.id, valgt ? startOfMonth(valgt) : 'i-dag', tidsrom)
  // Dagen i dag fra den siste planen som ble vist: datopilene står mens en annen måned hentes,
  // så fokus blir der det var.
  const sist = useRef<IsoDate | null>(null)
  if (tilstand.status === 'klar') sist.current = tilstand.plan.today
  if (tilstand.status === 'finnesIkke') return null
  const today = tilstand.status === 'klar' ? tilstand.plan.today : sist.current
  if (!today) return <Panelstatus innhold={tilstand.status === 'feil' ? tilstand : { status: 'laster' }} />
  const dag = valgt ?? today
  const til = (d: IsoDate) => settValgt(d === today ? null : d)
  return (
    <div className="dagen" aria-busy={tilstand.status === 'laster'}>
      <div className="dagen__hode">
        <div className="dagen__datonav">
          <KIkonknapp ikon="chev" data-retning="forrige" etikett="Forrige dag" onClick={() => til(addDays(dag, -1))} />
          <h2 className="dagen__dato" aria-live="polite">
            {dato.lang(dag)}
          </h2>
          <KIkonknapp ikon="chev" etikett="Neste dag" onClick={() => til(addDays(dag, 1))} />
          {dag !== today ? (
            <Knapp ikon="pil" data-retning={today < dag ? 'forrige' : 'neste'} onClick={() => til(today)}>
              I dag
            </Knapp>
          ) : null}
        </div>
        <Knappelenke variant={PANELKNAPP} href={personaladresse('kalender', dag)} icon={<Ikon navn="chev" />}>
          Gå til kalenderen
        </Knappelenke>
      </div>
      {tilstand.status === 'klar' ? <Foreldet utdatert={tilstand.utdatert} provIgjen={tilstand.provIgjen} /> : null}
      {tilstand.status === 'klar' ? (
        <Profilbilder medarbeidere={tilstand.plan.grunnlag.medarbeidere}>
          <Dagen fagmiljo={fagmiljo.id} tidsrom={tilstand.plan.tidsrom} state={tilstand.plan.state} today={today} plan={dagsplan(tilstand.plan.state, dag, today, tilstand.plan.aktivPaa, { planlegger: can(tilstand.plan.grunnlag.rolle, 'editCalendar') })} />
        </Profilbilder>
      ) : (
        <Panelstatus innhold={tilstand} />
      )}
      <Hint />
    </div>
  )
}

function Dagen({ fagmiljo, tidsrom, state, today, plan }: { fagmiljo: string; tidsrom: Tidsrom; state: PlannerState; today: IsoDate; plan: Dagsplan }) {
  // Når en sammenhengende status slutter, sett fra i dag (#843, alle statuser fra #864): «t.o.m. fredag», «inntil videre»;
  // ingenting når dagen som vises, er den siste (#1021).
  const forlop = useForlop(fagmiljo, state, today, tidsrom.fra, tidsrom.til, state)
  const slutt = (r: Personrad): string | undefined => {
    if (!r.status) return undefined
    const f = forlop(r.person.id, plan.dato, r.status.id)
    return fortsetterEtter(f, plan.dato) ? sluttekst(f!, today, { relativ: true }) : undefined
  }
  return (
    <>
      {plan.fridag ? <p className="dagen__fri">{plan.fridag}</p> : null}
      <Dagsinnhold state={state} today={today} plan={plan} slutt={slutt} />
    </>
  )
}

/** Korte navn som i kalenderen (`kortnavn`), regnet ut blant alle medarbeiderne i planen (#791). */
type Kortnavn = ReadonlyMap<string, string>

/** Når fraværet til personen i raden slutter, eller ingenting. */
type Slutt = (r: Personrad) => string | undefined

function Dagsinnhold({ state, today, plan, slutt }: { state: PlannerState; today: IsoDate; plan: Dagsplan; slutt: Slutt }) {
  const kort = useMemo(() => kortnavn(state.people), [state.people])
  if (!plan.plasser.length && !plan.grupper.length) return <p className="dagen__tom">Ingen registreringer denne dagen.</p>
  const tilstede = tilstedegruppe(rulesForDate(state, plan.dato, today))?.id
  return (
    <div className="dagen__innhold">
      {plan.plasser.length ? (
        <ul className="dagen__plasser" aria-label="Oppgaver">
          {plan.plasser.map((p, i) => (
            <Plasskort key={`${p.status.id}-${p.person?.id ?? i}`} p={p} kort={kort} />
          ))}
        </ul>
      ) : null}
      {plan.grupper.map((g) => (
        <section key={g.gruppe} className="dagen__gruppe" aria-label={g.navn}>
          <h3 className="dagen__gruppenavn">{g.navn}</h3>
          {g.gruppe === tilstede ? (
            <div className="dagen__stillinger">
              {etterStilling(state, g.personer).map((s) => (
                <div key={s.id} className="dagen__stilling">
                  <span className="dagen__stillingsnavn">{s.navn}</span>
                  <Personkort rader={s.personer} kort={kort} slutt={slutt} />
                </div>
              ))}
            </div>
          ) : (
            <Personkort rader={g.personer} kort={kort} slutt={slutt} />
          )}
        </section>
      ))}
    </div>
  )
}

/** Statusen og merknaden i en forklaring ved peker, fokus og berøring, og i navnet for skjermlesere. Uten merknad: ingenting å fokusere. */
function Merknad({ forklaring, children, className }: { forklaring: string | undefined; children: ReactNode; className: string }) {
  if (!forklaring) return <span className={className}>{children}</span>
  return (
    <span className={`${className} dagen__merknad`} tabIndex={0} data-hint={forklaring}>
      {children}
      <KIkon navn="merknad" className="dagen__merknadsikon" aria-hidden="true" />
      <span className="kun-skjermleser">. {forklaring}</span>
    </span>
  )
}

/** Statusene med merknad eller klokkeslett, «Møte: 09:00–10:00; Undervisning: …», eller ingenting. */
function forklaringer(statuser: readonly { status: StatusDefinition; entry?: CalendarEntry | undefined }[]): string | undefined {
  const deler = statuser.flatMap((s) => {
    const info = detaljtekst(s.entry)
    return info ? [`${s.status.name}: ${info}`] : []
  })
  return deler.length ? deler.join('; ') : undefined
}

/** De andre statusene medarbeideren har samme dag (#1028): ikon og navn etter hovedstatusen. */
function Andre({ andre }: { andre?: readonly Tilleggsstatus[] | undefined }) {
  if (!andre?.length) return null
  return (
    <span className="dagen__andre">
      {andre.map((a) => (
        <span key={a.entry.id} className={`dagen__annen ${toneKlasse(a.status)}`}>
          <StatusIkon def={a.status} />
          {a.status.name}
        </span>
      ))}
    </span>
  )
}

/** En fremhevet oppgave: hvem som har den, eller tydelig udekket (bare der `dagsplan` gir en tom plass). */
function Plasskort({ p, kort }: { p: Plass; kort: Kortnavn }) {
  return (
    <li className={`dagen__plass ${toneKlasse(p.status)}`} data-udekket={p.person ? undefined : ''}>
      <span className="dagen__plasstype">
        <StatusIkon def={p.status} />
        {p.status.name}
      </span>
      {p.person ? (
        <Merknad className="dagen__hvem" forklaring={forklaringer([{ status: p.status, entry: p.entry }, ...(p.andre ?? [])])}>
          <Avatar navn={p.person.name} id={p.person.id} />
          <span className="dagen__navn">
            <Personnavn navn={p.person.name} kort={kort.get(p.person.id)} />
          </span>
          <Andre andre={p.andre} />
        </Merknad>
      ) : (
        <span className="dagen__hvem dagen__hvem--tom">
          <KIkon navn="udekket" aria-hidden="true" />
          {tomPlassKort(p)}
        </span>
      )}
    </li>
  )
}

/** Medarbeiderkortene: avatar og navn, med statusen på egen linje når den finnes. */
function Personkort({ rader, kort, slutt }: { rader: Personrad[]; kort: Kortnavn; slutt: Slutt }) {
  return (
    <ul className="dagen__personer">
      {rader.map((r) => {
        const til = slutt(r)
        return (
          <li key={r.person.id} className={r.status ? toneKlasse(r.status) : undefined}>
            <Merknad className="dagen__person" forklaring={r.status ? forklaringer([{ status: r.status, entry: r.entry }, ...(r.andre ?? [])]) : undefined}>
              <Avatar navn={r.person.name} id={r.person.id} />
              <span className="dagen__persontekst">
                <span className="dagen__personnavn">
                  <Personnavn navn={r.person.name} kort={kort.get(r.person.id)} />
                </span>
                {r.status ? (
                  <span className="dagen__status">
                    <StatusIkon def={r.status} />
                    {r.status.name}
                    {til ? <span className="dagen__slutt">{til}</span> : null}
                    <Andre andre={r.andre} />
                  </span>
                ) : null}
              </span>
            </Merknad>
          </li>
        )
      })}
    </ul>
  )
}
