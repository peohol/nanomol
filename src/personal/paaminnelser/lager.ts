/**
 * Påminnelsene den innloggede har valgt i ett fagmiljø, delt av alle stedene
 * de vises i appen (varselinnstillingene og «Min plan», P6). Ett lager per
 * innlogget bruker og fagmiljø (`Deltlager`):
 *
 * - **Bundet til brukeren og fagmiljøet.** Et nytt fagmiljø får et nytt, tomt
 *   lager, så det forrige aldri vises der. Ved øktskiftet lukkes alle lagrene
 *   med en gang. Hver lagring sendes bare med innloggingen til brukeren den
 *   hører til (`kontobundet.ts`), og versjonen databasen gir, er bundet til
 *   kontoen (`personal.paaminnelsesversjon`), så en lagring fra en annen konto
 *   avvises (`PT409`) selv med de samme valgene.
 * - **Én lagring om gangen, i rekkefølge.** Et valg som er gått forbi av et
 *   nyere før det er sendt, sendes ikke. Hver lagring oppgir versjonen fra
 *   svaret på den forrige; har valgene endret seg et annet sted (en annen fane
 *   eller enhet), avviser databasen den.
 * - **Lagres ferdig også når man går fra siden.** Lageret lever til økten
 *   slutter. Feiler en lagring mens ingen ser det, vises feilen neste gang
 *   valgene vises, sammen med det som er lagret.
 * - **En feil henter på nytt, uten å bygge videre.** Det som venter, forkastes,
 *   og valgene kan ikke endres før de er hentet på nytt: da vises de slik de er
 *   lagret, med feilen. Det samme når valgene vises igjen. En liste som bygger
 *   på en eldre versjon, sendes aldri med en nyere. Går hentingen ikke, vises
 *   ingen valg før «Prøv igjen».
 */
import { reminderErrors, type Reminder } from '@delt/personal/reminders'
import { Deltlager, lagerregister } from '../../hooks/deltlager'
import type { Paaminnelsestjeneste, Paaminnelsesvalg } from './api'

export interface Paaminnelsestilstand {
  /** Valgene slik de vises: det som er lagret, med endringene som venter. `null` til de er hentet. */
  valg: Paaminnelsesvalg | null
  feil: string | null
  /** Valgene hentes på nytt (etter en avvist lagring, eller når de vises igjen): de kan ikke endres imens. */
  henterPaNytt: boolean
  /** En endring venter på å bli lagret, eller lagres (fanen spør før den lukkes, #941). */
  lagrer: boolean
}

export const INGEN_PAAMINNELSER: Paaminnelsestilstand = { valg: null, feil: null, henterPaNytt: false, lagrer: false }

const UVENTET = 'Kunne ikke lagre påminnelsene. Prøv igjen.'
const IKKE_HENTET = 'Fikk ikke hentet påminnelsene.'

export class Paaminnelseslager extends Deltlager<Paaminnelsestilstand> {
  /** Den siste endringen; en eldre som ikke er sendt, sendes ikke. */
  private sist = 0
  /** Versjonen av valgene slik databasen sist ga dem. */
  private versjon: string | null = null
  /** En feil i en lagring ingen så: vises neste gang valgene vises. */
  private usett: string | null = null
  /** Hentinger som er satt i gang og ikke ferdige: valgene er stengt til den siste er ferdig. */
  private hentinger = 0
  private ko: Promise<void> = Promise.resolve()
  /** Endringer som er lagt i køen og ikke ferdige (lagret, avvist eller forkastet). */
  private ventende = 0

  constructor(
    private readonly tjeneste: Paaminnelsestjeneste,
    private readonly fagmiljo: string,
    private readonly bruker: string,
  ) {
    super(INGEN_PAAMINNELSER)
  }

  protected start(): void {
    this.hentinger++
    void this.hent(null)
  }

  protected igjen(): void {
    const { valg, feil: vist, henterPaNytt } = this.tilstand
    if (!valg) {
      // Fikk ikke hentet dem sist: prøv igjen.
      if (vist) this.provIgjen()
      return
    }
    // Etter lagringene som venter, så det som vises, er det som er lagret.
    if (henterPaNytt) return
    const feil = this.usett
    this.usett = null
    this.paNytt(feil)
  }

  /** Henter valgene på nytt etter en feil i hentingen. */
  provIgjen(): void {
    if (this.tilstand.valg || this.tilstand.henterPaNytt) return
    this.vis({ ...INGEN_PAAMINNELSER })
    this.hentinger++
    void this.hent(null)
  }

  /** Viser `neste` med en gang og lagrer den når lagringene foran er ferdige. Gir et løfte som holder til den er lagret eller forkastet. */
  endre(neste: Reminder[]): Promise<void> {
    const { valg, henterPaNytt } = this.tilstand
    if (!this.apent || !valg || henterPaNytt) return Promise.resolve()
    const nr = ++this.sist
    const feilene = reminderErrors(neste, valg.oppgaver.map((o) => o.status))
    if (!feilene.length) this.ventende++
    this.vis({ valg: { ...valg, paaminnelser: neste }, feil: feilene.length ? feilene.join(' ') : null, henterPaNytt: false })
    if (feilene.length) return Promise.resolve()
    this.ko = this.ko
      .then(() => this.send(nr, neste))
      .finally(() => {
        this.ventende--
        if (this.apent) this.vis(this.tilstand)
      })
    return this.ko
  }

  /** Viser tilstanden med om noe venter på å bli lagret. */
  private vis(tilstand: Omit<Paaminnelsestilstand, 'lagrer'>): void {
    this.sett({ ...tilstand, lagrer: this.ventende > 0 })
  }

  /** Stenger valgene og henter dem på nytt når lagringene foran er ferdige. */
  private paNytt(feil: string | null): void {
    this.vis({ ...this.tilstand, feil, henterPaNytt: true })
    this.hentinger++
    this.ko = this.ko.then(() => this.hent(feil))
  }

  private async send(nr: number, liste: Reminder[]): Promise<void> {
    if (!this.apent || nr !== this.sist) return
    try {
      const svar = await this.tjeneste.lagre(this.fagmiljo, liste, this.versjon, this.bruker)
      if (!this.apent) return
      // Den neste lagringen bygger på denne, også når den er gått forbi på skjermen.
      this.versjon = svar.versjon
      // En henting som venter bak, holder valgene stengt til den er ferdig.
      if (nr === this.sist) this.vis({ valg: svar, feil: null, henterPaNytt: this.tilstand.henterPaNytt })
    } catch (aarsak) {
      if (!this.apent) return
      // Det som venter, bygger på en liste som ikke er lagret: forkast det, og
      // la ingenting endres før det som er lagret, er hentet.
      this.sist++
      const melding = aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET
      if (!this.vises) this.usett = melding
      this.vis({ ...this.tilstand, feil: melding, henterPaNytt: true })
      this.hentinger++
      await this.hent(melding)
    }
  }

  /**
   * Henter valgene og viser dem slik de er lagret, med `feil` over. Står en
   * henting igjen bak denne, forblir valgene stengt til den er ferdig.
   */
  private async hent(feil: string | null): Promise<void> {
    let valg: Paaminnelsesvalg | undefined
    try {
      valg = await this.tjeneste.hent(this.fagmiljo)
    } catch {
      valg = undefined
    }
    const flere = --this.hentinger > 0
    if (!this.apent) return
    if (valg) {
      this.versjon = valg.versjon
      this.vis({ valg, feil, henterPaNytt: flere })
    } else if (!flere) {
      // Uten det som er lagret, vises ingen valg å bygge videre på.
      this.versjon = null
      this.vis({ valg: null, feil: feil ? `${feil} ${IKKE_HENTET}` : IKKE_HENTET, henterPaNytt: false })
    }
  }
}

/** Lageret for den innloggede `bruker` i `fagmiljo`: det samme for alle som viser dem samtidig. */
export const paaminnelseslager = lagerregister(
  (tjeneste: Paaminnelsestjeneste, fagmiljo: string, bruker: string) => new Paaminnelseslager(tjeneste, fagmiljo, bruker),
)
