import { useRef, useState, type DragEvent } from 'react'
import { SVG_FILTYPER, SVG_MEST, forStorSvgfil, lesFigurbredde, rensSvg, svgAdresse, type Figurbredde } from '../../faginnhold/svg'
import { useBevart, type Bevaringsform } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Modallag } from '../Modallag'
import { Breddevelger } from './Figurbilde'

/** En fil som er lest og renset, klar til å settes inn. */
interface Valgt {
  navn: string
  svg: string
  tittel: string | null
}

/** Den valgte fila tas vare på når appen oppdateres; SVG-en renses igjen når den kommer tilbake. */
/** Bredden som er valgt i vinduet, tas vare på som den er når den kan brukes. */
const BREDDEFORM: Bevaringsform<Figurbredde> = {
  lagre: (v) => v,
  les: (lagret) => lesFigurbredde(lagret),
}

const VALGFORM: Bevaringsform<Valgt | null> = {
  lagre: (v) => v,
  les: (lagret) => {
    if (lagret === null) return null
    const v = lagret as Partial<Valgt> | undefined
    if (typeof v !== 'object' || typeof v.navn !== 'string') return undefined
    const renset = rensSvg(v.svg)
    return renset.ok ? { navn: v.navn, svg: renset.svg, tittel: renset.tittel } : undefined
  },
}

export interface FigurvinduProps {
  /** Navnet vinduet tas vare på under når appen oppdateres; entydig i skjemaet, som editorens etikett. */
  navn: string
  /** Figuren som byttes, i stedet for en ny. */
  bytter?: boolean
  /** Bredden vinduet begynner med: den figuren som byttes, har, ellers «Auto». */
  bredde?: Figurbredde
  /** Setter inn eller bytter figuren med bredden; gir grunnen når det ikke gikk, og vinduet står da åpent med den. */
  onVelg: (svg: string, bredde: Figurbredde) => string | null
  onLukk: () => void
}

/** Teksten i fila. `FileReader` finnes overalt, også der `File.text()` mangler. */
const lesTekst = (fil: File) =>
  new Promise<string>((ok, feil) => {
    const leser = new FileReader()
    leser.onload = () => ok(String(leser.result ?? ''))
    leser.onerror = () => feil(leser.error)
    leser.readAsText(fil)
  })

const erSvgfil = (fil: File) => fil.type === 'image/svg+xml' || /\.svg$/i.test(fil.name)

/**
 * Vinduet som setter inn en figur i teksten: en SVG-fil velges med
 * filutforskeren eller dras og slippes i vinduet. Fila renses med en gang
 * (`rensSvg`), og forhåndsvisningen viser figuren slik den blir lagret.
 * Bildeteksten skrives under figuren i teksten, der referansene også kan
 * settes inn.
 */
export function Figurvindu({ navn, bytter = false, bredde: startbredde = null, onVelg, onLukk }: FigurvinduProps) {
  const filvelger = useRef<HTMLInputElement>(null)
  const [valgt, setValgt] = useBevart<Valgt | null>(`figurvalg:${navn}`, null, VALGFORM)
  const [bredde, setBredde] = useBevart<Figurbredde>(`figurbredde:${navn}`, startbredde, BREDDEFORM)
  const [feil, setFeil] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [leser, setLeser] = useState(false)
  // Bare den sist valgte fila teller, også om en tidligere blir ferdig lest etter den.
  const lesing = useRef(0)

  const les = async (fil: File | undefined) => {
    if (!fil) return
    const nr = ++lesing.current
    // En ny fil erstatter den forrige, også når den ikke kan brukes.
    setValgt(null)
    setFeil(null)
    // En fil som er for stor, leses ikke i det hele tatt.
    const avvist = erSvgfil(fil) ? forStorSvgfil(fil.size) : 'Velg en SVG-fil (.svg).'
    if (avvist) {
      setFeil(avvist)
      setLeser(false)
      return
    }
    setLeser(true)
    let utfall: { valgt: Valgt } | { feil: string }
    try {
      const renset = rensSvg(await lesTekst(fil))
      utfall = renset.ok ? { valgt: { navn: fil.name, svg: renset.svg, tittel: renset.tittel } } : { feil: renset.feil }
    } catch {
      utfall = { feil: 'Fila kunne ikke leses.' }
    }
    if (nr !== lesing.current) return
    setLeser(false)
    if ('valgt' in utfall) setValgt(utfall.valgt)
    else setFeil(utfall.feil)
  }

  // Hele vinduet tar imot fila, så en fil som slippes ved siden av feltet,
  // aldri åpnes av nettleseren i stedet for appen.
  const dra = (e: DragEvent, inne: boolean) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setOver(inne)
  }
  const slipp = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void les(e.dataTransfer.files[0])
  }

  const tittel = bytter ? 'Bytt figur' : 'Sett inn figur'
  return (
    <Modallag
      apen
      tittel={tittel}
      ikon="image"
      onLukk={onLukk}
      autofokus=".figurvindu__velg"
      fot={
        <div className="skjema__knapper redigering__knapper">
          <Button variant="subtle" onClick={onLukk}>
            Avbryt
          </Button>
          <Button disabled={!valgt} onClick={() => valgt && setFeil(onVelg(valgt.svg, bredde))}>
            {bytter ? 'Bytt figuren' : 'Sett inn figuren'}
          </Button>
        </div>
      }
    >
      <div className="figurvindu" onDragOver={(e) => dra(e, true)} onDragLeave={(e) => dra(e, false)} onDrop={slipp}>
        <div className="figurvindu__slipp" data-over={over || undefined} data-valgt={valgt ? true : undefined}>
          {valgt ? (
            <>
              <img className="figurvindu__forhand" src={svgAdresse(valgt.svg)} alt={valgt.tittel ?? `Figuren i ${valgt.navn}`} />
              <span className="figurvindu__fil">
                {valgt.navn} · {Math.max(1, Math.round(valgt.svg.length / 1000))} kB
              </span>
            </>
          ) : (
            <>
              <Ikon navn="image" storrelse="seksjon" />
              <span className="figurvindu__ledetekst">Dra og slipp en SVG-fil her</span>
              <span className="figurvindu__eller">eller</span>
            </>
          )}
          <Button variant="kant" className="figurvindu__velg" icon={<Ikon navn="image" />} disabled={leser} onClick={() => filvelger.current?.click()}>
            {valgt ? 'Velg en annen fil' : 'Velg fil'}
          </Button>
        </div>
        <input
          ref={filvelger}
          className="kun-skjermleser"
          type="file"
          accept={SVG_FILTYPER}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const fil = e.target.files?.[0]
            // Feltet nullstilles, så den samme fila kan velges om igjen.
            e.target.value = ''
            void les(fil)
          }}
        />
        <Breddevelger bredde={bredde} onEndre={setBredde} klasse="figurvindu__bredde" />
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
        <p className="felt__hjelp">
          SVG-fil, høyst {SVG_MEST / 1000} kB. «Auto» viser figuren i sin egen størrelse; en prosent er av bredden i kortet. Figuren blir
          aldri bredere enn kortet eller høyere enn skjermen gir plass til. Bildeteksten skriver du under figuren i teksten, og der kan du også sette inn referanser.
        </p>
      </div>
    </Modallag>
  )
}
