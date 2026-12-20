/**
 * Øyeblikksbildet av databasefunksjonene (#1116, docs/migrasjoner.md,
 * «Øyeblikksbildet av funksjonene»): den gjeldende definisjonen av hver
 * funksjon, én fil per skjema i `supabase/funksjoner/`, slik en database bygd
 * av migrasjonene har den.
 *
 * Migrasjonene legges bare til, så en funksjon som er endret ni ganger, står
 * i ni filer, og en PR som endrer den, viser hele den nye definisjonen. I
 * bildet står hver funksjon én gang, og diffen viser bare linjene som er
 * endret. Det lages av `npm run db:bilde`, og `funksjonsbilde.test.ts` feiler
 * når det ikke stemmer med migrasjonene.
 */
import type { PGlite } from '@electric-sql/pglite'

/** Mappen bildet står i, fra roten av repoet. */
export const BILDEMAPPE = 'supabase/funksjoner'

/** Kommandoen som lager bildet. */
export const BILDEKOMMANDO = 'npm run db:bilde'

interface Rad {
  skjema: string
  signatur: string
  definisjon: string
}

/**
 * Funksjonene og prosedyrene med definisjonen, ordnet etter skjema, navn og
 * argumenter. Det en utvidelse eier, er ikke migrasjonenes og står utenfor.
 */
const FUNKSJONER = `
  select n.nspname as skjema,
         p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signatur,
         pg_get_functiondef(p.oid) as definisjon
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p')
    and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  order by n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)`

const hode = (skjema: string) =>
  [
    `-- Funksjonene i skjemaet ${skjema}, slik migrasjonene gir dem: den gjeldende`,
    `-- definisjonen av hver, én gang. Generert av \`${BILDEKOMMANDO}\`; endres med en`,
    '-- ny migrasjon, aldri her (docs/migrasjoner.md, «Øyeblikksbildet av funksjonene»).',
    '',
  ].join('\n')

/**
 * Bildet av funksjonene i `db`, som filnavn → innhold. Funksjonene `grunnlag`
 * har før migrasjonene (det testdatabasen gjenskaper av Supabase), er ikke
 * migrasjonenes og står utenfor.
 */
export async function funksjonsbilde(db: PGlite, grunnlag: PGlite): Promise<Map<string, string>> {
  const fra = (await grunnlag.query<Rad>(FUNKSJONER)).rows
  const forut = new Set(fra.map((r) => `${r.skjema}.${r.signatur}`))
  const filer = new Map<string, string[]>()
  for (const r of (await db.query<Rad>(FUNKSJONER)).rows) {
    if (forut.has(`${r.skjema}.${r.signatur}`)) continue
    const fil = `${r.skjema}.sql`
    if (!filer.has(fil)) filer.set(fil, [hode(r.skjema)])
    filer.get(fil)!.push(`${r.definisjon.trimEnd()};\n`)
  }
  return new Map([...filer].map(([fil, deler]) => [fil, deler.join('\n')]))
}
