/**
 * «Sårbare perioder» over ferieønskene (#1047, docs/personal.md §6.6): en
 * sammenleggbar oppsummering av arbeidsdagene der en stillingsgruppe har færre
 * tilgjengelige enn tersklene i oppsettet, i scenarioet som er valgt. Tallene
 * er simulerte og sier det; kalenderen endres ikke. Et trykk på en periode
 * viser ønskene som berører den (datofilteret).
 */
import { datospenn } from '@delt/personal/forlop'
import type { Bemanningsniva, Feriescenario, Sarbarperiode } from '@delt/personal/ferie'
import type { IsoDate } from '@delt/personal/types'
import { dato as datotekst } from '../kalender/visning'
import { KIkon } from '../kalender/deler'
import type { Simulertbemanning } from './bemanning'
import { antall } from './modell'

export const SCENARIOER: readonly { verdi: Feriescenario; merke: string }[] = [
  { verdi: 'forelopige', merke: 'Foreløpige vurderinger' },
  { verdi: 'alle', merke: 'Alle ønsker innvilget' },
]

const FORKLARING: Readonly<Record<Feriescenario, string>> = {
  forelopige: 'Simulert med de foreløpige vurderingene: godkjente ønsker regnes som ferie, avviste og ikke vurderte ønsker som om de ikke fantes.',
  alle: 'Simulert som om alle ønskene som venter, blir godkjent.',
}

/** Hvorfor bemanningen ikke er regnet etter `dato`: kalenderen er ikke fullstendig der ennå. */
export const avkortettekst = (dato: IsoDate) =>
  `Bemanningen er regnet til og med ${datotekst.dagMndLang(dato)} ${dato.slice(0, 4)}. Lenger fram er ikke hele kalenderen med ennå (gjentakende statuser legges inn omtrent ett år fram).`

export const NIVANAVN: Readonly<Record<Bemanningsniva, string>> = { ordinar: 'Ordinær', sarbar: 'Sårbar', kritisk: 'Svært sårbar' }

/** Tallet for en gruppe, med navnet og nivået; null tilgjengelige får et utropstegn. */
export function Gruppetall({ navn, antall: n, niva }: { navn: string; antall: number; niva: Bemanningsniva }) {
  return (
    <span className="ferie__gruppetall" data-niva={niva} title={NIVANAVN[niva]}>
      {navn} <b>{n}</b>
      {n === 0 && (
        <span className="ferie__null" aria-hidden="true">
          !
        </span>
      )}
      {niva !== 'ordinar' && <span className="kun-skjermleser"> ({NIVANAVN[niva].toLowerCase()})</span>}
    </span>
  )
}

export function Sarbareperioder({
  bemanning,
  scenario,
  apen,
  onApen,
  iDag,
  avkortet,
  onVelg,
}: {
  bemanning: Readonly<Record<Feriescenario, Simulertbemanning>>
  scenario: Feriescenario
  apen: boolean
  onApen: (apen: boolean) => void
  iDag: IsoDate
  /** Den siste dagen bemanningen er regnet for, når kalenderen ikke er fullstendig lenger fram (`regnesTil`). */
  avkortet: IsoDate | null
  onVelg: (p: Sarbarperiode) => void
}) {
  const valgt = bemanning[scenario]
  // Bare når oppsettet har stillingsgrupper og et av scenarioene har sårbare dager, eller beregningen stopper før ønskene.
  if (!valgt.grupper.length || (!avkortet && !SCENARIOER.some((s) => bemanning[s.verdi].perioder.length))) return null
  const navn = new Map(valgt.grupper.map((g) => [g.id, g.name]))
  const kritiske = valgt.perioder.filter((p) => p.niva === 'kritisk').reduce((n, p) => n + p.dager, 0)
  return (
    <details className="ferie__sarbare" open={apen} onToggle={(e) => onApen(e.currentTarget.open)}>
      <summary>
        <KIkon navn="advarsel" storrelse="ui" /> Sårbare perioder
        <span className="ferie__sarbare-antall">
          {valgt.perioder.length ? ` · ${antall(valgt.perioder.length, 'periode', 'perioder')}${kritiske ? `, ${antall(kritiske, 'svært sårbar arbeidsdag', 'svært sårbare arbeidsdager')}` : ''}` : ' · ingen'}
        </span>
      </summary>
      <div className="ferie__sarbare-innhold">
        <p className="felt__hjelp">{FORKLARING[scenario]} Kalenderen endres ikke. Velg scenarioet under Bemanning øverst.</p>
        {avkortet && <p className="felt__hjelp ferie__avkortet">{avkortettekst(avkortet)}</p>}
        {valgt.perioder.length === 0 ? (
          <p className="ferie__antall">Ingen sårbare arbeidsdager i dette scenarioet.</p>
        ) : (
          <ul className="ferie__sarbarliste" aria-label="Sårbare perioder">
            {valgt.perioder.map((p) => (
              <li key={`${p.fra}|${p.niva}`}>
                <button type="button" className="ferie__sarbarperiode" data-niva={p.niva} onClick={() => onVelg(p)} data-hint="Vis ønskene i perioden">
                  <span className="ferie__nivamerke" data-niva={p.niva} aria-hidden="true" />
                  <span className="kun-skjermleser">{NIVANAVN[p.niva]}: </span>
                  <span className="ferie__datoer">{datospenn(p.fra, p.til, iDag)}</span>
                  <span className="ferie__gruppetallene">
                    {p.grupper.map((g) => (
                      <Gruppetall key={g.gruppe} navn={navn.get(g.gruppe) ?? g.gruppe} antall={g.antall} niva={g.niva} />
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
