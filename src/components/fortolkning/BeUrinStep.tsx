import { useEffect, useMemo, useRef, useState } from 'react'
import { useBevart } from '../../oppdatering/Bevaring'
import { BeUrinProfilresultat, useBeUrinProfilfortolkning } from './BeUrinProfilresultat'
import { BeUrinSkjema } from './BeUrinSkjema'
import { Button } from '../Button'
import { Card } from '../Card'
import { Regelstatus } from './Regelstatus'
import { StepBar } from './StepBar'
import { Korthode } from './ThcStep'
import { Ikon } from '../ikon/Ikon'
import { lesBevartBeUrinInndata, tomBeUrinInndata, type BeUrinInndata } from '../../domain/beUrinMotor'
import type { BeUrinModellstatus, BeUrinModellsvar, GodkjentBeUrinProfilmodell } from '../../domain/beUrinModell'
import { useHenting } from '../../hooks/useHenting'
import { useKortHopp } from '../../hooks/useKortHopp'
import { beUrinModellFra } from '../../katalog/beUrinModell'
import type { Analyte } from '../../types'

/** Navnet skjemaet tas vare på under når appen oppdateres: per fagmiljø og modellversjon. */
export const beUrinBevaringsnavn = (fagmiljo: string, versjon: string) => `fortolkning/be-urin/${fagmiljo}/${versjon}`

export interface BeUrinStepProps {
  analyte: Analyte
  /** Henter modellen for arbeidskonteksten. Kalles når modulen åpnes. */
  hentModell: () => Promise<BeUrinModellsvar>
  /** Arbeidskonteksten. Byttes den, hentes modellen forfra og skjemaet tømmes. */
  kontekst: string | null
  onBack: () => void
}

/**
 * Fortolkningen av benzoylekgonin i urin (`docs/benzoylekgonin-urin.md`):
 * intern beslutningsstøtte, uten kommentar og uten kopiering. Den fortolker
 * bare med fagmiljøets egen modell, og sier fra i stedet når den ikke finnes
 * eller ikke består kontrollen. Resultatet er de fem profilene og de to
 * vurderingene for sporadisk og kronisk bruk (#570).
 */
export function BeUrinStep({ analyte, hentModell, kontekst, onBack }: BeUrinStepProps) {
  const seksjon = useRef<HTMLElement>(null)
  useKortHopp(true, seksjon)
  const { tilstand, hentPaNytt } = useHenting(hentModell, kontekst)
  const modell = useMemo(() => beUrinModellFra(tilstand, hentPaNytt), [tilstand, hentPaNytt])

  return (
    <section className="steg steg--thc" aria-label={`Fortolk ${analyte.visningsnavn}`} ref={seksjon}>
      <StepBar onEsc={onBack}>Bytt analytt</StepBar>
      {modell.status === 'klar' ? (
        // Nøkkelen tømmer skjemaet når fagmiljøet byttes.
        <BeUrinFortolkning key={modell.fagmiljo} analyte={analyte} fagmiljo={modell.fagmiljo} modell={modell.modell} />
      ) : (
        <div className="thc">
          <Card align="start" className="analyttkort">
            <Korthode analyte={analyte} />
          </Card>
          <Card align="start" className="thc-resultat">
            <Regelstatus regler={modell as Exclude<BeUrinModellstatus, { status: 'klar' }>} tittel="Modellen mangler" />
          </Card>
        </div>
      )}
    </section>
  )
}

/** Skjemaet over en oppdatering, også fra før #576 (`lesBevartBeUrinInndata`). */
const BEVARINGSFORM = { lagre: (inndata: BeUrinInndata) => inndata, les: lesBevartBeUrinInndata }

function BeUrinFortolkning({
  analyte,
  fagmiljo,
  modell,
}: {
  analyte: Analyte
  fagmiljo: string
  modell: GodkjentBeUrinProfilmodell
}) {
  // Det som er fylt inn, overlever en oppdatering av appen, og bare det. Navnet
  // binder verdiene til fagmiljøet og modellversjonen: kommer en annen modell
  // med oppdateringen (andre enheter, profiler eller CV-er), begynner skjemaet
  // tomt i stedet for å fortolke de gamle verdiene med den nye modellen.
  const [inndata, setInndata] = useBevart<BeUrinInndata>(
    beUrinBevaringsnavn(fagmiljo, modell.versjon),
    () => tomBeUrinInndata(modell),
    BEVARINGSFORM,
  )
  // Visningsvalget i figuren eies her, ikke av figurkortet: kortet forsvinner
  // så lenge skjemaet er ufullstendig, og valget skal stå når det kommer
  // tilbake, også etter Nullstill.
  const [alleMarginer, onAlleMarginer] = useBevart('fortolkning/be-urin/visning', false)
  const [fokusTeller, setFokusTeller] = useState(0)
  const forsteFelt = useRef<HTMLInputElement>(null)

  useEffect(() => {
    forsteFelt.current?.focus()
  }, [fokusTeller])

  const sett = <K extends keyof BeUrinInndata>(felt: K, verdi: BeUrinInndata[K]) =>
    setInndata((forrige) => ({ ...forrige, [felt]: verdi }))
  const nullstill = () => {
    setInndata(tomBeUrinInndata(modell))
    setFokusTeller((t) => t + 1)
  }
  const visning = { alleMarginer, onAlleMarginer }
  const profil = useBeUrinProfilfortolkning(inndata, modell)

  return (
    <div className="thc">
      <Card align="start" className="analyttkort">
        <Korthode analyte={analyte}>
          <div className="thc-nullstillhjorne" data-nullstill>
            <Button variant="kant" icon={<Ikon navn="reset" />} onClick={nullstill}>
              Nullstill
            </Button>
          </div>
        </Korthode>
        <BeUrinSkjema inndata={inndata} onEndre={sett} modell={modell} forsteFelt={forsteFelt} mildere={profil.mildere} />
      </Card>
      <BeUrinProfilresultat resultat={profil.resultat} modell={modell} tidligereProver={inndata.tidligere.length} visning={visning} />
    </div>
  )
}
