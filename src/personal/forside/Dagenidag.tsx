/**
 * «Dagen i dag» øverst på forsiden (P5, A-NY-09, personal-design.md §3,
 * K-UI-4): en ren leseflate for alle roller i fagmiljøet brukeren arbeider i.
 * Datoen mellom to like piler, de fremhevede oppgavene som kort øverst, og så
 * alle andre én gang i visningsgruppene: til stede etter stilling, de andre
 * etter navn, med statusen under navnet. Bare den publiserte planen, aldri
 * kladden. Tomme plasser som i kalenderen (P7c, `visUdekket`): «Udekket» bare
 * for vaktplanansvarlige og lokale administratorer innen den publiserte
 * planen, ellers ingenting. Ingen redigering og ingen klikk på medarbeiderne.
 * Hver status står med ikonet, tittelen (merknaden, ellers statusnavnet) og
 * klokkeslettet (#1051), så ingenting står bare i en forklaring.
 *
 * Registrert på forsiden i `src/forside/registrerte.ts` med funksjonen
 * `personal`, så bare den som har den, ser den.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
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
import { Oppstartslinje } from '../kalender/Oppstartslinje'
import { begynner } from '../medarbeidere/modell'
import { Profilbilder } from '../profilbilder'
import { Avatar, KIkon, KIkonknapp, Knapp, Personnavn, StatusIkon, Statustekst } from '../kalender/deler'
import { dagsplan, dato, etterStilling, klokkeslett, kortnavn, statustittel, tilstedegruppe, tomPlassKort, toneKlasse, type Dagsplan, type Personrad, type Plass, type Tilleggsstatus } from '../kalender/visning'
import { fortsetterEtter, sluttekst } from '@delt/personal/forlop'
import { useForlop } from '../kalender/forlop'
import { Foreldet } from './Foreldet'
import { useLesbarplan, type Tidsrom } from './plan'
import '../kalender/kalender.css'
import './forside.css'

/** Den innloggedes første arbeidsdag når hun ikke har begynt ennå (#1158); ellers `null`. */
const forsteArbeidsdag = (g: Kalendergrunnlag): IsoDate | null =>
  begynner(
    g.medarbeidere.find((m) => m.id === g.meg),
    g.iDag,
  )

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
      {tilstand.status === 'klar' ? <Oppstartslinje dag={forsteArbeidsdag(tilstand.plan.grunnlag)} /> : null}
      <div className="dagen__hode">
        <div className="dagen__datonav">
          <KIkonknapp ikon="chev" data-pilretning="forrige" etikett="Forrige dag" onClick={() => til(addDays(dag, -1))} />
          <h2 className="dagen__dato" aria-live="polite">
            {dato.lang(dag)}
          </h2>
          <KIkonknapp ikon="chev" etikett="Neste dag" onClick={() => til(addDays(dag, 1))} />
          {dag !== today ? (
            <Knapp ikon="pil" data-pilretning={today < dag ? 'forrige' : 'neste'} onClick={() => til(today)}>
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

/**
 * Én status (#1051): ikonet, tittelen (merknaden, ellers statusnavnet) og under den klokkeslettet med klokkeikonet
 * (`Statustekst`). Uten `ikon` (den fremhevede oppgaven, som har statusen som overskrift) står tittelen bare når den
 * er en merknad.
 */
function Status({ def, entry, ikon = true }: { def: StatusDefinition; entry?: CalendarEntry | undefined; ikon?: boolean }) {
  const tid = klokkeslett(entry)
  const tittel = ikon || entry?.note?.trim() ? statustittel(def, entry) : null
  if (!tittel && !tid) return null
  return (
    <span className={`dagen__annen ${toneKlasse(def)}`}>
      {ikon ? <StatusIkon def={def} /> : null}
      <Statustekst tittel={tittel} tid={tid} />
    </span>
  )
}

/** De andre statusene medarbeideren har samme dag (#1028) etter hovedstatusen. */
function Andre({ andre }: { andre?: readonly Tilleggsstatus[] | undefined }) {
  if (!andre?.length) return null
  return (
    <>
      {andre.map((a) => (
        <Status key={a.entry.id} def={a.status} entry={a.entry} />
      ))}
    </>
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
        <>
          <span className="dagen__hvem">
            <Avatar navn={p.person.name} id={p.person.id} />
            <span className="dagen__navn">
              <Personnavn navn={p.person.name} kort={kort.get(p.person.id)} />
            </span>
          </span>
          {p.entry?.note?.trim() || p.entry?.time || p.andre?.length ? (
            <span className="dagen__status">
              <Status def={p.status} entry={p.entry} ikon={false} />
              <Andre andre={p.andre} />
            </span>
          ) : null}
        </>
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
            <span className="dagen__person">
              <Avatar navn={r.person.name} id={r.person.id} />
              <span className="dagen__persontekst">
                <span className="dagen__personnavn">
                  <Personnavn navn={r.person.name} kort={kort.get(r.person.id)} />
                </span>
                {r.status ? (
                  <span className="dagen__status">
                    <Status def={r.status} entry={r.entry} />
                    {til ? <span className="dagen__slutt">{til}</span> : null}
                    <Andre andre={r.andre} />
                  </span>
                ) : null}
              </span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
