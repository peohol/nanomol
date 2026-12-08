/**
 * Tilgangsnøklene (passkeys), for alle aktive medlemmer (#736, #779,
 * docs/tilgangsnokler.md): de faste verdiene appen, Auth-innstillingene i
 * produksjonen (`src/drift/authInnstillinger.ts`) og databasen
 * (`20261206190000_tilgangsnokler.sql`) må være enige om.
 * `src/__tests__/tilgangsnokler.test.ts` og
 * `src/__tests__/authinnstillinger.test.ts` holder dem i takt.
 */
import { APPNAVN, KANONISK_ADRESSE, PRODUKSJONSADRESSER } from './identitet.ts'

/**
 * Domenet nøklene er bundet til (WebAuthn «relying party ID»): den varige
 * adressen, `nanomol.no`. Byttes det, slutter alle nøklene å virke, så det
 * står fast. Den gamle adressen kan ikke bruke nøklene: et domene kan bare
 * godta sine egne adresser og underdomener.
 */
export const NOKKELDOMENE = new URL(KANONISK_ADRESSE).hostname

/** Navnet nettleseren og mobilen viser når de ber om nøkkelen. */
export const NOKKELNAVN = APPNAVN

/** Domenet i det lokale testmiljøet (`supabase/config.toml`). */
export const LOKALT_NOKKELDOMENE = 'localhost'

/** Sant når adressen hører til domenet (selve domenet eller et underdomene). */
function underDomenet(vert: string, domene: string): boolean {
  return vert === domene || vert.endsWith(`.${domene}`)
}

/**
 * De publiserte adressene som kan bruke nøklene: de av produksjonsadressene
 * som hører til nøkkeldomenet. Forhåndsvisninger på Vercel og den gamle
 * adressen er ikke med.
 */
export const NOKKELOPPRINNELSER: readonly string[] = PRODUKSJONSADRESSER.filter((a) =>
  underDomenet(new URL(a).hostname, NOKKELDOMENE),
)

/** Sant når siden vises fra en adresse som kan bruke tilgangsnøkler. */
export function erNokkeladresse(vert: string): boolean {
  return underDomenet(vert, NOKKELDOMENE) || vert === LOKALT_NOKKELDOMENE
}

/**
 * Hvor fersk innloggingen må være for å legge til en nøkkel, og hvor lenge
 * åpningen den gir, står før den har gitt sin ene registreringsutfordring
 * (appen ber om den med en gang). Det samme som
 * `intern.nokkelregistrering_frister()`.
 */
export const FERSK_INNLOGGING_MINUTTER = 10
export const NOKKELAPNING_MINUTTER = 1

/** Lengste navn en nøkkel kan få (det samme som Supabase Auth godtar). */
export const NOKKELNAVN_MAKS = 120
