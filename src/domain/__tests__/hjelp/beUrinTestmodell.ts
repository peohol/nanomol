import {
  godkjennBeUrinProfilmodell,
  type BeUrinProfil,
  type BeUrinProfilmodell,
  type GodkjentBeUrinProfilmodell,
} from '../../beUrinModell'
import type { Kurve } from '../../thcKurver'

/**
 * Modellene testene av benzoylekgonin i urin bruker. Bare for testene.
 *
 * Kurvene er bestillingens (#562), med alle oppgitte sifre: de er klinikerens
 * premiss og står her så testene prøver de virkelige profilene. Alt annet er
 * SYNTETISK og ikke bekreftet: enhetene, kvotientfaktoren og CV-ene. De skal
 * aldri brukes som klinisk konfigurasjon (docs/benzoylekgonin-urin.md).
 * Marginene og z er de samme som THC-syremodulens publiserte.
 */

/** C1(t) og C2(t) slik bestillingen oppgir dem: de to bieksponentielle profilene. */
export const BESTILTE_KURVER: [Kurve & { navn: string }, Kurve & { navn: string }] = [
  { navn: 'Utskillelsesprofil 1', a1: 107.189780, k1: 0.07822197, a2: 3.879389, k2: 0.00796211 },
  { navn: 'Utskillelsesprofil 2', a1: 115.772143, k1: 0.408875962, a2: 4.569599, k2: 0.015911821 },
]

/** Sikkerhetsmarginene: ingen, 90 % og 99 %, med z fra THC-syreregelsettet. */
export const MARGINER = [
  { margin: 0.5, z: 0 },
  { margin: 0.9, z: -1.2815515655446008 },
  { margin: 0.99, z: -2.3263478740408408 },
]

/**
 * Form-1-modellen som var aktivert i OUS Klinisk farmakologi fra #562 til
 * #570 (20261124143000_be_urin_aktivering.sql): bestillingens kurver, uten
 * enheter, med måleusikkerheten fra THC-syreregelsettet. Appen kjenner ikke
 * lenger form 1 (#1082); testene viser at den da ikke fortolker med den.
 */
export const FORM1_AKTIVERT = {
  versjon: 'ous-kf-2026-11-24',
  enheter: { benzoylekgonin: '', kreatinin: '', kvotient: '' },
  kvotientfaktor: 1,
  kurver: BESTILTE_KURVER,
  maleusikkerhet: { cv_benzoylekgonin: 0.2, cv_kreatinin: 0.05 },
  sikkerhetsmarginer: MARGINER,
  standard_sikkerhetsmargin: 0.9,
}

/* --- Fem profiler (#570) ------------------------------------------------- */

/**
 * De fem profilene slik #570 oppgir dem, med alle sifre: k for de to
 * litteraturprofilene er 24·ln 2 / t½ (7 h og 35 h), moderat er den lokale
 * regresjonen (bare de avledede parametrene; rådataene står ikke i repoet), og
 * de to bieksponentielle er uendret fra #562.
 */
export const BESTILTE_PROFILER: BeUrinProfil[] = [
  { id: 'enkeltinntak', type: 'mono', a: 1, k: 2.3765046190626693 },
  { id: 'gjentatte_doser', type: 'mono', a: 1, k: 0.47530092381253386 },
  { id: 'moderat', type: 'mono', a: 267.2691490332445, k: 0.2891162303589332 },
  ...(['bi_a', 'bi_b'] as const).map((id, i): BeUrinProfil => {
    const { a1, k1, a2, k2 } = BESTILTE_KURVER[i]!
    return { id, type: 'bi', a1, k1, a2, k2 }
  }),
]

/**
 * En modell av form 2 med profilene, enhetene og måleusikkerheten fra #570
 * (CV 0,2 og 0,05, som THC-syreregelsettet). Bare for testene; den kliniske
 * modellen legges inn av aktiveringen.
 */
export const PROFILMODELL: BeUrinProfilmodell = {
  form: 2,
  versjon: 'syntetisk-test-2',
  enheter: { benzoylekgonin: 'nmol/L', kreatinin: 'mmol/L', kvotient: 'nmol/mmol' },
  kvotientfaktor: 1,
  profiler: BESTILTE_PROFILER,
  maleusikkerhet: { cv_benzoylekgonin: 0.2, cv_kreatinin: 0.05 },
  sikkerhetsmarginer: MARGINER,
  standard_sikkerhetsmargin: 0.9,
}

/** Modellen av form 2 godkjent, med det som er overstyrt, eller en feil i testen. */
export function godkjentProfilmodell(overstyr: Partial<BeUrinProfilmodell> = {}): GodkjentBeUrinProfilmodell {
  const r = godkjennBeUrinProfilmodell({ ...PROFILMODELL, ...overstyr })
  if (!r.ok) throw new Error(r.feil.join(' '))
  return r.modell
}

/** Profilene med én byttet ut. */
export function medProfil(profil: BeUrinProfil, profiler: BeUrinProfil[] = BESTILTE_PROFILER): BeUrinProfil[] {
  return profiler.map((p) => (p.id === profil.id ? profil : p))
}
