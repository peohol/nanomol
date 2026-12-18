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
import { Infoikon } from '../Infoikon'
import type { Paaminnelsestjeneste } from './api'
import { Paaminnelsesvalg } from './Paaminnelsesvalg'
import '../../styles/varsler.css'
import './paaminnelser.css'

/** Kalenderens formål for varsler på enheten (`personal.varselkontroll` i databasen), i den rekkefølgen bryterne står i «Min plan». */
export const KALENDERFORMAL = ['kalenderendring', 'kalender', 'ferie'] as const
type Kalenderformal = (typeof KALENDERFORMAL)[number]

/** Navnet på bryteren for hvert formål i «Min plan». */
export const KALENDERBRYTER: Record<Kalenderformal, string> = {
  kalenderendring: 'Varsle meg om endringer i planen min',
  kalender: 'Send meg påminnelser om vakter og oppgaver',
  // Bare med ferieplanleggingen: databasen gir formålet bare da (#1045).
  ferie: 'Varsle meg når ferieønskene mine er behandlet',
}

/**
 * Hva bryterne gjelder (info-ikonet ved overskriften): det som vises, er det
 * enheten får, men valget av formål gjelder kontoen (kontrollen av PR #689).
 */
export const KALENDERVARSLER_RAMME =
  'Bryterne viser hva denne enheten får. Valgene gjelder kontoen din: slår du av et valg her, slås det av på alle enhetene dine. Slår du på et valg, slås også varsler på denne enheten på, og andre valg du alt har slått på (som chat), gjelder da også her.'

/**
 * «Varsler på denne enheten» nederst i fanen «Min plan» (P5/P6, A-NY-11,
 * #687): én bryter per formål kalenderen har, uten en egen bryter for
 * enheten. En bryter står på når enheten tar imot varsler for den innloggede
 * og formålet er valgt. Å slå den på slår først på varslene på enheten (med
 * nettleserens spørsmål om tillatelse) og så formålet; å slå den av slår bare
 * av formålet, så varslene på enheten for andre formål (som chat) står.
 * Formålet er kontoens valg (`enhetsvarselvalg`, ingen valg per enhet): et
 * avslag gjelder alle enhetene, og når enheten slås på, gjelder også de andre
 * formålene kontoen har valgt. Info-ikonet ved overskriften sier det kort
 * ({@link KALENDERVARSLER_RAMME}).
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
      <div className="kalendervarsler__tittel">
        <h2 className="kalendervarsler__tittel" id={`${id}-tittel`}>
          <Ikon navn="bell" storrelse="ui" />
          Varsler på denne enheten
        </h2>
        <Infoikon etikett="Om varslene på denne enheten" forklaring={KALENDERVARSLER_RAMME} />
      </div>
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
              {k === 'kalender' && paHer && <Paaminnelsesvalg tjeneste={paaminnelser} statuser={statuser} kompakt />}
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
