/** Typene til `scripts/vercel-bygg.mjs`. */
export declare const FORHANDSVISNINGSMERKE: string
export declare function treffer(monster: string, gren: string): boolean
export declare function vedlagteFiler(vercel: unknown): string[]
export declare function utenDriftseffekt(filer: readonly string[], vedlagt?: readonly string[]): boolean
export declare function endredeFiler(forrige: string | undefined, mappe?: string): string[] | null
export declare function skalBygges(
  miljo: Readonly<Record<string, string | undefined>>,
  grenregler?: Readonly<Record<string, boolean>>,
  endret?: { filer: readonly string[] | null; vedlagt: readonly string[] },
): { bygg: boolean; grunn: string }
