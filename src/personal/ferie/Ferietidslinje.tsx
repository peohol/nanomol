/**
 * Tidslinjen i fanen Ferie (#1047, docs/personal.md §6.6): ønskene som vises,
 * per medarbeider over ukene de gjelder, med bemanningen per stillingsgruppe
 * øverst i scenarioet som er valgt. Godkjent ferie står i feriefargen med
 * hake, ferie uten godkjenning uten hake, ønskene lys grønne (foreløpig
 * godkjent), lys røde (foreløpig avvist) eller stiplede (ikke vurdert), og
 * annet fravær dempet. Et trykk på et ønske åpner vurderingen under
 * tidslinjen, og merkene langs rullefeltet viser hvor ønskene står
 * (`Rullemerker`, #1229). Egen visning, ikke kalenderens Tidslinje: den trenger verken
 * redigering, gester eller hentingen der.
 */
import type { ReactNode, RefObject } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { redusertBevegelse } from '../../hooks/useSkjuling'
import { addDays, eachDay } from '@delt/personal/dates'
import { datospenn } from '@delt/personal/forlop'
import { isWorkday } from '@delt/personal/people'
import { rulesForDate } from '@delt/personal/rules'
import type { Onskeart, Vurdering } from '@delt/personal/ferie'
import type { IsoDate, PlannerState, StatusDefinition } from '@delt/personal/types'
import { Avatar, KIkon } from '../kalender/deler'
import { Button } from '../../components/Button'
import { dato as datotekst, toneKlasse } from '../kalender/visning'
import '../kalender/kalender.css'
import type { Ferieonske, Godkjente } from './api'
import type { Simulertbemanning } from './bemanning'
import { antall } from './modell'
import { avkortettekst, NIVANAVN } from './Sarbareperioder'
import { senereOnsker, tidslinjerader, type Kalenderslag, type Onskelop } from './tidslinje'

const KALENDERNAVN: Readonly<Record<Kalenderslag, string>> = {
  godkjent: 'godkjent ferie',
  ferie: 'ferie uten ledergodkjenning',
  borte: 'annet fravær',
}

/** Forklaringene under tidslinjen; `ferie` står i feriefargen (`toneKlasse`). */
const FORKLARINGER: readonly { tekst: string; merke: Record<string, string>; ferie?: true }[] = [
  { tekst: 'Foreløpig godkjent', merke: { 'data-vurdering': 'godkjenn' } },
  { tekst: 'Foreløpig avvist', merke: { 'data-vurdering': 'avvis' } },
  { tekst: 'Ikke vurdert', merke: { 'data-vurdering': 'ingen' } },
  { tekst: 'Ferie uten ledergodkjenning', merke: { 'data-slag': 'ferie' }, ferie: true },
  { tekst: 'Godkjent ferie (med hake)', merke: { 'data-slag': 'godkjent' }, ferie: true },
  { tekst: 'Annet fravær', merke: { 'data-slag': 'borte' } },
]

type Merkevurdering = Vurdering | 'ingen'
/** Rekkefølgen merkene tegnes i: det som ikke er vurdert, øverst. */
const MERKEORDEN: readonly Merkevurdering[] = ['godkjenn', 'avvis', 'ingen']

/** Fargen til statusen, eller ingen. */
const tone = (s: StatusDefinition | undefined): string => (s ? toneKlasse(s) : '')

const vurderingstekst = (l: Onskelop, artnavn: (art: Onskeart) => string): string =>
  `${l.art === 'onske' ? 'ferieønske' : `${artnavn(l.art)} lagt inn selv`}, ${l.vurdering === 'godkjenn' ? 'foreløpig godkjent' : l.vurdering === 'avvis' ? 'foreløpig avvist' : 'ikke vurdert'}`

export function Ferietidslinje({
  state,
  onsker,
  godkjente,
  dager,
  komplett,
  bemanning,
  statusFor,
  artnavn,
  iDag,
  bro,
  navn,
  valgt,
  onVelg,
  detalj,
  onVisFra,
}: {
  state: PlannerState
  /** Ønskene som vises (utvalget og filtrene). */
  onsker: readonly Ferieonske[]
  godkjente: Godkjente
  dager: { fra: IsoDate; til: IsoDate }
  /** Dagene kalenderen er hentet og fullstendig for (`Bemanningsgrunnlag.komplett`); de andre dempes. */
  komplett: { fra: IsoDate; til: IsoDate }
  /** Bemanningen i scenarioet som er valgt, eller `null` når den ikke er regnet ennå. */
  bemanning: Simulertbemanning | null
  /** Statusen et ønske av arten gjelder i oppsettet (fargen på løpet). */
  statusFor: (art: Onskeart) => StatusDefinition | undefined
  /** Hva et ønske av arten er: «ferieønske», «ferie», «avspasering» (`artnavn`). */
  artnavn: (art: Onskeart) => string
  iDag: IsoDate
  bro: (dato: IsoDate) => boolean
  navn: (m: string) => string
  /** Ønsket som er åpnet (`onskenokkel`). */
  valgt: string | null
  onVelg: (onske: string | null) => void
  /** Vurderingen av ønsket som er åpnet, under tidslinjen. */
  detalj: ReactNode
  /** Viser ønskene fra datoen (datofilteret), for ønskene som begynner etter tidslinjen. */
  onVisFra: (fra: IsoDate) => void
}) {
  const feriestatus = statusFor('ferie')
  const rull = useRef<HTMLDivElement>(null)
  const datoene = useMemo(() => eachDay(dager.fra, dager.til), [dager.fra, dager.til])
  const kolonne = useMemo(() => new Map(datoene.map((d, i) => [d, i + 2])), [datoene])
  const fri = useMemo(() => new Set(datoene.filter((d) => !isWorkday(d, rulesForDate(state, d, iDag)))), [datoene, state, iDag])
  // Dagene utenfor det kalenderen er hentet og fullstendig for, som sammenhengende felt.
  const ukjente = useMemo(
    () =>
      [
        { fra: dager.fra, til: addDays(komplett.fra, -1) },
        { fra: addDays(komplett.til, 1), til: dager.til },
      ].filter((u) => u.fra <= u.til && u.fra <= dager.til && u.til >= dager.fra),
    [dager.fra, dager.til, komplett.fra, komplett.til],
  )
  const rader = useMemo(
    () => tidslinjerader(state, onsker, godkjente, dager, iDag, bro, (a, b) => navn(a).localeCompare(navn(b), 'nb')),
    [state, onsker, godkjente, dager, iDag, bro, navn],
  )
  // Ønskedelene som dagnummer på tidslinjen, til merkene langs rullefeltet.
  const merker = useMemo(
    () =>
      rader
        .flatMap((r) => r.onsker)
        .map((l) => ({ fra: kolonne.get(l.fra < dager.fra ? dager.fra : l.fra)! - 2, til: kolonne.get(l.til > dager.til ? dager.til : l.til)! - 2, vurdering: l.vurdering ?? ('ingen' as const) }))
        .sort((a, b) => MERKEORDEN.indexOf(a.vurdering) - MERKEORDEN.indexOf(b.vurdering)),
    [rader, kolonne, dager.fra, dager.til],
  )
  // Ønskene etter dagene tidslinjen kan vise, står ikke på den, og det sies under (#1229).
  const senere = useMemo(() => senereOnsker(onsker, dager), [onsker, dager])
  const maneder = useMemo(() => {
    const ut: { fra: IsoDate; til: IsoDate }[] = []
    for (const d of datoene) {
      const siste = ut[ut.length - 1]
      if (siste && siste.fra.slice(0, 7) === d.slice(0, 7)) siste.til = d
      else ut.push({ fra: d, til: d })
    }
    return ut
  }, [datoene])
  const tall = useMemo(() => new Map(bemanning?.dager.map((d) => [d.dato, d]) ?? []), [bemanning])
  const grupper = bemanning?.grupper ?? []
  // Radene: månedene, dagene, en per stillingsgruppe, så en per medarbeider.
  const forsteMedarbeider = 3 + grupper.length
  // Kolonnene for fridagene og i dag går fra datoene til siste rad (radene er implisitte, så -1 duger ikke).
  const helHoyde = `2 / ${forsteMedarbeider + rader.length}`
  const spenn = (fra: IsoDate, til: IsoDate) => {
    const a = kolonne.get(fra < dager.fra ? dager.fra : fra)!
    const b = kolonne.get(til > dager.til ? dager.til : til)!
    return `${a} / ${b + 1}`
  }

  return (
    <div className="ferie__tidslinje">
      <div ref={rull} className="ferie__tl-rull" tabIndex={0} role="region" aria-label="Tidslinje over ferieønskene">
        <div className="ferie__tl" style={{ gridTemplateColumns: `var(--tl-navn) repeat(${datoene.length}, var(--tl-dag))` }}>
          {[...fri].map((d) => (
            <div key={`fri:${d}`} className="ferie__tl-fri" style={{ gridColumn: kolonne.get(d), gridRow: helHoyde }} aria-hidden="true" />
          ))}
          {ukjente.map((u) => (
            <div
              key={`ukjent:${u.fra}`}
              className="ferie__tl-ukjent"
              style={{ gridColumn: spenn(u.fra, u.til), gridRow: helHoyde }}
              title={u.fra > komplett.til ? avkortettekst(komplett.til) : 'Kalenderen er ikke hentet for disse dagene.'}
            />
          ))}
          {datoene.includes(iDag) && <div className="ferie__tl-idag" style={{ gridColumn: kolonne.get(iDag), gridRow: helHoyde }} aria-hidden="true" />}

          <div className="ferie__tl-hjorne" style={{ gridRow: '1 / 3' }} />
          {maneder.map((m) => (
            <div key={`mnd:${m.fra}`} className="ferie__tl-maned" style={{ gridColumn: spenn(m.fra, m.til), gridRow: 1 }}>
              <span className="ferie__tl-mndnavn fast-overskrift">{datotekst.mnd(m.fra)}</span>
            </div>
          ))}
          {datoene.map((d) => (
            <div key={`dag:${d}`} className="ferie__tl-dato" data-fri={fri.has(d) || undefined} style={{ gridColumn: kolonne.get(d), gridRow: 2 }} title={datotekst.langAar(d)}>
              {Number(d.slice(8, 10))}
            </div>
          ))}

          {grupper.map((g, i) => (
            <div key={`gruppe:${g.id}`} className="ferie__tl-bemanning" style={{ display: 'contents' }}>
              <div className="ferie__tl-navn ferie__tl-navn--gruppe" style={{ gridRow: 3 + i }}>
                {g.name}
              </div>
              {datoene.map((d) => {
                const dag = tall.get(d)
                const x = dag?.grupper.find((y) => y.gruppe === g.id)
                if (!x) return null
                return (
                  <div
                    key={d}
                    className="ferie__tl-tall"
                    data-niva={x.niva}
                    style={{ gridColumn: kolonne.get(d), gridRow: 3 + i }}
                    title={`${g.name}, ${datotekst.lang(d)}: ${x.antall} tilgjengelige (${NIVANAVN[x.niva].toLowerCase()})`}
                  >
                    {x.antall === 0 ? '!' : x.antall}
                  </div>
                )
              })}
            </div>
          ))}

          {rader.map((r, i) => {
            const rad = forsteMedarbeider + i
            const hvem = navn(r.medarbeider)
            return (
              <div key={r.medarbeider} style={{ display: 'contents' }}>
                <div className="ferie__tl-navn" style={{ gridRow: rad }}>
                  <Avatar navn={hvem} id={r.medarbeider} liten />
                  <span>{hvem}</span>
                </div>
                {r.kalender.map((l) => (
                  <div
                    key={`${l.slag}:${l.fra}`}
                    className={`ferie__tl-lop ${l.slag === 'borte' ? '' : tone(feriestatus)}`}
                    data-slag={l.slag}
                    style={{ gridColumn: spenn(l.fra, l.til), gridRow: rad }}
                    title={`${hvem}: ${datospenn(l.fra, l.til, iDag)}, ${KALENDERNAVN[l.slag]}`}
                  >
                    {l.slag === 'godkjent' && <KIkon navn="yes" storrelse="ui" etikett="Godkjent av leder" />}
                    <span className="kun-skjermleser">
                      {datospenn(l.fra, l.til, iDag)}, {KALENDERNAVN[l.slag]}
                    </span>
                  </div>
                ))}
                {r.onsker.map((l) => (
                  <button
                    key={`${l.onske}:${l.fra}`}
                    type="button"
                    className={`ferie__tl-onske ${l.art !== 'onske' ? tone(statusFor(l.art)) : ''}`}
                    data-art={l.art}
                    data-vurdering={l.vurdering ?? 'ingen'}
                    aria-pressed={valgt === l.onske}
                    style={{ gridColumn: spenn(l.fra, l.til), gridRow: rad }}
                    onClick={() => onVelg(valgt === l.onske ? null : l.onske)}
                    aria-label={`${hvem}, ${datospenn(l.fra, l.til, iDag)}, ${vurderingstekst(l, artnavn)}`}
                    data-hint={`${datospenn(l.fra, l.til, iDag)}: ${vurderingstekst(l, artnavn)}`}
                  >
                    {l.vurdering && <KIkon navn={l.vurdering === 'godkjenn' ? 'yes' : 'no'} storrelse="ui" />}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
      <Rullemerker rull={rull} merker={merker} dager={datoene.length} />
      {senere.length > 0 && (
        <p className="felt__hjelp">
          {antall(senere.length, 'ønske', 'ønsker')} etter {datotekst.iSetning(dager.til)} står ikke på tidslinjen.{' '}
          <Button variant="subtle" onClick={() => onVisFra(senere.reduce((m, o) => (o.fra < m ? o.fra : m), senere[0]!.fra))}>
            Vis dem
          </Button>
        </p>
      )}
      <p className="ferie__tl-forklaring felt__hjelp">
        {FORKLARINGER.map((f) => (
          <span key={f.tekst}>
            <span className={`ferie__tl-merke ${f.ferie ? tone(feriestatus) : ''}`} {...f.merke} /> {f.tekst}
          </span>
        ))}
        {ukjente.length > 0 && (
          <span>
            <span className="ferie__tl-merke ferie__tl-merke--ukjent" /> Kalenderen ikke fullstendig
          </span>
        )}
        {grupper.length > 0 && <span>Tallene øverst er antall tilgjengelige medarbeidere per stillingsgruppe denne dagen.</span>}
      </p>
      {detalj}
    </div>
  )
}

/** Målene merkene regnes etter: hele bredden, den synlige og navnekolonnen (px). */
interface Rullemal {
  bredde: number
  synlig: number
  navn: number
}

/**
 * Merkene under tidslinjen (#1229): hvor ønskene står, i samme målestokk som
 * rullefeltet, så håndtaket ligger over et merke når ønsket er synlig. Ikke
 * vurdert er en ring, foreløpig godkjent grønt og foreløpig avvist rødt, som i
 * forklaringen. Et trykk ruller dit. Bare for pek og trykk: med tastaturet
 * rulles selve tidslinjen, og skjermleseren har ønskene der. Vises bare når
 * tidslinjen er bredere enn plassen.
 */
function Rullemerker({ rull, merker, dager }: { rull: RefObject<HTMLDivElement | null>; merker: readonly { fra: number; til: number; vurdering: Merkevurdering }[]; dager: number }) {
  const [mal, settMal] = useState<Rullemal | null>(null)
  useLayoutEffect(() => {
    const el = rull.current
    if (!el || typeof ResizeObserver !== 'function') return
    const mal = () => {
      const ny = { bredde: el.scrollWidth, synlig: el.clientWidth, navn: el.querySelector<HTMLElement>('.ferie__tl-hjorne')?.offsetWidth ?? 0 }
      settMal((m) => (m && m.bredde === ny.bredde && m.synlig === ny.synlig && m.navn === ny.navn ? m : ny))
    }
    mal()
    const observator = new ResizeObserver(mal)
    observator.observe(el)
    if (el.firstElementChild) observator.observe(el.firstElementChild)
    return () => observator.disconnect()
  }, [rull, dager])
  if (!mal || !dager || mal.bredde <= mal.synlig + 1) return null
  const dag = (mal.bredde - mal.navn) / dager
  const andel = (px: number) => `${(px / mal.bredde) * 100}%`
  return (
    <div
      className="ferie__tl-merker"
      aria-hidden="true"
      data-hint="Hvor ønskene står: ring ikke vurdert, grønn foreløpig godkjent, rød foreløpig avvist. Trykk for å rulle dit."
      onClick={(e) => {
        const el = rull.current
        const bane = e.currentTarget.firstElementChild!.getBoundingClientRect()
        if (!el || !bane.width) return
        // Det trykket peker på, midt i dagene som synes (navnene står fast til venstre).
        const left = ((e.clientX - bane.left) / bane.width) * mal.bredde - (mal.navn + mal.synlig) / 2
        el.scrollTo({ left, behavior: redusertBevegelse() ? 'auto' : 'smooth' })
      }}
    >
      <div className="ferie__tl-merkebane">
        {merker.map((m, i) => (
          <span key={i} className="ferie__tl-rullemerke" data-vurdering={m.vurdering} style={{ left: andel(mal.navn + m.fra * dag), width: andel((m.til - m.fra + 1) * dag) }} />
        ))}
      </div>
    </div>
  )
}
