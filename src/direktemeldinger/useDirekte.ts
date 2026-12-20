/**
 * Direktemeldingene i chatmenyen (docs/direktemeldinger-personvern.md):
 * samtalelista, egne valg, aktivitetsprikken og merkingen av egen aktivitet.
 *
 * - Lista hentes som gruppesamtalene: jevnlig, når fanen blir synlig, når
 *   dørklokken ringer i en av samtalene, og når noe i appen har merket
 *   meldinger lest. Valgene hentes sammen med den første gang, og deretter
 *   bare når de er gamle (`lagOversiktshenting`). Svarer databasen at direktemeldingene ikke er slått
 *   på (eller kontoen mangler aktivt medlemskap), er de borte fra menyen.
 * - Aktivitetsprikken hentes hvert minutt mens menyen vises og det finnes
 *   samtaler. Den sier bare «aktiv nå», aldri et tidspunkt.
 * - Egen aktivitet merkes bare når «Vis når jeg er aktiv» er på, ved faktisk
 *   bruk (tastetrykk, trykk, rulling) i en synlig fane, høyst én gang i
 *   minuttet.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { IngenTilgang } from '../gruppechat/kall'
import { useOppfriskVedRinging } from '../gruppechat/samtaler'
import { SJELDEN_HVER } from '../hooks/useJevnligSjekk'
import { useKontoensSvarMedSjekk } from '../hooks/useKontoensSvar'
import { glemProfilkortene } from '../profilkort/api'
import { abonnerPaDirektesamtale, direkteapi } from './api'
import type { Direkteapi } from './kall'
import { useDirektesamtale } from './useDirektesamtale'
import { AVSLAATTE_CHATVALG, type Chatvalg, type Direktesamtale } from './modell'

/** Det menyen vet om direktemeldingene. */
export interface Direkteoversikt {
  /** Direktemeldingene er slått på i OUSFAR, og kontoen kan bruke dem. */
  pa: boolean
  samtaler: Direktesamtale[]
  valg: Chatvalg
}

export const UTEN_DIREKTE: Direkteoversikt = { pa: false, samtaler: [], valg: AVSLAATTE_CHATVALG }

/** Så ofte aktivitetsprikken hentes, og så sjelden egen aktivitet merkes. */
export const AKTIVITET_HVER_MS = 60_000

type Oversiktsapi = Pick<Direkteapi, 'mineDirektesamtaler' | 'mineChatvalg'>

/**
 * Henter lista og valgene; avslått eller uten tilgang gir {@link UTEN_DIREKTE}.
 * Lista hentes hver gang. Valgene endrer bare den innloggede selv, så de
 * hentes første gang og deretter når de er eldre enn {@link SJELDEN_HVER}
 * (en endring fra en annen enhet kommer med da); imellom gjelder de sist
 * hentede, eller dem `husk` har fått etter en endring her (#1076).
 */
export function lagOversiktshenting(api: Oversiktsapi = direkteapi): { hent: () => Promise<Direkteoversikt>; husk: (valg: Chatvalg) => void } {
  let kjente: { valg: Chatvalg; fra: number } | null = null
  const husk = (valg: Chatvalg) => {
    kjente = { valg, fra: Date.now() }
  }
  return {
    husk,
    async hent() {
      const ved = kjente
      const ferske = ved !== null && Date.now() - ved.fra < SJELDEN_HVER
      try {
        // Etter hverandre, ikke samtidig: da går de over samme tilkobling (`useStatussjekk.ts`).
        const samtaler = await api.mineDirektesamtaler()
        const hentet = ferske ? null : await api.mineChatvalg()
        // En endring som kom mens valgene ble hentet, er nyere enn svaret og blir stående.
        if (hentet && kjente === ved) husk(hentet)
        return { pa: true, samtaler, valg: kjente?.valg ?? hentet ?? AVSLAATTE_CHATVALG }
      } catch (feil) {
        if (!(feil instanceof IngenTilgang)) throw feil
        kjente = null
        return UTEN_DIREKTE
      }
    },
  }
}

/** Lista og valgene, hentet én gang. */
export const hentDirekteoversikt = (api: Oversiktsapi = direkteapi): Promise<Direkteoversikt> => lagOversiktshenting(api).hent()

const UTEN_HENTING: ReturnType<typeof lagOversiktshenting> = { hent: () => Promise.resolve(UTEN_DIREKTE), husk: () => undefined }

export interface Direktemeldinger extends Direkteoversikt {
  kjent: boolean
  /** Samtalepartnerne som er aktive nå. */
  aktive: ReadonlySet<string>
  /** Endrer egne valg; det databasen lagret, står etterpå. Kaster med feilen på norsk. */
  settValg: (valg: Partial<Chatvalg>) => Promise<void>
  oppdater: () => void
}

/**
 * Direktemeldingene til `bruker`, mens chatten står i appen (`aktivert`).
 * `vist`: menyen eller helsiden vises, så aktivitetsprikken trengs.
 */
export function useDirekte(bruker: string, aktivert: boolean, vist: boolean): Direktemeldinger {
  // Valgene som huskes mellom rundene, er kontoens: en annen konto begynner uten.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { hent, husk } = useMemo(() => (aktivert ? lagOversiktshenting() : UTEN_HENTING), [aktivert, bruker])
  const { verdi, kjent, sjekk, sett } = useKontoensSvarMedSjekk(bruker, hent, UTEN_DIREKTE)
  useOppfriskVedRinging(aktivert && verdi.pa, abonnerPaDirektesamtale, sjekk)

  const aktive = useAktiveMotparter(verdi.pa && vist && verdi.samtaler.length > 0)
  useAktivitetsmerking(verdi.pa && verdi.valg.vis_aktiv)

  const settValg = useCallback(
    async (endring: Partial<Chatvalg>) => {
      const valg = await direkteapi.settChatvalg(endring)
      husk(valg)
      sett({ ...verdi, valg })
      // Om det kan skrives i samtalene, følger bryteren: lista og de åpne samtalene med en gang.
      glemProfilkortene()
      sjekk()
      useDirektesamtale.oppfriskAlle()
    },
    [verdi, sett, sjekk, husk],
  )

  /** Noe den innloggede har endret (som en blokkering): lista og de åpne samtalene hentes på nytt. */
  const oppdater = useCallback(() => {
    glemProfilkortene()
    sjekk()
    useDirektesamtale.oppfriskAlle()
  }, [sjekk])

  return useMemo(() => ({ ...verdi, kjent, aktive, settValg, oppdater }), [verdi, kjent, aktive, settValg, oppdater])
}

export { direktemeldingene } from './direktemeldingene'

const INGEN_AKTIVE: ReadonlySet<string> = new Set()

/** Samtalepartnerne som er aktive nå, hentet hvert minutt mens `trengs` og fanen er synlig. */
function useAktiveMotparter(trengs: boolean): ReadonlySet<string> {
  const [aktive, setAktive] = useState(INGEN_AKTIVE)
  useEffect(() => {
    if (!trengs) {
      setAktive(INGEN_AKTIVE)
      return
    }
    let gjeldende = true
    const hent = () => {
      if (document.visibilityState === 'hidden') return
      direkteapi.aktiveMotparter().then(
        (ider) => {
          if (!gjeldende) return
          setAktive((forrige) => (samme(forrige, ider) ? forrige : new Set(ider)))
        },
        () => undefined,
      )
    }
    hent()
    const tidtaker = window.setInterval(hent, AKTIVITET_HVER_MS)
    document.addEventListener('visibilitychange', hent)
    return () => {
      gjeldende = false
      window.clearInterval(tidtaker)
      document.removeEventListener('visibilitychange', hent)
    }
  }, [trengs])
  return aktive
}

const samme = (forrige: ReadonlySet<string>, ider: readonly string[]) => forrige.size === ider.length && ider.every((id) => forrige.has(id))

/** Det som regnes som faktisk bruk. */
const BRUK = ['keydown', 'pointerdown', 'scroll', 'wheel'] as const

/** Merker egen aktivitet ved faktisk bruk i en synlig fane, høyst én gang i minuttet, mens `pa`. */
function useAktivitetsmerking(pa: boolean): void {
  useEffect(() => {
    if (!pa) return
    let sist = 0
    const merk = () => {
      const naa = Date.now()
      if (document.visibilityState === 'hidden' || naa - sist < AKTIVITET_HVER_MS) return
      sist = naa
      void direkteapi.markerChataktivitet().catch(() => undefined)
    }
    merk()
    for (const hendelse of BRUK) window.addEventListener(hendelse, merk, { capture: true, passive: true })
    return () => {
      for (const hendelse of BRUK) window.removeEventListener(hendelse, merk, { capture: true })
    }
  }, [pa])
}
