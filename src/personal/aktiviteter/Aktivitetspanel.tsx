/**
 * Panelene for de felles aktivitetene på forsiden (#701, B4, §4.3 i
 * docs/personal-aktiviteter.md): de valgfrie kategoripanelene («Dagens
 * møter» osv.). Alle er denne ene komponenten, med de samme forekomstene fra
 * serveren (bare dem som angår den innloggede), avgrenset til kategorien.
 * Panelet for alle aktivitetene i dag, «Dagens aktiviteter», er erstattet av
 * «Ukens aktiviteter» (#1007, `../agenda/Ukensaktiviteter`); uten kategori
 * viser komponenten fortsatt alle.
 *
 * - **Dagen:** fagmiljøets «i dag», i tidssonen fra oppsettet, uavhengig av
 *   datoen som er valgt i kalenderen. Skifter ved midnatt.
 * - **Rader:** de samme radene som i fanen (`Aktivitetsrad`), kompakte:
 *   kategoriens ikon, tittelen, gjentakelsesmerket, tiden den dagen og
 *   inntil tre linjer av beskrivelsen, med «Vis mer» på stedet (§10.2).
 *   Høyst tre rader, som de andre panelene; «Alle aktiviteter» fører til
 *   fanen og sier hvor mange flere det er i dag. Tittellinjen åpner
 *   aktiviteten i det samme vinduet som i kalenderen (bevart med fagmiljøet
 *   i navnet, og bare identiteten); en endring der kan angres i meldingen
 *   nederst.
 * - **Rammen:** panelets egne deler (`Panelhode`, `Panelstatus`,
 *   `Maallenke`), fordi radene har mer enn en hendelse (`Hendelse`) rommer.
 * - **Ferskt og skjermet:** som de andre flatene (`useAktiviteter`): dørklokken
 *   henter på nytt, og svarer databasen at aktivitetene eller kalenderen ikke
 *   finnes, vises ikke panelet. Ingen telling eller rad for noe den
 *   innloggede ikke får se: serveren filtrerer.
 */
import { useCallback, useId, useMemo } from 'react'
import { sammenlignForekomster, type Aktivitetsforekomst } from '@delt/personal/aktiviteter'
import { Knappeinnhold, knappeklasse } from '../../components/Button'
import { Ikon } from '../../components/ikon/Ikon'
import { MAKS_HENDELSER } from '../../components/oppsummering/hendelse'
import { Maallenke } from '../../components/oppsummering/Maallenke'
import { PANELKNAPP, Panelstatus, type Panelinnhold } from '../../components/oppsummering/Oppsummeringskort'
import { Panelhode } from '../../components/Panelhode'
import { personaladresse } from '../../domain/rute'
import type { Modulinnholdprops } from '../../forside/moduler'
import { useBevart } from '../../oppdatering/Bevaring'
import { Foreldet } from '../forside/Foreldet'
import { useGrunnlag } from '../lagretGrunnlag'
import { tidssoneFor } from '../kalender/data'
import { useDagensDato } from '../kalender/klokke'
import { useAktivitetsangring } from './angring'
import { Aktivitetsrad } from './Aktivitetsrad'
import { forekomstvalg, type Aktivitetsvalg } from './aktivitetsvalg'
import { Aktivitetsvindulaster, useAktivitetsvinduKlart } from './Aktivitetsvindulaster'
import { useAktiviteter } from './hent'
import { iKategori } from './visning'
import './aktiviteter.css'

/** Lenken til fanen med alle aktivitetene. */
const ALLE = personaladresse('aktiviteter')

export interface Aktivitetspanelprops extends Modulinnholdprops {
  /** Kategoriens nøkkel for et kategoripanel; uten den alle. */
  kategori?: string
}

export function Aktivitetspanel({ fagmiljo, tittel, ikon, kategori }: Aktivitetspanelprops) {
  const tittelId = useId()
  // Grunnlaget fra mellomlageret når det alt er hentet (#898); uten kalenderen i fagmiljøet vises ikke panelet.
  const { tilstand: grunnlag, feilet: grunnlagFeilet, hentPaNytt: hentGrunnlagPaNytt } = useGrunnlag(fagmiljo.id)
  const g = grunnlag.status === 'klar' && grunnlag.data.finnes ? grunnlag.data.grunnlag : null
  const iDag = useDagensDato(useMemo(() => (g ? tidssoneFor(g, fagmiljo.id) : null), [g, fagmiljo.id]))
  const aktiviteter = useAktiviteter(g ? fagmiljo.id : null, iDag, iDag)
  const [vindu, settVindu] = useBevart<Aktivitetsvalg | null>(`aktivitetspanel/${fagmiljo.id}/${kategori ?? 'alle'}/vindu`, null)
  useAktivitetsvinduKlart()
  const rader = useMemo(
    (): Aktivitetsforekomst[] => (aktiviteter.status === 'klar' && iDag ? iKategori(aktiviteter.forekomster, kategori).sort(sammenlignForekomster) : []),
    [aktiviteter, iDag, kategori],
  )
  const endret = aktiviteter.hentPaNytt
  const onEndret = useCallback(() => void endret(), [endret])
  const { utfort, melding } = useAktivitetsangring(fagmiljo.id, onEndret)
  // Grunnlaget eller aktivitetene som vises, kunne ikke hentes på nytt: begge prøves igjen.
  const provIgjen = useCallback(() => {
    if (grunnlagFeilet) void hentGrunnlagPaNytt()
    onEndret()
  }, [grunnlagFeilet, hentGrunnlagPaNytt, onEndret])
  const lukk = useCallback(() => settVindu(null), [settVindu])
  const apne = useCallback((f: Aktivitetsforekomst) => settVindu(forekomstvalg(f)), [settVindu])

  if ((grunnlag.status === 'klar' && !g) || aktiviteter.status === 'skjult') return null
  // Hvor langt panelet er kommet, eller `null` når radene er klare.
  const venter: Exclude<Panelinnhold, { status: 'klar' }> | null =
    grunnlag.status === 'feil'
      ? { status: 'feil', provIgjen: () => void hentGrunnlagPaNytt() }
      : aktiviteter.status === 'klar' && iDag
        ? null
        : aktiviteter.status === 'feil'
          ? { status: 'feil', provIgjen: aktiviteter.provIgjen }
          : { status: 'laster' }
  const flere = rader.length - MAKS_HENDELSER
  return (
    <>
      <section className="oppsummering aktivitetspanel" aria-labelledby={tittelId} aria-busy={venter?.status === 'laster'}>
        <Panelhode ikon={ikon} id={tittelId}>
          {tittel}
        </Panelhode>
        {!venter && aktiviteter.status === 'klar' && (aktiviteter.foreldet || grunnlagFeilet) ? <Foreldet utdatert="feilet" provIgjen={provIgjen} /> : null}
        {venter ? (
          <Panelstatus innhold={venter} />
        ) : rader.length ? (
          <ul className="aktiviteter__liste aktivitetspanel__liste">
            {rader.slice(0, MAKS_HENDELSER).map((f) => (
              <Aktivitetsrad key={f.id} forekomst={f} dag={iDag ?? undefined} kompakt onApne={apne} />
            ))}
          </ul>
        ) : (
          <p className="oppsummering__tom">{kategori ? 'Ingenting i denne kategorien i dag.' : 'Ingen aktiviteter i dag.'}</p>
        )}
        {!venter && rader.length > 0 && (
          <Maallenke maal={{ til: ALLE }} className={knappeklasse(PANELKNAPP, 'oppsummering__alle')}>
            <Knappeinnhold icon={<Ikon navn="chev" />}>{flere > 0 ? `Alle aktiviteter (${flere} til i dag)` : 'Alle aktiviteter'}</Knappeinnhold>
          </Maallenke>
        )}
      </section>
      {vindu && g ? <Aktivitetsvindulaster fagmiljo={fagmiljo.id} grunnlag={g} valg={vindu} onEndret={onEndret} onUtfort={utfort} onLukk={lukk} /> : null}
      {melding}
    </>
  )
}
