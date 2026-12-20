import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Card } from '../Card'
import { Metalinje } from './Metalinje'
import { StepBar } from './StepBar'
import { ManualCopy } from './ManualCopy'
import { Shortcut } from '../Shortcut'
import { ThcSkjema } from './ThcSkjema'
import { ThcKommentar, ThcSeksjoner, useThcFortolkning, type ThcVisualiseringsvalg } from './ThcUtfall'
import { Ikon } from '../ikon/Ikon'
import type { Analyte } from '../../types'
import { Regelstatus } from './Regelstatus'
import {
  lesBevartThcInndata,
  tomThcInndata,
  type ThcInndata,
  type ThcModell,
  type ThcRegler,
} from '../../domain/thcMotor'
import { erBekreftelse } from '../../hooks/useKeyboard'
import { rullTilKort, useKortHopp } from '../../hooks/useKortHopp'

export interface ThcStepProps {
  /** Søkeoppføringen modulen ble åpnet fra: koden, metoden og navnet. */
  analyte: Analyte
  /** Reglene og tekstene som er publisert, eller hvorfor de ikke kan brukes ennå. */
  regler: ThcRegler
  onBack: () => void
  /** Legger teksten på utklippstavlen. Usant når utklippstavlen er utilgjengelig. */
  copy: (text: string) => Promise<boolean>
  /** Viser kopikvitteringen ved elementet — samme blink som i båndsteget. */
  flashAt: (element: Element | null | undefined) => void
  /**
   * Visualiseringen med den valgte eller alle sikkerhetsmarginene, lagret på
   * brukeren av appen. Uten den husker modulen valget bare mens den står.
   */
  visualisering?: ThcVisualiseringsvalg
}

/**
 * Fortolkningsmodulen for THC-syre i urin. Den fortolker med reglene og
 * tekstene som er publisert i databasen, og gir ingen kommentar før de er
 * hentet og har bestått kontrollen: mens de hentes, eller om de ikke kan
 * brukes, sier modulen fra i stedet.
 */
export function ThcStep({ analyte, regler, onBack, copy, flashAt, visualisering }: ThcStepProps) {
  const seksjon = useRef<HTMLElement>(null)
  useKortHopp(true, seksjon)

  return (
    <section className="steg steg--thc" aria-label={`Fortolk ${analyte.visningsnavn}`} ref={seksjon}>
      <StepBar onEsc={onBack}>Bytt analytt</StepBar>
      {regler.status === 'klar' ? (
        <ThcFortolkning analyte={analyte} modell={regler.modell} copy={copy} flashAt={flashAt} visualisering={visualisering} />
      ) : (
        <div className="thc">
          <Card align="start" className="analyttkort">
            <Korthode analyte={analyte} />
          </Card>
          <Card align="start" className="thc-resultat">
            <Regelstatus regler={regler} />
          </Card>
        </div>
      )}
    </section>
  )
}

/** Ikonet, koden og navnet øverst i modulen, med plass til en handling i hjørnet. */
export function Korthode({ analyte, children }: { analyte: Analyte; children?: ReactNode }) {
  return (
    <div className="thc-korthode">
      <span className="thc-korthode__ikon" data-ih="">
        <Ikon navn="cup" />
      </span>
      <div className="thc-korthode__tittel">
        <Metalinje koder={(analyte.modul?.analytter ?? []).map((a) => a.kode)} metode={analyte.analysemetode} />
        <h1 className="analytt__navn">{analyte.visningsnavn}</h1>
      </div>
      {children}
    </div>
  )
}

/** Skjemaet over en oppdatering, også fra før #586. */
const BEVARINGSFORM = { lagre: (inndata: ThcInndata) => inndata, les: lesBevartThcInndata }

/**
 * Selve fortolkningen, med reglene klare. I motsetning til
 * kommentarkopieringen for psykofarmaka brukes den gjerne mange prøver på
 * rad, og flyten er lagt opp etter det: kommentaren regnes ut fortløpende
 * mens feltene fylles. Kopieringen kvitteres med blinket, ruller tilbake til
 * feltene og tilbyr nullstilling med ett tastetrykk, så neste prøve kan tas
 * fatt på uten omveier. Musehjulet og piltastene hopper mellom kortene i
 * stedet for å rulle jevnt.
 */
function ThcFortolkning({
  analyte,
  modell,
  copy,
  flashAt,
  visualisering,
}: {
  analyte: Analyte
  modell: ThcModell
  copy: ThcStepProps['copy']
  flashAt: ThcStepProps['flashAt']
  visualisering: ThcStepProps['visualisering']
}) {
  const { regler } = modell
  // Det som er fylt inn, overlever en oppdatering av appen, også fra før #586
  // ({@link lesBevartThcInndata}).
  const [inndata, setInndata] = useBevart<ThcInndata>('fortolkning/thc', () => tomThcInndata(regler), BEVARINGSFORM)
  const [failedCopy, setFailedCopy] = useState<string | null>(null)
  /** Sant rett etter en kopiering: tilbudet om å nullstille med Enter står. */
  const [nullstillTips, setNullstillTips] = useState(false)
  /** Tikker for hver nullstilling, så fokuseringen under kan kjøre på nytt. */
  const [fokusTeller, setFokusTeller] = useState(0)
  // Feltet som skal ha fokus er det først synlige — «Forrige prøve» når det
  // finnes, ellers «Denne prøven», og under påvisningsgrensen er det UCAK som
  // står først. Refen flyttes derfor mellom feltene etter hvilket som faktisk
  // står øverst til venstre akkurat nå.
  const forsteFelt = useRef<HTMLInputElement>(null)
  const kopierKnapp = useRef<HTMLButtonElement>(null)
  const inndatakort = useRef<HTMLElement>(null)
  const resultatkort = useRef<HTMLElement>(null)

  // Kjører etter mount og etter hver nullstilling — begge ganger har DOM-en
  // allerede rukket å legge om hvilket felt refen peker på.
  useEffect(() => {
    forsteFelt.current?.focus()
  }, [fokusTeller])

  const { resultat, mildere } = useThcFortolkning(inndata, modell)
  const kommentar = resultat.type === 'kommentar' ? resultat.kommentar : null

  // Reserveteksten for manuell kopiering gjelder kommentaren slik den var da
  // kopieringen feilet. Endres noe i skjemaet, er den utdatert og må vekk —
  // en gammel kommentar skal ikke bli liggende kopierbar under en ny.
  const sett = <K extends keyof typeof inndata>(felt: K, verdi: (typeof inndata)[K]) => {
    setInndata((forrige) => ({ ...forrige, [felt]: verdi }))
    setFailedCopy(null)
  }

  const nullstill = () => {
    setInndata(tomThcInndata(regler))
    setFailedCopy(null)
    setNullstillTips(false)
    // Fokuseringen skjer i effekten over, ikke her direkte: refen kan bytte
    // felt idet «Ingen tidligere prøve» nullstilles, og DOM-en er ikke
    // oppdatert med det nye feltet før React har rukket å rendre på nytt.
    setFokusTeller((t) => t + 1)
  }

  const kopier = async () => {
    if (kommentar === null) return
    if (await copy(kommentar)) {
      setFailedCopy(null)
      flashAt(kopierKnapp.current)
      // Tilbake til feltene, med nullstilling ett tastetrykk unna: neste
      // prøve er det vanlige neste steget.
      rullTilKort(inndatakort.current)
      setNullstillTips(true)
    } else {
      setFailedCopy(kommentar)
    }
  }

  /**
   * Bekreftelsen gjør bare én ting i modulen: kopierer kommentaren. Det ene
   * unntaket er tilbudet om å nullstille, som står rett etter en kopiering —
   * da tar den tilbudet i stedet.
   *
   * Tasten fanges på vinduet, før feltene og knappene ser den, og
   * nettleserens egen håndtering avlyses. Uten det gjør `Enter` forskjellige
   * ting etter hvor fokus tilfeldigvis står: et datofelt åpner kalenderen
   * igjen, en fokusert knapp trykker seg selv, og et felt i skjemaet sender
   * skjemaet. Mellomrom gjør det samme som `Enter` der tasten er ledig — i
   * IRCAK-feltene, for eksempel — mens den fortsatt trykker den knappen eller
   * huker av den avkryssingen man står på, og folder ut «Forklaring»
   * ({@link erBekreftelse}).
   *
   * Handlingen leses fra en ref, så lytteren settes opp én gang og overlever
   * at funksjonene bygges på nytt ved hver rendring.
   */
  const paaBekreftelse = useRef<() => void>()
  paaBekreftelse.current = nullstillTips ? nullstill : () => void kopier()

  useEffect(() => {
    const lytt = (event: KeyboardEvent) => {
      if (!erBekreftelse(event)) return
      event.preventDefault()
      event.stopPropagation()
      paaBekreftelse.current?.()
    }
    window.addEventListener('keydown', lytt, true)
    return () => window.removeEventListener('keydown', lytt, true)
  }, [])

  // Tilbudet om å nullstille står til første handling: en bekreftelse tar det,
  // alt annet — en annen tast, et klikk, et rull — takker nei og rydder det
  // bort.
  useEffect(() => {
    if (!nullstillTips) return
    const paaTast = (event: KeyboardEvent) => {
      // Bekreftelsen tas av lytteren over.
      if (erBekreftelse(event)) return
      setNullstillTips(false)
    }
    const paaPeker = (event: PointerEvent) => {
      // Selve nullstill-knappen svarer for seg; tipset skal ikke lukke seg
      // i hånden på den.
      if ((event.target as Element).closest('[data-nullstill]')) return
      setNullstillTips(false)
    }
    const paaHjul = () => setNullstillTips(false)
    window.addEventListener('keydown', paaTast, true)
    window.addEventListener('pointerdown', paaPeker, true)
    window.addEventListener('wheel', paaHjul, { capture: true, passive: true })
    return () => {
      window.removeEventListener('keydown', paaTast, true)
      window.removeEventListener('pointerdown', paaPeker, true)
      window.removeEventListener('wheel', paaHjul, { capture: true })
    }
  }, [nullstillTips])

  return (
    <form
      className="thc"
      onSubmit={(e) => {
        e.preventDefault()
        void kopier()
      }}
    >
      <Card ref={inndatakort} align="start" className="analyttkort">
        <Korthode analyte={analyte}>
          <div className="thc-nullstillhjorne" data-nullstill>
            <Button variant="kant" icon={<Ikon navn="reset" />} onClick={nullstill}>
              Nullstill
            </Button>
            {nullstillTips && (
              <p className="thc-nullstilltips" role="status">
                Trykk <Shortcut always>↵</Shortcut> for å nullstille nå
              </p>
            )}
          </div>
        </Korthode>
        <ThcSkjema inndata={inndata} onEndre={sett} regler={regler} forsteFelt={forsteFelt} mildere={mildere} />
      </Card>

      {/* Kommentaren rett etter skjemaet, med kopieringen rett under, og
          profilene og figuren åpne og forklaringen lukket under (#586, #592). */}
      <Card ref={resultatkort} align="start" className="thc-resultat be-resultat">
        <ThcKommentar
          resultat={resultat}
          handling={
            <>
              <div className="handlingsrad handlingsrad--start">
                <Button ref={kopierKnapp} type="submit" icon={<Ikon navn="copy" />} shortcut="↵">
                  Kopier kommentar
                </Button>
              </div>
              {failedCopy && <ManualCopy comment={failedCopy} />}
            </>
          }
        />
        <ThcSeksjoner resultat={resultat} regler={regler} valg={visualisering} />
      </Card>
    </form>
  )
}
