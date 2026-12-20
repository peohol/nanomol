/**
 * Forløpssimulatoren: typene simulatoren deler.
 *
 * En hendelse er en ren JSON-beskrivelse uten UUID-er: aktøren og
 * medarbeideren ved navn, datoer som ISO-datoer og «den n-te» i en sortert
 * liste for det som finnes fra før. Den tolkes mot tilstanden når den
 * utføres, så et forløp kan spilles av på nytt og krympes (hendelser kan
 * fjernes uten at resten mister meningen).
 */
import type { Bilde } from './bilde'
import type { Prng } from './prng'
import type { Navn, Rpcsvar, Verden } from './verden'

export interface Hendelse {
  /** Hendelsestypen (nøkkelen i registeret). */
  t: string
  /** Aktøren. */
  hvem?: Navn
  [felt: string]: unknown
}

export interface Utfall {
  /** `ok`: kommandoen ble lagret. `avvist`: databasen avviste den. `hoppet`: forutsetningen manglet, ingenting ble sendt. */
  type: 'ok' | 'avvist' | 'hoppet'
  kode?: string
  melding?: string
  /** Kommandoen kom fra fanen Ferie (lager ingen oppfølgingssak, §6.6). */
  ferie?: boolean
  /** Sender nøyaktig den samme kommandoen én gang til (idempotens); uten: prøves ikke. */
  gjenta?: () => Promise<Rpcsvar>
  /** Sann når en gjentakelse med vilje gjør noe nytt (for eksempel «tiden går»). */
  ikkeIdempotent?: boolean
  /** Tilleggskontroller hendelsen selv ber om etterpå (mot bildet før og etter); gir brudd. */
  etterkontroll?: (for_: Bilde, etter: Bilde) => string[] | Promise<string[]>
  /** Noe som er verdt å telle uten å være et brudd (står i oppsummeringen med antall). */
  observasjon?: string
  /** Fritt notat til sporet. */
  notat?: string
}

export interface Kontekst {
  v: Verden
  /** Bildet før hendelsen. */
  bilde: Bilde
}

export interface Hendelsestype {
  /** Hendelsen går ikke gjennom `v.rpc` (innmelding, serverendepunktet …) og kan ikke holdes tilbake som den andre av to samtidige. */
  direkte?: true
  /** Vekten i den realistiske blandingen. */
  vekt: number
  /** Lager en hendelse, eller `null` når ingenting passer nå. */
  lag(r: Prng, k: Kontekst): Hendelse | null
  utfor(h: Hendelse, k: Kontekst): Promise<Utfall>
}

export interface Brudd {
  egenskap: string
  melding: string
  /** Bare for brudd på lesekontrollene: runden lesingen var i (den velger leserne og tidsrommet). */
  runde?: number
}

export interface Steg {
  nr: number
  hendelse: Hendelse
  utfall: Pick<Utfall, 'type' | 'kode' | 'melding' | 'notat'>
  kl: string
  /** Tiden hendelsen og øyeblikksbildet tok (ms, ekte tid). */
  ms?: [number, number]
}

export interface Forlopsresultat {
  fro: number
  /** Hendelsene slik de ble gitt: det som spilles av på nytt (en samtidig hendelse er én her, men to steg). */
  hendelser: Hendelse[]
  steg: Steg[]
  brudd: (Brudd & { steg: number }) | null
  /** Antall steg hver egenskap er prøvd over. */
  provd: Record<string, number>
  /** Utfallene per hendelsestype. */
  utfall: Record<string, { ok: number; avvist: number; hoppet: number }>
  sluttbilde: Bilde
  /** Det som er verdt å nevne uten å være et brudd, med antall. */
  observasjoner: Record<string, number>
  /** Navnet for hver medarbeider- og konto-ID i forløpet. */
  navn: Record<string, string>
  /** Antall kall og samlet tid (ms) per funksjon. */
  rpcTid: Record<string, [number, number]>
}

/** Svaret som utfall: `ok`, eller `avvist` med koden og meldingen. */
export function somUtfall(svar: Rpcsvar, ekstra: Partial<Utfall> = {}): Utfall {
  return svar.error ? { type: 'avvist', kode: svar.error.code, melding: svar.error.message, ...ekstra } : { type: 'ok', ...ekstra }
}
export const hoppet = (notat: string): Utfall => ({ type: 'hoppet', notat })
