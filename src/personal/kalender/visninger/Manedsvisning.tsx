/**
 * Månedsvisningen (A-KAL-04, A-MRK-04): måneden i hele uker med dekningen og
 * alle statuser. Hver medarbeider med status er ett kompakt kort med ikon og
 * kort navn, også når flere har samme status, med én forklaring for hele
 * kortet og i to indre kolonner når det er plass. De fremhevede oppgavene står
 * først, med de udekkede plassene der de vises (`visUdekket`). Datotallet
 * åpner dagen og ukenummeret uka; plussknappen på datolinjen åpner
 * statusvelgeren direkte (en kollega for seg selv, vaktplanansvarlige etter
 * valget av medarbeider, P7c), og til høyre for den står plussknappen for en
 * ny aktivitet (#841). Et kort åpner medarbeiderens boble. Et kort kan dras til en annen dato (hele
 * dagen er slippmål) eller rett på en annens kort (bytte).
 *
 * For å holde dagene korte (#843) står bare de fremhevede oppgavene (Vakt 1,
 * Vakt 2, Referent) med navn. De andre statusene er samlet under «Jobber» og
 * «Fraværende» som ikon med antall (`Klynge`); navnene står ved pekeren og i
 * en liten liste ved trykk, og et navn der åpner den vanlige boblen. Grupper
 * uten noen står ikke.
 */
import { useMemo, useState } from 'react'
import { isAbsence } from '@delt/personal/catalog'
import { isoWeek, isWeekend, startOfWeek } from '@delt/personal/dates'
import { rulesForDate } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, Person, StatusDefinition } from '@delt/personal/types'
import { trykket, type Cellehandlinger } from '../cellehandlinger'
import { Avatar, Boble, KIkon, StatusIkon, Statustekst } from '../deler'
import { useKalenderbilde } from '../Kalenderdata'
import { useKladd } from '../Kladdlag'
import { dagsplan, dato, detaljtekst, helligdag, klokkeslett, kortnavn, manedsrutenett, skjultForklaring, sorter, statusdef, tomPlass, tomPlassKort, toneKlasse, udekketTekst, type Manedsdag, type Personrad, type Tilleggsstatus } from '../visning'
import { AktiviteterIManed, NyAktivitet } from '../../aktiviteter/Kalenderaktiviteter'
import { useFerietilstand } from '../../ferie/Feriekalender'
import { Avslagsmerke, AVSLATT, datoEtikett, dobbeltklikk, fjernesTekst, GODKJENT, Godkjenthake, MAKS_TILLEGGSIKONER, opplysning, piltaster, statustekst, Tilleggsikoner, tilleggsikoner, useKanEndre, useKladdcelle } from './celler'

export function Manedsvisning({ dag, ctx }: { dag: IsoDate; ctx: Cellehandlinger }) {
  const { kolonner, uker } = manedsrutenett(dag, ctx.vises)
  const navn = useMemo(() => kortnavn(ctx.alle), [ctx.alle])
  const forste = uker[0] ?? []
  const mnd = dag.slice(0, 7)
  /** Dagene som står som en liste på smal skjerm: månedens egne dager med en celle (`Dagen`). */
  const iListen = uker.flat().filter((x) => harCelle(x) && x.dato.slice(0, 7) === mnd)
  const listetopp = iListen[0]?.dato
  const listebunn = iListen[iListen.length - 1]?.dato
  /**
   * Dagene i hjørnene følger rammens runding, så markeringen av i dag ikke
   * kuttes: i rutenettet de to nederst, i listen på smal skjerm den første
   * og den siste dagen (#646, #668).
   */
  const hjorne = (x: Manedsdag, r: number, k: number) =>
    [
      r === uker.length - 1 && k === 0 ? 'maned__dag--hjorne-v' : '',
      r === uker.length - 1 && k === kolonner.length - 1 ? 'maned__dag--hjorne-h' : '',
      x.dato === listetopp ? 'maned__dag--listetopp' : '',
      x.dato === listebunn ? 'maned__dag--listebunn' : '',
    ]
      .filter(Boolean)
      .join(' ')
  return (
    <div className="maned" style={{ ['--kolonner' as string]: kolonner.length }} onKeyDown={piltaster}>
      {forste.map((x) => (
        <div key={x.dato} className="maned__ukedag" aria-hidden="true">
          {dato.ukedagKort(x.dato)}
        </div>
      ))}
      {uker.map((uke, r) =>
        uke.map((x, k) =>
          harCelle(x) ? (
            <Dagen key={x.dato} x={x} mnd={mnd} rad={r} kol={k} ukestart={k === 0} hjorne={hjorne(x, r, k)} navn={navn} ctx={ctx} />
          ) : (
            <div key={x.dato} className="maned__dag maned__dag--tom" aria-hidden="true" />
          ),
        ),
      )}
    </div>
  )
}

/** Dagen har en egen celle; en skjult helgedag står som et tomt felt i rutenettet og ikke i listen. */
const harCelle = (x: Manedsdag) => x.vises || !isWeekend(x.dato)

function Dagen({
  x,
  mnd,
  rad,
  kol,
  ukestart,
  hjorne,
  navn,
  ctx,
}: {
  x: Manedsdag
  mnd: string
  rad: number
  kol: number
  ukestart: boolean
  hjorne: string
  navn: Map<string, string>
  ctx: Cellehandlinger
}) {
  const { state, today, meg } = useKalenderbilde()
  const k = useKladd()
  const kanEndre = useKanEndre(ctx.planlegger)
  const ferie = useFerietilstand()
  const d = x.dato
  // Den innloggedes eget avslag på dagen (#1044): en personlig beskjed ved siden av det dagen ellers har.
  const avslag = meg ? ferie.avslagPaa(meg, d) : undefined
  const plan = dagsplan(state, d, today, ctx.aktivPaa, { planlegger: ctx.planlegger, ...(k.planlegger ? { konflikter: k.konflikter } : {}) })
  const dk = ctx.dekning(d)
  const synlig = new Set(ctx.folk.map((p) => p.id))
  const fjernet = k.fjernet(d).filter((c) => c.erstatter.length && synlig.has(c.personId))
  const iPlass = new Set(plan.plasser.flatMap((p) => (p.person ? [p.person.id] : [])))
  const andre = sorter(
    state,
    plan.personer.filter((r) => r.entry && r.status && !iPlass.has(r.person.id) && synlig.has(r.person.id)),
    'status',
  )
  const fri = helligdag(rulesForDate(state, d, today), d) ?? (plan.arbeidsdag ? undefined : plan.fridag)
  const pluss = x.vises ? ctx.pluss(d) : null
  const klasse = [
    'maned__dag',
    d === today ? 'idag' : '',
    startOfWeek(d) === startOfWeek(today) ? 'maned__dag--denne' : '',
    d.slice(0, 7) !== mnd ? 'maned__dag--utenfor' : '',
    plan.arbeidsdag ? '' : 'maned__dag--fri',
    x.vises ? '' : 'maned__dag--skjult',
    hjorne,
  ]
  return (
    <div
      className={klasse.filter(Boolean).join(' ')}
      aria-current={d === today ? 'date' : undefined}
      data-mal-dato={x.vises ? d : undefined}
      data-udekket={dk.udekket.length ? '' : undefined}
      data-bemanning={dk.bemanning?.niva}
    >
      <div className="maned__datolinje">
        <button
          type="button"
          className="maned__dato"
          data-rad={rad}
          data-kol={kol}
          data-idag-fokus={d === today ? '' : undefined}
          onClick={() => ctx.gaa('dag', d)}
          aria-label={datoEtikett(d, dk)}
        >
          <span className="maned__ukedagnavn" aria-hidden="true">
            {dato.ukedagKort(d)}
          </span>
          <span className="maned__tall">{Number(d.slice(8))}</span>
          {d.slice(8) === '01' || (rad === 0 && kol === 0) ? <small>{dato.mndKort(d)}</small> : null}
        </button>
        {x.vises ? (
          <div className="maned__plusser">
            {pluss ? (
              <button
                type="button"
                className="maned__pluss"
                aria-label={`Legg til status, ${dato.langAar(d)}`}
                data-hint="Legg til status"
                onClick={(ev) => ctx.aapne(pluss.personId, d, ev.currentTarget)}
              >
                <KIkon navn="plus" />
              </button>
            ) : (
              // Plassen til statusens «+», så aktivitetens står på samme sted alle dagene.
              <span className="maned__pluss maned__pluss--tom" aria-hidden="true" />
            )}
            <NyAktivitet dag={d} className="maned__pluss maned__pluss--aktivitet" />
          </div>
        ) : null}
        {ukestart ? (
          <button
            type="button"
            className="maned__uke"
            onClick={() => ctx.gaa('uke', d)}
            aria-label={`Uke ${isoWeek(d)}${startOfWeek(d) === startOfWeek(today) ? ', denne uka' : ''}`}
          >
            U{isoWeek(d)}
          </button>
        ) : null}
      </div>
      {fri ? <span className="maned__fri">{fri}</span> : null}
      {x.vises ? <AktiviteterIManed dag={d} /> : null}
      {dk.udekket.length || dk.bemanning ? <span className="kun-skjermleser">{udekketTekst(dk)}</span> : null}
      {x.vises ? (
        <ul className="maned__kortene">
          {plan.plasser.map((pl, i) =>
            pl.person && pl.entry ? (
              synlig.has(pl.person.id) ? (
                <li key={pl.entry.id}>
                  <Manedskort
                    entry={pl.entry}
                    def={pl.status}
                    person={pl.person}
                    navn={navn.get(pl.person.id) ?? pl.person.name}
                    endres={kanEndre(pl.entry)}
                    ctx={ctx}
                    andre={pl.andre}
                  />
                </li>
              ) : null
            ) : (
              <li key={`tom-${pl.status.id}-${i}`}>
                <button
                  type="button"
                  className={`mkort mkort--udekket ${toneKlasse(pl.status)}`}
                  data-konflikt={pl.konflikt ? '' : undefined}
                  aria-label={`${pl.status.name}: ${tomPlass(pl)}, ${dato.langAar(d)}`}
                  data-hint={pl.konflikt ? `${tomPlass(pl).charAt(0).toUpperCase()}${tomPlass(pl).slice(1)}` : undefined}
                  onClick={(ev) => ctx.aapne(undefined, d, ev.currentTarget)}
                >
                  <StatusIkon def={pl.status} />
                  <span className="mkort__navn" aria-hidden="true">
                    {tomPlassKort(pl)}
                  </span>
                </button>
              </li>
            ),
          )}
          {klynger(andre).map((g) => (
            <li key={g.navn} className="maned__gruppe">
              <span className="maned__gruppenavn">{g.navn}</span>
              <span className="maned__klynger">
                {g.statuser.map((x) => (
                  <Klynge key={x.def.id} def={x.def} rader={x.rader} dag={d} navn={navn} ctx={ctx} kanEndre={kanEndre} />
                ))}
              </span>
            </li>
          ))}
          {avslag && meg ? (
            <li>
              <button
                type="button"
                className="mkort mkort--avslag"
                aria-label={`${AVSLATT}, ${dato.langAar(d)}`}
                onClick={(ev) => ctx.aapne(meg, d, ev.currentTarget)}
              >
                <Avslagsmerke />
              </button>
            </li>
          ) : null}
          {fjernet.map((c) => {
            const def = statusdef(state, rulesForDate(state, d, today), c.erstatter[0]!.statusId)
            const hvem = navn.get(c.personId) ?? ''
            return def ? (
              <li key={`fjernes-${c.personId}`}>
                <span className={`mkort mkort--fjernes ${toneKlasse(def)}`} data-hint={`${fjernesTekst(def)}: ${hvem}`}>
                  <StatusIkon def={def} />
                  <Avatar navn={ctx.alle.find((p) => p.id === c.personId)?.name ?? hvem} id={c.personId} liten />
                  <s className="mkort__navn">{hvem}</s>
                  <span className="kun-skjermleser">, {fjernesTekst(def)}</span>
                </span>
              </li>
            ) : null
          })}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * Ett kompakt kort per medarbeider og status: statusikon, profilbilde (eller
 * initialene), navnet og merknadsikon, med en forklaring over kortet med bare
 * det som ikke synes: merknaden, klokkeslettet og de andre statusene (#1051). Statusikonet står først, så
 * ikonene står på linje med de udekkede plassene (#701, §10.4).
 * Kan dras når den innloggede kan endre statusen, og er slippmål for et bytte.
 */
function Manedskort({
  entry,
  def,
  person,
  navn,
  endres,
  ctx,
  andre = [],
}: {
  entry: CalendarEntry
  def: StatusDefinition
  person: Person
  navn: string
  endres: boolean
  ctx: Cellehandlinger
  /** De andre statusene medarbeideren har samme dag (#1028): ikonene etter navnet, og med i forklaringen. */
  andre?: readonly Tilleggsstatus[] | undefined
}) {
  const kladd = useKladdcelle()
  const ferie = useFerietilstand()
  const kl = kladd(entry)
  const godkjent = !kl.kladd && ferie.godkjent(entry)
  const forklaring = `${person.name}: ${[statustekst(def, entry, kl, godkjent), ...andre.map((a) => statustekst(a.status, a.entry, kladd(a.entry)))].join('; ')}`
  // Ved pekeren bare det som ikke synes (#1051): navnet og statusen står på kortet, ikonene for de andre statusene.
  const ikoner = ikonene(andre, ctx)
  const hint = skjultForklaring([
    { ...opplysning({ def, entry, konflikt: kl.konflikt }), synlig: { ikon: true, tittel: false, tid: false } },
    ...andre.map((a) => ({
      ...opplysning({ def: a.status, entry: a.entry, konflikt: kladd(a.entry).konflikt }),
      synlig: { ikon: ikoner.slice(0, MAKS_TILLEGGSIKONER).some((x) => x.id === a.entry.id), tittel: false, tid: false },
    })),
  ])
  // Kortet dempes bare når ingen av statusene er fremhevet (som klyngene, #1028); ikonene dempes hver for seg.
  const fremhevet = ctx.fremhevet(entry) || andre.some((a) => ctx.fremhevet(a.entry))
  return (
    <button
      type="button"
      className={['mkort', toneKlasse(def), fremhevet ? '' : 'kalendermerke--dempet'].filter(Boolean).join(' ')}
      data-flytt={endres ? entry.id : undefined}
      data-oppforing={entry.id}
      data-kladd={kl.kladd ? '' : undefined}
      data-konflikt={kl.konflikt ? '' : undefined}
      data-mal-dato={entry.date}
      data-mal-person={person.id}
      aria-label={forklaring}
      data-hint={hint}
      onClick={(ev) => ctx.aapne(person.id, entry.date, ev.currentTarget, trykket(ev))}
      onDoubleClick={endres ? dobbeltklikk(ctx, entry) : undefined}
    >
      <StatusIkon def={def} />
      <Avatar navn={person.name} id={person.id} liten />
      <span className="mkort__navn" aria-hidden="true">
        {navn}
      </span>
      {detaljtekst(entry) ? <KIkon navn="merknad" className="kalendermerke__merknad" /> : null}
      {entry.locked ? <KIkon navn="lock" className="kalendermerke__merknad" /> : null}
      {godkjent ? <Godkjenthake /> : null}
      {kl.konflikt ? <KIkon navn="advarsel" className="kalendermerke__konflikt" /> : null}
      <Tilleggsikoner ikoner={ikoner} fremhev={!ctx.fremhevet()} />
    </button>
  )
}

/** Ikonene til de andre statusene samme dag (#1028), dempet hver for seg etter Fremhev. */
const ikonene = (andre: readonly Tilleggsstatus[], ctx: Cellehandlinger) => tilleggsikoner(andre.map((a) => ({ entry: a.entry, def: a.status })), ctx, true)

/** Navnet, med de andre statusene samme dag i parentes (#1028). */
const medAndre = (navn: string, andre: readonly Tilleggsstatus[] = []) => (andre.length ? `${navn} (også ${andre.map((a) => a.status.name).join(', ')})` : navn)

type Rad = { person: Person; entry: CalendarEntry; andre?: readonly Tilleggsstatus[] | undefined }

/** «Jobber» og «Fraværende» med statusene i rekkefølgen de står, og hvem som har hver; tomme grupper står ikke. */
function klynger(rader: readonly Personrad[]) {
  const grupper = [
    { navn: 'Jobber', statuser: new Map<string, { def: StatusDefinition; rader: Rad[] }>() },
    { navn: 'Fraværende', statuser: new Map<string, { def: StatusDefinition; rader: Rad[] }>() },
  ]
  for (const r of rader) {
    if (!r.entry || !r.status) continue
    const g = grupper[isAbsence(r.status) ? 1 : 0]!.statuser
    const x = g.get(r.status.id) ?? { def: r.status, rader: [] }
    x.rader.push({ person: r.person, entry: r.entry, andre: r.andre })
    g.set(r.status.id, x)
  }
  return grupper.filter((g) => g.statuser.size).map((g) => ({ navn: g.navn, statuser: [...g.statuser.values()] }))
}

/**
 * Én status i «Jobber» eller «Fraværende»: ikonet og antallet, med navnene
 * ved pekeren. Et trykk åpner boblen rett for én, ellers listen over navnene,
 * der et navn åpner den vanlige boblen for medarbeideren den dagen.
 */
function Klynge({
  def,
  rader,
  dag,
  navn,
  ctx,
  kanEndre,
}: {
  def: StatusDefinition
  rader: Rad[]
  dag: IsoDate
  navn: Map<string, string>
  ctx: Cellehandlinger
  kanEndre: (e: CalendarEntry) => boolean
}) {
  const [anker, settAnker] = useState<HTMLElement | null>(null)
  const kladd = useKladdcelle()
  const ferie = useFerietilstand()
  // Ferie leder har godkjent (#1044): haken per navn, og på ikonet når den gjelder alle i klyngen.
  const godkjent = (e: CalendarEntry) => !kladd(e).kladd && ferie.godkjent(e)
  const alleGodkjent = rader.every((r) => godkjent(r.entry))
  const hvem = rader.map((r) => medAndre(navn.get(r.person.id) ?? r.person.name, r.andre)).join(', ')
  const forklaring = `${def.name}: ${hvem}`
  // Ikonet viser statusen og tallet hvor mange; ved pekeren bare hvem (#1051).
  // Klyngen gjelder hovedstatusen; den fremheves også når en av de andre statusene til en i den gjør det (#1028).
  const fremhevet = rader.some((r) => ctx.fremhevet(r.entry) || r.andre?.some((a) => ctx.fremhevet(a.entry)))
  // Med én medarbeider er ikonet medarbeiderens kort: det kan dras, er mål for et bytte og slettes med dobbeltklikk.
  const en = rader.length === 1 ? rader[0]! : undefined
  const endres = !!en && kanEndre(en.entry)
  return (
    <>
      <button
        type="button"
        className={['mklynge', toneKlasse(def), fremhevet ? '' : 'kalendermerke--dempet'].filter(Boolean).join(' ')}
        data-kladd={rader.some((r) => kladd(r.entry).kladd) ? '' : undefined}
        data-flytt={en && endres ? en.entry.id : undefined}
        data-mal-dato={en ? dag : undefined}
        data-mal-person={en?.person.id}
        onDoubleClick={en && endres ? dobbeltklikk(ctx, en.entry) : undefined}
        aria-label={
          en
            ? `${en.person.name}: ${[statustekst(def, en.entry, kladd(en.entry), godkjent(en.entry)), ...(en.andre ?? []).map((a) => statustekst(a.status, a.entry, kladd(a.entry)))].join('; ')}`
            : `${forklaring}${alleGodkjent ? `, ${GODKJENT}` : ''}, ${dato.langAar(dag)}`
        }
        aria-haspopup={rader.length > 1 ? 'dialog' : undefined}
        aria-expanded={rader.length > 1 ? !!anker : undefined}
        data-hint={hvem}
        onClick={(ev) => (rader.length === 1 ? ctx.aapne(rader[0]!.person.id, dag, ev.currentTarget) : settAnker(ev.currentTarget))}
      >
        <StatusIkon def={def} />
        <span className="mklynge__antall" aria-hidden="true">
          {rader.length}
        </span>
        {alleGodkjent ? <Godkjenthake /> : null}
      </button>
      {anker ? (
        <Boble anker={anker} etikett={`${def.name}, ${dato.lang(dag)}`} onLukk={() => settAnker(null)} klasse="mklynge__boble">
          <p className="mklynge__tittel">
            <StatusIkon def={def} />
            {def.name}, {dato.dagMnd(dag)}
          </p>
          <ul className="mklynge__navn">
            {rader.map((r) => (
              <li key={r.entry.id}>
                <button
                  type="button"
                  className="personvelger__rad"
                  onClick={() => {
                    const el = anker
                    settAnker(null)
                    ctx.aapne(r.person.id, dag, el)
                  }}
                >
                  <Avatar navn={r.person.name} id={r.person.id} liten />
                  <span className="personvelger__navn mklynge__person">
                    {r.person.name}
                    {/* Statusen står i boblens overskrift; under navnet merknaden og klokkeslettet (#1051). */}
                    <span className={toneKlasse(def)}>
                      <Statustekst tittel={r.entry.note?.trim()} tid={klokkeslett(r.entry)} />
                    </span>
                  </span>
                  {r.entry.locked ? <KIkon navn="lock" className="kalendermerke__merknad" /> : null}
                  {godkjent(r.entry) ? (
                    <>
                      <Godkjenthake />
                      <span className="kun-skjermleser">, {GODKJENT}</span>
                    </>
                  ) : null}
                  <Tilleggsikoner ikoner={ikonene(r.andre ?? [], ctx)} fremhev={!ctx.fremhevet()} />
                  {r.andre?.length ? <span className="kun-skjermleser">, også {r.andre.map((a) => a.status.name).join(', ')}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </Boble>
      ) : null}
    </>
  )
}
