/**
 * Sammenflettingen av det klienten vet om én nanosamtale
 * (docs/nanomeldinger.md, «Sanntiden»). Meldingene kan komme flere ganger og
 * i hvilken som helst rekkefølge: fra åpningen, fra eldre sider, fra
 * endringene dørklokken utløser, og fra svaret på det brukeren selv gjør.
 * Reglene her gjør at resultatet blir det samme uansett:
 *
 * - én melding per `id`; en versjon med høyere `endring` erstatter en med
 *   lavere, og en eldre versjon som kommer for sent, overses;
 * - lista er sortert etter `nr`;
 * - en ventende melding forsvinner når meldingen med samme `klient_id` står
 *   i lista;
 * - en melding som er slettet, fjernes når endringene sier hva som lever
 *   (`levende`), og en utgått når levetiden er ute, uten å vente på serveren;
 * - det brukeren har sett på denne enheten, blir aldri ulest igjen av et
 *   svar som var underveis.
 *
 * Alt her er rene funksjoner; `kontroller.ts` bruker dem.
 */
import { flettMeldinger as flett, ubekreftede } from '../gruppechat/tilstand'
import { lever, type Formatspenn, type Nanogrenser, type Nanomelding, type Nanoside, type Nanosamtaleendring, type Nanosvar, type Nanouleste } from './modell'

/** En melding som er sendt fra denne nettleseren, men ikke bekreftet ennå. */
export interface Nanoventende {
  klient_id: string
  tekst: string
  format: Formatspenn[]
  /** Meldingen det svares på, slik den så ut da svaret ble skrevet. */
  svar_til: Nanosvar | null
  sendt_kl: string
  status: 'sender' | 'feilet'
  /** Feilen fra databasen, på norsk, når sendingen feilet. */
  feil: string | null
}

/** Det klienten har av én samtale. */
export interface Nanosamtale {
  id: string
  /** Stigende etter `nr`, uten duplikater. */
  meldinger: Nanomelding[]
  /** Egne meldinger som ikke er bekreftet, i den rekkefølgen de ble sendt. */
  ventende: Nanoventende[]
  flereEldre: boolean
  henterEldre: boolean
  /** Alt med `endring` til og med denne er sett. */
  sisteEndring: number
  kanModerere: boolean
  /** Løpenumrene til de uleste meldingene klienten kjenner. */
  uleste: ReadonlySet<number>
  ulesteAntall: number
  /** Det som er sett på denne enheten siden samtalen ble åpnet; blir aldri ulest igjen. */
  lestHer: ReadonlySet<number>
}

/** Nummeret på den eldste meldingen som er hentet, eller `null` uten meldinger. */
export const eldsteNr = (s: Pick<Nanosamtale, 'meldinger'>): number | null => s.meldinger[0]?.nr ?? null

function medMeldinger(s: Nanosamtale, meldinger: Nanomelding[], sisteEndring = s.sisteEndring): Nanosamtale {
  if (meldinger === s.meldinger && sisteEndring === s.sisteEndring) return s
  return { ...s, meldinger, sisteEndring, ventende: ubekreftede(s.ventende, meldinger) }
}

/** De uleste etter et svar fra serveren, uten det som er sett på denne enheten. */
export function medUleste(s: Nanosamtale, u: Nanouleste): Nanosamtale {
  const uleste = new Set(u.uleste.filter((nr) => !s.lestHer.has(nr)))
  const ulesteAntall = Math.max(uleste.size, u.uleste_antall - (u.uleste.length - uleste.size))
  if (ulesteAntall === s.ulesteAntall && uleste.size === s.uleste.size && [...uleste].every((nr) => s.uleste.has(nr))) return s
  return { ...s, uleste, ulesteAntall }
}

/** Samtalen slik en side fra serveren gir den, med det ventende og det som er sett her, fra `forrige`. */
export function fraSide(side: Nanoside, forrige: Nanosamtale | null = null): Nanosamtale {
  const samme = forrige?.id === side.samtale ? forrige : null
  return medUleste(
    {
      id: side.samtale,
      meldinger: side.meldinger,
      ventende: ubekreftede(samme?.ventende ?? [], side.meldinger),
      flereEldre: side.flere_eldre,
      henterEldre: false,
      sisteEndring: side.siste_endring,
      kanModerere: side.kan_moderere,
      uleste: new Set(),
      ulesteAntall: 0,
      lestHer: samme?.lestHer ?? new Set(),
    },
    side,
  )
}

/** En side med eldre meldinger, lagt foran. Endringstelleren flyttes ikke. */
export function medEldre(s: Nanosamtale, side: Nanoside): Nanosamtale {
  return { ...medMeldinger(s, flett(s.meldinger, side.meldinger)), flereEldre: side.flere_eldre, henterEldre: false }
}

/**
 * Endringene siden `sisteEndring`. Med `levende` fjernes meldingene som ikke
 * lenger finnes; en melding som er nyere enn svaret (lagt til av et eget
 * kall imens), står.
 */
export function medEndringer(s: Nanosamtale, e: Nanosamtaleendring): Nanosamtale {
  let meldinger = flett(s.meldinger, e.meldinger, s.flereEldre ? eldsteNr(s) : null)
  if (e.levende) {
    const lever = new Set(e.levende)
    const igjen = meldinger.filter((m) => lever.has(m.nr) || m.endring > e.siste_endring)
    if (igjen.length !== meldinger.length) meldinger = igjen
  }
  const neste = medMeldinger(s, meldinger, Math.max(s.sisteEndring, e.siste_endring))
  return medUleste(neste.kanModerere === e.kan_moderere ? neste : { ...neste, kanModerere: e.kan_moderere }, e)
}

/** Én melding fra et svar (sendt, endret, reagert på). Endringstelleren flyttes ikke. */
export function medMelding(s: Nanosamtale, melding: Nanomelding): Nanosamtale {
  return medMeldinger(s, flett(s.meldinger, [melding]))
}

/** Uten meldingen, etter at den er slettet. */
export function utenMelding(s: Nanosamtale, id: string): Nanosamtale {
  const borte = s.meldinger.find((m) => m.id === id)
  if (!borte) return s
  const meldinger = s.meldinger
    .filter((m) => m.id !== id)
    // Svarene mister henvisningen med en gang, ikke først ved neste henting.
    .map((m) => (m.svar_til?.id === id ? { ...m, svar_til: null } : m))
  return utenUleste({ ...s, meldinger }, [borte.nr], false)
}

/**
 * Uten meldingene som har passert levetiden ved `na` (serverens klokke), og
 * uten sitatene av dem: et svar mister henvisningen når originalen er ute,
 * også når originalen ikke er blant meldingene som er hentet.
 */
export function utenUtgatte(s: Nanosamtale, na: number, grenser: Pick<Nanogrenser, 'levetid_sekunder'>): Nanosamtale {
  const utgatt = s.meldinger.filter((m) => !lever(m, na, grenser))
  const sitatUte = (m: Nanomelding) => m.svar_til !== null && !lever(m.svar_til, na, grenser)
  if (utgatt.length === 0 && !s.meldinger.some(sitatUte)) return s
  const borte = new Set(utgatt.map((m) => m.id))
  const meldinger = s.meldinger.filter((m) => !borte.has(m.id)).map((m) => (sitatUte(m) ? { ...m, svar_til: null } : m))
  return utenUleste({ ...s, meldinger }, utgatt.map((m) => m.nr), false)
}

/** Uten numrene blant de uleste; med `sett` huskes de som sett her. */
export function utenUleste(s: Nanosamtale, numre: readonly number[], sett = true): Nanosamtale {
  const traff = numre.filter((nr) => s.uleste.has(nr))
  const nye = sett ? numre.filter((nr) => !s.lestHer.has(nr)) : []
  if (traff.length === 0 && nye.length === 0) return s
  const uleste = new Set(s.uleste)
  for (const nr of traff) uleste.delete(nr)
  return {
    ...s,
    uleste,
    ulesteAntall: Math.max(uleste.size, s.ulesteAntall - traff.length),
    lestHer: nye.length ? new Set([...s.lestHer, ...nye]) : s.lestHer,
  }
}

/** Alt i samtalen er sett. */
export function altLest(s: Nanosamtale): Nanosamtale {
  if (s.ulesteAntall === 0 && s.uleste.size === 0) return s
  return { ...s, uleste: new Set(), ulesteAntall: 0, lestHer: new Set([...s.lestHer, ...s.uleste]) }
}

/**
 * Når det første i samtalen utløper: en melding, eller originalen til et
 * sitat. `null` uten meldinger. Alle meldingene regnes med, så svaret ikke
 * hviler på at de står i den rekkefølgen de ble skrevet.
 */
export function nesteUtlop(s: Nanosamtale | null, grenser: Pick<Nanogrenser, 'levetid_sekunder'>): number | null {
  let eldst = Number.POSITIVE_INFINITY
  for (const m of s?.meldinger ?? []) {
    for (const kl of [m.skrevet_kl, m.svar_til?.skrevet_kl]) {
      const tid = kl === undefined ? Number.NaN : Date.parse(kl)
      if (tid < eldst) eldst = tid
    }
  }
  return Number.isFinite(eldst) ? eldst + grenser.levetid_sekunder * 1000 : null
}
