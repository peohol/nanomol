import { useRef, useState, type DragEvent } from 'react'
import { SVG_FILTYPER, SVG_MEST, rensSvg, svgAdresse } from '../../faginnhold/svg'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Modallag } from '../Modallag'

/** En fil som er lest og renset, klar til å settes inn. */
interface Valgt {
  navn: string
  svg: string
  tittel: string | null
}

export interface FigurvinduProps {
  /** Figuren som byttes, i stedet for en ny. */
  bytter?: boolean
  onVelg: (svg: string) => void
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
export function Figurvindu({ bytter = false, onVelg, onLukk }: FigurvinduProps) {
  const filvelger = useRef<HTMLInputElement>(null)
  const [valgt, setValgt] = useState<Valgt | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [leser, setLeser] = useState(false)

  const les = async (fil: File | undefined) => {
    if (!fil) return
    if (!erSvgfil(fil)) {
      setFeil('Velg en SVG-fil (.svg).')
      return
    }
    setLeser(true)
    try {
      const renset = rensSvg(await lesTekst(fil))
      if (renset.ok) {
        setValgt({ navn: fil.name, svg: renset.svg, tittel: renset.tittel })
        setFeil(null)
      } else {
        setFeil(renset.feil)
      }
    } catch {
      setFeil('Fila kunne ikke leses.')
    } finally {
      setLeser(false)
    }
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
          <Button disabled={!valgt} onClick={() => valgt && onVelg(valgt.svg)}>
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
        {feil && (
          <p className="skjemafeil" role="alert">
            {feil}
          </p>
        )}
        <p className="felt__hjelp">
          SVG-fil, høyst {SVG_MEST / 1000} kB. Bildeteksten skriver du under figuren i teksten, og der kan du også sette inn referanser.
        </p>
      </div>
    </Modallag>
  )
}
