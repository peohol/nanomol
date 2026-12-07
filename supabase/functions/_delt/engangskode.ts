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

/**
 * Domenet kodene sendes fra. Midlertidig `slaids.no` (Peder 07.12.2026, #731):
 * e-posttjeneren til OUS avviser e-post fra helt nye domener, og `nanomol.no`
 * ble registrert 05.12.2026. Settes tilbake til `nanomol.no` når OUS slipper
 * det gjennom (docs/innlogging.md, «Avsenderen»). Domenet må være verifisert
 * i Resend, og SMTP-nøkkelen i Auth må gjelde det.
 */
export const AVSENDERDOMENE = 'slaids.no'

/** Avsenderen e-posten kommer fra. Navnet er alltid Nanomol. */
export const AVSENDER = { navn: 'Nanomol', adresse: `noreply@${AVSENDERDOMENE}` } as const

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

/**
 * Hvordan økten ble startet: den siste metoden i `amr` i tilgangstokenet
 * (`password`, `otp`, …), eller `null` når den ikke kan leses. Fornyelse
 * beholder metoden økten ble startet med.
 */
export function innloggingsmetode(pastander: unknown): string | null {
  const amr = (pastander as { amr?: unknown } | null | undefined)?.amr
  if (!Array.isArray(amr) || amr.length === 0) return null
  const metode = (amr[0] as { method?: unknown } | null)?.method
  return typeof metode === 'string' && metode !== '' ? metode : null
}

/**
 * Om førstegangsoppsettet skal la brukeren velge sitt eget passord: når hen
 * er logget inn med et passord (det midlertidige administratoren ga) og
 * Nanomol fortsatt bruker passord. Da er passordet reserveveien inn, og det
 * midlertidige byttes ut. Er hen logget inn med kode, røres passordet ikke,
 * bortsett fra at et midlertidig fjernes (docs/innlogging.md,
 * «Førstegangsoppsettet»).
 */
export function oppsettMedPassord(modus: Innloggingsmodus, metode: string | null): boolean {
  return modus !== 'kode' && metode === 'password'
}

/** Om administratorer kan gi et midlertidig passord: så lenge passordet virker. */
export function midlertidigPassordVirker(modus: Innloggingsmodus): boolean {
  return modus !== 'kode'
}
