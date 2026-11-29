/**
 * Tilstand som deles av alle stedene i appen som viser de samme valgene, for
 * én innlogget bruker og én sammenheng (som fagmiljøet). Brukes med
 * `useDeltlager`, som `useSyncExternalStore`.
 *
 * - Et lager hentes første gang noen viser det, og deles så av alle som viser
 *   det samtidig.
 * - Et lager lever så lenge økten varer, også når ingen viser det: det
 *   brukeren har valgt, lagres ferdig når hen går fra siden. Når noen viser
 *   det igjen, hentes det som kan ha endret seg imens (`igjen`).
 * - Ved selve øktskiftet (utlogging, eller en annen som logger inn,
 *   `vedOktskifte`) lukkes alle lagrene med en gang: det som ikke er sendt,
 *   sendes ikke, og svar som kommer etterpå, forkastes. En annen bruker som
 *   tar et lager i bruk, lukker også de andres.
 */
import { useMemo, useSyncExternalStore } from 'react'
import { vedOktskifte } from '../auth/oktskifte'

export abstract class Deltlager<T> {
  private readonly lyttere = new Set<() => void>()
  private startet = false
  private lukket = false
  private onLukket: () => void = () => undefined

  protected constructor(protected tilstand: T) {}

  /** Henter det lageret viser, første gang noen viser det. */
  protected abstract start(): void

  /** Når noen viser lageret igjen etter at ingen har vist det: hent det som kan ha endret seg imens. */
  protected igjen(): void {}

  /** Om lageret fortsatt gjelder: et svar som kommer etter at det er lukket, forkastes. */
  protected get apent(): boolean {
    return !this.lukket
  }

  /** Om noen viser lageret nå (og ser en feil når den kommer). */
  protected get vises(): boolean {
    return this.lyttere.size > 0
  }

  les = (): T => this.tilstand

  lytt = (lytter: () => void): (() => void) => {
    const forste = this.lyttere.size === 0
    this.lyttere.add(lytter)
    if (forste && !this.lukket) {
      if (this.startet) this.igjen()
      else {
        this.startet = true
        this.start()
      }
    }
    return () => {
      this.lyttere.delete(lytter)
    }
  }

  protected sett(tilstand: T): void {
    if (this.lukket) return
    this.tilstand = tilstand
    for (const l of this.lyttere) l()
  }

  /** Lukker lageret med en gang: ingenting mer sendes eller vises fra det. */
  lukk(): void {
    if (this.lukket) return
    this.lukket = true
    this.onLukket()
  }

  /** Bare for registeret. */
  vedLukking(f: () => void): void {
    this.onLukket = f
  }
}

/** Alle lagrene som er åpne, av alle slag: de lukkes ved øktskiftet. */
const apne = new Set<Deltlager<unknown>>()
vedOktskifte(() => {
  for (const l of [...apne]) l.lukk()
})

/**
 * Lagrene av ett slag, ett per eier (tjenesten, som byttes ut i testene),
 * bruker og sammenheng.
 */
export function lagerregister<E extends object, L extends Deltlager<unknown>>(lag: (eier: E, sammenheng: string, bruker: string) => L) {
  const etterEier = new WeakMap<E, Map<string, { bruker: string; lager: L }>>()
  return (eier: E, bruker: string, sammenheng: string): L => {
    let lagre = etterEier.get(eier)
    if (!lagre) etterEier.set(eier, (lagre = new Map()))
    // En annen bruker: alt den forrige satte i gang, stoppes.
    for (const l of [...lagre.values()]) if (l.bruker !== bruker) l.lager.lukk()
    const nokkel = `${bruker}|${sammenheng}`
    const funnet = lagre.get(nokkel)
    if (funnet) return funnet.lager
    const lager = lag(eier, sammenheng, bruker)
    const map = lagre
    lager.vedLukking(() => {
      apne.delete(lager)
      if (map.get(nokkel)?.lager === lager) map.delete(nokkel)
    })
    map.set(nokkel, { bruker, lager })
    apne.add(lager)
    return lager
  }
}

/** Tilstanden i lageret, eller `tom` uten lager. */
export function useDeltlager<T>(lager: Deltlager<T> | null, tom: T): T {
  const [lytt, les] = useMemo(
    () => (lager ? [lager.lytt, lager.les] : [() => () => undefined, () => tom]),
    // `tom` er en konstant hos den som kaller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lager],
  )
  return useSyncExternalStore(lytt, les)
}
