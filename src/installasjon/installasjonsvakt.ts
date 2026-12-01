/**
 * Midlertidig installasjonsprøve for Android (Issue #673, docs/installasjon.md).
 *
 * Lytter fra oppstarten, før innloggingen, etter Chromes `beforeinstallprompt`
 * og `appinstalled`, og tar vare på hendelsen så en systemarkitekt kan åpne
 * Chromes egen installasjonsdialog med den senere. Har ikke Chrome sendt
 * hendelsen, kan ingenting installeres herfra: det finnes ingen annen vei.
 *
 * Hendelsen stoppes ikke (`preventDefault`): det Chrome ellers gjør, gjør den
 * fortsatt, for alle. Modulen står utenfor innloggingsveggen og bærer ikke
 * noe faglig innhold.
 */

/** Chromes hendelse; den står ikke i TypeScripts DOM-typer. */
export interface Installasjonshendelse extends Event {
  readonly platforms?: readonly string[]
  prompt: () => Promise<unknown>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

/** Visningsmodusene i manifestets rekkefølge, den mest app-lignende først. */
export const VISNINGSMODUSER = ['fullscreen', 'standalone', 'minimal-ui', 'browser'] as const
export type Visningsmodus = (typeof VISNINGSMODUSER)[number] | 'ukjent'

export interface Logglinje {
  tid: string
  tekst: string
}

export interface Installasjonsstatus {
  /** Når Chrome sendte `beforeinstallprompt` sist, eller `null`. */
  hendelseMottatt: string | null
  /** Plattformene Chrome oppga i hendelsen. */
  plattformer: readonly string[]
  /** Om den mottatte hendelsen ennå ikke er brukt: den kan bare brukes én gang. */
  kanInstallere: boolean
  /** Når Chrome sendte `appinstalled`, eller `null`. */
  installert: string | null
  /**
   * Manifestlenken da vakten startet, rett etter at siden var lest inn og før
   * appen ble tegnet: adressen, `null` når siden ikke hadde noen, eller
   * `undefined` uten dokument.
   */
  manifestVedOppstart?: string | null
  /** Det som har skjedd, eldst først. */
  logg: readonly Logglinje[]
}

export interface Installasjonsvakt {
  les: () => Installasjonsstatus
  /** Melder hver endring. Gir tilbake funksjonen som slutter å melde. */
  lytt: (lytter: () => void) => () => void
  /**
   * Åpner Chromes installasjonsdialog med den mottatte hendelsen. Uten en
   * ubrukt hendelse skjer ingenting, og svaret er `false`.
   */
  installer: () => Promise<boolean>
}

const TOM: Installasjonsstatus = { hendelseMottatt: null, plattformer: [], kanInstallere: false, installert: null, logg: [] }

/** Visningsmodusen siden vises i nå, slik nettleseren selv oppgir den. */
export function visningsmodus(vindu: Pick<Window, 'matchMedia'>): Visningsmodus {
  try {
    return VISNINGSMODUSER.find((m) => vindu.matchMedia(`(display-mode: ${m})`).matches) ?? 'ukjent'
  } catch {
    return 'ukjent'
  }
}

/** Adressen siden oppgir for manifestet, slik nettleseren har tolket den, eller `null`. */
export function manifestadresse(dokument: Pick<Document, 'querySelector'>): string | null {
  return dokument.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href || null
}

/** Elementene i sidens hode, i rekkefølge, med `rel` for lenkene. */
export function hodet(dokument: Pick<Document, 'head'>): string {
  return [...(dokument.head?.children ?? [])]
    .map((e) => (e.tagName === 'LINK' ? `link(${e.getAttribute('rel') ?? ''})` : e.tagName.toLowerCase()))
    .join(', ')
}

const erManifestlenke = (n: Node) => n.nodeName === 'LINK' && (n as Element).getAttribute('rel') === 'manifest'

/** Det vakten trenger av vinduet; uten `document` følges ikke manifestlenken. */
export type Vaktvindu = Pick<Window, 'addEventListener'> & { document?: Document; MutationObserver?: typeof MutationObserver }

/** Lager vakten og begynner å lytte på `vindu`. */
export function lagInstallasjonsvakt(vindu: Vaktvindu, na: () => Date = () => new Date()): Installasjonsvakt {
  let status: Installasjonsstatus = vindu.document ? { ...TOM, manifestVedOppstart: manifestadresse(vindu.document) } : TOM
  let hendelse: Installasjonshendelse | null = null
  const lyttere = new Set<() => void>()

  const oppdater = (endring: Partial<Installasjonsstatus>, tekst?: string) => {
    const tid = na().toISOString()
    status = { ...status, ...endring, logg: tekst ? [...status.logg, { tid, tekst }] : status.logg }
    for (const lytter of [...lyttere]) lytter()
  }

  // Forsvinner eller kommer manifestlenken mens appen kjører, føres det.
  if (vindu.document?.head && vindu.MutationObserver) {
    new vindu.MutationObserver((endringer) => {
      for (const e of endringer) {
        if ([...e.removedNodes].some(erManifestlenke)) oppdater({}, 'Manifestlenken ble fjernet fra siden.')
        if ([...e.addedNodes].some(erManifestlenke)) oppdater({}, 'En manifestlenke ble lagt til i siden.')
      }
    }).observe(vindu.document.head, { childList: true })
  }

  vindu.addEventListener('beforeinstallprompt', (e) => {
    hendelse = e as Installasjonshendelse
    const plattformer = hendelse.platforms ?? []
    oppdater(
      { hendelseMottatt: na().toISOString(), plattformer, kanInstallere: true },
      `Chrome sendte beforeinstallprompt${plattformer.length ? ` (${plattformer.join(', ')})` : ''}.`,
    )
  })
  vindu.addEventListener('appinstalled', () => {
    hendelse = null
    oppdater({ installert: na().toISOString(), kanInstallere: false }, 'Chrome sendte appinstalled: appen er installert.')
  })

  return {
    les: () => status,
    lytt: (lytter) => {
      lyttere.add(lytter)
      return () => {
        lyttere.delete(lytter)
      }
    },
    installer: async () => {
      const brukt = hendelse
      if (!brukt) return false
      // Hendelsen kan bare åpne dialogen én gang.
      hendelse = null
      oppdater({ kanInstallere: false }, 'Åpnet Chromes installasjonsdialog.')
      try {
        await brukt.prompt()
        const valg = await brukt.userChoice
        oppdater(
          {},
          valg.outcome === 'accepted'
            ? `Valgt: installer${valg.platform ? ` (${valg.platform})` : ''}.`
            : 'Valgt: avbryt. Last siden på nytt for å prøve igjen.',
        )
      } catch (feil) {
        oppdater({}, `Dialogen kunne ikke åpnes: ${feil instanceof Error ? feil.message : String(feil)}`)
      }
      return true
    },
  }
}

/**
 * Vakten for appen, startet i `main.tsx` før noe annet tegnes. Uten et vindu
 * (i tester og på serveren) lytter den ikke på noe.
 */
export const installasjonsvakt: Installasjonsvakt = lagInstallasjonsvakt(
  typeof window === 'undefined' ? { addEventListener: () => undefined } : window,
)
