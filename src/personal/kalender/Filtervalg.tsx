/**
 * Filtrene Fremhev og Alle medarbeidere (A-FLT-02, A-FLT-03), hver i en
 * boble med valgene festet øverst og en liste som ruller for seg. Fremhev
 * demper statusene som ikke er valgt; Alle medarbeidere skjuler medarbeidere,
 * gruppert etter stilling, der hele stillingen kan vises eller skjules på én
 * gang (filter på stilling, A-FLT-04). Valgene lagres på kontoen
 * (`visningsvalg.ts`). Filtrene endrer aldri dekning eller fordeling: skjulte
 * medarbeidere teller fortsatt (kalenderen regner dekningen av alle).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Person, StatusDefinition } from '@delt/personal/types'
import { Boble, KIkon, Knapp, StatusIkon } from './deler'
import { useKalenderbilde } from './Kalenderdata'
import { statusgrupper } from './visning'
import type { Filter } from './visningsvalg'

export interface FiltervalgProps {
  filter: Filter
  settFilter: (f: Filter | ((f: Filter) => Filter)) => void
  /** Alle medarbeiderne i perioden, også de som er skjult. */
  folk: Person[]
  /** De aktive statusene, som kan fremheves. */
  statuser: StatusDefinition[]
}

const veksle = (liste: readonly string[], id: string) => (liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id])

export function Filtervalg({ filter, settFilter, folk, statuser }: FiltervalgProps) {
  const { state } = useKalenderbilde()
  const [apen, settApen] = useState<null | 'fremhev' | 'folk'>(null)
  const knapp = useRef<Record<'fremhev' | 'folk', HTMLButtonElement | null>>({ fremhev: null, folk: null })
  const ids = new Set(folk.map((p) => p.id))
  // Bare de skjulte som er med i perioden, teller; andre skjulte ligger lagret til de er med igjen.
  const skjult = filter.skjult.filter((id) => ids.has(id))
  const fremhev = filter.fremhev.filter((id) => statuser.some((s) => s.id === id))
  const stillinger = state.categories.map((c) => ({ id: c.id, navn: c.name, folk: folk.filter((p) => p.categoryId === c.id) })).filter((g) => g.folk.length)
  const vis = (navn: 'fremhev' | 'folk') => settApen((a) => (a === navn ? null : navn))
  return (
    <>
      <button
        ref={(el) => void (knapp.current.fremhev = el)}
        type="button"
        className="filterpille"
        aria-haspopup="dialog"
        aria-expanded={apen === 'fremhev'}
        aria-pressed={fremhev.length > 0}
        onClick={() => vis('fremhev')}
      >
        <KIkon navn="filter" /> Fremhev{fremhev.length ? ` (${fremhev.length})` : ''}
      </button>
      <button
        ref={(el) => void (knapp.current.folk = el)}
        type="button"
        className="filterpille"
        aria-haspopup="dialog"
        aria-expanded={apen === 'folk'}
        aria-pressed={skjult.length > 0}
        onClick={() => vis('folk')}
      >
        <KIkon navn="grupper" /> {skjult.length ? `${folk.length - skjult.length} av ${folk.length} medarbeidere` : 'Alle medarbeidere'}
      </button>
      {apen === 'fremhev' ? (
        <Boble anker={knapp.current.fremhev} etikett="Fremhev statuser" onLukk={() => settApen(null)} klasse="filterboble">
          <Avkrysningsliste
            grupper={statusgrupper(state.rules, statuser).map((g) => ({
              id: g.gruppe,
              tittel: g.navn,
              valg: g.items.map((s) => ({ id: s.id, tekst: s.name, ikon: <StatusIkon def={s} /> })),
            }))}
            valgt={(id) => fremhev.includes(id)}
            veksle={(id) => settFilter((f) => ({ ...f, fremhev: veksle(f.fremhev, id) }))}
            topp={
              <Knapp variant="subtle" onClick={() => settFilter((f) => ({ ...f, fremhev: [] }))} disabled={!fremhev.length}>
                Nullstill
              </Knapp>
            }
          />
        </Boble>
      ) : null}
      {apen === 'folk' ? (
        <Boble anker={knapp.current.folk} etikett="Vis medarbeidere" onLukk={() => settApen(null)} klasse="filterboble">
          <Avkrysningsliste
            grupper={stillinger.map((g) => ({
              id: g.id,
              tittel: g.navn,
              valg: g.folk.map((p) => ({ id: p.id, tekst: p.name })),
              // Hele stillingen på én gang: avkrysset når alle vises, delvis når noen er skjult.
              alle: {
                tekst: g.navn,
                valgt: g.folk.every((p) => !skjult.includes(p.id)) ? true : g.folk.some((p) => !skjult.includes(p.id)) ? 'delvis' : false,
                veksle: () =>
                  settFilter((f) => {
                    const gruppe = g.folk.map((p) => p.id)
                    const vises = gruppe.some((id) => !f.skjult.includes(id))
                    return { ...f, skjult: vises ? [...new Set([...f.skjult, ...gruppe])] : f.skjult.filter((id) => !gruppe.includes(id)) }
                  }),
              },
            }))}
            valgt={(id) => !skjult.includes(id)}
            veksle={(id) => settFilter((f) => ({ ...f, skjult: veksle(f.skjult, id) }))}
            topp={
              <>
                <Knapp variant="subtle" onClick={() => settFilter((f) => ({ ...f, skjult: f.skjult.filter((id) => !ids.has(id)) }))} disabled={!skjult.length}>
                  Vis alle
                </Knapp>
                <Knapp
                  variant="subtle"
                  onClick={() => settFilter((f) => ({ ...f, skjult: [...new Set([...f.skjult, ...ids])] }))}
                  disabled={skjult.length === folk.length}
                >
                  Skjul alle
                </Knapp>
              </>
            }
          />
        </Boble>
      ) : null}
    </>
  )
}

interface Avkrysningsgruppe {
  id: string
  tittel: string
  valg: { id: string; tekst: string; ikon?: ReactNode }[]
  /** Et valg for hele gruppen (stillingen). */
  alle?: { tekst: string; valgt: boolean | 'delvis'; veksle: () => void }
}

/** Valgene festet øverst, og listen ruller for seg. */
function Avkrysningsliste({
  grupper,
  valgt,
  veksle,
  topp,
}: {
  grupper: Avkrysningsgruppe[]
  valgt: (id: string) => boolean
  veksle: (id: string) => void
  topp: ReactNode
}) {
  return (
    <div className="avkrysningsliste">
      <div className="avkrysningsliste__topp">{topp}</div>
      <div className="avkrysningsliste__liste">
        {grupper.map((g, gi) => (
          <div key={g.id} role="group" aria-labelledby={`avkrysning-${g.id}`}>
            {g.alle ? (
              <Avkrysning id={`avkrysning-${g.id}`} tekst={g.alle.tekst} valgt={g.alle.valgt} veksle={g.alle.veksle} gruppe autofokus={gi === 0} />
            ) : (
              <p className="avkrysningsliste__tittel" id={`avkrysning-${g.id}`}>
                {g.tittel}
              </p>
            )}
            {g.valg.map((v, i) => (
              <Avkrysning key={v.id} tekst={v.tekst} ikon={v.ikon} valgt={valgt(v.id)} veksle={() => veksle(v.id)} autofokus={!g.alle && gi === 0 && i === 0} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function Avkrysning({
  id,
  tekst,
  ikon,
  valgt,
  veksle,
  gruppe,
  autofokus,
}: {
  id?: string
  tekst: string
  ikon?: ReactNode
  valgt: boolean | 'delvis'
  veksle: () => void
  gruppe?: boolean
  autofokus?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = valgt === 'delvis'
  }, [valgt])
  return (
    <label className={`avkrysning${gruppe ? ' avkrysning--gruppe' : ''}`}>
      <input ref={ref} type="checkbox" checked={valgt === true} onChange={veksle} data-autofocus={autofokus ? '' : undefined} />
      {ikon}
      <span id={id}>{tekst}</span>
    </label>
  )
}
