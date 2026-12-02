import type { StatusDefinition } from '@delt/personal/types'
import { useEffect, useId, useMemo } from 'react'
import { useProfil } from '../../auth/okt'
import { chatvarsler as standard } from '../../chatvarsler/api'
import type { Chatvarsler } from '../../chatvarsler/enhet'
import { Bryter } from '../../components/Bryter'
import { Button } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { Uavklartevarsler } from '../../components/varsler/Uavklartevarsler'
import { useTilgangskontekst, VARSELTEKST } from '../../components/varsler/Enhetsvarsler'
import { enhetslager, formallager, FORMALTJENESTE, INGEN_ENHET, INGEN_FORMAL, type Formaltjeneste } from '../../enhetsvarsler/lager'
import { useDeltlager } from '../../hooks/deltlager'
import type { Paaminnelsestjeneste } from './api'
import { Paaminnelsesvalg } from './Paaminnelsesvalg'
import '../../styles/varsler.css'
import './paaminnelser.css'

/** Kalenderens formål for varsler på enheten (`personal.varselkontroll` i databasen), i den rekkefølgen bryterne står i «Mine vakter». */
export const KALENDERFORMAL = ['kalenderendring', 'kalender'] as const
type Kalenderformal = (typeof KALENDERFORMAL)[number]

/** Navnet på bryteren for hvert formål i «Mine vakter». */
export const KALENDERBRYTER: Record<Kalenderformal, string> = {
  kalenderendring: 'Varsle meg om endringer i planen min',
  kalender: 'Send meg påminnelser om vakter og oppgaver',
}

/**
 * «Varsler på denne enheten» nederst i fanen «Mine vakter» (P5/P6, A-NY-11,
 * #687): én bryter per formål kalenderen har, uten en egen bryter for
 * enheten. En bryter står på når enheten tar imot varsler for den innloggede
 * og formålet er valgt. Å slå den på slår først på varslene på enheten (med
 * nettleserens spørsmål om tillatelse) og så formålet; å slå den av slår bare
 * av formålet, så varslene på enheten for andre formål (som chat) står.
 *
 * Valgene er de samme som i varselinnstillingene (bjella → ⚙): begge stedene
 * deler lagrene for enheten og formålene (`enhetsvarsler/lager.ts`) og
 * påminnelsene (`lager.ts`). Under påminnelsene står tidspunktene per
 * oppgavetype, med statusikonene fra oppsettet når `statuser` er gitt.
 */
export function Kalendervarsler({
  statuser,
  varsler = standard,
  tjeneste = FORMALTJENESTE,
  paaminnelser,
}: {
  statuser?: ReadonlyMap<string, StatusDefinition>
  varsler?: Chatvarsler | null
  tjeneste?: Formaltjeneste
  paaminnelser?: Paaminnelsestjeneste
}) {
  const id = useId()
  const bruker = useProfil().id
  const kontekst = useTilgangskontekst()
  const formal = useMemo(() => formallager(tjeneste, bruker, ''), [tjeneste, bruker])
  useEffect(() => formal.kontekst(kontekst), [formal, kontekst])
  const { valg, feil, henterPaNytt } = useDeltlager(formal, INGEN_FORMAL)
  const enhet = useMemo(() => (varsler ? enhetslager(varsler, bruker, '') : null), [varsler, bruker])
  const e = useDeltlager(enhet, INGEN_ENHET)
  const tilstand = enhet ? e.tilstand : 'ustottet'

  const vist = KALENDERFORMAL.flatMap((f) => valg?.filter((v) => v.formal === f) ?? [])
  // Uten valgene (de kunne ikke hentes på nytt) vises bare feilen og «Prøv igjen».
  if (!vist.length && !(valg === null && feil)) return null

  const kanEndres = enhet !== null && (tilstand === 'pa' || tilstand === 'av') && !e.lagrer && !henterPaNytt
  const slaa = async (f: Kalenderformal, pa: boolean) => {
    if (pa && enhet && enhet.les().tilstand !== 'pa') {
      await enhet.endre(true)
      // Ble enheten ikke slått på (avslått eller feil), lagres heller ikke formålet; feilen vises ved bryterne.
      if (enhet.les().tilstand !== 'pa') return
    }
    await formal.endre(f, pa)
  }

  return (
    <section className="kalendervarsler" aria-labelledby={`${id}-tittel`} aria-busy={henterPaNytt || e.lagrer}>
      <h2 className="minevakter__overskrift kalendervarsler__tittel" id={`${id}-tittel`}>
        <Ikon navn="bell" storrelse="ui" />
        Varsler på denne enheten
      </h2>
      {tilstand && tilstand !== 'pa' && tilstand !== 'av' && <p className="paaminnelser__merknad">{VARSELTEKST[tilstand]}</p>}
      <Uavklartevarsler konto={bruker} varsler={varsler} />
      <ul className="varselinnstillinger__liste">
        {vist.map(({ formal: f, pa }) => {
          const k = f as Kalenderformal
          const paHer = pa && tilstand === 'pa'
          return (
            <li key={f} className="varselinnstilling">
              <Bryter pa={paHer} laast={!kanEndres} onEndre={(ny) => void slaa(k, ny)}>
                <span className="varselinnstilling__tittel">{KALENDERBRYTER[k]}</span>
              </Bryter>
              {k === 'kalender' && paHer && <Paaminnelsesvalg tjeneste={paaminnelser} statuser={statuser} utenInnledning />}
            </li>
          )
        })}
      </ul>
      {[e.feil, feil].filter(Boolean).map((f) => (
        <p key={f} className="skjemafeil" role="alert">
          {f}
        </p>
      ))}
      {valg === null && (
        <div>
          <Button variant="kant" onClick={() => formal.provIgjen()}>
            Prøv igjen
          </Button>
        </div>
      )}
    </section>
  )
}
