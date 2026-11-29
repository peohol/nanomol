/**
 * Valgene under «På denne enheten», delt av alle stedene de vises i appen
 * (varselinnstillingene og kalenderens i «Mine vakter», docs/enhetsvarsler.md),
 * så en bryter slått av ett sted står av overalt (`Deltlager`):
 *
 * - **Formålene** (`Formallager`): ett lager per innlogget bruker og
 *   tilgangskontekst (arbeidsfagmiljøet og funksjonene), så de hentes på nytt
 *   når de kan ha endret seg. Hvert valg lagres for seg, ett om gangen og i
 *   rekkefølge; et valg som er gått forbi av et nyere for det samme formålet
 *   før det er sendt, sendes ikke. En feil viser det som sist er bekreftet,
 *   forkaster det som venter, og henter valgene på nytt; imens kan de ikke
 *   endres.
 * - **Enheten** (`Enhetslager`): ett lager per enhet (`Chatvarsler`) og
 *   innlogget bruker. Mens den slås på eller av, er bryteren låst overalt.
 *
 * Logger en annen inn, lukkes den forriges lagre med en gang: det som ikke er
 * sendt, sendes ikke, og svar som kommer etterpå, vises ikke.
 */
import type { Chatvarsler, Varseltilstand } from '../chatvarsler/enhet'
import { Deltlager, lagerregister } from '../hooks/deltlager'
import { hentFormalvalg, settFormalvalg } from './api'
import type { Formalvalg } from './formal'

const UVENTET = 'Noe gikk galt. Prøv igjen.'

export const feiltekst = (aarsak: unknown): string => (aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)

/** Kallene for valgene per formål; byttes ut i testene. */
export interface Formaltjeneste {
  hent: () => Promise<Formalvalg[]>
  sett: (formal: string, pa: boolean) => Promise<void>
}

export const FORMALTJENESTE: Formaltjeneste = { hent: hentFormalvalg, sett: settFormalvalg }

export interface Formaltilstand {
  /** Formålene den innloggede har, med valgene slik de vises. `null` til de er hentet. */
  valg: Formalvalg[] | null
  feil: string | null
  /** En lagring er avvist, og valgene hentes på nytt: de kan ikke endres imens. */
  henterPaNytt: boolean
}

export const INGEN_FORMAL: Formaltilstand = { valg: null, feil: null, henterPaNytt: false }

const medValg = (valg: readonly Formalvalg[], formal: string, pa: boolean): Formalvalg[] => valg.map((v) => (v.formal === formal ? { ...v, pa } : v))

export class Formallager extends Deltlager<Formaltilstand> {
  /** Valgene slik databasen sist bekreftet dem. */
  private bekreftet: Formalvalg[] = []
  /** Den siste endringen per formål; en eldre som ikke er sendt, sendes ikke. */
  private readonly siste = new Map<string, number>()
  private nr = 0
  private ko: Promise<void> = Promise.resolve()

  constructor(private readonly tjeneste: Formaltjeneste) {
    super(INGEN_FORMAL)
  }

  protected start(): void {
    void this.hent(null)
  }

  /** Viser valget med en gang og lagrer det når lagringene foran er ferdige. */
  endre(formal: string, pa: boolean): Promise<void> {
    const { valg, henterPaNytt } = this.tilstand
    if (!this.apent || !valg || henterPaNytt) return Promise.resolve()
    const nr = ++this.nr
    this.siste.set(formal, nr)
    this.sett({ valg: medValg(valg, formal, pa), feil: null, henterPaNytt: false })
    this.ko = this.ko.then(() => this.send(nr, formal, pa))
    return this.ko
  }

  private async send(nr: number, formal: string, pa: boolean): Promise<void> {
    if (!this.apent || this.siste.get(formal) !== nr) return
    try {
      await this.tjeneste.sett(formal, pa)
      if (!this.apent) return
      this.bekreftet = medValg(this.bekreftet, formal, pa)
    } catch (aarsak) {
      if (!this.apent) return
      // Det som venter, sendes ikke; det som sist er bekreftet, vises til valgene er hentet.
      this.siste.clear()
      const melding = feiltekst(aarsak)
      this.sett({ valg: this.bekreftet, feil: melding, henterPaNytt: true })
      await this.hent(melding)
    }
  }

  private async hent(feil: string | null): Promise<void> {
    try {
      const valg = await this.tjeneste.hent()
      if (!this.apent) return
      this.bekreftet = valg
      this.sett({ valg, feil, henterPaNytt: false })
    } catch {
      if (!this.apent) return
      // Uten svar første gang vises ingen formål (som før); etter en feil står det som sist er bekreftet.
      this.sett({ valg: this.tilstand.valg ? this.bekreftet : [], feil, henterPaNytt: false })
    }
  }
}

/** Formålene for den innloggede `bruker` i tilgangskonteksten: det samme lageret for alle som viser dem samtidig. */
export const formallager = lagerregister((tjeneste: Formaltjeneste) => new Formallager(tjeneste))

export interface Enhetstilstand {
  /** `null` til tilstanden er lest. */
  tilstand: Varseltilstand | null
  /** Enheten slås på eller av: bryteren er låst imens. */
  lagrer: boolean
  feil: string | null
}

export const INGEN_ENHET: Enhetstilstand = { tilstand: null, lagrer: false, feil: null }

export class Enhetslager extends Deltlager<Enhetstilstand> {
  constructor(
    private readonly varsler: Chatvarsler,
    private readonly bruker: string,
  ) {
    super(INGEN_ENHET)
  }

  protected start(): void {
    void this.lesEnheten().then((tilstand) => {
      // En endring som alt er ferdig, vet bedre.
      if (this.tilstand.tilstand === null && !this.tilstand.lagrer) this.sett({ ...this.tilstand, tilstand })
    })
  }

  private lesEnheten(): Promise<Varseltilstand> {
    return this.varsler.tilstand().catch(() => 'ustottet' as const)
  }

  /** Slår varslene på enheten på for den innloggede, eller av. */
  async endre(pa: boolean): Promise<void> {
    const { tilstand, lagrer } = this.tilstand
    if (!this.apent || lagrer || (tilstand !== 'pa' && tilstand !== 'av')) return
    this.sett({ tilstand, lagrer: true, feil: null })
    try {
      const ny = pa ? await this.varsler.slaPa(this.bruker) : await this.varsler.slaAv()
      this.sett({ tilstand: ny, lagrer: false, feil: null })
    } catch (aarsak) {
      const ny = await this.lesEnheten()
      this.sett({ tilstand: ny, lagrer: false, feil: feiltekst(aarsak) })
    }
  }
}

/** Enheten for den innloggede `bruker`: det samme lageret for alle brytere som viser den samtidig. */
export const enhetslager = lagerregister((varsler: Chatvarsler, _sammenheng: string, bruker: string) => new Enhetslager(varsler, bruker))
