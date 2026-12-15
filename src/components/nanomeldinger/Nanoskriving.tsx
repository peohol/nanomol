import { forwardRef, Suspense, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { Nanoutkast } from '../../nanomeldinger/kontroller'
import type { Skriveutkast } from '../../nanomeldinger/minne'
import type { Formatspenn, Nanogrenser, Nanomelding } from '../../nanomeldinger/modell'
import { fraDokument, lengde, tilDokument, TOMT_DOKUMENT, type Tekstnode } from '../../nanomeldinger/tekst'
import { useNaarLedig } from '../../hooks/useNaarLedig'
import { senere } from '../../oppdatering/senere'
import { Button } from '../Button'
import { tellertekst } from '../grupper/gruppechatvisning'
import { Ikon } from '../ikon/Ikon'
import type { Ikonnavn } from '../ikon/register'
import { Ikonknapp } from '../Ikonknapp'
import type { Nanofelthandtak } from './Nanofelt'
import { plassholder, synlighet, type Nanofane } from './nanovisning'

/** Feltet med TipTap hentes for seg, når nettleseren har tid, eller når brukeren vil skrive. */
const Nanofelt = senere(() => import('./Nanofelt'), 'Nanofelt')

const UVENTET = 'Noe gikk galt. Prøv igjen.'

export interface Nanoskrivinghandtak {
  fokus: () => void
  /** Setter teksten i feltet, som når en melding som ikke ble sendt, hentes tilbake. */
  sett: (dokument: Tekstnode) => void
}

export interface NanoskrivingProps {
  fane: Nanofane
  /** Navnet på fagmiljøet den lokale samtalen hører til. */
  fagmiljo: string | null
  /** Ikonet samtalen står med i fanen. */
  ikon: Ikonnavn
  grenser: Nanogrenser
  utkast: Skriveutkast | null
  onUtkast: (utkast: Skriveutkast | null) => void
  /** Navnet meldingen det svares på, står med. */
  svarnavn: string | null
  /** Meldingen som endres, i stedet for at en ny skrives. */
  endrer: Nanomelding | null
  onSend: (utkast: Nanoutkast) => void
  onEndre: (melding: string, tekst: string, format: Formatspenn[]) => Promise<void>
  onEndreFerdig: () => void
}

/**
 * Skrivefeltet nederst i en samtale (docs/nanomeldinger.md, «Skrivingen»).
 * Hvem meldingen går til, står hele tiden: samtalens ikon foran teksten,
 * fargen på rammen og sendeknappen, teksten i det tomme feltet og linjen
 * under. Telleren kommer når grensen nærmer seg. Et svar og en endring står
 * over feltet med et kryss som avbryter.
 */
export const Nanoskriving = forwardRef<Nanoskrivinghandtak, NanoskrivingProps>(function Nanoskriving(
  { fane, fagmiljo, ikon, grenser, utkast, onUtkast, svarnavn, endrer, onSend, onEndre, onEndreFerdig },
  ref,
) {
  const id = useId()
  const felt = useRef<Nanofelthandtak>(null)
  /** Det som står i feltet mens en melding endres; utkastet står urørt ved siden av. */
  const [endring, setEndring] = useState<Tekstnode | null>(null)
  const [opptatt, setOpptatt] = useState(false)
  const [feil, setFeil] = useState<string | null>(null)
  /** Brukeren har trykket i feltet før koden er hentet: det får fokus når den er der. */
  const [vilSkrive, setVilSkrive] = useState(false)
  /** Raden over feltet der formateringsvalgene står på smal skjerm og berøring. */
  const [formatplass, setFormatplass] = useState<HTMLElement | null>(null)

  useNaarLedig(Nanofelt.forhandslast)

  const dokument = endrer ? (endring ?? tilDokument(endrer)) : (utkast?.dokument ?? TOMT_DOKUMENT)
  const innhold = useMemo(() => fraDokument(dokument), [dokument])
  const antall = lengde(innhold.tekst)
  const teller = tellertekst(antall, grenser.maks_tegn)
  const klar = antall > 0 && antall <= grenser.maks_tegn && !opptatt
  const svarTil = endrer ? null : (utkast?.svarTil ?? null)

  // En endring begynner eller slutter: feltet får meldingens tekst, eller utkastet tilbake.
  const endrerId = endrer?.id ?? null
  const forrigeEndrer = useRef(endrerId)
  useEffect(() => {
    if (forrigeEndrer.current === endrerId) return
    forrigeEndrer.current = endrerId
    setEndring(null)
    setFeil(null)
    felt.current?.sett(endrer ? tilDokument(endrer) : (utkast?.dokument ?? TOMT_DOKUMENT))
    felt.current?.fokus()
    // Bare når endringen begynner eller slutter; utkastet leses som det er da.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endrerId])

  useImperativeHandle(
    ref,
    () => ({
      fokus: () => (felt.current ? felt.current.fokus() : setVilSkrive(true)),
      sett: (nytt) => felt.current?.sett(nytt),
    }),
    [],
  )

  const paaEndret = useCallback(
    (nytt: Tekstnode) => {
      setFeil(null)
      if (endrer) return setEndring(nytt)
      const tomt = fraDokument(nytt).tekst === ''
      onUtkast(tomt && !utkast?.svarTil ? null : { dokument: nytt, svarTil: utkast?.svarTil ?? null })
    },
    [endrer, utkast?.svarTil, onUtkast],
  )

  const send = async () => {
    if (!klar) return
    if (!endrer) {
      onSend({ tekst: innhold.tekst, format: innhold.format, svarTil })
      onUtkast(null)
      felt.current?.sett(TOMT_DOKUMENT)
      felt.current?.fokus()
      return
    }
    setOpptatt(true)
    try {
      await onEndre(endrer.id, innhold.tekst, innhold.format)
      onEndreFerdig()
    } catch (aarsak) {
      // Teksten står, så den kan rettes eller sendes på nytt.
      setFeil(aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)
    } finally {
      setOpptatt(false)
    }
  }

  /** Avbryter endringen eller svaret. Gir `false` når det ikke var noe å avbryte. */
  const avbryt = (): boolean => {
    if (endrer) {
      onEndreFerdig()
      return true
    }
    if (!svarTil) return false
    onUtkast(antall === 0 ? null : { dokument, svarTil: null })
    return true
  }

  const hvem = fane === 'lokal' ? (fagmiljo ?? 'fagmiljøet') : 'hele Nanomol'
  const tom = antall === 0

  return (
    <form
      className="nanoskriving"
      aria-label={`Skriv til ${hvem}`}
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      {(endrer || svarTil) && (
        <div className="nanoskriving__over">
          <span className="nanoskriving__hva">
            {endrer ? (
              'Redigerer meldingen'
            ) : (
              <>
                <span aria-hidden="true">↪ </span>
                Svarer <strong>{svarnavn}</strong>
              </>
            )}
          </span>
          {svarTil && <span className="nanoskriving__sitat">{svarTil.tekst}</span>}
          <Ikonknapp ikon="close" etikett={endrer ? 'Avbryt endringen' : 'Avbryt svaret'} variant="stille" storrelse="liten" onClick={avbryt} />
        </div>
      )}
      <div ref={setFormatplass} className="nanoskriving__format" />
      <div className="nanoskriving__rad">
        <div className="nanofelt" data-tom={tom || undefined} onPointerDown={() => setVilSkrive(true)}>
          <span className="nanofelt__til" title={`Til ${hvem}`}>
            <Ikon navn={ikon} storrelse="ui" />
          </span>
          <div className="nanofelt__skriv">
            {tom && (
              <span className="nanofelt__plassholder" aria-hidden="true">
                {endrer ? 'Skriv meldingen på nytt …' : plassholder(fane, fagmiljo)}
              </span>
            )}
            <Suspense fallback={<div className="nanofelt__tekst" data-venter="" />}>
              <Nanofelt
                handtak={felt}
                dokument={dokument}
                etikett={endrer ? 'Meldingen som endres' : `Melding til ${hvem}`}
                beskrevetAv={`${id}-synlig ${id}-teller`}
                ugyldig={teller?.over}
                autofokus={vilSkrive}
                formatplass={formatplass}
                onEndret={paaEndret}
                onSend={() => void send()}
                onAvbryt={avbryt}
              />
            </Suspense>
          </div>
        </div>
        <Button
          type="submit"
          className="nanosend"
          icon={<Ikon navn={endrer ? 'done' : fane === 'nasjonal' ? 'klode' : 'publish'} />}
          disabled={!klar}
          aria-label={endrer ? 'Lagre endringen' : `Send til ${hvem}`}
        >
          {endrer ? 'Lagre' : 'Send'}
        </Button>
      </div>
      <p className="nanoskriving__under">
        <span id={`${id}-synlig`} className="nanoskriving__synlig">
          {synlighet(fane, fagmiljo)}
        </span>
        <span id={`${id}-teller`} className="nanoskriving__teller" data-over={teller?.over || undefined} aria-live="polite">
          {teller?.tekst}
        </span>
      </p>
      {feil && (
        <p className="nanoskriving__feil" role="alert">
          {feil}
        </p>
      )}
    </form>
  )
})
