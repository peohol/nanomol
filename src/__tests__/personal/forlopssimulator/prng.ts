/**
 * Forløpssimulatoren: liten, frøbasert tallgenerator (mulberry32) med hjelperne
 * simulatoren trenger. Ingen avhengigheter. Det samme frøet gir alltid den
 * samme tallrekken, så et forløp kan spilles av på nytt eksakt.
 */

export interface Prng {
  /** Et tall i [0, 1). */
  neste(): number
  /** Et heltall i [min, maks] (begge med). */
  heltall(min: number, maks: number): number
  /** Sant med sannsynligheten `p`. */
  sjanse(p: number): boolean
  /** Ett av elementene (listen må ha minst ett). */
  velg<T>(liste: readonly T[]): T
  /** Ett av elementene etter vekt. */
  vektet<T>(valg: readonly (readonly [T, number])[]): T
  /** En stokket kopi (Fisher–Yates). */
  stokk<T>(liste: readonly T[]): T[]
  /** `n` ulike elementer (eller alle når listen er kortere). */
  utvalg<T>(liste: readonly T[], n: number): T[]
  /** En uavhengig generator avledet av denne og navnet. */
  gren(navn: string): Prng
}

/** FNV-1a over teksten, til et 32-bits frø. */
export function froAv(tekst: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < tekst.length; i++) {
    h ^= tekst.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function prng(fro: number): Prng {
  let a = fro >>> 0
  const neste = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const heltall = (min: number, maks: number) => min + Math.floor(neste() * (maks - min + 1))
  const stokk = <T>(liste: readonly T[]): T[] => {
    const ut = [...liste]
    for (let i = ut.length - 1; i > 0; i--) {
      const j = heltall(0, i)
      ;[ut[i], ut[j]] = [ut[j]!, ut[i]!]
    }
    return ut
  }
  return {
    neste,
    heltall,
    sjanse: (p) => neste() < p,
    velg: (liste) => {
      if (!liste.length) throw new Error('velg: tom liste')
      return liste[heltall(0, liste.length - 1)]!
    },
    vektet: (valg) => {
      const sum = valg.reduce((s, [, v]) => s + v, 0)
      let x = neste() * sum
      for (const [verdi, vekt] of valg) {
        x -= vekt
        if (x < 0) return verdi
      }
      return valg.at(-1)![0]
    },
    stokk,
    utvalg: (liste, n) => stokk(liste).slice(0, n),
    gren: (navn) => prng((fro ^ froAv(navn)) >>> 0),
  }
}
