/**
 * Valgene under «På denne enheten», delt av alle stedene de vises i appen
 * (varselinnstillingene og kalenderens i «Mine vakter», docs/enhetsvarsler.md),
 * så en bryter slått av ett sted står av overalt (`Deltlager`):
 *
 * - **Formålene** (`Formallager`): ett lager per innlogget bruker, siden
 *   valgene gjelder kontoen. Endres tilgangskonteksten (arbeidsfagmiljøet og
 *   funksjonene), hentes de på nytt når lagringene foran er ferdige, så det
 *   som vises etterpå, er det som er lagret. Hvert valg lagres for seg, ett om
 *   gangen og i rekkefølge, bare med innloggingen til brukeren
 *   (`kontobundet.ts`); et valg som er gått forbi av et nyere for det samme
 *   formålet før det er sendt, sendes ikke. En feil forkaster det som venter
 *   og henter valgene på nytt; imens er bryterne låst. Går hentingen ikke,
 *   vises ingen valg før «Prøv igjen».
 * - **Enheten** (`Enhetslager`): ett lager per enhet (`Chatvarsler`) og
 *   innlogget bruker. Mens den slås på eller av, er bryteren låst overalt.
 *   Den står på bare når abonnementet hører til brukeren, og leses på nytt
 *   når enheten kan være endret (synkroniseringen ved innlogging, eller en
 *   annen fane).
 *
 * Lagrene lever til økten slutter, så et valg lagres ferdig også når man går
 * fra siden; feiler det mens ingen ser det, vises feilen neste gang. Ved
 * øktskiftet lukkes de med en gang: det som ikke er sendt, sendes ikke, og
 * svar som kommer etterpå, vises ikke.
 */
import type { Chatvarsler, Varseltilstand } from '../chatvarsler/enhet'
import { Deltlager, lagerregister } from '../hooks/deltlager'
import { hentFormalvalg, settFormalvalg } from './api'
import { feiltekst } from './feiltekst'
import type { Formalvalg } from './formal'

export { feiltekst }

/** Kallene for valgene per formål; byttes ut i testene. */
export interface Formaltjeneste {
  hent: () => Promise<Formalvalg[]>
  /** Lagrer valget for `bruker`, bare med hens innlogging. */
  sett: (formal: string, pa: boolean, bruker: string) => Promise<void>
}

export const FORMALTJENESTE: Formaltjeneste = { hent: hentFormalvalg, sett: settFormalvalg }

export interface Formaltilstand {
  /** Formålene den innloggede har, med valgene slik de vises. `null` til de er hentet, eller når de ikke kunne hentes på nytt. */
  valg: Formalvalg[] | null
  feil: string | null
  /** Valgene hentes på nytt (etter en avvist lagring, en ny tilgangskontekst, eller når de vises igjen): de kan ikke endres imens. */
  henterPaNytt: boolean
}

export const INGEN_FORMAL: Formaltilstand = { valg: null, feil: null, henterPaNytt: false }

const IKKE_HENTET = 'Fikk ikke hentet varselvalgene.'

const medValg = (valg: readonly Formalvalg[], formal: string, pa: boolean): Formalvalg[] => valg.map((v) => (v.formal === formal ? { ...v, pa } : v))

export class Formallager extends Deltlager<Formaltilstand> {
  /** Valgene slik databasen sist bekreftet dem. */
  private bekreftet: Formalvalg[] = []
  /** Den siste endringen per formål; en eldre som ikke er sendt, sendes ikke. */
  private readonly siste = new Map<string, number>()
  private nr = 0
  /** Tilgangskonteksten valgene sist ble hentet i. */
  private gjeldende: string | undefined
  /** En feil i en lagring ingen så: vises neste gang valgene vises. */
  private usett: string | null = null
  /** Hentinger som er lagt i køen og ikke ferdige: valgene er låst til den siste er ferdig. */
  private hentinger = 0
  private ko: Promise<void> = Promise.resolve()

  constructor(
    private readonly tjeneste: Formaltjeneste,
    private readonly bruker: string,
  ) {
    super(INGEN_FORMAL)
  }

  protected start(): void {
    this.hentIKo(null, true)
  }

  protected igjen(): void {
    const { valg, feil, henterPaNytt } = this.tilstand
    if (!valg) {
      if (feil) this.provIgjen()
      return
    }
    // Etter lagringene som venter, så det som vises, er det som er lagret.
    if (henterPaNytt) return
    const usett = this.usett
    this.usett = null
    this.paNytt(usett)
  }

  /** Tilgangskonteksten der valgene vises; en ny henter dem på nytt. */
  kontekst(kontekst: string): void {
    const forrige = this.gjeldende
    this.gjeldende = kontekst
    if (forrige !== undefined && forrige !== kontekst && this.apent) this.paNytt(this.tilstand.feil)
  }

  /** Henter valgene på nytt etter en feil i hentingen. */
  provIgjen(): void {
    if (this.tilstand.valg || this.tilstand.henterPaNytt) return
    this.sett({ ...INGEN_FORMAL })
    this.hentIKo(null)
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

  /** Stenger valgene og henter dem på nytt når lagringene foran er ferdige. */
  private paNytt(feil: string | null): void {
    this.sett({ ...this.tilstand, feil, henterPaNytt: this.tilstand.valg !== null })
    this.hentIKo(feil)
  }

  /** Legger en henting i køen, etter lagringene og hentingene foran. */
  private hentIKo(feil: string | null, forste = false): void {
    this.hentinger++
    this.ko = this.ko.then(() => this.hent(feil, forste))
  }

  private async send(nr: number, formal: string, pa: boolean): Promise<void> {
    if (!this.apent || this.siste.get(formal) !== nr) return
    try {
      await this.tjeneste.sett(formal, pa, this.bruker)
      if (!this.apent) return
      this.bekreftet = medValg(this.bekreftet, formal, pa)
      // Det som vises, er det som er lagret, når ingen nyere endring av formålet venter.
      const { valg } = this.tilstand
      if (valg && this.siste.get(formal) === nr) this.sett({ ...this.tilstand, valg: medValg(valg, formal, pa) })
    } catch (aarsak) {
      if (!this.apent) return
      // Det som venter, sendes ikke; valgene er låst til de er hentet på nytt.
      this.siste.clear()
      const melding = feiltekst(aarsak)
      if (!this.vises) this.usett = melding
      this.sett({ valg: this.bekreftet, feil: melding, henterPaNytt: true })
      this.hentinger++
      await this.hent(melding)
    }
  }

  /** Henter valgene (lagt i køen med `hentIKo`, eller i en lagring som feilet); låser dem opp når ingen henting står igjen. */
  private async hent(feil: string | null, forste = false): Promise<void> {
    let valg: Formalvalg[] | undefined
    try {
      valg = await this.tjeneste.hent()
    } catch {
      valg = undefined
    }
    const flere = --this.hentinger > 0
    if (!this.apent) return
    if (valg) {
      this.bekreftet = valg
      this.sett({ valg, feil, henterPaNytt: flere })
    } else {
      // Uten svar første gang, eller når ingen formål vises, vises ingen (som
      // før); ellers vises ingen valg som ikke er bekreftet, bare feilen og
      // «Prøv igjen».
      if (flere) return // Den neste hentingen avgjør.
      this.sett(forste || this.tilstand.valg?.length === 0 ? { valg: [], feil: null, henterPaNytt: false } : { valg: null, feil: feil ? `${feil} ${IKKE_HENTET}` : IKKE_HENTET, henterPaNytt: false })
    }
  }
}

/** Formålene for den innloggede `bruker`: det samme lageret for alle som viser dem samtidig, i alle tilgangskontekster. */
export const formallager = lagerregister((tjeneste: Formaltjeneste, _sammenheng: string, bruker: string) => new Formallager(tjeneste, bruker))

export interface Enhetstilstand {
  /** `null` til tilstanden er lest. */
  tilstand: Varseltilstand | null
  /** Enheten slås på eller av: bryteren er låst imens. */
  lagrer: boolean
  feil: string | null
}

export const INGEN_ENHET: Enhetstilstand = { tilstand: null, lagrer: false, feil: null }

export class Enhetslager extends Deltlager<Enhetstilstand> {
  /** Den siste avlesningen eller endringen; et eldre svar vises ikke. */
  private siste = 0
  /** Enheten ble meldt endret mens en endring her pågikk: den leses på nytt etterpå. */
  private endretImens = false
  private slippEnheten: () => void = () => undefined

  constructor(
    private readonly varsler: Chatvarsler,
    private readonly bruker: string,
  ) {
    super(INGEN_ENHET)
  }

  /** Leser enheten, og igjen hver gang den kan være endret (synkroniseringen ved innlogging, eller en annen fane). */
  protected start(): void {
    this.slippEnheten = this.varsler.lytt(() => {
      if (this.tilstand.lagrer) this.endretImens = true
      else if (this.apent) this.lesOgVis()
    })
    this.lesOgVis()
  }

  lukk(): void {
    this.slippEnheten()
    super.lukk()
  }

  /** Tillatelsen kan være endret i nettleseren imens. */
  protected igjen(): void {
    if (!this.tilstand.lagrer) this.lesOgVis()
  }

  /** Leser tilstanden og viser den, bare når ingen nyere avlesning eller endring er satt i gang imens. */
  private lesOgVis(): void {
    const nr = ++this.siste
    void this.lesEnheten().then((tilstand) => {
      if (nr === this.siste) this.sett({ ...this.tilstand, tilstand })
    })
  }

  private lesEnheten(): Promise<Varseltilstand> {
    return this.varsler.tilstand(this.bruker).catch(() => 'ustottet' as const)
  }

  /** Slår varslene på enheten på for den innloggede, eller av. */
  async endre(pa: boolean): Promise<void> {
    const { tilstand, lagrer } = this.tilstand
    if (!this.apent || lagrer || (tilstand !== 'pa' && tilstand !== 'av')) return
    // Avlesninger som er satt i gang før endringen, vises ikke etter den.
    ++this.siste
    this.endretImens = false
    this.sett({ tilstand, lagrer: true, feil: null })
    try {
      const ny = pa ? await this.varsler.slaPa(this.bruker) : await this.varsler.slaAv(this.bruker)
      this.sett({ tilstand: ny, lagrer: false, feil: null })
    } catch (aarsak) {
      const ny = await this.lesEnheten()
      this.sett({ tilstand: ny, lagrer: false, feil: feiltekst(aarsak) })
    }
    // En annen fane kan ha endret enheten mens svaret ble ventet på: det som vises, er det som står.
    if (this.endretImens && this.apent) this.lesOgVis()
  }
}

/** Enheten for den innloggede `bruker`: det samme lageret for alle brytere som viser den samtidig. */
export const enhetslager = lagerregister((varsler: Chatvarsler, _sammenheng: string, bruker: string) => new Enhetslager(varsler, bruker))
