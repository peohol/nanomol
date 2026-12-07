/**
 * Auth-innstillingene for engangskoden (#731): produksjonens innstillinger
 * (`src/drift/authInnstillinger.ts`), det lokale oppsettet
 * (`supabase/config.toml`), appen (`@delt/engangskode`) og e-postmalen må
 * være enige.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AVSENDER, AVSENDERDOMENE, EMNE, KODELENGDE, KODELEVETID_SEKUNDER, KROK, NY_KODE_ETTER_SEKUNDER, erHelKode, renKode } from '@delt/engangskode'
import { KANONISK_ADRESSE, PRODUKSJONSADRESSER } from '@delt/identitet'
import { NOKKELDOMENE, NOKKELOPPRINNELSER, LOKALT_NOKKELDOMENE } from '@delt/tilgangsnokkel'
import {
  EPOSTTYPER,
  KROKINNSTILLINGER,
  MALFIL,
  NOKKELINNSTILLINGER,
  avvik,
  lesMal,
  nokkelhindring,
  onskedeInnstillinger,
  valgteInnstillinger,
} from '../drift/authInnstillinger'

const ROT = join(__dirname, '../..')
const oppsett = readFileSync(join(ROT, 'supabase/config.toml'), 'utf8')
const mal = lesMal()

/** Verdien til `nokkel` i seksjonen `[seksjon]` i config.toml. */
function verdi(seksjon: string, nokkel: string): string | undefined {
  const start = oppsett.indexOf(`[${seksjon}]\n`)
  if (start === -1) return undefined
  const resten = oppsett.slice(start + seksjon.length + 3)
  const slutt = resten.search(/^\[/m)
  const del = slutt === -1 ? resten : resten.slice(0, slutt)
  return new RegExp(`^${nokkel} = (.+)$`, 'm').exec(del)?.[1]?.replace(/^"|"$/g, '')
}

describe('det lokale oppsettet og produksjonen', () => {
  const onsket = onskedeInnstillinger()

  it('har den samme koden: lengde, levetid og ventetid før en ny kode', () => {
    expect(verdi('auth.email', 'otp_length')).toBe(String(KODELENGDE))
    expect(verdi('auth.email', 'otp_expiry')).toBe(String(KODELEVETID_SEKUNDER))
    expect(verdi('auth.email', 'max_frequency')).toBe(`${NY_KODE_ETTER_SEKUNDER}s`)
    expect(onsket).toMatchObject({ mailer_otp_length: KODELENGDE, mailer_otp_exp: KODELEVETID_SEKUNDER, smtp_max_frequency: NY_KODE_ETTER_SEKUNDER })
  })

  it('har de samme begrensningene', () => {
    expect(verdi('auth.rate_limit', 'email_sent')).toBe(String(onsket.rate_limit_email_sent))
    expect(verdi('auth.rate_limit', 'sign_in_sign_ups')).toBe(String(onsket.rate_limit_otp))
    expect(verdi('auth.rate_limit', 'token_verifications')).toBe(String(onsket.rate_limit_verify))
  })

  it('bruker malen og emnet for alle e-postene Auth kan sende', () => {
    for (const type of EPOSTTYPER) {
      expect(verdi(`auth.email.template.${type}`, 'subject')).toBe(EMNE)
      expect(verdi(`auth.email.template.${type}`, 'content_path')).toBe(`./${MALFIL}`)
      expect(onsket[`mailer_subjects_${type}`]).toBe(EMNE)
      expect(onsket[`mailer_templates_${type}_content`]).toBe(mal)
    }
  })

  it('har kroken, adressene og stengt registrering', () => {
    expect(verdi('auth.hook.custom_access_token', 'enabled')).toBe('true')
    expect(verdi('auth.hook.custom_access_token', 'uri')).toBe(KROK)
    expect(KROKINNSTILLINGER).toEqual({ hook_custom_access_token_enabled: true, hook_custom_access_token_uri: KROK })
    expect(verdi('auth', 'site_url')).toBe(KANONISK_ADRESSE)
    expect(onsket.site_url).toBe(KANONISK_ADRESSE)
    expect(String(onsket.uri_allow_list).split(',')).toEqual([...PRODUKSJONSADRESSER])
    expect(onsket).toMatchObject({ disable_signup: true, external_anonymous_users_enabled: false })
    expect(verdi('auth', 'enable_signup')).toBe('false')
  })

  it('binder tilgangsnøklene til nanomol.no i produksjonen og til localhost lokalt', () => {
    expect(NOKKELDOMENE).toBe('nanomol.no')
    expect(NOKKELOPPRINNELSER).toEqual(['https://nanomol.no'])
    expect(NOKKELINNSTILLINGER).toEqual({
      passkey_enabled: true,
      webauthn_rp_display_name: 'Nanomol',
      webauthn_rp_id: 'nanomol.no',
      webauthn_rp_origins: 'https://nanomol.no',
    })
    // Ingen forhåndsvisninger, ingen gamle adresser og ingen lokale adresser i produksjonen.
    expect(String(NOKKELINNSTILLINGER.webauthn_rp_origins)).not.toMatch(/vercel|localhost|127\.0\.0\.1|http:/)
    expect(Object.keys(onsket).some((k) => k.startsWith('passkey') || k.startsWith('webauthn'))).toBe(false)
    expect(verdi('auth.passkey', 'enabled')).toBe('true')
    expect(verdi('auth.webauthn', 'rp_id')).toBe(LOKALT_NOKKELDOMENE)
    expect(verdi('auth.webauthn', 'rp_display_name')).toBe(NOKKELINNSTILLINGER.webauthn_rp_display_name)
  })

  it('slår bare på tilgangsnøklene sammen med kroken, og krever at den er på i Auth', () => {
    expect(valgteInnstillinger({}, mal)).toEqual(onsket)
    expect(valgteInnstillinger({ krok: true }, mal)).toEqual({ ...onsket, ...KROKINNSTILLINGER })
    // Kontrollen etter endringen krever da også kroken.
    expect(valgteInnstillinger({ tilgangsnokler: true }, mal)).toEqual({ ...onsket, ...KROKINNSTILLINGER, ...NOKKELINNSTILLINGER })
    const krokPaa = { ...KROKINNSTILLINGER }
    expect(nokkelhindring(krokPaa, false)).toBeNull()
    expect(nokkelhindring({ ...krokPaa, hook_custom_access_token_enabled: false }, false)).toMatch(/kroken er ikke på/i)
    expect(nokkelhindring({ ...krokPaa, hook_custom_access_token_uri: 'pg-functions://postgres/public/annen_krok' }, false)).toMatch(/kroken er ikke på/i)
    expect(nokkelhindring({}, false)).toMatch(/kroken er ikke på/i)
    // Slås kroken på i samme kjøring, er det i orden.
    expect(nokkelhindring({}, true)).toBeNull()
  })

  it('sender fra Nanomol gjennom Resend, uten nøkkelen', () => {
    expect(onsket).toMatchObject({
      smtp_host: 'smtp.resend.com',
      smtp_user: 'resend',
      smtp_admin_email: AVSENDER.adresse,
      smtp_sender_name: AVSENDER.navn,
    })
    expect(Object.keys(onsket)).not.toContain('smtp_pass')
    expect(AVSENDER).toEqual({ navn: 'Nanomol', adresse: `noreply@${AVSENDERDOMENE}` })
  })
})

describe('e-postmalen', () => {
  it('viser koden og ingen lenke', () => {
    expect(mal).toContain('{{ .Token }}')
    expect(mal).not.toMatch(/href|ConfirmationURL|TokenHash|RedirectTo|SiteURL|https?:/i)
  })

  it('sier hvor lenge koden virker, som Auth er satt opp', () => {
    expect(mal).toContain(`i ${KODELEVETID_SEKUNDER / 60} minutter`)
  })

  it('er på norsk og har ikke koden i emnet', () => {
    expect(mal).toContain('lang="nb"')
    expect(EMNE).not.toContain('{{')
  })
})

describe('koden i appen', () => {
  it('tåler mellomrom og bindestreker fra innliming, og krever alle sifrene', () => {
    expect(renKode(' 1234 5678 ')).toBe('12345678')
    expect(renKode('1234-5678')).toBe('12345678')
    expect(erHelKode('12345678')).toBe(true)
    expect(erHelKode('1234567')).toBe(false)
    expect(erHelKode('1234567a')).toBe(false)
  })
})

describe('sammenligningen med produksjonen', () => {
  it('finner bare det som avviker, og tåler tall som tekst', () => {
    expect(avvik({ a: 1, b: 'x', c: true }, { a: '1', b: 'x', c: true })).toEqual([])
    expect(avvik({ a: 1, b: 'x', c: true }, { a: 2, c: false })).toEqual([
      { nokkel: 'a', onsket: 1, faktisk: 2 },
      { nokkel: 'b', onsket: 'x', faktisk: undefined },
      { nokkel: 'c', onsket: true, faktisk: false },
    ])
  })
})
