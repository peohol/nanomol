/**
 * Mine vakter (P5, A-NY-10, personal-design.md §3): den innloggedes egne
 * kommende vakter og oppgaver, i den publiserte planen, aldri kladden. To
 * flater med det samme innholdet:
 *
 * - panelet «Mine vakter» på forsiden, med de neste tre og «Alle mine vakter»;
 * - fanen `#/personal/mine-vakter`, med de kommende uke for uke, et år fram og et
 *   år til om gangen, så alle kan nås.
 *
 * Hver rad er en lenke til dagen i kalenderens dagsvisning
 * (`#/personal/kalender/dag/<dato>`). Under lista i fanen står varslene fra kalenderen
 * (`Kalendervarsler`, P6), med oppgavetypene vist med statusikonene fra planen.
 * Fanen viser bare den innloggedes egne vakter, ingen tall for andre (#687).
 */
import { useCallback, useMemo, useState } from 'react'
import { statusIndex } from '@delt/personal/rules'
import { addDays, isoWeek, startOfWeek } from '@delt/personal/dates'
import type { IsoDate } from '@delt/personal/types'
import { Button, Knappeinnhold, knappeklasse } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { Maallenke } from '../../components/oppsummering/Maallenke'
import { Hendelsesliste } from '../../components/oppsummering/Hendelsesliste'
import type { Hendelse } from '../../components/oppsummering/hendelse'
import { Oppsummeringskort, Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { personaladresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import type { Faneinnhold } from '../faner'
import type { Kalendergrunnlag } from '../kalender/data'
import { Abonnementsknapp } from '../abonnement/Abonnement'
import { dato, detaljtekst, mineOppgaver } from '../kalender/visning'
import { Foreldet } from '../forside/Foreldet'
import { useLesbarplan, type Lesbarplan, type Plantilstand, type Tidsrom } from '../forside/plan'
import { Kalendervarsler } from '../paaminnelser/Kalendervarsler'
import './mine.css'

/** Så mange dager fram hentes først, og så mange til for hvert «Vis et år til» (kalenderen henter høyst 400 dager i ett kall). */
export const MINE_DAGER = 366

/** Tidsrommet for egne kommende vakter: fra i dag og `steg` ganger {@link MINE_DAGER} dager. */
export function mineTidsrom(g: Pick<Kalendergrunnlag, 'iDag'>, steg = 1): Tidsrom {
  return { fra: g.iDag, til: addDays(g.iDag, MINE_DAGER * steg - 1) }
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
    til: personaladresse('kalender', o.dato),
  }))
}

/** Teksten når ingenting er publisert i tidsrommet: bare så langt det er hentet, aldri «ingen kommende». */
const tomtekst = (t: Tidsrom) => `Ingen publiserte vakter eller oppgaver til og med ${tilOgMed(t)}.`
const tilOgMed = (t: Tidsrom) => `${dato.dagMnd(t.til)} ${t.til.slice(0, 4)}`

/** Den publiserte planen for egne kommende vakter, `steg` år fram. */
function useMineplan(fagmiljo: string, steg: number, vedOppdatering?: () => void): Plantilstand {
  const tidsrom = useCallback((g: Kalendergrunnlag) => mineTidsrom(g, steg), [steg])
  return useLesbarplan(fagmiljo, 'mine', tidsrom, vedOppdatering)
}

/** Lenken til fanen med alle egne kommende. */
const ALLE = { tekst: 'Alle mine vakter', til: personaladresse('mine-vakter') }

/** Panelet på forsiden: de neste tre, og «Alle mine vakter», også når det neste året er tomt. */
export function Minevakterpanel({ fagmiljo, tittel, ikon }: Modulinnholdprops) {
  const tilstand = useMineplan(fagmiljo.id, 1)
  const hendelser = useMemo(() => (tilstand.status === 'klar' ? minehendelser(tilstand.plan) : []), [tilstand])
  if (tilstand.status === 'finnesIkke') return null
  return (
    <Oppsummeringskort
      tittel={tittel}
      ikon={ikon}
      innhold={tilstand.status === 'klar' ? { status: 'klar', hendelser } : tilstand}
      tomtekst={tilstand.status === 'klar' ? tomtekst(tilstand.plan.tidsrom) : ''}
      visAlle={ALLE}
    >
      {tilstand.status === 'klar' ? <Foreldet utdatert={tilstand.utdatert} provIgjen={tilstand.provIgjen} /> : null}
      {/* Kortet viser «Alle mine vakter» bare med rader; fanen når også det som er lenger fram enn panelet. */}
      {tilstand.status === 'klar' && !hendelser.length ? (
        <Maallenke maal={ALLE} className={knappeklasse('sekundar', 'oppsummering__alle')}>
          <Knappeinnhold icon={<Ikon navn="chev" />}>{ALLE.tekst}</Knappeinnhold>
        </Maallenke>
      ) : null}
    </Oppsummeringskort>
  )
}

/**
 * Fanen «Mine vakter» i kalenderen: de kommende uke for uke, et år fram og
 * et år til for hvert «Vis et år til», så alle kan nås. Sidens grunnlag
 * hentes på nytt når noe utenfor planen kan være endret (`hentPaNytt`), så
 * tilgangen til fanen følger med.
 */
export function Minevakterside({ fagmiljo, hentPaNytt }: Faneinnhold) {
  const [steg, settSteg] = useState(1)
  const oppdater = useCallback(() => void hentPaNytt(), [hentPaNytt])
  const tilstand = useMineplan(fagmiljo.id, steg, oppdater)
  const uker = useMemo(() => {
    if (tilstand.status !== 'klar') return []
    const m = new Map<IsoDate, Hendelse[]>()
    for (const h of minehendelser(tilstand.plan)) {
      const uke = startOfWeek(h.dato)
      m.set(uke, [...(m.get(uke) ?? []), h])
    }
    return [...m.entries()]
  }, [tilstand])
  // Statusene i oppsettet, så påminnelsene viser oppgavetypene med ikonene fra kalenderen.
  const rules = tilstand.status === 'klar' ? tilstand.plan.state.rules : null
  const statuser = useMemo(() => (rules ? statusIndex(rules) : undefined), [rules])
  return (
    <div className="gruppeside__del minevakter" aria-busy={tilstand.status === 'laster' || (tilstand.status === 'klar' && tilstand.henter)}>
      {tilstand.status === 'klar' ? (
        <>
          <Foreldet utdatert={tilstand.utdatert} provIgjen={tilstand.provIgjen} />
          {uker.length ? (
            uker.map(([uke, liste]) => (
              <section key={uke} className="minevakter__uke" aria-labelledby={`mine-uke-${uke}`}>
                <h2 className="minevakter__ukenavn" id={`mine-uke-${uke}`}>
                  Uke {isoWeek(uke)}
                </h2>
                <Hendelsesliste hendelser={liste} maks={liste.length} />
              </section>
            ))
          ) : (
            <p className="oppsummering__tom">{tomtekst(tilstand.plan.tidsrom)}</p>
          )}
          <div className="minevakter__videre">
            {uker.length ? <p className="minevakter__dempet">Til og med {tilOgMed(tilstand.plan.tidsrom)}.</p> : null}
            <Button variant="kant" disabled={tilstand.henter} onClick={() => settSteg((n) => n + 1)}>
              Vis et år til
            </Button>
            {/* #993: de samme vaktene, og mer, i kalenderappen. */}
            <Abonnementsknapp fagmiljo={fagmiljo.id} regler={rules} form="knapp" />
          </div>
        </>
      ) : tilstand.status === 'finnesIkke' ? null : (
        <Panelstatus innhold={tilstand} />
      )}
      <Kalendervarsler statuser={statuser} />
    </div>
  )
}
