import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { encode } from 'uqr'
import { FORESPORSEL_SEKUNDER, SPORREINTERVALL_MS, mobillenke, visMobilkode } from '@delt/mobilinnlogging'
import { NOKKELDOMENE } from '@delt/tilgangsnokkel'
import { MOBILMELDING, sporMobilinnlogging, startMobilinnlogging, type Pcforesporsel } from '../../auth/mobilinnlogging'
import { Button } from '../Button'

/**
 * Koden slik PC-en og mobilen viser den, stor og delt i to, så den er lett å
 * sammenligne mellom de to skjermene.
 */
export function Mobilkode({ kode, children }: { kode: string; children?: ReactNode }) {
  return (
    <p className="mobilkode">
      <span className="mobilkode__tegn" aria-label={[...kode].join(' ')}>
        {visMobilkode(kode)}
      </span>
      {children}
    </p>
  )
}

/** QR-koden for en lenke, som SVG: mørke ruter på hvitt, også i mørkt tema, så kameraet leser den. */
export function Qrkode({ tekst, etikett }: { tekst: string; etikett: string }) {
  const { storrelse, sti } = useMemo(() => {
    const { size, data } = encode(tekst, { ecc: 'M', border: 0 })
    let d = ''
    data.forEach((rad, y) => rad.forEach((mork, x) => mork && (d += `M${x} ${y}h1v1h-1z`)))
    return { storrelse: size, sti: d }
  }, [tekst])
  // Fire ruter hvit kant rundt, som QR-standarden krever.
  const kant = 4
  return (
    <svg
      className="qrkode"
      viewBox={`${-kant} ${-kant} ${storrelse + 2 * kant} ${storrelse + 2 * kant}`}
      role="img"
      aria-label={etikett}
      shapeRendering="crispEdges"
    >
      <rect x={-kant} y={-kant} width={storrelse + 2 * kant} height={storrelse + 2 * kant} fill="#fff" />
      <path d={sti} fill="#000" />
    </svg>
  )
}

/** Sekundene igjen til `utloper` (millisekunder), talt ned hvert sekund. */
function useSekunderIgjen(utloper: number | null): number {
  const igjen = () => (utloper === null ? 0 : Math.max(0, Math.ceil((utloper - Date.now()) / 1000)))
  const [sekunder, setSekunder] = useState(igjen)
  useEffect(() => {
    setSekunder(igjen())
    if (utloper === null) return
    const tikk = window.setInterval(() => setSekunder(igjen()), 1000)
    return () => window.clearInterval(tikk)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `igjen` leser bare `utloper`.
  }, [utloper])
  return sekunder
}

function tid(sekunder: number): string {
  const min = Math.floor(sekunder / 60)
  const s = sekunder % 60
  return min > 0 ? `${min} min ${String(s).padStart(2, '0')} s` : `${s} s`
}

/**
 * «Logg inn med mobilen» på PC-en (#757, docs/mobilinnlogging.md): en
 * QR-kode og en kort kode i to minutter. Mobilen godkjenner med
 * tilgangsnøkkelen sin, og PC-en logger inn i en egen økt med «Hold meg
 * innlogget» slik valget står når godkjenningen kommer.
 *
 * Forespørselen holdes bare i minnet: hemmeligheten og den private nøkkelen
 * skal ikke overleve siden, og koden er uansett gått ut etter en oppdatering.
 */
export function Mobilinnlogging({ husk, huskMeg, onAvbryt }: { husk: boolean; huskMeg: ReactNode; onAvbryt: () => void }) {
  const [foresporsel, setForesporsel] = useState<Pcforesporsel | null>(null)
  const [feil, setFeil] = useState<string | null>(null)
  const [arbeider, setArbeider] = useState(true)
  // Innloggingen med svaret fra mobilen er i gang: da tilbys ingenting annet.
  const [innloser, setInnloser] = useState(false)
  const huskNa = useRef(husk)
  huskNa.current = husk
  const sekunder = useSekunderIgjen(foresporsel?.utloper ?? null)

  const ny = async () => {
    setArbeider(true)
    setFeil(null)
    setForesporsel(null)
    try {
      const svar = await startMobilinnlogging()
      if ('feil' in svar) setFeil(svar.feil)
      else setForesporsel(svar)
    } catch {
      setFeil(MOBILMELDING.virketIkke)
    } finally {
      setArbeider(false)
    }
  }

  useEffect(() => {
    void ny()
  }, [])

  // Spør om mobilen har godkjent, til den har det, koden går ut, eller siden forsvinner.
  useEffect(() => {
    if (!foresporsel) return
    const avbrudd = new AbortController()
    let tidtaker = 0
    const spor = async () => {
      const svar = await sporMobilinnlogging(foresporsel, huskNa.current, { signal: avbrudd.signal, vedInnlosning: () => setInnloser(true) })
      if (avbrudd.signal.aborted) return
      setInnloser(false)
      if (svar === 'venter') {
        tidtaker = window.setTimeout(() => void spor(), SPORREINTERVALL_MS)
        return
      }
      setForesporsel(null)
      if (svar !== null) setFeil(svar)
    }
    tidtaker = window.setTimeout(() => void spor(), SPORREINTERVALL_MS)
    return () => {
      avbrudd.abort()
      window.clearTimeout(tidtaker)
    }
  }, [foresporsel])

  const andel = foresporsel ? sekunder / FORESPORSEL_SEKUNDER : 0

  return (
    <div className="skjema mobilinnlogging">
      {foresporsel && !innloser ? (
        <>
          <p className="skjema__ingress">
            Skann QR-koden med kameraet på mobilen, og bekreft med fingeren eller ansiktet. Eller åpne {NOKKELDOMENE} på mobilen og
            skriv inn koden under Kontoen din.
          </p>
          <figure className="mobilinnlogging__kort">
            <Qrkode tekst={mobillenke(foresporsel.kode)} etikett={`QR-kode for innlogging med mobilen. Koden er ${visMobilkode(foresporsel.kode)}.`} />
            <figcaption>
              <Mobilkode kode={foresporsel.kode} />
              <span className="mobilinnlogging__tid" aria-hidden="true">
                <span className="mobilinnlogging__tidslinje" style={{ transform: `scaleX(${Math.min(1, andel)})` }} />
              </span>
              <span className="mobilinnlogging__igjen">{sekunder > 0 ? `Gjelder i ${tid(sekunder)}` : 'Venter på det siste svaret …'}</span>
            </figcaption>
          </figure>
          {huskMeg}
          <p className="skjemakvittering" role="status">
            Venter på mobilen.
          </p>
        </>
      ) : (
        <>
          {feil ? (
            <p className="skjemafeil" role="alert">
              {feil}
            </p>
          ) : (
            <p className="skjema__ingress" role="status">
              {arbeider ? 'Lager en kode …' : 'Logger inn …'}
            </p>
          )}
          {feil && (
            <Button disabled={arbeider} onClick={() => void ny()}>
              Lag en ny kode
            </Button>
          )}
        </>
      )}
      <Button variant="subtle" disabled={innloser} onClick={onAvbryt}>
        Logg inn på en annen måte
      </Button>
    </div>
  )
}
