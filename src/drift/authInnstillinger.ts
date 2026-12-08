/**
 * Innstillingene Supabase Auth i produksjonen skal ha for innloggingen med
 * engangskode (#731, docs/innlogging.md, «Auth-innstillingene»), som kode.
 *
 * Bare det Nanomol bestemmer seg for står her; resten er Supabases egne
 * standardverdier. Hemmelighetene (SMTP-nøkkelen) står aldri her: de settes
 * fra miljøet og leses aldri tilbake. Kroken slås bare på når funksjonen den
 * peker på, finnes i databasen.
 *
 * `scripts/auth-innstillinger.ts` sammenligner med produksjonen og legger
 * innstillingene inn. Det lokale oppsettet i `supabase/config.toml` holdes i
 * takt av `src/__tests__/authinnstillinger.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AVSENDER, EMNE, KODELENGDE, KODELEVETID_SEKUNDER, KROK, NY_KODE_ETTER_SEKUNDER } from '@delt/engangskode'
import { KANONISK_ADRESSE, PRODUKSJONSADRESSER } from '@delt/identitet'
import { NOKKELDOMENE, NOKKELNAVN, NOKKELOPPRINNELSER } from '@delt/tilgangsnokkel'

const ROT = fileURLToPath(new URL('../../', import.meta.url))

/** Malen alle e-postene fra Auth bruker: bare koden, ingen lenke. */
export const MALFIL = 'supabase/templates/engangskode.html'

export function lesMal(): string {
  return readFileSync(join(ROT, MALFIL), 'utf8')
}

/**
 * E-postene Auth kan sende. Alle får den samme malen med bare koden, også de
 * appen aldri ber om, så ingen e-post fra Nanomol noen gang har en lenke.
 */
export const EPOSTTYPER = ['magic_link', 'confirmation', 'recovery', 'invite', 'email_change', 'reauthentication'] as const

export type Innstillinger = Record<string, string | number | boolean>

/** Innstillingene uten hemmeligheter og uten kroken. */
export function onskedeInnstillinger(mal = lesMal()): Innstillinger {
  const maler: Innstillinger = {}
  for (const type of EPOSTTYPER) {
    maler[`mailer_subjects_${type}`] = EMNE
    maler[`mailer_templates_${type}_content`] = mal
  }
  return {
    site_url: KANONISK_ADRESSE,
    uri_allow_list: PRODUKSJONSADRESSER.join(','),
    // Lukket: ingen registrering, ingen anonyme økter.
    disable_signup: true,
    external_anonymous_users_enabled: false,
    external_email_enabled: true,
    // Koden.
    mailer_otp_length: KODELENGDE,
    mailer_otp_exp: KODELEVETID_SEKUNDER,
    smtp_max_frequency: NY_KODE_ETTER_SEKUNDER,
    // Begrensningene per IP-adresse (fem minutter) og for hele prosjektet
    // (e-post per time). OUS-brukerne deler én utgående adresse, så grensene
    // per IP er satt for hele sykehuset, ikke for én person.
    rate_limit_otp: 30,
    rate_limit_verify: 30,
    rate_limit_email_sent: 30,
    // En ny adresse må bekreftes fra begge postkassene. Vakten i databasen
    // stopper både det og passord for mennesker uansett (docs/innlogging.md,
    // «Vakten»). Krav om ny autentisering før passordbytte settes ikke: det
    // ville stengt passordbyttet for dem som ennå ikke har en postkasse.
    mailer_secure_email_change_enabled: true,
    // Avsenderen. Nøkkelen (`smtp_pass`) settes for seg.
    smtp_host: 'smtp.resend.com',
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_admin_email: AVSENDER.adresse,
    smtp_sender_name: AVSENDER.navn,
    ...maler,
  }
}

/** Kroken, som slås på når funksjonen finnes i databasen. */
export const KROKINNSTILLINGER: Innstillinger = {
  hook_custom_access_token_enabled: true,
  hook_custom_access_token_uri: KROK,
}

/**
 * Tilgangsnøklene (passkeys) i Auth (#736, #779, docs/tilgangsnokler.md).
 * Legges inn bare med `--tilgangsnokler`, når vaktene finnes i databasen;
 * databasen avgjør fortsatt hvem som får bruke dem.
 * Domenet står fast: byttes det, slutter alle nøklene å virke.
 */
export const NOKKELINNSTILLINGER: Innstillinger = {
  passkey_enabled: true,
  webauthn_rp_display_name: NOKKELNAVN,
  webauthn_rp_id: NOKKELDOMENE,
  webauthn_rp_origins: NOKKELOPPRINNELSER.join(','),
}

/**
 * Innstillingene for valgene. Tilgangsnøklene tar alltid med kroken: det er
 * kroken som avviser nøkkelinnlogging for alle som ikke kan bruke nøkler
 * (`intern.kan_bruke_tilgangsnokler`), og som slutter å fornye nøkkeløktene
 * når piloten slås av eller medlemskapet avsluttes.
 */
export function valgteInnstillinger(valg: { krok?: boolean; tilgangsnokler?: boolean }, mal = lesMal()): Innstillinger {
  return {
    ...onskedeInnstillinger(mal),
    ...(valg.krok || valg.tilgangsnokler ? KROKINNSTILLINGER : {}),
    ...(valg.tilgangsnokler ? NOKKELINNSTILLINGER : {}),
  }
}

/**
 * Hvorfor tilgangsnøklene ikke kan slås på i Auth nå, eller `null`: kroken
 * må alt være på (eller slås på i samme kjøring, `--krok`), ellers ville
 * hvem som helst med en nøkkel kunne logge inn.
 */
export function nokkelhindring(faktisk: Record<string, unknown>, medKrok: boolean): string | null {
  if (medKrok || avvik(KROKINNSTILLINGER, faktisk).length === 0) return null
  return 'Innloggingskroken er ikke på i Auth. Tilgangsnøklene slås bare på sammen med den (--krok).'
}

/** Nøklene med en annen verdi i produksjonen enn ønsket, med begge verdiene. */
export function avvik(onsket: Innstillinger, faktisk: Record<string, unknown>): { nokkel: string; onsket: unknown; faktisk: unknown }[] {
  const ut: { nokkel: string; onsket: unknown; faktisk: unknown }[] = []
  for (const [nokkel, verdi] of Object.entries(onsket)) {
    const naa = faktisk[nokkel]
    const lik = typeof verdi === 'number' ? Number(naa) === verdi : String(naa ?? '') === String(verdi)
    if (!lik) ut.push({ nokkel, onsket: verdi, faktisk: naa })
  }
  return ut
}
