/**
 * Fanen Vaktfordeling (personal-design.md §5, B19), for dem som redigerer
 * kalenderen: hvor langt planen er publisert, kladden med det den endrer,
 * konfliktene og de udekkede plassene, og «Publiser forslag», «Avbryt» og
 * «Trekk tilbake siste publisering». Kladden justeres i kalenderen, der den
 * har stiplet ramme. «Lag forslag» og «Oppdater forslaget» lager det
 * automatiske forslaget på serveren og legger det i kladden (P4c), og
 * «Hvordan fordeles vaktene?» forklarer det kort (`Fordelingsforklaring.tsx`).
 * Vaktbelastningen står under, også uten kladd (`Belastning.tsx`, P4d).
 *
 * Alt her er et grensesnitt: databasen kontrollerer rollen, revisjonene,
 * konfliktene og de udekkede plassene på nytt ved hvert kall.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { allocatedTypes, allocationPeriodError, resolvePersonRefs, type AllocationMode, type AllocationRequest } from '@delt/personal/allocation'
import { addMonths, endOfMonth } from '@delt/personal/dates'
import { beskrivKonflikt, FORELDET, nyttForslagHinder, type Kladd, type Publiseringscelle, type Publiseringsplan, type Udekket } from '@delt/personal/kladd'
import { hasDutyChoice, personById, rulesForDate, statusIndex } from '@delt/personal/rules'
import type { CalendarEntry, IsoDate, StatusDefinition } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Modallag } from '../../components/Modallag'
import { Panelhode } from '../../components/Panelhode'
import { Bryter } from '../../components/Bryter'
import { Trinnbryter, type Trinnvalg } from '../../components/Trinnbryter'
import { useHusket } from '../husk'
import type { Faneinnhold } from '../faner'
import { Belastning } from './Belastning'
import { Fordelingsforklaring, oppgavenavn } from './Fordelingsforklaring'
import { Hentestatus, KIkon, Knapp, StatusIkon } from './deler'
import { useKalender, useKalenderbilde } from './Kalenderdata'
import { Kalenderramme } from './Kalenderramme'
import { OPPDATERES, udekketIPlanen, useKladd, type Grunnlag, type Kladdlag } from './Kladdlag'
import type { SistePublisering } from './kladdmodell'
import { dato, flertall, kortnavn, toneKlasse } from './visning'
import './vaktfordeling.css'
import { Ventefelt } from '../../components/venting/Ventefelt'

export function Vaktfordelingside(innhold: Faneinnhold) {
  return (
    <Kalenderramme {...innhold}>
      <Vaktfordeling />
    </Kalenderramme>
  )
}

export function Vaktfordeling() {
  const { today, vis, hentet, hentefeil } = useKalender()
  const k = useKladd()
  // Den operative planen hentes for hele kladden og publiseringen, så planen og de udekkede plassene regnes riktig.
  const til = [k.kladd?.til, k.operativ.publishedThrough, k.sistePublisering?.til].reduce<IsoDate>((a, d) => (d && d > a ? d : a), today)
  const fra = k.kladd && k.kladd.fra < today ? k.kladd.fra : today
  useEffect(() => vis(fra, til), [vis, fra, til])
  const klar = k.hentet && hentet(fra, til)
  return (
    <div className="gruppeside__del vaktfordeling" aria-busy={!klar}>
      <Publiseringsstatus k={k} />
      <Hentestatus prefiks="vaktfordeling" />
      {!klar ? (
        // Etter en feil står «Prøv igjen» over, ikke en henting som aldri blir ferdig.
        hentefeil || k.hentefeil ? null : (
          <Ventefelt tekst="Henter kladden …" />
        )
      ) : k.kladd && k.plan ? (
        <Kladdpanel k={k} />
      ) : (
        <p className="gruppeside__ingress">
          Det er ingen kladd nå. Vakter du legger inn i kalenderen etter publisert plan, havner i kladden. Kollegene ser dem først når kladden er publisert.
        </p>
      )}
      {klar ? <Forslagsskjema k={k} /> : null}
      {klar ? <Belastning /> : null}
    </div>
  )
}

/** Hvorfor det som vises, kan være foreldet: en feil, eller en henting som pågår. */
function Usikkert({ k }: { k: Kladdlag }) {
  if (!k.usikkert) return null
  return k.usikkert === OPPDATERES ? (
    <p className="vaktfordeling__dempet" role="status">
      {k.usikkert}
    </p>
  ) : (
    <p className="vaktfordeling__advarsel" role="status">
      <KIkon navn="advarsel" /> {k.usikkert}
    </p>
  )
}

/**
 * En bekreftelse som gjelder nøyaktig det som ble vist da den ble åpnet. Er
 * det endret siden (`gyldig` usann), kan den ikke bekreftes: brukeren ser
 * det nye grunnlaget først (`onOppdater`). Mens det som vises kan være
 * foreldet, kan den heller ikke bekreftes.
 */
function Bekreftelse(props: {
  apen: boolean
  tittel: string
  gyldig: boolean
  endret: string
  bekreft: string
  k: Kladdlag
  /** Grunnlaget hentes på nytt: ingenting kan bekreftes ennå. */
  venter?: boolean
  onBekreft: () => void
  onOppdater: () => void
  onLukk: () => void
  children: ReactNode
}) {
  return (
    <Modallag
      apen={props.apen}
      tittel={props.tittel}
      ikon="publish"
      onLukk={props.onLukk}
      fot={
        <div className="vaktfordeling__knapper">
          <Knapp variant="subtle" onClick={props.onLukk}>
            Avbryt
          </Knapp>
          {props.gyldig ? (
            <Knapp variant="primary" data-autofocus="" disabled={props.k.arbeider || props.venter || !!props.k.usikkert} onClick={props.onBekreft}>
              {props.bekreft}
            </Knapp>
          ) : (
            <Knapp variant="primary" data-autofocus="" disabled={props.k.arbeider || props.venter} onClick={props.onOppdater}>
              Se det nye grunnlaget
            </Knapp>
          )}
        </div>
      }
    >
      {props.gyldig ? <Usikkert k={props.k} /> : (
        <p className="vaktfordeling__advarsel" role="alert">
          <KIkon navn="advarsel" /> {props.endret}
        </p>
      )}
      {props.children}
    </Modallag>
  )
}

/**
 * «Oppdater forslaget»: fyll hull og vurder konflikter på nytt i kladdens
 * tidsrom fra i dag, med færrest endringer, og hvorfor det ikke går (tidsrommet
 * er passert, eller lengre enn et forslag kan være).
 */
export function oppdatering(kladd: Kladd, today: IsoDate): { request: AllocationRequest | null; hinder: string | null } {
  const from = kladd.fra < today ? today : kladd.fra
  if (from > kladd.til) return { request: null, hinder: null }
  const feil = allocationPeriodError(from, kladd.til, today)
  return feil
    ? { request: null, hinder: `Kladden er for lang til å oppdateres samlet. ${feil} Publiser eller avbryt kladden først.` }
    : { request: { from, to: kladd.til, mode: 'repair', allowPublished: kladd.tillatPublisert }, hinder: null }
}

const MODUSER: readonly Trinnvalg<AllocationMode>[] = [
  { verdi: 'repair', merke: 'Fyll hull' },
  { verdi: 'new', merke: 'Fordel på nytt' },
]

/**
 * Perioden forslaget er beregnet for, når kladden er utvidet for hånd etter
 * det (B19): dagene utenfor er ikke vurdert av forslaget før det oppdateres.
 */
export function beregnetPeriode(kladd: Kladd, today: IsoDate): { from: IsoDate; to: IsoDate } | null {
  const r = kladd.forslag?.request
  if (!r) return null
  const start = kladd.fra < today ? today : kladd.fra
  return start > kladd.til || (r.from <= start && r.to >= kladd.til) ? null : { from: r.from, to: r.to }
}

/** «Lag forslag» for en periode: modusen, og tillatelsen til å endre publisert plan når perioden har publiserte dager. */
function Forslagsskjema({ k }: { k: Kladdlag }) {
  const { today, fagmiljo } = useKalenderbilde()
  const [skjema, settSkjema] = useHusket(`personal-forslag-${fagmiljo}`, () => ({
    fra: today,
    til: endOfMonth(addMonths(today, 1)),
    modus: 'repair' as AllocationMode,
    tillatPublisert: false,
  }))
  const [regner, settRegner] = useState(false)
  const endre = (endring: Partial<typeof skjema>) => settSkjema((s) => ({ ...s, ...endring }))
  const periodefeil = skjema.fra && skjema.til ? allocationPeriodError(skjema.fra, skjema.til, today) : 'Velg en periode.'
  const forste = skjema.fra < today ? today : skjema.fra
  const publisertIPerioden = !periodefeil && !!k.operativ.publishedThrough && k.operativ.publishedThrough >= forste
  // Har kladden tillatelsen, må et nytt forslag velge den uttrykkelig (`nyttForslagHinder`).
  const visTillatelse = publisertIPerioden || !!k.kladd?.tillatPublisert
  const request: AllocationRequest = { from: skjema.fra, to: skjema.til, mode: skjema.modus, allowPublished: visTillatelse && skjema.tillatPublisert }
  const hinder = periodefeil ? null : nyttForslagHinder(k.kladd, request, today)
  const ingenVakter = !allocatedTypes(k.operativ).length
  const oppgaver = oppgavenavn(k.operativ)
  const lag = async () => {
    settRegner(true)
    // Kladden slik skjemaet viste den; er den endret siden, lages ingenting (A-PUB-10).
    await k.lagForslag(request, k.kladd?.revisjon ?? null)
    settRegner(false)
  }
  /** Perioden utvidet så den dekker hele kladden fra i dag. */
  const dekkKladden = (kl: Kladd) => {
    const start = kl.fra < today ? today : kl.fra
    endre({ fra: forste < start ? forste : start, til: skjema.til > kl.til ? skjema.til : kl.til })
  }
  const dekker = !k.kladd || nyttForslagHinder(k.kladd, { ...request, allowPublished: true }, today) === null
  return (
    <section className="vaktfordeling__forslag" aria-labelledby="forslag-tittel">
      <Panelhode id="forslag-tittel" ikon="kalender">
        {k.kladd ? 'Nytt forslag i kladden' : 'Lag forslag'}
      </Panelhode>
      <p className="vaktfordeling__dempet">
        {k.kladd
          ? 'Forslaget lages oppå kladden og dekker hele kladden, så alt vurderes på nytt. Kladden beholdes; ingenting forkastes uten at du velger Avbryt.'
          : `Forslaget fordeler vaktene${oppgaver ? ` og ${oppgaver.toLowerCase()}` : ''} i perioden etter oppsettet, kvalifikasjonene, vaktandelene og fraværet, og legges i kladden.`}
      </p>
      <form
        className="vaktfordeling__skjema"
        onSubmit={(e) => {
          e.preventDefault()
          void lag()
        }}
      >
        <label className="felt">
          <span className="felt__merkelapp">Fra</span>
          <input className="felt__inndata" type="date" min={today} required value={skjema.fra} onChange={(e) => endre({ fra: e.target.value })} />
        </label>
        <label className="felt">
          <span className="felt__merkelapp">Til</span>
          <input
            className="felt__inndata"
            type="date"
            min={skjema.fra || today}
            required
            value={skjema.til}
            aria-invalid={!!periodefeil}
            onChange={(e) => endre({ til: e.target.value })}
          />
        </label>
        <Trinnbryter etikett="Hva skal gjøres" valg={MODUSER} verdi={skjema.modus} onVelg={(modus) => endre({ modus })} />
        {visTillatelse ? (
          <Bryter pa={skjema.tillatPublisert} onEndre={(tillatPublisert) => endre({ tillatPublisert })}>
            Tillat endringer i publisert plan
          </Bryter>
        ) : null}
        <Knapp type="submit" variant="primary" ikon="vakt" disabled={!!periodefeil || !!hinder || ingenVakter || k.arbeider || !!k.usikkert}>
          {regner ? 'Beregner …' : 'Lag forslag'}
        </Knapp>
      </form>
      {periodefeil && skjema.fra && skjema.til ? (
        <p className="vaktfordeling__advarsel" role="alert">
          {periodefeil}
        </p>
      ) : null}
      {hinder ? (
        <div className="vaktfordeling__advarsel" role="status">
          <p>{hinder}</p>
          {k.kladd && !dekker ? (
            <Knapp variant="subtle" onClick={() => dekkKladden(k.kladd!)}>
              Utvid perioden til hele kladden
            </Knapp>
          ) : null}
        </div>
      ) : null}
      {ingenVakter ? <p className="vaktfordeling__dempet">Oppsettet har ingen vakter som fordeles.</p> : null}
      {ingenVakter ? null : <Fordelingsforklaring state={k.operativ} />}
    </section>
  )
}

/** Hvor langt planen er publisert, og tilbaketrekking av siste publisering de første 24 timene. */
function Publiseringsstatus({ k }: { k: Kladdlag }) {
  // Publiseringen bekreftelsen gjelder.
  const [bekreft, settBekreft] = useState<SistePublisering | null>(null)
  const p = k.sistePublisering
  const frist = (x: SistePublisering) => new Date(x.frist).toLocaleString('nb-NO', { weekday: 'long', hour: '2-digit', minute: '2-digit' })
  const vist = bekreft ?? p
  return (
    <section className="vaktfordeling__publisering" aria-label="Publisering">
      <KIkon navn="publish" />
      <p>
        {k.operativ.publishedThrough ? (
          <span>
            Publisert til og med <strong>{dato.dagMndLang(k.operativ.publishedThrough)}</strong>
          </span>
        ) : (
          <span>Ingen vakter er publisert ennå.</span>
        )}
        {p ? <small>Siste publisering kan trekkes tilbake til {frist(p)}.</small> : null}
      </p>
      {p ? (
        <Knapp ikon="angre" disabled={k.arbeider || !!k.usikkert} onClick={() => settBekreft(p)}>
          Trekk tilbake siste publisering
        </Knapp>
      ) : null}
      <Bekreftelse
        apen={bekreft !== null}
        tittel="Trekk tilbake siste publisering?"
        gyldig={!!bekreft && p?.id === bekreft.id}
        endret="En nyere publisering er gjort, eller denne kan ikke trekkes tilbake lenger."
        bekreft="Trekk tilbake"
        k={k}
        onBekreft={() => {
          const id = bekreft!.id
          settBekreft(null)
          void k.trekkTilbake(id)
        }}
        onOppdater={() => settBekreft(p)}
        onLukk={() => settBekreft(null)}
      >
        {vist ? (
          <p>
            Publiseringen gjaldt {dato.dagMnd(vist.fra)}–{dato.dagMnd(vist.til)}. Den forrige planen gjenopprettes fra i dag for vaktene publiseringen endret,
            og forslaget blir kladd igjen. Er noen av vaktene endret siden, trekkes ingenting tilbake.
          </p>
        ) : null}
      </Bekreftelse>
    </section>
  )
}

/**
 * De udekkede plassene i planen, med de lettere oppgavene (som Referent,
 * docs/personal.md §6.4) for seg: « 2 plasser udekket. Referent: 1 udekket.»
 */
function udekketTekst(plan: Publiseringsplan): string {
  const oppgaver = new Set(plan.oppgaver.map((o) => o.status.id))
  const vakter = plan.udekket.reduce((n, u) => n + (oppgaver.has(u.status.id) ? 0 : u.antall), 0)
  const deler = vakter ? [` ${flertall(vakter, 'plass', 'plasser')} udekket.`] : []
  for (const o of plan.oppgaver) {
    const n = plan.udekket.reduce((sum, u) => sum + (u.status.id === o.status.id ? u.antall : 0), 0)
    if (n) deler.push(` ${o.status.name}: ${n} udekket.`)
  }
  return deler.join('')
}

/** Hva en åpen bekreftelse i kladden gjelder; `grunnlag` er `null` mens planen hentes på nytt etter et annet antall fra databasen. */
type Kladdbekreftelse = { slag: 'avbryt'; grunnlag: Grunnlag } | { slag: 'publiser'; grunnlag: Grunnlag | null; udekket: number }

/** Kladden: hva den endrer, konflikter, ugyldige kandidater og udekkede plasser, med Publiser forslag og Avbryt. */
function Kladdpanel({ k }: { k: Kladdlag }) {
  const plan = k.plan!
  const kladd = k.kladd!
  const [bekreft, settBekreft] = useState<Kladdbekreftelse | null>(null)
  const udekket = udekketIPlanen(plan)
  const kanHandle = !k.arbeider && !k.usikkert && !!k.grunnlag
  const publiserbar = kanHandle && !plan.konflikter.length && !plan.ugyldige.length && !plan.foreldet
  const konflikter = useMemo(() => k.konflikter.map((c) => beskrivKonflikt(k.operativ, c)), [k.konflikter, k.operativ])
  // Etter et annet antall fra databasen bindes bekreftelsen til planen slik den er hentet på nytt.
  useEffect(() => {
    if (bekreft?.slag === 'publiser' && !bekreft.grunnlag && !k.arbeider && k.grunnlag) settBekreft({ ...bekreft, grunnlag: k.grunnlag })
  }, [bekreft, k.arbeider, k.grunnlag])
  const gyldig =
    !!bekreft?.grunnlag && !!k.grunnlag && bekreft.grunnlag.revisjon === k.grunnlag.revisjon && (bekreft.slag === 'avbryt' || bekreft.grunnlag.avtrykk === k.grunnlag.avtrykk)
  const { today } = useKalenderbilde()
  const { request: nyttForslag, hinder: oppdateringshinder } = oppdatering(kladd, today)
  const beregnet = beregnetPeriode(kladd, today)
  const publiser = async (g: Grunnlag, n: number) => {
    settBekreft(null)
    const r = await k.publiser(g, n)
    if (!r.ok && r.udekket !== undefined) settBekreft({ slag: 'publiser', grunnlag: null, udekket: r.udekket })
  }
  const vedPubliser = () => {
    const g = k.grunnlag!
    if (udekket) settBekreft({ slag: 'publiser', grunnlag: g, udekket })
    else void publiser(g, 0)
  }
  const oppdater = () =>
    settBekreft((b) => (!b || !k.grunnlag ? null : b.slag === 'avbryt' ? { slag: 'avbryt', grunnlag: k.grunnlag } : { slag: 'publiser', grunnlag: k.grunnlag, udekket }))
  const n = bekreft?.slag === 'publiser' ? bekreft.udekket : 0
  return (
    <section className="vaktfordeling__kladd" aria-labelledby="kladd-tittel">
      <div className="vaktfordeling__hode">
        <div>
          <Panelhode id="kladd-tittel" ikon="kalender">
            Kladd
          </Panelhode>
          <Merke tone="aksent">Ikke publisert</Merke>
          <p className="vaktfordeling__sammendrag">
            {dato.dagMnd(kladd.fra)}–{dato.dagMnd(kladd.til)} {kladd.til.slice(0, 4)}. {flertall(plan.celler.length, 'endring', 'endringer')}. Vakter i
            tidsrommet: {plan.antall.for} publisert, {plan.antall.etter} med kladden.
            {plan.oppgaver.map((o) => ` ${o.status.name}: ${o.for} publisert, ${o.etter} med kladden.`).join('')}
            {udekketTekst(plan)}
          </p>
        </div>
        <div className="vaktfordeling__knapper">
          <Knapp variant="subtle" disabled={!kanHandle} onClick={() => settBekreft({ slag: 'avbryt', grunnlag: k.grunnlag! })}>
            Avbryt
          </Knapp>
          <Knapp ikon="vakt" disabled={!nyttForslag || !kanHandle} onClick={() => void (nyttForslag && k.lagForslag(nyttForslag, kladd.revisjon ?? null))}>
            Oppdater forslaget
          </Knapp>
          <Knapp variant="primary" ikon="publish" disabled={!publiserbar} onClick={vedPubliser}>
            Publiser forslag
          </Knapp>
        </div>
      </div>
      <Usikkert k={k} />
      <p className="vaktfordeling__dempet">Kladden har stiplet ramme i kalenderen og justeres der. Kollegene ser den ikke før den er publisert.</p>
      {plan.foreldet ? (
        <p className="vaktfordeling__advarsel" role="status">
          <KIkon navn="advarsel" /> {FORELDET}
        </p>
      ) : null}
      {beregnet ? (
        <p className="vaktfordeling__dempet">
          Forslaget er beregnet for {dato.dagMnd(beregnet.from)}–{dato.dagMnd(beregnet.to)}. Resten av kladden er endret for hånd og er ikke vurdert av
          forslaget. «Oppdater forslaget» vurderer hele kladden.
        </p>
      ) : null}
      {oppdateringshinder ? <p className="vaktfordeling__dempet">{oppdateringshinder}</p> : null}
      {!kladd.celler.length && kladd.forslag ? (
        <p className="vaktfordeling__dempet">
          Forslaget endrer ingen vakter. «Publiser forslag» publiserer {dato.dagMnd(kladd.fra)}–{dato.dagMnd(kladd.til)} slik planen står
          {udekket ? ', med de udekkede plassene' : ''}.
        </p>
      ) : !kladd.celler.length && kladd.tillatPublisert ? (
        <p className="vaktfordeling__dempet">
          Kladden er tom, men har fortsatt lov til å endre den publiserte planen {dato.dagMnd(kladd.fra)}–{dato.dagMnd(kladd.til)}, så en endring som
          tok vakter ut av den, kan angres. Avbryt den når du ikke trenger den.
        </p>
      ) : null}
      {plan.utlopte.length ? (
        <p className="vaktfordeling__dempet">{flertall(plan.utlopte.length, 'endring', 'endringer')} i kladden gjelder passerte dager og publiseres ikke.</p>
      ) : null}
      {konflikter.length ? (
        <div className="vaktfordeling__konflikter" role="alert">
          <p>
            <KIkon navn="advarsel" />{' '}
            {konflikter.length === 1
              ? 'En vakt i kladden er i konflikt med en endring i kalenderen.'
              : `${konflikter.length} vakter i kladden er i konflikt med endringer i kalenderen.`}{' '}
            Konfliktene må løses eller fjernes før publisering.
          </p>
          <ul>
            {konflikter.map((c) => (
              <li key={`${c.celle.personId}|${c.celle.date}`}>
                {c.person}, {dato.kort(c.celle.date)}: {c.vakt?.name ?? 'vakt'} i kladden{c.naa ? `, nå ${c.naa.name}` : ''}
              </li>
            ))}
          </ul>
          <Knapp variant="subtle" disabled={k.arbeider} onClick={() => void k.fjernKonflikter(k.konflikter)}>
            Fjern konfliktene fra kladden
          </Knapp>
        </div>
      ) : null}
      {plan.ugyldige.length ? (
        <ul className="vaktfordeling__ugyldige" role="alert">
          {plan.ugyldige.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
      ) : null}
      {kladd.forslag?.notater.length ? (
        <ul className="vaktfordeling__notater" aria-label="Om forslaget">
          {kladd.forslag.notater.map((n) => (
            <li key={n}>{resolvePersonRefs(n, (id) => personById(k.operativ, id)?.name)}</li>
          ))}
        </ul>
      ) : null}
      <Endringer celler={plan.celler} udekket={plan.udekket} />
      <Bekreftelse
        apen={bekreft?.slag === 'avbryt'}
        tittel="Forkaste kladden?"
        gyldig={gyldig}
        endret="Kladden er endret mens bekreftelsen sto åpen."
        bekreft="Forkast kladden"
        k={k}
        onBekreft={() => {
          const g = bekreft!.grunnlag!
          settBekreft(null)
          void k.avbryt(g)
        }}
        onOppdater={oppdater}
        onLukk={() => settBekreft(null)}
      >
        <p>
          {flertall(plan.celler.length, 'endring', 'endringer')} i kladden forkastes, også de du har justert selv. Den publiserte planen og
          kollegenes statuser står. Dette kan ikke angres.
        </p>
      </Bekreftelse>
      <Bekreftelse
        apen={bekreft?.slag === 'publiser'}
        tittel="Publisere med udekkede plasser?"
        gyldig={gyldig}
        endret={bekreft?.grunnlag ? 'Kladden eller kalenderen er endret mens bekreftelsen sto åpen.' : 'Henter planen på nytt …'}
        bekreft={`Publiser med ${flertall(n, 'udekket plass', 'udekkede plasser')}`}
        k={k}
        venter={!bekreft?.grunnlag}
        onBekreft={() => void publiser(bekreft!.grunnlag!, n)}
        onOppdater={oppdater}
        onLukk={() => settBekreft(null)}
      >
        <p>
          {flertall(n, 'plass står', 'plasser står')} udekket{' '}
          {plan.fra === plan.til ? dato.dagMnd(plan.fra) : `fra ${dato.dagMnd(plan.fra)} til ${dato.dagMnd(plan.til)}`}. {n === 1 ? 'Den' : 'De'} vises som
          udekket for alle etter publiseringen.
        </p>
        {n === udekket ? (
          <ul className="vaktfordeling__liste">
            {plan.udekket.slice(0, 12).map((u) => (
              <li key={`${u.date}|${u.status.id}`}>
                <StatusIkon def={u.status} /> {u.status.name}, {dato.kort(u.date)}
                {u.antall > 1 ? ` (${u.antall})` : ''}
              </li>
            ))}
            {plan.udekket.length > 12 ? <li>… og {plan.udekket.length - 12} til</li> : null}
          </ul>
        ) : (
          <p>Kalenderen er endret av en annen imens: nå står {flertall(n, 'plass', 'plasser')} udekket, ikke {udekket}.</p>
        )}
      </Bekreftelse>
    </section>
  )
}

/**
 * Kladdens endringer per dag og vakttype: det som erstattes (gjennomstreket)
 * under vakttypen det hadde, og det nye under sin, så en vakt som byttes fra
 * Vakt 1 til Vakt 2 står i begge kolonnene. Vakttypene har navnet fra
 * regelsettet for dagen. En status med vaktvalg som en vakt legger seg over
 * (Møte), står ved vakten («i stedet for møte»), ikke i en egen kolonne.
 */
function Endringer({ celler, udekket }: { celler: Publiseringscelle[]; udekket: Udekket[] }) {
  const { state, today } = useKalenderbilde()
  const navn = useMemo(() => kortnavn(state.people), [state.people])
  const hvem = (e: CalendarEntry | null) => (e ? (navn.get(e.personId) ?? personById(state, e.personId)?.name ?? '') : '')
  const datoer = useMemo(() => [...new Set([...celler.map((c) => c.date), ...udekket.map((u) => u.date)])].sort(), [celler, udekket])
  // Vakttypene med navnet fra regelsettet dagen der de først står.
  const typer = useMemo(() => {
    const def = new Map<string, StatusDefinition>()
    const regler = new Map<IsoDate, Map<string, StatusDefinition>>()
    const statusPaa = (d: IsoDate) => regler.get(d) ?? regler.set(d, statusIndex(rulesForDate(state, d, today))).get(d)!
    const legg = (d: IsoDate, id: string | undefined) => {
      const s = id && !def.has(id) ? statusPaa(d).get(id) : undefined
      if (s) def.set(s.id, s)
    }
    // En status med vaktvalg (Møte) som en vakt legger seg over, står ved vakten, ikke i en egen kolonne (#878).
    for (const c of celler) {
      for (const f of c.for) if (!hasDutyChoice(state, f, today)) legg(c.date, f.statusId)
      legg(c.date, c.etter?.statusId)
    }
    for (const u of udekket) if (!def.has(u.status.id)) def.set(u.status.id, u.status)
    return [...def.values()]
  }, [celler, udekket, state, today])
  /** «i stedet for Møte» ved en vakt som legger seg over en status med vaktvalg. */
  const istedenfor = (c: Publiseringscelle) => {
    const f = c.for.find((x) => x.statusId !== c.etter?.statusId && hasDutyChoice(state, x, today))
    const s = f ? statusIndex(rulesForDate(state, c.date, today)).get(f.statusId) : undefined
    return s ? <small>i stedet for {s.name.toLowerCase()} </small> : null
  }
  if (!datoer.length) return <p className="vaktfordeling__dempet">Kladden endrer ingenting.</p>
  return (
    <div className="personaltabell__ramme">
      <table className="personaltabell vaktfordeling__endringer">
        <caption className="kun-skjermleser">Endringene i kladden</caption>
        <thead>
          <tr>
            <th scope="col">Dag</th>
            {typer.map((t) => (
              <th key={t.id} scope="col" className={toneKlasse(t)}>
                <span className="vaktfordeling__type">
                  <StatusIkon def={t} /> {t.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {datoer.map((d) => (
            <tr key={d}>
              <th scope="row">{dato.kort(d)}</th>
              {typer.map((t) => {
                const dagen = celler.filter((c) => c.date === d)
                const ut = dagen.filter((c) => c.for.some((f) => f.statusId === t.id) && c.etter?.statusId !== t.id)
                const inn = dagen.filter((c) => c.etter?.statusId === t.id)
                const u = udekket.find((x) => x.date === d && x.status.id === t.id)
                return (
                  <td key={t.id}>
                    {!ut.length && !inn.length && !u ? (
                      <span aria-label="Uendret">·</span>
                    ) : (
                      <>
                        {ut.map((c) => (
                          <s key={`f${c.personId}`}>{hvem(c.for.find((f) => f.statusId === t.id) ?? null)} </s>
                        ))}
                        {inn.map((c) => (
                          <Fragment key={`e${c.personId}`}>
                            <strong>{hvem(c.etter)} </strong>
                            {istedenfor(c)}
                          </Fragment>
                        ))}
                        {ut.length && !inn.length ? <small>Fjernes</small> : null}
                        {u ? <small className="vaktfordeling__udekket">Udekket{u.antall > 1 ? ` (${u.antall})` : ''}</small> : null}
                      </>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
