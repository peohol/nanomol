import { forwardRef, useEffect, useId, type KeyboardEvent } from 'react'
import { useProfil } from '../../auth/okt'
import { vedOktskifte } from '../../auth/oktskifte'
import type { Chatgrenser, Meldingssvar } from '../../gruppechat/modell'
import { useBevart } from '../../oppdatering/Bevaring'
import { Button } from '../Button'
import { Ikon } from '../ikon/Ikon'
import { Svarlinje } from '../meldinger/Meldingshandlinger'
import { erBeroring, kanSendes, tegnteller } from './gruppechatvisning'

/**
 * Utkastene i chattene mens appen står åpen, så det som er skrevet, står der
 * når man kommer tilbake fra en annen fane i gruppen. Bare i minnet: det
 * lagres ingen steder og er borte når fanen lukkes (`useBevart` tar det med
 * over en oppdatering av appen, skilt etter kontoen).
 *
 * Et utkast hører til den innloggede og gruppen. Alle glemmes når kontoen i
 * fanen skifter (utlogging, eller en annen som logger inn), og en gruppes
 * utkast når tilgangen til den er tapt (`glemUtkastene`), så ingen andre
 * får se det.
 */
const utkastene = new Map<string, string>()
/** Meldingen det svares på i hver samtale, etter de samme reglene som utkastene. */
const svarene = new Map<string, Meldingssvar>()
const SKILLE = '\u0000'
const utkastnokkel = (bruker: string, gruppe: string) => `${bruker}${SKILLE}${gruppe}`

vedOktskifte(() => {
  utkastene.clear()
  svarene.clear()
})

/** Glemmer utkastene og svarene i gruppen, for alle kontoer: tilgangen til den er tapt. */
export function glemUtkastene(gruppe: string): void {
  for (const kart of [utkastene, svarene]) for (const nokkel of [...kart.keys()]) if (nokkel.endsWith(`${SKILLE}${gruppe}`)) kart.delete(nokkel)
}

/**
 * Meldingen det svares på i samtalen, mens appen står åpen: den står når man
 * kommer tilbake fra en annen fane og over en oppdatering av appen
 * (`useBevart`, skilt etter kontoen), som utkastet, og lagres ingen steder.
 * Samtalevisningen tegnes på nytt for hver samtale, så navnet og nøkkelen
 * står fast mens kroken lever.
 */
export function useSvar(gruppe: string): [Meldingssvar | null, (svar: Meldingssvar | null) => void] {
  const nokkel = utkastnokkel(useProfil().id, gruppe)
  const [svar, setSvar] = useBevart<Meldingssvar | null>(`chat/svar/${gruppe}`, () => svarene.get(nokkel) ?? null)
  useEffect(() => {
    if (svar) svarene.set(nokkel, svar)
    else svarene.delete(nokkel)
  }, [nokkel, svar])
  return [svar, setSvar]
}

/**
 * Skrivefeltet i chatten. Enter sender og Shift + Enter gir ny linje; på en
 * berøringsskjerm gir Enter ny linje, og Send-knappen sender. Telleren står
 * når grensen nærmer seg. Mens det svares, står det over feltet hva det
 * svares på, med et kryss som avbryter; Escape i feltet avbryter også.
 */
export const Gruppechatskriving = forwardRef<
  HTMLTextAreaElement,
  {
    gruppe: string
    gruppenavn: string
    grenser: Chatgrenser
    /** Meldingen det svares på, og navnet den står med. */
    svar: { til: Meldingssvar; navn: string } | null
    onAvbrytSvar: () => void
    onSend: (tekst: string) => void
  }
>(function Gruppechatskriving({ gruppe, gruppenavn, grenser, svar, onAvbrytSvar, onSend }, felt) {
  const nokkel = utkastnokkel(useProfil().id, gruppe)
  const [tekst, setTekst] = useBevart(`chat/utkast`, () => utkastene.get(nokkel) ?? '')
  const id = useId()
  const teller = tegnteller(tekst, grenser.maks_tegn)
  const klar = kanSendes(tekst, grenser.maks_tegn)

  useEffect(() => {
    if (tekst) utkastene.set(nokkel, tekst)
    else utkastene.delete(nokkel)
  }, [nokkel, tekst])

  const send = () => {
    if (!klar) return
    onSend(tekst.trim())
    setTekst('')
  }

  const paaTast = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && svar) {
      e.preventDefault()
      e.stopPropagation()
      onAvbrytSvar()
      return
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || erBeroring()) return
    e.preventDefault()
    send()
  }

  return (
    <form
      className="chatskriving"
      aria-label={`Skriv i chatten i ${gruppenavn}`}
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      {svar && <Svarlinje navn={svar.navn} sitat={svar.til.tekst} onAvbryt={onAvbrytSvar} />}
      <div className="chatskriving__rad">
        <textarea
          ref={felt}
          className="felt__inndata chatfelt"
          aria-label={svar ? `Svar til ${svar.navn}` : `Melding til ${gruppenavn}`}
          aria-describedby={`${id}-hjelp ${id}-teller`}
          aria-invalid={teller?.over || undefined}
          placeholder="Skriv en melding"
          rows={1}
          value={tekst}
          enterKeyHint="enter"
          onChange={(e) => setTekst(e.target.value)}
          onKeyDown={paaTast}
        />
        <Button type="submit" icon={<Ikon navn="publish" />} disabled={!klar}>
          Send
        </Button>
      </div>
      <p id={`${id}-hjelp`} className="kun-skjermleser">
        {erBeroring() ? 'Send-knappen sender.' : 'Enter sender, Shift + Enter gir ny linje.'}
      </p>
      <p id={`${id}-teller`} className="chatskriving__teller" data-over={teller?.over || undefined} aria-live="polite">
        {teller?.tekst}
      </p>
    </form>
  )
})
