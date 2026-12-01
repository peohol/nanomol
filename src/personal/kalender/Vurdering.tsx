/**
 * «Vis vurdering» for en vakttype en dag (A-FKL-01–03): hver plass med den
 * som har den (eller udekket) og hvordan vakten kom dit (automatisk forslag,
 * endret for hånd eller publisert), og de andre vaktene av typen den dagen
 * med årsaken: de fordelingen ikke endrer (låst, publisert uten tillatelse,
 * eller over behovet) og de den fjerner fordi de bryter reglene nå.
 * Alternativene er lagt sammen under: de
 * som også var mulige (med fritaksmyndighet: hvor mye de samlede målene ville
 * endret seg, per ledd) og de som ikke var tilgjengelige, med årsaken.
 *
 * Teksten påstår ikke mer enn beregningen viser: fordelingen søker en god
 * samlet plan ut fra flere mål, og tallet for et alternativ gjelder bare
 * denne ene plassen med resten av planen slik den står. Vurderingen regnes på
 * serveren i planen slik den står, med kladden, og hentes på nytt når
 * kalenderen eller kladden endres (`useServersvar`).
 */
import { TERM_LABELS, TERMS } from '@delt/personal/allocation'
import type { Vakteopphav } from '@delt/personal/kladd'
import type { IsoDate, StatusDefinition } from '@delt/personal/types'
import { Merke } from '../../components/Merke'
import { Modallag } from '../../components/Modallag'
import type { Annengrunn, Annenvakt, Kandidatvurdering, Plassvurdering } from '../fordeling/vurdering'
import { Knapp } from './deler'
import { useKalender } from './Kalenderdata'
import { vurderPlass } from './kladd'
import { Svarstatus, useServersvar } from './serversvar'
import { dato, flertall } from './visning'
import './vaktfordeling.css'

/** Hvordan vakten kom dit: merket og én setning. */
const OPPHAV: Record<Vakteopphav, { merke: string; tekst: string }> = {
  forslag: {
    merke: 'Automatisk forslag',
    tekst: 'Det automatiske forslaget har satt eller beholdt vakten her. Forslaget søker en god samlet plan ut fra flere mål; det er ikke vist at akkurat dette valget er det beste.',
  },
  manuell: { merke: 'Endret for hånd', tekst: 'Vakten er lagt inn eller endret for hånd, ikke valgt av fordelingen.' },
  kladd: { merke: 'I kladden', tekst: 'Vakten står i kladden.' },
  plan: { merke: 'Publisert', tekst: 'Vakten står i den publiserte planen.' },
}

/** De andre vaktene etter årsak: merket, hvilken gruppe de vises i, og én setning om hva fordelingen gjør. */
const ANDRE: Record<Annengrunn, { merke: string; fjernes: boolean; tekst: string }> = {
  ugyldig: {
    merke: 'Bryter reglene',
    fjernes: true,
    tekst: 'Vakten bryter reglene slik de er nå. Fordelingen regner den ikke med, og et nytt eller oppdatert forslag fjerner eller erstatter den.',
  },
  laast: { merke: 'Låst', fjernes: false, tekst: 'Låste vakter endres aldri av fordelingen.' },
  publisert: { merke: 'Publisert', fjernes: false, tekst: 'Publiserte vakter endres ikke uten tillatelse til å endre den publiserte planen.' },
  overskudd: {
    merke: 'Over behovet',
    fjernes: false,
    tekst: 'Dagen har flere av vakten enn bemanningsbehovet. Fordelingen lar disse stå, men de er ikke beskyttet og kan fjernes for hånd.',
  },
}

/** De andre vaktene i én gruppe, med forklaringen for hver årsak som forekommer. */
function Andre({ tittel, vakter }: { tittel: string; vakter: Annenvakt[] }) {
  if (!vakter.length) return null
  const grunner = [...new Set(vakter.map((a) => a.grunn))]
  return (
    <section className="vurdering__plass" aria-label={tittel}>
      <h3 className="vurdering__tittel">{tittel}</h3>
      <ul className="vurdering__liste">
        {vakter.map((a) => (
          <li key={a.personId} data-dom={a.grunn}>
            <span className="vurdering__navn">{a.name}</span>
            <span className="vurdering__dom">{ANDRE[a.grunn].merke}</span>
            {a.problem || a.opphav ? (
              <small className="vurdering__arsak">{[a.problem, a.opphav ? OPPHAV[a.opphav].merke : null].filter(Boolean).join(' · ')}</small>
            ) : null}
          </li>
        ))}
      </ul>
      {grunner.map((g) => (
        <p key={g} className="vaktfordeling__dempet">
          {ANDRE[g].tekst}
        </p>
      ))}
    </section>
  )
}

const DOM: Record<Exclude<Kandidatvurdering['verdict'], 'chosen'>, string> = { possible: 'Mulig', busy: 'Opptatt', blocked: 'Ikke mulig' }

const tall = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('nb-NO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`

/** Leddene som gjør planen dårligere eller bedre med denne medarbeideren, størst først. */
function ledd(k: Kandidatvurdering): string | null {
  const b = k.breakdown
  if (!b) return null
  const deler = TERMS.filter((t) => Math.abs(b[t]) >= 0.05)
    .sort((x, y) => Math.abs(b[y]) - Math.abs(b[x]))
    .map((t) => `${TERM_LABELS[t]} ${tall(b[t])}`)
  return deler.length ? deler.join(' · ') : null
}

/** Én medarbeider i alternativene: dommen, tallet (med fritaksmyndighet) og årsaken eller leddene. */
function Kandidat({ c }: { c: Kandidatvurdering }) {
  const l = ledd(c)
  const d = c.verdict === 'possible' ? c.delta : undefined
  return (
    <li data-dom={c.verdict}>
      <span className="vurdering__navn">{c.name}</span>
      <span className="vurdering__dom">
        {DOM[c.verdict as keyof typeof DOM]}
        {d !== undefined ? <small> {tall(d)}{d < 0 ? ' (bedre)' : ''}</small> : null}
      </span>
      {c.reason || l ? <small className="vurdering__arsak">{c.reason ?? l}</small> : null}
    </li>
  )
}

/** En sammenlagt liste over alternativene. */
function Alternativer({ tittel, kandidater }: { tittel: string; kandidater: Kandidatvurdering[] }) {
  if (!kandidater.length) return null
  return (
    <details className="vurdering__mer">
      <summary>{tittel}</summary>
      <ul className="vurdering__liste">
        {kandidater.map((c) => (
          <Kandidat key={c.personId} c={c} />
        ))}
      </ul>
    </details>
  )
}

function Plass({ p, nr, flere }: { p: Plassvurdering; nr: number; flere: boolean }) {
  const har = p.kandidater.find((c) => c.verdict === 'chosen')
  const mulige = p.kandidater.filter((c) => c.verdict === 'possible')
  const andre = p.kandidater.filter((c) => c.verdict === 'busy' || c.verdict === 'blocked')
  const opphav = har && p.opphav ? OPPHAV[p.opphav] : null
  const navn = har?.name ?? 'Udekket'
  return (
    <section className="vurdering__plass" aria-label={`Plass ${nr}: ${har?.name ?? 'udekket'}`}>
      <h3 className="vurdering__tittel">
        {flere ? `Plass ${nr}: ` : ''}
        <span className="vurdering__navn">{navn}</span> {opphav ? <Merke>{opphav.merke}</Merke> : null}
      </h3>
      {opphav ? <p className="vaktfordeling__dempet">{opphav.tekst}</p> : null}
      {p.sperret ? <p className="vaktfordeling__dempet">{p.sperret}</p> : null}
      {!har && !mulige.length && !p.sperret ? <p className="vaktfordeling__dempet">Ingen var tilgjengelige for plassen.</p> : null}
      {har && !mulige.length ? <p className="vaktfordeling__dempet">Ingen andre var mulige.</p> : null}
      <Alternativer tittel={har ? `${flertall(mulige.length, 'annen var mulig', 'andre var mulige')}` : flertall(mulige.length, 'var mulig', 'var mulige')} kandidater={mulige} />
      <Alternativer tittel={`Ikke tilgjengelige (${andre.length})`} kandidater={andre} />
    </section>
  )
}

export function Vurdering({ dag, status, onLukk }: { dag: IsoDate; status: StatusDefinition; onLukk: () => void }) {
  const { fagmiljo } = useKalender()
  const v = useServersvar(JSON.stringify([fagmiljo, dag, status.id]), () => vurderPlass(fagmiljo, dag, status.id))
  const plasser = v.svar?.plasser ?? []
  const andre = v.svar?.andre ?? []
  const medTall = !!v.svar?.detaljert && plasser.some((p) => p.kandidater.some((c) => c.delta !== undefined))
  return (
    <Modallag apen tittel={`${status.name}, ${dato.lang(dag)}`} ikon="kalender" meta="I planen slik den står nå, med kladden" onLukk={onLukk}>
      {v.feil ? (
        <div className="vaktfordeling__feil" role="alert">
          <p>{v.feil}</p>
          <Knapp variant="subtle" onClick={v.provIgjen}>
            Prøv igjen
          </Knapp>
        </div>
      ) : null}
      <Svarstatus s={v} hva="vurderingen" />
      {!v.svar ? (
        v.feil ? null : (
          <p className="vaktfordeling__dempet" role="status">
            Vurderer …
          </p>
        )
      ) : !plasser.length && !andre.length ? (
        <p className="vaktfordeling__dempet">
          Fordelingen vurderer ikke denne vakten: dagen er låst, publisert uten tillatelse til å endre den, eller har ingen behov for vakttypen.
        </p>
      ) : (
        <div className="vurdering" aria-busy={v.henter} data-gammelt={v.gammelt ? '' : undefined}>
          {plasser.map((p, i) => (
            <Plass key={`${p.personId ?? 'udekket'}|${i}`} p={p} nr={i + 1} flere={plasser.length + andre.length > 1} />
          ))}
          <Andre tittel="Fjernes av fordelingen" vakter={andre.filter((a) => ANDRE[a.grunn].fjernes)} />
          <Andre tittel="Endres ikke av fordelingen" vakter={andre.filter((a) => !ANDRE[a.grunn].fjernes)} />
          {medTall ? (
            <p className="vaktfordeling__dempet">
              Tallet ved «Mulig» er hvor mye de samlede målene ville endret seg om medarbeideren fikk plassen og resten av planen sto som nå: positivt er dårligere,
              negativt bedre.
            </p>
          ) : null}
        </div>
      )}
    </Modallag>
  )
}
