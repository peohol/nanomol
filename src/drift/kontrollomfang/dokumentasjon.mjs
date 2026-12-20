/**
 * Hva som er dokumentasjon uten driftseffekt: appen importerer ingen Markdown.
 *
 * Regelen står her, i ren JavaScript, fordi to steder bruker den: risikoklassen
 * dokumentasjon i CI (`klasser.ts`) og Vercels byggeregel
 * (`scripts/vercel-bygg.mjs`), som kjører før noe er installert.
 */
export const DOKUMENTASJON = /\.md$|^docs\/|^\.github\/ISSUE_TEMPLATE\/|^\.claude\//
