/**
 * Katalogvaktene fra P1.1 (docs/ousfar-nasjonal-p0-kartlegging.md §6.4):
 * det databasen faktisk gir nettleseren tilgang til, lest ut av
 * Postgres-katalogen. `tilgangskatalog.test.ts` bruker dem mot databasen
 * bygd av migrasjonene, og mot en database der et hull er laget med vilje.
 */
import type { PGlite } from '@electric-sql/pglite'
import { FUNKSJONSKONTROLLER, type Kontroll } from '../data/funksjonskontroller'

/** Rollene nettleseren kan opptre som. */
const NETTLESERROLLER = ['anon', 'authenticated'] as const

/**
 * Skjemaene Postgres og Supabase eier selv. De følger ikke migrasjonene her,
 * og vaktene gjelder dem ikke.
 */
const PLATTFORMSKJEMA = ['pg_catalog', 'information_schema', 'auth', 'storage', 'extensions', 'graphql', 'realtime']

/** Prosjektets skjemaer som en av nettleserrollene har `usage` på (i dag bare `public`). */
const NETTLESERSKJEMA = /* sql */ `
  select n.oid from pg_namespace n
  where n.nspname not like 'pg\\_%'
    and n.nspname not in (${PLATTFORMSKJEMA.map((s) => `'${s}'`).join(', ')})
    and (${NETTLESERROLLER.map((r) => `has_schema_privilege('${r}', n.oid, 'usage')`).join(' or ')})
`

/** Tabeller (også partisjonerte) uten radsikkerhet i skjemaene nettleseren når. */
export async function tabellerUtenRadsikkerhet(db: PGlite): Promise<string[]> {
  const { rows } = await db.query<{ tabell: string }>(
    `select c.oid::regclass::text as tabell from pg_class c
     where c.relnamespace in (${NETTLESERSKJEMA}) and c.relkind in ('r', 'p') and not c.relrowsecurity
     order by 1`,
  )
  return rows.map((r) => r.tabell)
}

/** Visninger som kjører som eieren, og dermed forbi radsikkerheten til den innloggede. */
export async function visningerUtenInvoker(db: PGlite): Promise<string[]> {
  const { rows } = await db.query<{ visning: string }>(
    `select c.oid::regclass::text as visning from pg_class c
     where c.relnamespace in (${NETTLESERSKJEMA}) and c.relkind in ('v', 'm')
       and not coalesce('security_invoker=true' = any (c.reloptions), false)
     order by 1`,
  )
  return rows.map((r) => r.visning)
}

/** En funksjon en innlogget eller anonym kan kalle. */
export interface KallbarFunksjon {
  signatur: string
  definer: boolean
  anon: boolean
  utloser: boolean
  kilde: string
}

export async function kallbareFunksjoner(db: PGlite): Promise<KallbarFunksjon[]> {
  const { rows } = await db.query<KallbarFunksjon>(
    `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signatur,
            p.prosecdef as definer,
            has_function_privilege('anon', p.oid, 'execute') as anon,
            p.prorettype = 'trigger'::regtype as utloser,
            p.prosrc as kilde
     from pg_proc p
     where p.pronamespace in (${NETTLESERSKJEMA}) and p.prokind in ('f', 'p')
       and (${NETTLESERROLLER.map((r) => `has_function_privilege('${r}', p.oid, 'execute')`).join(' or ')})
     order by 1`,
  )
  return rows
}

const KALLER_ADMINKONTROLL = /\b(er_admin|krev_admin|krev_idevalg_admin|admin_aktor|opprett_objekt|er_systemarkitekt|krev_systemarkitekt)\s*\(/
const KALLER_REGISTERKONTROLL = /\bkrev_registerbruker\s*\(/
const BRUKER_INNLOGGET = /\bauth\s*\.\s*uid\s*\(/
/**
 * Krever systemarkitekt: idéene og oppgavene gjennom porten (D8), og
 * systemrettighetene gjennom `intern.krev_systemarkitekt` eller kuratoren
 * (`kuratering.admin_aktor`) (P2d).
 */
const KALLER_SYSTEMARKITEKTKONTROLL = /\b(er_systemarkitekt|krev_idevalg_admin|krev_systemarkitekt|admin_aktor)\s*\(/

/**
 * De felles hjelperne for rekkevidde per fagmiljø (docs/fagmiljoer.md,
 * «Hjelperne for tilgang per fagmiljø»). En funksjon erklært `rekkevidde` må
 * kalle minst én av dem selv. Nye hjelpere som bygger på dem, føres opp her.
 */
export const REKKEVIDDEHJELPERE = [
  'kan_lese_omfang',
  'er_medlem_i',
  'er_lokal_admin_i',
  // #572: eget aktivt medlemskap, uten systemarkitektunntak (supabase/migrations/*_eget_medlemskap.sql).
  'er_eget_medlem_i',
  // P2b: diskusjonene (supabase/migrations/*_samhandling_per_fagmiljo.sql).
  'kan_lese_diskusjonsside',
  'lesbar_diskusjon',
  'krev_moderering',
  // P2c: profilene (supabase/migrations/*_profiler_dataminimering.sql).
  'synlige_profiler',
  // P2a: rettigheten per objekt, bygd på de tre over.
  'kan_lese_objekt',
  'kan_endre_omfang',
  'kan_endre_objekt',
  'krev_endringsrett',
  // P2a: porten til endringene i faginnholdet, og opprettingen gjennom den.
  'har_endringsrett_noe',
  'krev_redaktor',
  'opprett_objekt',
  // P4b: arbeidskonteksten, det ene fagmiljøet fortolkningen gjelder for brukeren.
  'arbeidsfagmiljo',
  // P6: trådene og varslene med gruppen (supabase/migrations/*_grupper.sql).
  'kan_lese_samhandling',
  // #970: det samme med rekkevidden, også Personal (supabase/migrations/*_personal_diskusjoner.sql).
  'kan_lese_rekkevidde',
  // P5: hvem som behandler forslag til en ressurs (supabase/migrations/*_p5_ressurser.sql).
  'kan_behandle_forslag',
  'har_ressursmyndighet',
  // P5 tråd A: om redaktøransvaret dekker et objekt (supabase/migrations/*_redaktoransvar.sql).
  'redaktoransvar_dekker',
  // P5 B: hvem som ser et forslag, og forslagsstillerens eget (supabase/migrations/*_p5_endringsforslag.sql).
  'kan_se_forslag',
  'eget_forslag',
  // P5 C: forslaget den innloggede behandler (supabase/migrations/*_p5_forslagsbehandling.sql).
  'krev_forslag_til_behandling',
  // P6b: idéene og oppgavene i gruppene (supabase/migrations/*_gruppeideer_og_gruppeoppgaver.sql).
  'kan_lese_gruppe',
  'kan_moderere_gruppe',
  'kan_bidra_i_gruppe',
  'kan_lese_ide',
  'krev_idebehandling',
  'las_gruppe_for_samhandling',
  'las_gruppeoppgave',
  // P7 tråd A: gruppechatten (supabase/migrations/*_gruppechat.sql).
  'krev_gruppechat',
  'krev_gruppemelding',
  'las_gruppechat',
  // #1259: chatten i gruppene og fagmiljøene (supabase/migrations/*_fagmiljochat.sql).
  'kan_lese_gruppechat',
  'kan_skrive_i_gruppechat',
  // Nanomeldingene (supabase/migrations/*_nanomeldinger.sql).
  'kan_lese_nanosamtale',
  'krev_nanosamtale',
  'krev_nanomelding',
  'las_nanosamtale',
] as const
const KALLER_REKKEVIDDEKONTROLL = new RegExp(
  `\\bintern\\s*\\.\\s*(${REKKEVIDDEHJELPERE.join('|')})\\s*\\(|\\bmine_(lesbare|egne)_fagmiljoer\\s*\\(`,
)

/**
 * Det innloggingssiden får lese uten innlogging: innloggingsmodusen, om
 * piloten med tilgangsnøkler står på, og om innloggingen med mobilen gjør
 * det. Ingenting om noen konto.
 */
const INNLOGGINGSSIDENS_OPPSLAG = /^\s*select\s+intern\s*\.\s*(innloggingsmodus|tilgangsnokkel_pilot|mobilinnlogging_pa)\s*\(\s*\)\s*;?\s*$/i

/** PC-ens del av innloggingen med mobilen: hele funksjonen er kallet videre til `intern`. */
const MOBILINNLOGGINGEN = /^\s*select\s+\*\s+from\s+intern\s*\.\s*mobilinnlogging_(start|status)\s*\(\s*\w+\s*,\s*\w+\s*\)\s*;?\s*$/i
/** Mobilens oppslag av koden: det samme kallet videre, for den innloggede. */
const MOBILENS_OPPSLAG = /^\s*select\s+\*\s+from\s+intern\s*\.\s*mobilinnlogging_foresporsel\s*\(\s*\(\s*select\s+auth\s*\.\s*uid\s*\(\s*\)\s*\)\s*,\s*\w+\s*\)\s*;?\s*$/i

/** Det som må stemme med funksjonen for at kontrollen den er erklært med, kan være riktig. */
function kontrollFeil(f: KallbarFunksjon, kontroll: Kontroll): string | null {
  if (f.anon && kontroll !== 'offentlig' && kontroll !== 'utloser' && kontroll !== 'innloggingsside' && kontroll !== 'mobilinnlogging') return 'kan kalles uten innlogging'
  switch (kontroll) {
    case 'mobilinnlogging':
      if (!f.definer) return 'er ikke security definer'
      return MOBILINNLOGGINGEN.test(f.kilde) || (!f.anon && MOBILENS_OPPSLAG.test(f.kilde)) ? null : 'gjør noe annet enn å sende kallet videre til intern.mobilinnlogging_*'
    case 'innloggingsside':
      if (!f.definer) return 'er ikke security definer'
      // Hele funksjonen er oppslaget i én av innstillingene; noe mer, og den må erklæres annerledes.
      return INNLOGGINGSSIDENS_OPPSLAG.test(f.kilde) ? null : 'gir noe annet enn en innstilling for innloggingssiden'
    case 'utloser':
      return f.utloser ? null : 'er ingen utløserfunksjon'
    case 'offentlig':
    case 'radsikkerhet':
      return f.definer ? 'er security definer og går forbi radsikkerheten' : null
    case 'admin':
    case 'admin-utvidet':
      if (!f.definer) return 'er ikke security definer'
      return KALLER_ADMINKONTROLL.test(f.kilde) ? null : 'kaller ingen adminkontroll'
    case 'stoffregister':
      if (!f.definer) return 'er ikke security definer'
      return KALLER_REGISTERKONTROLL.test(f.kilde) ? null : 'krever ikke rett til å endre stoffregisteret'
    case 'eier':
      if (!f.definer) return 'er ikke security definer'
      return BRUKER_INNLOGGET.test(f.kilde) ? null : 'ser ikke på den innloggede'
    case 'kontomyndighet':
      if (!f.definer) return 'er ikke security definer'
      if (!BRUKER_INNLOGGET.test(f.kilde)) return 'ser ikke på den innloggede'
      // Direkte, eller gjennom kravet som kaster avslaget (`intern.krev_myndighet_over`).
      return /\bintern\s*\.\s*(kontoavslag|krev_myndighet_over)\s*\(/.test(f.kilde) ? null : 'bruker ikke intern.kontoavslag'
    case 'medlemskapsmyndighet':
      if (!f.definer) return 'er ikke security definer'
      if (!BRUKER_INNLOGGET.test(f.kilde)) return 'ser ikke på den innloggede'
      // Direkte, eller gjennom operasjonen som gjør det (`intern.gi_medlemskap`).
      return /\bintern\s*\.\s*(medlemskapsavslag|krev_medlemskapsmyndighet|gi_medlemskap)\s*\(/.test(f.kilde)
        ? null
        : 'bruker ikke intern.medlemskapsavslag'
    case 'redaktormyndighet':
      if (!f.definer) return 'er ikke security definer'
      if (!BRUKER_INNLOGGET.test(f.kilde)) return 'ser ikke på den innloggede'
      return /\bintern\s*\.\s*kan_administrere_redaktoransvar\s*\(/.test(f.kilde)
        ? null
        : 'bruker ikke intern.kan_administrere_redaktoransvar'
    case 'gruppemyndighet':
      if (!f.definer) return 'er ikke security definer'
      if (!BRUKER_INNLOGGET.test(f.kilde)) return 'ser ikke på den innloggede'
      // Direkte, eller gjennom låsen som også kontrollerer at gruppen kan ses (`intern.las_gruppe`).
      return /\bintern\s*\.\s*(gruppeavslag|krev_gruppemyndighet|gruppeopprettelsesavslag|las_gruppe)\s*\(/.test(f.kilde)
        ? null
        : 'bruker ikke intern.gruppeavslag'
    case 'stillingsmyndighet':
      if (!f.definer) return 'er ikke security definer'
      if (!BRUKER_INNLOGGET.test(f.kilde)) return 'ser ikke på den innloggede'
      return /\bintern\s*\.\s*stillingsavslag\s*\(/.test(f.kilde) ? null : 'bruker ikke intern.stillingsavslag'
    case 'rekkevidde':
      if (!f.definer) return 'er ikke security definer'
      return KALLER_REKKEVIDDEKONTROLL.test(f.kilde) ? null : 'kaller ingen av hjelperne for rekkevidde'
    case 'direktemelding':
      if (!f.definer) return 'er ikke security definer'
      if (KALLER_SYSTEMARKITEKTKONTROLL.test(f.kilde) || KALLER_ADMINKONTROLL.test(f.kilde)) return 'gir systemarkitekter eller administratorer noe ekstra'
      return /\bintern\s*\.\s*krev_direktemeldinger\s*\(/.test(f.kilde) ? null : 'bruker ikke intern.krev_direktemeldinger'
    case 'personal':
      if (!f.definer) return 'er ikke security definer'
      if (KALLER_SYSTEMARKITEKTKONTROLL.test(f.kilde) || KALLER_ADMINKONTROLL.test(f.kilde)) return 'gir systemarkitekter eller administratorer noe ekstra'
      return /\bpersonal\s*\.\s*krev_(?:skrive)?tilgang\s*\(/.test(f.kilde) ? null : 'bruker ikke personal.krev_tilgang'
    case 'systemarkitekt':
      if (!f.definer) return 'er ikke security definer'
      return KALLER_SYSTEMARKITEKTKONTROLL.test(f.kilde) ? null : 'krever ingen systemarkitekt'
    case 'innlogget':
    case 'felles-lesing':
      return f.definer ? null : 'er ikke security definer'
  }
}

/**
 * Avvikene mellom funksjonene nettleseren kan kalle og erklæringene: nye
 * funksjoner uten erklæring, erklæringer for funksjoner som ikke finnes, og
 * erklæringer som ikke kan stemme. Tom når alt stemmer.
 */
export function avvikFraErklaeringene(
  funksjoner: readonly KallbarFunksjon[],
  erklaert: Readonly<Record<string, Kontroll>> = FUNKSJONSKONTROLLER,
): string[] {
  const avvik: string[] = []
  const finnes = new Set(funksjoner.map((f) => f.signatur))
  for (const f of funksjoner) {
    const kontroll = erklaert[f.signatur]
    if (!kontroll) {
      avvik.push(`${f.signatur}: kan kalles fra nettleseren, men har ingen erklært kontroll`)
      continue
    }
    const feil = kontrollFeil(f, kontroll)
    if (feil) avvik.push(`${f.signatur}: erklært «${kontroll}», men ${feil}`)
  }
  for (const signatur of Object.keys(erklaert)) {
    if (!finnes.has(signatur)) avvik.push(`${signatur}: erklært, men kan ikke kalles fra nettleseren`)
  }
  return avvik
}
