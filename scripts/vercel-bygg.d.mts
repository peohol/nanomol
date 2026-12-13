/** Typene til `scripts/vercel-bygg.mjs`. */
export declare const FORHANDSVISNINGSMERKE: string
export declare function treffer(monster: string, gren: string): boolean
export declare function skalBygges(
  miljo: Readonly<Record<string, string | undefined>>,
  grenregler?: Readonly<Record<string, boolean>>,
): { bygg: boolean; grunn: string }
