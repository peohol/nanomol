/**
 * Engangskoden på e-post (#731, docs/innlogging.md): de faste verdiene appen,
 * Auth-innstillingene i produksjonen (`src/drift/authInnstillinger.ts`) og
 * det lokale oppsettet (`supabase/config.toml`) må være enige om. En test
 * holder dem i takt (src/__tests__/authinnstillinger.test.ts).
 */

/** Antall sifre i koden. */
export const KODELENGDE = 8

/** Hvor lenge en kode virker, i sekunder. */
export const KODELEVETID_SEKUNDER = 10 * 60

/** Hvor lenge brukeren må vente før en ny kode kan sendes til samme adresse, i sekunder. */
export const NY_KODE_ETTER_SEKUNDER = 60

/** Avsenderen e-posten kommer fra. */
export const AVSENDER = { navn: 'Nanomol', adresse: 'noreply@nanomol.no' } as const

/** Emnet i e-posten. Koden står bare i selve e-posten, ikke i emnet. */
export const EMNE = 'Engangskode til Nanomol'

/** Kroken Supabase Auth kaller før hvert tilgangstoken (20261206063000_innlogging_med_kode.sql). */
export const KROK = 'pg-functions://postgres/public/tilgangstoken_hook'

/** Bare sifre, uten mellomrom og bindestreker brukeren kan ha limt inn med koden. */
export function renKode(raatekst: string): string {
  return raatekst.replace(/[\s-]/g, '')
}

/** Sant når teksten er en hel kode, klar til å sendes. */
export function erHelKode(kode: string): boolean {
  return new RegExp(`^\\d{${KODELENGDE}}$`).test(kode)
}

/**
 * Hvordan mennesker logger inn (`intern.innloggingsmodus`): med passord som
 * før, i overgangen med begge, eller bare med engangskode.
 */
export const INNLOGGINGSMODUSER = ['passord', 'overgang', 'kode'] as const
export type Innloggingsmodus = (typeof INNLOGGINGSMODUSER)[number]

export function erInnloggingsmodus(verdi: unknown): verdi is Innloggingsmodus {
  return (INNLOGGINGSMODUSER as readonly unknown[]).includes(verdi)
}
