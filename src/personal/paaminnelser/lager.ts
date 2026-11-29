/**
 * Påminnelsene den innloggede har valgt i ett fagmiljø, delt av alle stedene
 * de vises i appen (varselinnstillingene og «Mine vakter», P6). Ett lager per
 * innlogget bruker og fagmiljø (`Deltlager`):
 *
 * - **Bundet til brukeren og fagmiljøet.** Et nytt fagmiljø får et nytt, tomt
 *   lager, så det forrige aldri vises eller lagres der. Logger en annen inn,
 *   lukkes den forriges lagre med en gang. Versjonen databasen gir, er dessuten
 *   bundet til kontoen (`personal.paaminnelsesversjon`), så en lagring fra en
 *   annen konto avvises (`PT409`) selv med de samme valgene.
 * - **Én lagring om gangen, i rekkefølge.** Et valg som er gått forbi av et
 *   nyere før det er sendt, sendes ikke. Hver lagring oppgir versjonen fra
 *   svaret på den forrige; har valgene endret seg et annet sted (en annen fane
 *   eller enhet), avviser databasen den.
 * - **En feil henter på nytt, uten å bygge videre.** Det som venter, forkastes,
 *   og valgene kan ikke endres før de er hentet på nytt: da vises de slik de er
 *   lagret, med feilen. En liste som bygger på en eldre versjon, sendes aldri
 *   med en nyere. Går hentingen ikke, vises ingen valg før «Prøv igjen».
 */
import { reminderErrors, type Reminder } from '@delt/personal/reminders'
import { Deltlager, lagerregister } from '../../hooks/deltlager'
import type { Paaminnelsestjeneste, Paaminnelsesvalg } from './api'

export interface Paaminnelsestilstand {
  /** Valgene slik de vises: det som er lagret, med endringene som venter. `null` til de er hentet. */
  valg: Paaminnelsesvalg | null
  feil: string | null
  /** En lagring er avvist, og valgene hentes på nytt: de kan ikke endres imens. */
  henterPaNytt: boolean
}

export const INGEN_PAAMINNELSER: Paaminnelsestilstand = { valg: null, feil: null, henterPaNytt: false }

const UVENTET = 'Kunne ikke lagre påminnelsene. Prøv igjen.'
const IKKE_HENTET = 'Fikk ikke hentet påminnelsene.'

export class Paaminnelseslager extends Deltlager<Paaminnelsestilstand> {
  /** Den siste endringen; en eldre som ikke er sendt, sendes ikke. */
  private sist = 0
  /** Versjonen av valgene slik databasen sist ga dem. */
  private versjon: string | null = null
  private ko: Promise<void> = Promise.resolve()

  constructor(
    private readonly tjeneste: Paaminnelsestjeneste,
    private readonly fagmiljo: string,
  ) {
    super(INGEN_PAAMINNELSER)
  }

  protected start(): void {
    void this.hent(null)
  }

  /** Henter valgene på nytt etter en feil i hentingen. */
  provIgjen(): void {
    if (this.tilstand.valg || this.tilstand.henterPaNytt) return
    this.sett({ ...INGEN_PAAMINNELSER })
    void this.hent(null)
  }

  /** Viser `neste` med en gang og lagrer den når lagringene foran er ferdige. Gir et løfte som holder til den er lagret eller forkastet. */
  endre(neste: Reminder[]): Promise<void> {
    const { valg, henterPaNytt } = this.tilstand
    if (!this.apent || !valg || henterPaNytt) return Promise.resolve()
    const nr = ++this.sist
    const feilene = reminderErrors(neste, valg.oppgaver.map((o) => o.status))
    this.sett({ valg: { ...valg, paaminnelser: neste }, feil: feilene.length ? feilene.join(' ') : null, henterPaNytt: false })
    if (feilene.length) return Promise.resolve()
    this.ko = this.ko.then(() => this.send(nr, neste))
    return this.ko
  }

  private async send(nr: number, liste: Reminder[]): Promise<void> {
    if (!this.apent || nr !== this.sist) return
    try {
      const svar = await this.tjeneste.lagre(this.fagmiljo, liste, this.versjon)
      if (!this.apent) return
      // Den neste lagringen bygger på denne, også når den er gått forbi på skjermen.
      this.versjon = svar.versjon
      if (nr === this.sist) this.sett({ valg: svar, feil: null, henterPaNytt: false })
    } catch (aarsak) {
      if (!this.apent) return
      // Det som venter, bygger på en liste som ikke er lagret: forkast det, og
      // la ingenting endres før det som er lagret, er hentet.
      this.sist++
      const melding = aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET
      this.sett({ ...this.tilstand, feil: melding, henterPaNytt: true })
      await this.hent(melding)
    }
  }

  /** Henter valgene og viser dem slik de er lagret, med `feil` over. */
  private async hent(feil: string | null): Promise<void> {
    try {
      const valg = await this.tjeneste.hent(this.fagmiljo)
      if (!this.apent) return
      this.versjon = valg.versjon
      this.sett({ valg, feil, henterPaNytt: false })
    } catch {
      if (!this.apent) return
      // Uten det som er lagret, vises ingen valg å bygge videre på.
      this.versjon = null
      this.sett({ valg: null, feil: feil ? `${feil} ${IKKE_HENTET}` : IKKE_HENTET, henterPaNytt: false })
    }
  }
}

/** Lageret for den innloggede `bruker` i `fagmiljo`: det samme for alle som viser dem samtidig. */
export const paaminnelseslager = lagerregister((tjeneste: Paaminnelsestjeneste, fagmiljo: string) => new Paaminnelseslager(tjeneste, fagmiljo))
