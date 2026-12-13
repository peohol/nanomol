import { adresse, FORSIDE, FORTOLKNING, lesRute, sammeRute, type Rute } from './rute'

/**
 * Hierarkiet sidene står i, for Lukk og Escape (docs/navigasjon.md, «Lukk og
 * Escape: ett steg opp»). Nettleserens tilbakeknapp bryr seg ikke om det: den
 * følger historikken.
 *
 * Forsiden står øverst. Hver annen side har sidene som kan stå rett over den
 * (`over`), og siden som står over når brukeren ikke kom fra noen av dem
 * (`standard`). En fagside står under søket og stoffregisteret, en versjon av
 * fagsiden under fagsiden, et verktøy under verktøyoversikten og en gruppe
 * under gruppeoversikten. Sidene som åpnes fra fortolkningen, legger seg over
 * den og lukkes tilbake dit. Et lag over en side, som en arbeidsflate i en
 * gruppe eller chatten som helside, står over hvilken som helst side, og
 * lukkes dit.
 *
 * En ny side er én oppføring i {@link plass}.
 */
interface Plass {
  /** Sant for en side som kan stå rett over i hierarkiet. */
  over: (rute: Rute) => boolean
  /** Siden over, når brukeren ikke kom fra en side som kan stå der. */
  standard: Rute
}

/** Rett under forsiden. */
const TOPP: Plass = { over: () => false, standard: FORSIDE }

/** Arbeidsflatene i en gruppe, som legger seg over siden de ble åpnet fra. */
const FLATEFANER: readonly string[] = ['ideer', 'oppgaver']

/** Ruten til en arbeidsflate i en gruppe: idéene eller oppgavene. */
export type Flaterute = Extract<Rute, { side: 'grupper' }> & { gruppe: string; fane: 'ideer' | 'oppgaver' }

/** Sant når ruten er en arbeidsflate i en gruppe (`#/grupper/<ID>/ideer|oppgaver…`). */
export function erArbeidsflate(rute: Rute): rute is Flaterute {
  return rute.side === 'grupper' && !!rute.gruppe && !!rute.fane && FLATEFANER.includes(rute.fane)
}

/** Et lag over en side: en arbeidsflate i en gruppe eller chatten som helside. */
function erLag(rute: Rute): boolean {
  return rute.side === 'chat' || erArbeidsflate(rute)
}

/** Et lag ligger over hvilken som helst side i appen, men ikke over et annet lag. */
const lag = (standard: Rute): Plass => ({ over: (r) => !erLag(r) && r.side !== 'ukjent', standard })

/** Plassen siden har i hierarkiet, eller `null` for forsiden. */
function plass(rute: Rute): Plass | null {
  switch (rute.side) {
    case 'forside':
      return null
    case 'fortolkning': {
      if (!rute.analytt) return TOPP
      if (!rute.rediger) return { over: (r) => sammeRute(r, FORTOLKNING), standard: FORTOLKNING }
      const analytten: Rute = { side: 'fortolkning', analytt: rute.analytt }
      return { over: (r) => sammeRute(r, analytten), standard: analytten }
    }
    case 'stoff':
      return { over: (r) => r.side === 'sok' || r.side === 'stoffregister', standard: FORSIDE }
    case 'versjon': {
      const fagsiden: Rute = { side: 'stoff', stoff: rute.stoff }
      return { over: (r) => r.side === 'stoff' && r.stoff === rute.stoff, standard: fagsiden }
    }
    case 'kuratering':
      return { over: (r) => r.side === 'stoff' || r.side === 'sok' || r.side === 'stoffregister', standard: FORSIDE }
    case 'verktoy':
      return rute.verktoy ? { over: (r) => r.side === 'verktoy' && !r.verktoy, standard: { side: 'verktoy' } } : TOPP
    case 'grupper':
      if (erArbeidsflate(rute)) return lag({ side: 'grupper', gruppe: rute.gruppe })
      return rute.gruppe ? { over: (r) => r.side === 'grupper' && !r.gruppe, standard: { side: 'grupper' } } : TOPP
    case 'chat':
      return lag(FORSIDE)
    case 'forslag':
      return rute.forslag ? { over: (r) => r.side === 'forslag' && !r.forslag, standard: { side: 'forslag' } } : TOPP
    default:
      // Søket, stoffregisteret, Personal-sidene (fanene er søsken) og en ukjent adresse.
      return TOPP
  }
}

/**
 * Fortolkningen (søket og en analytt, ikke redigeringen) er arbeidsbenken de
 * andre sidene legger seg over: den står montert bak dem, og det brukeren
 * holdt på med, står der når en side åpnet over den lukkes.
 */
const erArbeidsbenk = (rute: Rute): boolean => rute.side === 'fortolkning' && !rute.rediger

/** Sant når `over` kan stå over `under` i hierarkiet, rett over eller lenger opp. */
export function erOver(over: Rute, under: Rute): boolean {
  if (over.side === 'forside') return under.side !== 'forside'
  if (erArbeidsbenk(over) && under.side !== 'forside' && under.side !== 'fortolkning') return true
  const p = plass(under)
  if (!p) return false
  return p.over(over) || erOver(over, p.standard)
}

/** Sidene over ruten når den åpnes direkte, fra forsiden og ned. */
export function standardsti(rute: Rute): string[] {
  const p = plass(rute)
  return p ? [...standardsti(p.standard), adresse(p.standard)] : []
}

/**
 * Sidene over en side brukeren går til, etter veien hen gikk: `kjede` er
 * sidene over den brukeren står på, og den selv, fra forsiden og ned. Den
 * nederste av dem som kan stå over den nye siden, blir siden over den, med
 * sine egne over seg. Søsken (en annen fagside, et annet verktøy) hoppes
 * over, så Lukk aldri går til en side på samme nivå.
 */
export function stiTil(ny: Rute, kjede: readonly string[]): string[] {
  for (let i = kjede.length - 1; i >= 0; i--) {
    if (erOver(lesRute(kjede[i]!), ny)) return kjede.slice(0, i + 1)
  }
  return standardsti(ny)
}

/**
 * Siden Lukk og Escape går til fra `rute`: den nederste i `sti` som kan stå
 * over den, ellers standardplassen. Adressen beholdes slik den sto, med
 * søket og stedet på siden, så brukeren kommer tilbake dit hen var.
 */
export function oppAdresse(rute: Rute, sti: readonly string[]): { adresse: string; sti: string[] } {
  for (let i = sti.length - 1; i >= 0; i--) {
    if (erOver(lesRute(sti[i]!), rute)) return { adresse: sti[i]!, sti: sti.slice(0, i) }
  }
  const standard = standardsti(rute)
  return { adresse: standard.at(-1) ?? adresse(FORSIDE), sti: standard.slice(0, -1) }
}
