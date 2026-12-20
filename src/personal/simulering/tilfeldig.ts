/**
 * Tilfeldige tall med fast frø (mulberry32), så en simulering alltid kan
 * gjenskapes: samme frø gir samme forløp. Ingen avhengighet til
 * `Math.random`.
 */
export interface Tilfeldig {
  /** Jevnt fordelt i [0, 1). */
  tall(): number
  /** Heltall fra og med `fra` til og med `til`. */
  heltall(fra: number, til: number): number
  /** Sann med sannsynligheten `p`. */
  sjanse(p: number): boolean
  /** Ett tilfeldig element. */
  velg<T>(liste: readonly T[]): T
  /** En stokket kopi (Fisher–Yates). */
  stokk<T>(liste: readonly T[]): T[]
  /** En uavhengig tallrekke avledet av denne og en merkelapp, så rekkefølgen på andre trekk ikke påvirker den. */
  gren(merke: string): Tilfeldig
}

/** Streng til 32-bits tall (FNV-1a). */
export function hash(tekst: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < tekst.length; i++) {
    h ^= tekst.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function tilfeldig(fro: number): Tilfeldig {
  let a = fro >>> 0
  const tall = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const heltall = (fra: number, til: number) => fra + Math.floor(tall() * (til - fra + 1))
  return {
    tall,
    heltall,
    sjanse: (p) => tall() < p,
    velg: (liste) => liste[heltall(0, liste.length - 1)]!,
    stokk: (liste) => {
      const ut = [...liste]
      for (let i = ut.length - 1; i > 0; i--) {
        const j = heltall(0, i)
        ;[ut[i], ut[j]] = [ut[j]!, ut[i]!]
      }
      return ut
    },
    gren: (merke) => tilfeldig((fro ^ hash(merke)) >>> 0),
  }
}
