/**
 * Mine vakter (P5, A-NY-10, personal-design.md §3): den innloggedes egne
 * kommende vakter og oppgaver, i den publiserte planen, aldri kladden. To
 * flater med det samme innholdet:
 *
 * - panelet «Mine vakter» på forsiden, med de neste tre og «Alle mine vakter»;
 * - fanen `#/kalender/mine`, med alle kommende uke for uke.
 *
 * Hver rad er en lenke til dagen i kalenderens dagsvisning
 * (`#/kalender/dag/<dato>`). Under lista i fanen står vakttallene for alle
 * (`Vakttall.tsx`, A-BEL-06), og så varslene fra kalenderen (`Kalendervarsler`, P6).
 */
import { useCallback, useMemo } from 'react'
import { addDays, isoWeek, startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { Hendelsesliste } from '../../components/oppsummering/Hendelsesliste'
import type { Hendelse } from '../../components/oppsummering/hendelse'
import { Oppsummeringskort, Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { kalenderadresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import type { Faneinnhold } from '../faner'
import type { Kalendergrunnlag } from '../kalender/data'
import { dato, detaljtekst, mineOppgaver } from '../kalender/visning'
import { useLesbarplan, type Lesbarplan, type Plantilstand, type Tidsrom } from '../forside/plan'
import { Kalendervarsler } from '../paaminnelser/Kalendervarsler'
import { Vakttallseksjon } from './Vakttall'
import './mine.css'

/** Minst så mange dager fram vises; er planen publisert lenger, så langt den er publisert. */
export const MINE_DAGER = 60
/** Høyst så mange dager fram (kalenderen henter høyst 400 dager i ett kall). */
export const MINE_MAKS_DAGER = 365

/** Tidsrommet for egne kommende vakter: fra i dag til det publiserte, minst {@link MINE_DAGER} og høyst {@link MINE_MAKS_DAGER} dager. */
export function mineTidsrom(g: Pick<Kalendergrunnlag, 'iDag' | 'publisertTil'>): Tidsrom {
  const minst = addDays(g.iDag, MINE_DAGER)
  const hoyst = addDays(g.iDag, MINE_MAKS_DAGER)
  const publisert = g.publisertTil ?? g.iDag
  return { fra: g.iDag, til: publisert > hoyst ? hoyst : publisert > minst ? publisert : minst }
}

/** Egne kommende vakter og oppgaver som rader som fører til dagen i kalenderen. Uten egen medarbeider: ingen. */
export function minehendelser(plan: Lesbarplan): (Hendelse & { dato: IsoDate })[] {
  const { state, today, grunnlag, tidsrom } = plan
  if (!grunnlag.meg) return []
  return mineOppgaver(state, grunnlag.meg, today, tidsrom.til).map((o) => ({
    id: o.entry.id,
    dato: o.dato,
    ikon: 'kalender',
    tittel: o.status.name,
    hvor: detaljtekst(o.entry) ?? '',
    merknad: dato.relativ(o.dato, today),
    til: kalenderadresse(undefined, o.dato),
  }))
}

const TOMTEKST = 'Ingen publiserte vakter eller oppgaver de neste ukene.'

/** Den publiserte planen for egne kommende vakter, med grunnlaget kalenderen alt har hentet når det finnes. */
function useMineplan(fagmiljo: string, grunnlag?: Faneinnhold['grunnlag']): Plantilstand {
  const tidsrom = useCallback((g: Kalendergrunnlag) => mineTidsrom(g), [])
  return useLesbarplan(fagmiljo, 'mine', tidsrom, grunnlag)
}

/** Panelet på forsiden: de neste tre, og «Alle mine vakter». */
export function Minevakterpanel({ fagmiljo, tittel, ikon }: Modulinnholdprops) {
  const tilstand = useMineplan(fagmiljo.id)
  const hendelser = useMemo(() => (tilstand.status === 'klar' ? minehendelser(tilstand.plan) : []), [tilstand])
  if (tilstand.status === 'finnesIkke') return null
  return (
    <Oppsummeringskort
      tittel={tittel}
      ikon={ikon}
      innhold={tilstand.status === 'klar' ? { status: 'klar', hendelser } : tilstand}
      tomtekst={TOMTEKST}
      visAlle={{ tekst: 'Alle mine vakter', til: kalenderadresse('mine') }}
    />
  )
}

/** Fanen «Mine vakter» i kalenderen: alle kommende, uke for uke. */
export function Minevakterside({ fagmiljo, grunnlag }: Faneinnhold) {
  const tilstand = useMineplan(fagmiljo.id, grunnlag)
  const uker = useMemo(() => {
    if (tilstand.status !== 'klar') return []
    const m = new Map<IsoDate, Hendelse[]>()
    for (const h of minehendelser(tilstand.plan)) {
      const uke = startOfWeek(h.dato)
      m.set(uke, [...(m.get(uke) ?? []), h])
    }
    return [...m.entries()]
  }, [tilstand])
  return (
    <div className="gruppeside__del minevakter" aria-busy={tilstand.status === 'laster'}>
      {tilstand.status === 'klar' ? (
        uker.length ? (
          uker.map(([uke, liste]) => (
            <section key={uke} className="minevakter__uke" aria-labelledby={`mine-uke-${uke}`}>
              <h2 className="minevakter__ukenavn" id={`mine-uke-${uke}`}>
                Uke {isoWeek(uke)}
              </h2>
              <Hendelsesliste hendelser={liste} maks={liste.length} />
            </section>
          ))
        ) : (
          <p className="oppsummering__tom">{TOMTEKST}</p>
        )
      ) : tilstand.status === 'finnesIkke' ? null : (
        <Panelstatus innhold={tilstand} />
      )}
      <Vakttallseksjon fagmiljo={fagmiljo} grunnlag={grunnlag} />
      <Kalendervarsler />
    </div>
  )
}
