/**
 * Kontrollen av kodepakkene i bygget: at det som skal hentes først når det
 * trengs, faktisk blir det, og at pakkene ikke vokser uten at noen har tatt
 * stilling til det (`docs/ytelse-maling.md`, «Pakkene i bygget»).
 *
 * Regelen står her, skilt fra byggingen (`vite.config.ts`), så den kan prøves
 * ut. Grensene står for seg i `pakkegrenser.ts`.
 */

/** En kodepakke i bygget, slik Rollup har satt den sammen. */
export interface Pakke {
  fil: string
  /** Modulene pakken består av, som stier fra rotmappen. */
  moduler: readonly string[]
  /** Pakkene den må ha for å kjøre (de importerer dem direkte). */
  krever: readonly string[]
  /** Størrelsen komprimert (gzip), i byte: det nettleseren henter. */
  gzip: number
}

/** En modul i bygget, med hvem som importerer den. */
export interface Modul {
  sti: string
  /** Modulene som importerer den direkte (`import … from`). */
  direkte: readonly string[]
  /** Modulene som henter den når den trengs (`import(…)`). */
  senere: readonly string[]
}

/**
 * Det mest nettleseren skal måtte hente for én del av appen: pakken med
 * `modul` og alt den må ha for å kjøre, uten det som alt er hentet for
 * `utenom`.
 */
export interface Pakkegrense {
  navn: string
  modul: string
  utenom?: string
  /** Komprimert (gzip), i byte. */
  gzip: number
}

export interface Pakkemaal {
  navn: string
  gzip: number
  grense: number
}

/** Pakken og alt den må ha for å kjøre, som filnavn. */
export function pakkelukning(pakker: readonly Pakke[], fil: string): Set<string> {
  const etterFil = new Map(pakker.map((p) => [p.fil, p]))
  const sett = new Set<string>()
  const ko = [fil]
  for (let neste = ko.pop(); neste !== undefined; neste = ko.pop()) {
    if (sett.has(neste)) continue
    sett.add(neste)
    ko.push(...(etterFil.get(neste)?.krever ?? []))
  }
  return sett
}

const erEgen = (sti: string) => !sti.includes('node_modules/') && !sti.startsWith('\0')

/**
 * Feilene i bygget, og det som ble målt mot hver grense.
 *
 * - En modul egen kode henter når den trengs (`import(…)`), kan ikke ligge i
 *   det den som henter, alt har lastet: pakken dens og alt den må ha for å
 *   kjøre. Da gjør `import(…)` ingenting, og modulen lastes med en gang
 *   likevel. Det skjer når annen kode der importerer modulen direkte, og
 *   gjelder sidene i `src/sidekode.ts` og alt annet som hentes med `senere`.
 *   At en annen side som selv hentes senere, importerer den direkte, er i
 *   orden.
 * - Hver grense i `pakkegrenser.ts` skal holde. En grense som peker på en
 *   modul bygget ikke har, er også en feil: da måles ingenting.
 */
export function kontrollerPakker({
  pakker,
  moduler,
  grenser,
}: {
  pakker: readonly Pakke[]
  moduler: readonly Modul[]
  grenser: readonly Pakkegrense[]
}): { feil: string[]; maalt: Pakkemaal[] } {
  const feil: string[] = []
  const maalt: Pakkemaal[] = []
  const pakkeFor = new Map(pakker.flatMap((p) => p.moduler.map((sti) => [sti, p] as const)))
  const pakkeMed = (sti: string) => pakkeFor.get(sti)

  for (const modul of moduler) {
    const egen = pakkeMed(modul.sti)
    if (!egen) continue
    for (const henter of modul.senere.filter(erEgen)) {
      const fra = pakkeMed(henter)
      if (!fra) continue
      const lastet = pakkelukning(pakker, fra.fil)
      if (!lastet.has(egen.fil)) continue
      const direkte = modul.direkte.filter((sti) => erEgen(sti) && lastet.has(pakkeMed(sti)?.fil ?? ''))
      feil.push(
        `${modul.sti} hentes når den trengs (av ${henter}), men lastes med en gang likevel` +
          (direkte.length > 0 ? `, fordi ${direkte.join(', ')} importerer den direkte. ` : '. ') +
          'Flytt det andre trenger fra den, til en egen modul.',
      )
    }
  }

  const gzip = new Map(pakker.map((p) => [p.fil, p.gzip]))
  for (const grense of grenser) {
    const pakke = pakkeMed(grense.modul)
    const utenom = grense.utenom === undefined ? null : pakkeMed(grense.utenom)
    if (!pakke || utenom === undefined) {
      feil.push(`Grensen «${grense.navn}» peker på ${!pakke ? grense.modul : grense.utenom}, som ikke er med i bygget. Rett src/drift/pakkegrenser.ts.`)
      continue
    }
    const hentet = utenom ? pakkelukning(pakker, utenom.fil) : new Set<string>()
    const sum = [...pakkelukning(pakker, pakke.fil)].reduce((s, fil) => s + (hentet.has(fil) ? 0 : (gzip.get(fil) ?? 0)), 0)
    maalt.push({ navn: grense.navn, gzip: sum, grense: grense.gzip })
    if (sum > grense.gzip) {
      feil.push(
        `${grense.navn}: ${kB(sum)} komprimert, over grensen på ${kB(grense.gzip)}. ` +
          'Hent det nye når det trengs (`senere`), eller hev grensen i src/drift/pakkegrenser.ts med en begrunnelse i PR-en.',
      )
    }
  }
  return { feil, maalt }
}

/** `159 432` byte som «155,7 kB». */
export const kB = (byte: number) => `${(byte / 1024).toFixed(1).replace('.', ',')} kB`
