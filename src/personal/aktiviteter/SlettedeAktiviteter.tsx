/**
 * De slettede aktivitetene under Administrer (#957 del 2,
 * docs/personal-aktiviteter.md §15): aktivitetene som er slettet i sin
 * helhet, slik de sto, så lenge loggen har dem. Den lokale administratoren
 * ser alle i fagmiljøet; andre ser dem de eide. Hver kan gjenopprettes med
 * forhåndsvisningen (`Aktivitetsgjenoppretting`), eller åpnes i historikken
 * for å hente en eldre versjon.
 *
 * Lista er lukket til brukeren åpner den, og hentes først da
 * (`personal_slettede_aktiviteter`), og på nytt etter en endring her og når
 * dørklokken for aktivitetene ringer.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useProfil } from '../../auth/okt'
import { Button } from '../../components/Button'
import { Panelstatus } from '../../components/oppsummering/Oppsummeringskort'
import { useHenting } from '../../hooks/useHenting'
import { useBevart } from '../../oppdatering/Bevaring'
import { KIkon } from '../kalender/deler'
import { opphavstid } from '../kalender/statusopphav'
import { Aktivitetsgjenoppretting } from './Aktivitetsgjenoppretting'
import { Aktivitetshistorikk } from './Aktivitetshistorikk'
import { aktivitetslabel, type Utfort } from './angring'
import { erBortfalt, hentSlettede } from './api'
import { useAktivitetsklokke, useEtterEndring } from './hent'
import { bildetekst, gjeldendeRad, gjenopprettingsmelding, handlingstekst, type Aktivitetstekstgrunnlag } from './historikktekst'
import { kategoriikon } from './visning'

export interface SlettedeAktiviteterProps {
  fagmiljo: string
  g: Aktivitetstekstgrunnlag
  /** Den innloggede administrerer alle aktivitetene i fagmiljøet (den lokale administratoren). */
  alle: boolean
  /** Øker når noe er endret i fanen: lista hentes på nytt. */
  endringer: number
  onEndret: () => void
  onUtfort: Utfort
}

export function SlettedeAktiviteter(props: SlettedeAktiviteterProps) {
  const id = useId()
  const [apen, settApen] = useBevart(`aktiviteter/${props.fagmiljo}/slettede`, false)
  return (
    <section className="aktiviteter__slettede" aria-label="Slettede aktiviteter">
      <Button variant="subtle" aria-expanded={apen} aria-controls={id} onClick={() => settApen((a) => !a)}>
        {apen ? 'Skjul slettede aktiviteter' : 'Vis slettede aktiviteter'}
      </Button>
      {apen ? (
        <div id={id}>
          <Liste {...props} />
        </div>
      ) : null}
    </section>
  )
}

function Liste({ fagmiljo, g, alle, endringer, onEndret, onUtfort }: SlettedeAktiviteterProps) {
  const hent = useCallback(() => hentSlettede(fagmiljo).catch((feil: unknown) => (erBortfalt(feil) ? [] : Promise.reject(feil))), [fagmiljo])
  // Et svar for en annen innlogging vises aldri.
  const bruker = useProfil().id
  const { tilstand, hentPaNytt } = useHenting(hent, bruker ? `${fagmiljo}:${bruker}` : null)
  useEtterEndring(endringer, hentPaNytt)
  const igjen = useCallback(() => void hentPaNytt(), [hentPaNytt])
  useAktivitetsklokke(fagmiljo, igjen)
  // Bare identiteten holdes; aktiviteten slås opp i det som er hentet, og vinduet lukkes når den ikke lenger er slettet.
  const [handling, settHandling] = useState<{ slag: 'historikk' | 'gjenopprett'; rot: string } | null>(null)
  const [foreldet, settForeldet] = useState(false)
  const liste = tilstand.status === 'klar' ? tilstand.data : null
  const valgt = handling && liste ? liste.find((x) => x.rot === handling.rot) : undefined
  const borte = handling !== null && liste !== null && !valgt
  useEffect(() => {
    if (borte) settHandling(null)
  }, [borte])
  const lukk = () => settHandling(null)

  if (!liste) return <Panelstatus innhold={tilstand.status === 'feil' ? { status: 'feil', provIgjen: igjen } : { status: 'laster' }} />
  return (
    <>
      <p className="aktiviteter__dempet">
        {alle ? 'Aktivitetene i fagmiljøet som er slettet' : 'Aktivitetene du eide, som er slettet'}. De kan gjenopprettes så lenge historikken er oppbevart.
      </p>
      {liste.length === 0 ? (
        <p className="oppsummering__tom">Ingen slettede aktiviteter.</p>
      ) : (
        <ul className="aktiviteter__serier">
          {liste.map((x) => {
            const tekst = bildetekst(x.serier, g)
            const rad = gjeldendeRad(x.serier, g.iDag)
            return (
              <li key={x.rot} className="aktivitetsserie" data-slettet="">
                <div className="aktivitetsserie__hode">
                  {rad ? <KIkon navn={kategoriikon(rad.kategori)} storrelse="ui" /> : null}
                  <span className="aktivitetsserie__tittel">{tekst.tittel}</span>
                  {rad ? <span className="aktivitetsserie__kategori">{rad.kategori.navn}</span> : null}
                </div>
                <p className="aktivitetsserie__detaljer">{[...tekst.detaljer, `${handlingstekst('slettet', x, g)} ${opphavstid(x.tid, g.tidssone)}`].join(' · ')}</p>
                <div className="aktivitetsserie__knapper">
                  <Button
                    variant="kant"
                    onClick={() => {
                      settForeldet(false)
                      settHandling({ slag: 'gjenopprett', rot: x.rot })
                    }}
                    aria-label={`Gjenopprett ${tekst.tittel}`}
                  >
                    Gjenopprett
                  </Button>
                  <Button variant="subtle" onClick={() => settHandling({ slag: 'historikk', rot: x.rot })} aria-label={`Historikk for ${tekst.tittel}`}>
                    Historikk
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {valgt && handling?.slag === 'historikk' ? (
        <Aktivitetshistorikk fagmiljo={fagmiljo} rot={valgt.rot} tittel={bildetekst(valgt.serier, g).tittel} revisjon={valgt.revisjon} g={g} onEndret={onEndret} onUtfort={onUtfort} onLukk={lukk} />
      ) : null}
      {valgt && handling?.slag === 'gjenopprett' ? (
        <Aktivitetsgjenoppretting
          fagmiljo={fagmiljo}
          versjon={{ logg: valgt.logg, foer: true, bilde: valgt.serier }}
          naa={[]}
          revisjon={valgt.revisjon}
          g={g}
          foreldet={foreldet}
          onAvbryt={lukk}
          onLagret={(svar, valg) => {
            const navn = bildetekst(valgt.serier, g).tittel
            onEndret()
            onUtfort(svar, aktivitetslabel('Gjenopprettet', navn), gjenopprettingsmelding(valg, navn, g))
            lukk()
          }}
          onForeldet={() => {
            settForeldet(true)
            onEndret()
          }}
          onAvvist={onEndret}
        />
      ) : null}
    </>
  )
}
