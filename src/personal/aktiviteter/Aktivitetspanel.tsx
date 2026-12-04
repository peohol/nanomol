/**
 * Panelene for de felles aktivitetene på forsiden (#701, B4, §4.3 i
 * docs/personal-aktiviteter.md): «Dagens aktiviteter» og de valgfrie
 * kategoripanelene («Dagens møter» osv.). Alle er denne ene komponenten, med
 * de samme forekomstene fra serveren (bare dem som angår den innloggede),
 * avgrenset til kategorien når panelet har en.
 *
 * - **Dagen:** fagmiljøets «i dag», i tidssonen fra oppsettet, uavhengig av
 *   datoen som er valgt i kalenderen. Skifter ved midnatt.
 * - **Rader:** kategoriens ikon fra appens register, tittelen, kategorien og
 *   tiden. En rad åpner aktiviteten i det samme vinduet som i kalenderen
 *   (bevart med fagmiljøet i navnet, og bare identiteten); en endring der
 *   kan angres i meldingen nederst. «Alle aktiviteter» fører til fanen.
 * - **Ferskt og skjermet:** som de andre flatene (`useAktiviteter`): dørklokken
 *   henter på nytt, og svarer databasen at aktivitetene eller kalenderen ikke
 *   finnes, vises ikke panelet. Ingen telling eller rad for noe den
 *   innloggede ikke får se: serveren filtrerer.
 */
import { useCallback, useMemo } from 'react'
import { aktivitetstid, sammenlignForekomster } from '@delt/personal/aktiviteter'
import { useProfil } from '../../auth/okt'
import { Oppsummeringskort } from '../../components/oppsummering/Oppsummeringskort'
import type { Hendelse } from '../../components/oppsummering/hendelse'
import { kalenderadresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import { useHenting } from '../../hooks/useHenting'
import { useBevart } from '../../oppdatering/Bevaring'
import { FinnesIkke, hentGrunnlag } from '../grunnlag'
import { tidssoneFor } from '../kalender/data'
import { useDagensDato } from '../kalender/klokke'
import { useAktivitetsangring } from './angring'
import { Aktivitetsvindu, forekomstvalg, type Aktivitetsvalg } from './Aktivitetsvindu'
import { useAktiviteter } from './hent'
import { appikon, iKategori } from './visning'
import './aktiviteter.css'

/** Lenken til fanen med alle aktivitetene. */
const ALLE = { tekst: 'Alle aktiviteter', til: kalenderadresse('aktiviteter') }

export interface Aktivitetspanelprops extends Modulinnholdprops {
  /** Kategoriens nøkkel for et kategoripanel; uten den alle. */
  kategori?: string
}

export function Aktivitetspanel({ fagmiljo, tittel, ikon, kategori }: Aktivitetspanelprops) {
  const bruker = useProfil().id
  // Uten kalenderen i fagmiljøet (`FinnesIkke`) er grunnlaget `null`, og panelet vises ikke.
  const hent = useCallback(() => hentGrunnlag(fagmiljo.id).catch((feil: unknown) => (feil instanceof FinnesIkke ? null : Promise.reject(feil))), [fagmiljo.id])
  const { tilstand: grunnlag, hentPaNytt: hentGrunnlagPaNytt } = useHenting(hent, bruker ? `${fagmiljo.id}:${bruker}` : null)
  const g = grunnlag.status === 'klar' ? grunnlag.data : null
  const iDag = useDagensDato(useMemo(() => (g ? tidssoneFor(g, fagmiljo.id) : null), [g, fagmiljo.id]))
  const aktiviteter = useAktiviteter(g ? fagmiljo.id : null, iDag, iDag)
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`aktivitetspanel/${fagmiljo.id}/${kategori ?? 'alle'}/vindu`, null)
  const hendelser = useMemo((): Hendelse[] => {
    if (aktiviteter.status !== 'klar' || !iDag) return []
    return iKategori(aktiviteter.forekomster, kategori)
      .sort(sammenlignForekomster)
      .map((f) => ({
        id: f.id,
        ikon: appikon(f.kategori) ?? 'kalender',
        tittel: f.tittel,
        hvor: f.kategori.navn,
        merknad: aktivitetstid(f, iDag),
        ved: () => settVindu(forekomstvalg(f)),
      }))
  }, [aktiviteter, iDag, kategori])
  const endret = aktiviteter.hentPaNytt
  const onEndret = useCallback(() => void endret(), [endret])
  const { utfort, melding } = useAktivitetsangring(fagmiljo.id, onEndret)
  const lukk = useCallback(() => settVindu(null), [settVindu])

  if ((grunnlag.status === 'klar' && !g) || aktiviteter.status === 'skjult') return null
  const innhold =
    grunnlag.status === 'feil'
      ? { status: 'feil' as const, provIgjen: () => void hentGrunnlagPaNytt() }
      : aktiviteter.status === 'klar'
        ? { status: 'klar' as const, hendelser }
        : aktiviteter.status === 'feil'
          ? { status: 'feil' as const, provIgjen: aktiviteter.provIgjen }
          : { status: 'laster' as const }
  return (
    <>
      <Oppsummeringskort
        tittel={tittel}
        ikon={ikon}
        innhold={innhold}
        tomtekst={kategori ? 'Ingenting i denne kategorien i dag.' : 'Ingen aktiviteter i dag.'}
        visAlle={ALLE}
      />
      {vindu && g ? <Aktivitetsvindu fagmiljo={fagmiljo.id} grunnlag={g} valg={vindu} onEndret={onEndret} onUtfort={utfort} onLukk={lukk} /> : null}
      {melding}
    </>
  )
}
