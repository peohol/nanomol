/**
 * Påminnelsene den innloggede har valgt i ett fagmiljø, delt av alle stedene
 * de vises i appen (varselinnstillingene og «Mine vakter», P6). Ett lager per
 * innlogget bruker og fagmiljø:
 *
 * - **Bundet til sammenhengen.** Et nytt fagmiljø eller en ny bruker får et
 *   nytt, tomt lager, så det forrige aldri vises eller lagres der. Et lager
 *   ingen lenger viser, lukkes: lagringer som ikke er sendt, sendes ikke, og
 *   svar som kommer etterpå, forkastes.
 * - **Én lagring om gangen, i rekkefølge.** Et valg som er gått forbi av et
 *   nyere før det er sendt, sendes ikke. Hver lagring oppgir versjonen den
 *   bygger på (`forventet_versjon`); har valgene endret seg et annet sted
 *   (en annen fane eller enhet), avviser databasen den (`PT409`).
 * - **En feil henter på nytt.** Det som venter, forkastes, og valgene slik de
 *   er lagret vises med feilen, så ingenting bygger videre på en liste som
 *   ikke gjelder.
 */
import { reminderErrors, type Reminder } from '@delt/personal/reminders'
import type { Paaminnelsestjeneste, Paaminnelsesvalg } from './api'

export interface Paaminnelsestilstand {
  /** Valgene slik de vises: det som er lagret, med endringene som venter. `null` til de er hentet. */
  valg: Paaminnelsesvalg | null
  feil: string | null
}

const UVENTET = 'Kunne ikke lagre påminnelsene. Prøv igjen.'
const IKKE_HENTET = 'Fikk ikke hentet påminnelsene.'
/** Hvor lenge et lager ingen viser, står før det lukkes (lar React montere på nytt uten å miste det). */
const LUKKES_ETTER_MS = 0

export class Paaminnelseslager {
  private tilstand: Paaminnelsestilstand = { valg: null, feil: null }
  private readonly lyttere = new Set<() => void>()
  /** Den siste endringen; en eldre som ikke er sendt, sendes ikke. */
  private sist = 0
  private henting = 0
  /** Versjonen av valgene slik de sist ble lest eller lagret. */
  private versjon: string | null = null
  private ko: Promise<void> = Promise.resolve()
  private apent = true
  private lukking: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly tjeneste: Paaminnelsestjeneste,
    private readonly fagmiljo: string,
    private readonly onLukket: () => void,
  ) {}

  les = (): Paaminnelsestilstand => this.tilstand

  lytt = (lytter: () => void): (() => void) => {
    if (this.lukking) clearTimeout(this.lukking)
    this.lukking = null
    this.lyttere.add(lytter)
    if (this.lyttere.size === 1 && !this.tilstand.valg) void this.hent()
    return () => {
      this.lyttere.delete(lytter)
      if (this.lyttere.size === 0) this.lukking = setTimeout(() => this.lukk(), LUKKES_ETTER_MS)
    }
  }

  /** Viser `neste` med en gang og lagrer den når lagringene foran er ferdige. Gir et løfte som holder til den er lagret eller forkastet. */
  endre(neste: Reminder[]): Promise<void> {
    const valg = this.tilstand.valg
    if (!this.apent || !valg) return Promise.resolve()
    const nr = ++this.sist
    const feilene = reminderErrors(neste, valg.oppgaver.map((o) => o.status))
    this.sett({ valg: { ...valg, paaminnelser: neste }, feil: feilene.length ? feilene.join(' ') : null })
    if (feilene.length) return Promise.resolve()
    this.ko = this.ko.then(() => this.send(nr, neste))
    return this.ko
  }

  private async send(nr: number, liste: Reminder[]): Promise<void> {
    if (!this.apent || nr !== this.sist) return
    try {
      const svar = await this.tjeneste.lagre(this.fagmiljo, liste, this.versjon)
      if (!this.apent) return
      this.versjon = svar.versjon
      if (nr === this.sist) this.sett({ valg: svar, feil: null })
    } catch (aarsak) {
      if (!this.apent) return
      // Det som venter, bygger på en liste som ikke er lagret: forkast det og vis det som er lagret.
      this.sist++
      await this.hent(aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)
    }
  }

  /** Henter valgene. Med `feil` står den over valgene som kommer. */
  private async hent(feil: string | null = null): Promise<void> {
    const nr = ++this.henting
    const endring = this.sist
    try {
      const valg = await this.tjeneste.hent(this.fagmiljo)
      if (!this.apent || nr !== this.henting) return
      this.versjon = valg.versjon
      // En endring gjort mens hentingen pågikk, står (den sendes med versjonen som nå er lest).
      if (endring === this.sist) this.sett({ valg, feil })
      else if (feil) this.sett({ ...this.tilstand, feil })
    } catch {
      if (this.apent && nr === this.henting) this.sett({ valg: this.tilstand.valg, feil: feil ?? IKKE_HENTET })
    }
  }

  private sett(tilstand: Paaminnelsestilstand): void {
    this.tilstand = tilstand
    for (const l of this.lyttere) l()
  }

  private lukk(): void {
    this.lukking = null
    if (this.lyttere.size > 0) return
    this.apent = false
    this.onLukket()
  }
}

const lagrene = new WeakMap<Paaminnelsestjeneste, Map<string, Paaminnelseslager>>()

/** Lageret for den innloggede `bruker` i `fagmiljo`: det samme for alle som viser dem samtidig. */
export function paaminnelseslager(tjeneste: Paaminnelsestjeneste, bruker: string, fagmiljo: string): Paaminnelseslager {
  let etterNokkel = lagrene.get(tjeneste)
  if (!etterNokkel) lagrene.set(tjeneste, (etterNokkel = new Map()))
  const nokkel = `${bruker}|${fagmiljo}`
  let lager = etterNokkel.get(nokkel)
  if (!lager) {
    const map = etterNokkel
    const nytt: Paaminnelseslager = new Paaminnelseslager(tjeneste, fagmiljo, () => {
      if (map.get(nokkel) === nytt) map.delete(nokkel)
    })
    map.set(nokkel, (lager = nytt))
  }
  return lager
}
