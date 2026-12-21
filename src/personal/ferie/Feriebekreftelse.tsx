/**
 * Den samlede bekreftelsen i fanen Ferie (#1041, docs/personal.md §6.6): en
 * vanlig dialog som sier nøyaktig hva som bekreftes, også det filtrene
 * skjuler, før noe skjer.
 *
 * - Alle vurderte ønsker bekreftes, alt eller ingenting, for datoene fra i
 *   dag (A-REV-03); «Ikke vurdert» og passerte dager røres ikke. Er noe
 *   endret siden (PT409), gjøres ingenting: lista hentes på nytt, og dialogen
 *   ber om en ny gjennomgang.
 * - Egenregistrert ferie som avvises, fjernes fra kalenderen. Det er en egen,
 *   uttrykkelig beslutning: dialogen nevner ferien og krever et eget kryss.
 * - Bekreftelsen har en ID som tas vare på sammen med nøyaktig de vurderingene
 *   (ID og revisjon) den ble laget for, til svaret er kommet (`useBevart`).
 *   Et nytt forsøk med den samme lista etter et nettbrudd eller en
 *   oppdatering av appen bekrefter eller varsler aldri to ganger; en annen
 *   liste får en ny ID, så den aldri får svaret for en tidligere.
 */
import { useId, useState } from 'react'
import type { Onskeart } from '@delt/personal/ferie'
import { datospenn } from '@delt/personal/forlop'
import type { IsoDate } from '@delt/personal/types'
import { Modallag } from '../../components/Modallag'
import { useBevart } from '../../oppdatering/Bevaring'
import { FinnesIkke } from '../grunnlag'
import { Kalenderfeil } from '../kalender/api'
import { KIkon, Knapp } from '../kalender/deler'
import { bekreftFerie, type Ferieonske } from './api'
import { antall, bekreftelsesdeler, gjelderFerie, type Bekreftelsesgrunnlag } from './modell'

/** Vurderingene en bekreftelse gjelder (ID og revisjon), i fast rekkefølge: bekreftelsens ID hører til nøyaktig denne lista. */
export const vurderingsliste = (v: readonly { id: string; revisjon: number }[]): string =>
  v
    .map((x) => `${x.id}:${x.revisjon}`)
    .sort()
    .join(',')

export function Feriebekreftelse({
  apen,
  fagmiljo,
  grunnlag,
  onsker,
  navn,
  artnavn,
  iDag,
  venter,
  kritiskeDager = 0,
  onLukk,
  onBekreftet,
  onEndret,
  onBortfalt,
}: {
  apen: boolean
  fagmiljo: string
  grunnlag: Bekreftelsesgrunnlag
  onsker: readonly Ferieonske[]
  navn: (m: string) => string
  /** Hva et ønske av arten er: «ferieønske», «ferie», «avspasering» (`artnavn`). */
  artnavn: (art: Onskeart) => string
  iDag: IsoDate
  /** Vurderinger lagres ennå, eller ble ikke lagret: ingenting kan bekreftes. */
  venter: boolean
  /** Arbeidsdager som blir svært sårbare med godkjenningene (simulert); advarer uten å stoppe. */
  kritiskeDager?: number
  onLukk: () => void
  onBekreftet: (kvittering: string) => void
  onEndret: () => void
  onBortfalt: () => void
}) {
  const id = useId()
  const [bekreftelse, settBekreftelse] = useBevart<{ uuid: string; liste: string } | null>(`ferie/${fagmiljo}/bekreftelsen`, null)
  const [ferieForstatt, settFerieForstatt] = useState(false)
  const [arbeider, settArbeider] = useState(false)
  const [feil, settFeil] = useState<string | null>(null)
  const vurderte = new Set(grunnlag.vurderinger.map((v) => v.id))
  const liste = onsker.filter((o) => o.vurdering && vurderte.has(o.vurdering.id))
  const maaForstaa = grunnlag.ferieAvvist.length > 0
  // Fravær med en annen status leder godkjenner (avspasering, #1236) nevnes ved navn.
  const andre = liste.some((o) => !gjelderFerie(o.art))
  const andreAvvist = grunnlag.ferieAvvist.some((o) => !gjelderFerie(o.art))

  const lukk = () => {
    if (arbeider) return
    settFeil(null)
    settFerieForstatt(false)
    onLukk()
  }

  const bekreft = async () => {
    const liste = vurderingsliste(grunnlag.vurderinger)
    const uuid = bekreftelse?.liste === liste ? bekreftelse.uuid : crypto.randomUUID()
    settBekreftelse({ uuid, liste })
    settArbeider(true)
    settFeil(null)
    try {
      const svar = await bekreftFerie(fagmiljo, uuid, grunnlag.vurderinger)
      settBekreftelse(null)
      settFerieForstatt(false)
      onBekreftet(
        `Bekreftet: ${antall(svar.godkjent, 'godkjenning', 'godkjenninger')} og ${antall(svar.avvist, 'avvisning', 'avvisninger')}. Medarbeiderne får beskjed.`,
      )
    } catch (e) {
      if (e instanceof FinnesIkke || (e instanceof Kalenderfeil && e.kode === '42501')) {
        settBekreftelse(null)
        onBortfalt()
        onLukk()
      } else if (e instanceof Kalenderfeil && e.konflikt) {
        // Ingenting ble gjort; en ny bekreftelse etter gjennomgangen får en ny ID.
        settBekreftelse(null)
        settFeil('Noe er endret siden lista ble hentet, og ingenting er bekreftet. Lista er hentet på nytt: se over den og bekreft igjen.')
        onEndret()
      } else {
        // Svaret kom ikke frem: bekreftelsen kan ha gått gjennom. Lista hentes på nytt; et nytt forsøk med de samme
        // vurderingene får det samme svaret og gjør ingenting to ganger.
        settFeil(`${e instanceof Error ? e.message : String(e)} Det er uvisst om bekreftelsen gikk gjennom. Lista hentes på nytt: se over den og prøv igjen. Et nytt forsøk gjør ingenting to ganger.`)
        onEndret()
      }
    } finally {
      settArbeider(false)
    }
  }

  /** Det som bekreftes for ønsket: de vurderte delene, med datoene fra i dag. */
  const hvaSkjer = (o: Ferieonske) => bekreftelsesdeler(o, iDag).map((d) => ({ ...d, datoer: datospenn(d.fra, d.til, iDag) }))

  return (
    <Modallag
      apen={apen}
      tittel="Bekreft behandling av ferieønsker"
      ikon="send"
      onLukk={lukk}
      vedLukking={() => !arbeider}
      fot={
        <div className="ferie__knapper">
          <Knapp variant="subtle" onClick={lukk} disabled={arbeider}>
            Avbryt
          </Knapp>
          <Knapp variant="primary" data-autofocus="" disabled={arbeider || venter || !grunnlag.vurderinger.length || (maaForstaa && !ferieForstatt)} onClick={() => void bekreft()}>
            {arbeider ? 'Bekrefter …' : 'Bekreft og varsle'}
          </Knapp>
        </div>
      }
    >
      <div className="ferie__dialog">
        <p>
          {antall(grunnlag.godkjent, 'godkjenning', 'godkjenninger')} og {antall(grunnlag.avvist, 'avvisning', 'avvisninger')} blir gjeldende, og
          medarbeiderne får beskjed.{' '}
          {andre
            ? 'Godkjente ferieønsker blir ferie, og det som er lagt inn selv, blir stående som godkjent; avviste fjernes fra kalenderen.'
            : 'Godkjente ønsker blir ferie; avviste fjernes fra kalenderen.'}
        </p>
        <ul className="ferie__oversikt" aria-label="Det som bekreftes">
          {liste.flatMap((o) =>
            hvaSkjer(o).map((d) => (
              <li key={`${o.medarbeider}|${o.art}|${d.nokkel}`} data-godkjent={d.godkjent ? '' : undefined}>
                <KIkon navn={d.godkjent ? 'yes' : 'no'} storrelse="ui" etikett={d.godkjent ? 'Godkjennes' : 'Avvises'} />
                <span>
                  {navn(o.medarbeider)}, {d.datoer}
                  {o.art !== 'onske' && ` (${artnavn(o.art)} lagt inn selv)`}
                </span>
              </li>
            )),
          )}
        </ul>
        {grunnlag.skjult > 0 && (
          <p className="felt__hjelp">
            {antall(grunnlag.skjult, 'av dem er', 'av dem er')} skjult av utvalget eller filtrene nå, og bekreftes også.
          </p>
        )}
        <p className="felt__hjelp">
          Ønsker som ikke er vurdert, røres ikke.{grunnlag.passert && ' Bekreftelsen gjelder fra i dag: dager som er passert, står som de er.'}
        </p>
        {kritiskeDager > 0 && (
          <p className="ferie__advarsel ferie__advarsel--bemanning" role="note">
            <span>
              <KIkon navn="advarsel" storrelse="ui" /> Godkjenningene medfører svært sårbar bemanning på {antall(kritiskeDager, 'arbeidsdag', 'arbeidsdager')}.
            </span>
          </p>
        )}
        {maaForstaa && (
          <div className="ferie__advarsel" role="note">
            <p>
              <KIkon navn="advarsel" storrelse="ui" />{' '}
              {andreAvvist ? 'Det medarbeideren har lagt inn selv, fjernes fra kalenderen når det avvises:' : 'Ferie medarbeideren har lagt inn selv, fjernes fra kalenderen når den avvises:'}{' '}
              {grunnlag.ferieAvvist
                .map(
                  (o) =>
                    `${navn(o.medarbeider)} (${andreAvvist ? `${artnavn(o.art)} ` : ''}${hvaSkjer(o)
                      .filter((d) => !d.godkjent)
                      .map((d) => d.datoer)
                      .join(', ')})`,
                )
                .join(', ')}
              .
            </p>
            <label className="avkryssing">
              <input type="checkbox" checked={ferieForstatt} onChange={(e) => settFerieForstatt(e.target.checked)} aria-describedby={`${id}-ferie`} />
              <span id={`${id}-ferie`}>{andreAvvist ? 'Ja, fjern dette fra kalenderen' : 'Ja, fjern denne ferien fra kalenderen'}</span>
            </label>
          </div>
        )}
        {venter && <p className="felt__hjelp">Venter til vurderingene er lagret …</p>}
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
      </div>
    </Modallag>
  )
}
