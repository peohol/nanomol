/**
 * Ventelaget: når brukeren faktisk må vente på en operasjon, og resten av
 * appen ikke skal brukes imens (`docs/venteindikator.md`).
 *
 * Sperringen virker med det samme: laget (`Ventelag.tsx`) åpnes som et
 * modalt `<dialog>` i det øyeblikket operasjonen begynner, så nettleseren
 * gjør alt annet utilgjengelig for mus, berøring, tastatur og skjermlesere.
 * Nedtoningen og indikatoren kommer først etter en stund. Laget lukkes når
 * den siste operasjonen er over, uansett om den lyktes, feilet eller ble
 * avbrutt, og fokuset går tilbake dit det var.
 *
 * Flere operasjoner kan vente samtidig; laget står til alle er ferdige, og
 * viser forklaringen til den nyeste som har en.
 */

export interface Venting {
  id: number
  /** Kort og konkret, som «Publiserer vaktplan …». */
  tekst?: string
}

let ventinger: readonly Venting[] = []
let neste = 0
const lyttere = new Set<() => void>()
let lag: HTMLDialogElement | null = null

function sett(nye: readonly Venting[]): void {
  ventinger = nye
  oppdaterLaget()
  for (const lytter of lyttere) lytter()
}

/** Åpner eller lukker laget i takt med ventingene, uten å vente på React. */
function oppdaterLaget(): void {
  if (!lag) return
  if (ventinger.length > 0 && !lag.open) lag.showModal()
  else if (ventinger.length === 0 && lag.open) lag.close()
}

/** Laget som sperrer appen. Settes av `Ventelag`, som står én gang ytterst i appen. */
export function festLaget(element: HTMLDialogElement | null): void {
  lag = element
  oppdaterLaget()
}

/** Ventingene som pågår, eldst først. */
export function aktiveVentinger(): readonly Venting[] {
  return ventinger
}

/** Om noe sperrer appen nå. */
export function appenVenter(): boolean {
  return ventinger.length > 0
}

/** Sier fra når ventingene endrer seg. Gir tilbake en funksjon som slutter å si fra. */
export function abonnerPaVentinger(lytter: () => void): () => void {
  lyttere.add(lytter)
  return () => {
    lyttere.delete(lytter)
  }
}

export interface Sperring {
  /** Opphever sperringen. Flere kall gjør ingenting. */
  slipp: () => void
  /** Bytter forklaringen mens sperringen står. */
  endreTekst: (tekst?: string) => void
}

/**
 * Sperrer appen til `slipp` kalles. Bruk heller {@link venterPa} eller
 * `useVentelag`, som alltid slipper.
 */
export function sperrAppen(tekst?: string): Sperring {
  const id = ++neste
  sett([...ventinger, { id, tekst }])
  let sluppet = false
  return {
    slipp: () => {
      if (sluppet) return
      sluppet = true
      sett(ventinger.filter((v) => v.id !== id))
    },
    endreTekst: (nyTekst) => {
      if (!sluppet) sett(ventinger.map((v) => (v.id === id ? { id, tekst: nyTekst } : v)))
    },
  }
}

/** Forklaringen laget viser: den nyeste som har en. */
export function gjeldendeTekst(liste: readonly Venting[]): string | undefined {
  return [...liste].reverse().find((v) => v.tekst)?.tekst
}

/**
 * Gjør `arbeid` mens appen venter, og gir tilbake svaret. Sperringen
 * oppheves når arbeidet er over, også når det feiler eller avbrytes; feilen
 * går videre til den som kalte.
 */
export async function venterPa<T>(tekst: string | undefined, arbeid: Promise<T> | (() => Promise<T>)): Promise<T> {
  const { slipp } = sperrAppen(tekst)
  try {
    return await (typeof arbeid === 'function' ? arbeid() : arbeid)
  } finally {
    slipp()
  }
}
