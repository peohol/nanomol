/**
 * De felles hjelperne for tilgang per fagmiljø (P2a–d,
 * `supabase/migrations/20261114113500_rettighetshjelpere.sql`,
 * docs/fagmiljoer.md «Hjelperne for tilgang per fagmiljø»), prøvd for hver
 * person i persongalleriet mot begge fagmiljøene. Hjelperne for eget
 * medlemskap uten systemarkitektunntak (#572,
 * `supabase/migrations/20261127190000_eget_medlemskap.sql`) står for seg, og
 * sist kommer hjelperne som kalles per rad og derfor er skrevet i plpgsql
 * (#1077, `supabase/migrations/20261220073500_tilgangshjelpere_plpgsql.sql` og
 * `20261220113742_funksjonsbryterhjelpere_plpgsql.sql`).
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  aktiveI,
  byggPersongalleri,
  gjorTilSystemarkitekt,
  harTilgang,
  opprettFagmiljo,
  PERSONER,
  type Fagmiljo,
  type Person,
  type Persongalleri,
} from './hjelp/persongalleri'
import { nyDatabase, opprettBruker, som } from './hjelp/testdatabase'

let db: PGlite
let galleri: Persongalleri

beforeAll(async () => {
  db = await nyDatabase()
  galleri = await byggPersongalleri(db)
}, 120_000)

afterAll(async () => {
  await db.close()
})

const PERSONLISTE = Object.keys(PERSONER) as Person[]

/** Fagmiljøene personen er aktivt medlem av etter definisjonen i galleriet, eller begge for en systemarkitekt. */
function medlemI(p: Person): Fagmiljo[] {
  const def = PERSONER[p] as (typeof PERSONER)[Person] & { systemarkitekt?: boolean; ogsaAktivI?: readonly Fagmiljo[] }
  if (def.systemarkitekt) return ['A', 'B']
  return [...(def.primaer ? [def.primaer] : []), ...(def.ogsaAktivI ?? [])].sort()
}

/** Fagmiljøene personen administrerer, eller begge for en systemarkitekt. */
function adminI(p: Person): Fagmiljo[] {
  const def = PERSONER[p] as (typeof PERSONER)[Person] & { systemarkitekt?: boolean; lokalAdminI?: readonly Fagmiljo[] }
  if (def.systemarkitekt) return ['A', 'B']
  return [...(def.lokalAdminI ?? [])]
}

const svar = async (sql: string, parametre: unknown[]): Promise<unknown> =>
  Object.values((await db.query<Record<string, unknown>>(sql, parametre)).rows[0]!)[0]

describe('intern.er_medlem_i og intern.er_lokal_admin_i', () => {
  it('svarer etter aktive medlemskap og tildelinger, med systemarkitekten overalt', async () => {
    for (const p of PERSONLISTE) {
      for (const f of ['A', 'B'] as const) {
        const args = [galleri.fagmiljo[f], galleri.id[p]]
        expect(await svar('select intern.er_medlem_i($1, $2)', args), `${p} medlem i ${f}`).toBe(medlemI(p).includes(f))
        expect(await svar('select intern.er_lokal_admin_i($1, $2)', args), `${p} admin i ${f}`).toBe(adminI(p).includes(f))
      }
    }
  })

  it('bruker den innloggede når brukeren ikke er oppgitt, og gir nei uten fagmiljø eller bruker', async () => {
    const { adminA, vanligB } = galleri.id
    const sporsmal = `select intern.er_medlem_i($1) as m, intern.er_lokal_admin_i($1) as a`
    // Kallet gjøres som superbruker med JWT-kravene satt, siden `intern` ikke kan kalles fra nettleseren.
    const somInnlogget = (bruker: string, fagmiljo: string) =>
      db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: bruker, role: 'authenticated' })])
        return (await tx.query<{ m: boolean; a: boolean }>(sporsmal, [fagmiljo])).rows[0]!
      })
    expect(await somInnlogget(adminA, galleri.fagmiljo.A)).toEqual({ m: true, a: true })
    expect(await somInnlogget(adminA, galleri.fagmiljo.B)).toEqual({ m: false, a: false })
    expect(await somInnlogget(vanligB, galleri.fagmiljo.B)).toEqual({ m: true, a: false })
    expect(await svar('select intern.er_medlem_i(null, $1)', [adminA])).toBe(false)
    expect(await svar('select intern.er_medlem_i($1, null)', [galleri.fagmiljo.A])).toBe(false)
    expect(await svar('select intern.er_lokal_admin_i(null, $1)', [adminA])).toBe(false)
    expect(await svar('select intern.er_lokal_admin_i($1)', [galleri.fagmiljo.A])).toBe(false)
  })

  it('teller ikke den gamle adminrollen alene', async () => {
    // tidligereAdmin har rollen, men ingen aktive medlemskap eller tildelinger.
    for (const f of ['A', 'B'] as const) {
      const args = [galleri.fagmiljo[f], galleri.id.tidligereAdmin]
      expect(await svar('select intern.er_lokal_admin_i($1, $2)', args)).toBe(false)
      expect(await svar('select intern.er_medlem_i($1, $2)', args)).toBe(false)
    }
  })
})

describe('intern.kan_lese_omfang', () => {
  it('gir felles til alle med aktivt medlemskap og et fagmiljø bare til medlemmene', async () => {
    for (const p of PERSONLISTE) {
      const aktiv = medlemI(p).length > 0
      expect(await svar(`select intern.kan_lese_omfang('felles', null, $1)`, [galleri.id[p]]), `${p} felles`).toBe(aktiv)
      for (const f of ['A', 'B'] as const) {
        expect(
          await svar(`select intern.kan_lese_omfang('fagmiljo', $1, $2)`, [galleri.fagmiljo[f], galleri.id[p]]),
          `${p} lokalt i ${f}`,
        ).toBe(medlemI(p).includes(f))
      }
    }
  })

  it('gir grupper bare til systemarkitekten, og nei for alt den ikke kjenner', async () => {
    for (const p of PERSONLISTE) {
      const forventet = (PERSONER[p] as { systemarkitekt?: boolean }).systemarkitekt === true
      expect(await svar(`select intern.kan_lese_omfang('gruppe', null, $1)`, [galleri.id[p]]), p).toBe(forventet)
      expect(await svar(`select intern.kan_lese_omfang('ukjent', $1, $2)`, [galleri.fagmiljo.A, galleri.id[p]]), p).toBe(false)
      expect(await svar(`select intern.kan_lese_omfang(null, $1, $2)`, [galleri.fagmiljo.A, galleri.id[p]]), p).toBe(false)
      expect(await svar(`select intern.kan_lese_omfang('fagmiljo', null, $1)`, [galleri.id[p]]), p).toBe(false)
    }
  })
})

describe('funksjonene radsikkerhetsreglene og appen bruker', () => {
  it('gir fagmiljøene den innloggede er aktivt medlem av, alle for en systemarkitekt og ingen uten medlemskap', async () => {
    for (const p of PERSONLISTE) {
      const lesbare = await som(db, galleri.id[p], async (tx) =>
        (await tx.query<{ f: string[] }>('select public.mine_lesbare_fagmiljoer() as f')).rows[0]!.f,
      )
      expect([...lesbare].sort(), p).toEqual(medlemI(p).map((f) => galleri.fagmiljo[f]).sort())
    }
  })

  it('gir sammen med public.mine_administrerte_fagmiljoer og public.er_systemarkitekt den innloggedes egne svar', async () => {
    for (const p of PERSONLISTE) {
      const { adm, sa } = await som(db, galleri.id[p], async (tx) =>
        (await tx.query<{ adm: string[]; sa: boolean }>('select public.mine_administrerte_fagmiljoer() as adm, public.er_systemarkitekt() as sa')).rows[0]!,
      )
      expect([...adm].sort(), p).toEqual(adminI(p).map((f) => galleri.fagmiljo[f]).sort())
      expect(sa, p).toBe((PERSONER[p] as { systemarkitekt?: boolean }).systemarkitekt === true)
    }
  })

  it('tar med et nytt fagmiljø bare for medlemmene og systemarkitekten, og ikke når det er arkivert', async () => {
    const nytt = await opprettFagmiljo(db, { nokkel: 'test-hjelpere-c', navn: 'Testmiljø C', administrator: galleri.id.vanligB })
    const lesbare = (p: Person) =>
      som(db, galleri.id[p], async (tx) => (await tx.query<{ f: string[] }>('select public.mine_lesbare_fagmiljoer() as f')).rows[0]!.f)
    expect(await lesbare('vanligB')).toContain(nytt)
    expect(await lesbare('systemarkitekt')).toContain(nytt)
    expect(await lesbare('vanligA')).not.toContain(nytt)
    expect(await svar('select intern.er_lokal_admin_i($1, $2)', [nytt, galleri.id.vanligB])).toBe(true)

    await db.transaction(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: arkivert fagmiljø (syntetisk)', true)`)
      await tx.query(`update public.fagmiljoer set status = 'arkivert' where id = $1`, [nytt])
    })
    expect(await lesbare('vanligB')).not.toContain(nytt)
    expect(await lesbare('vanligB')).toContain(galleri.fagmiljo.B)
    expect(await svar('select intern.er_medlem_i($1, $2)', [nytt, galleri.id.vanligB])).toBe(false)
    expect(await svar('select intern.er_lokal_admin_i($1, $2)', [nytt, galleri.id.vanligB])).toBe(false)
    // Systemarkitekten ser også det arkiverte (kan lese alt).
    expect(await lesbare('systemarkitekt')).toContain(nytt)
  })

  it('kan ikke kalles uten innlogging, og hjelperne i intern kan ikke kalles fra nettleseren', async () => {
    const feil = async (bruker: string | null, sql: string) =>
      som(db, bruker, (tx) => tx.query(sql)).then(
        () => null,
        (e: { code?: string }) => e.code,
      )
    expect(await feil(null, 'select public.mine_lesbare_fagmiljoer()')).toBe('42501')
    expect(await feil(null, 'select public.mine_administrerte_fagmiljoer()')).toBe('42501')
    expect(await feil(null, 'select public.er_systemarkitekt()')).toBe('42501')
    for (const sql of [
      `select intern.er_medlem_i(gen_random_uuid())`,
      `select intern.kan_lese_omfang('felles', null)`,
      `select intern.er_lokal_admin_i(gen_random_uuid())`,
    ]) {
      expect(await feil(galleri.id.systemarkitekt, sql), sql).toBe('42501')
    }
  })
})

describe('eget medlemskap uten systemarkitektunntak (#572)', () => {
  /** De egne fagmiljøene etter galleriet: bare de aktive medlemskapene, også for systemarkitektene. */
  const egne = (p: Person): Fagmiljo[] => aktiveI(p).sort()
  const egneFagmiljoer = (bruker: string) =>
    som(db, bruker, async (tx) => [...(await tx.query<{ f: string[] }>('select public.mine_egne_fagmiljoer() as f')).rows[0]!.f].sort())

  it('svarer etter de aktive medlemskapene alene, og gir systemarkitekten ingenting der hen ikke er medlem', async () => {
    for (const p of PERSONLISTE) {
      for (const f of ['A', 'B'] as const) {
        const args = [galleri.fagmiljo[f], galleri.id[p]]
        expect(await svar('select intern.er_eget_medlem_i($1, $2)', args), `${p} eget medlem i ${f}`).toBe(egne(p).includes(f))
      }
    }
    // Systemarkitekten er «medlem» av B etter den gamle hjelperen, men ikke selv.
    const sbB = [galleri.fagmiljo.B, galleri.id.systemarkitekt]
    expect(await svar('select intern.er_medlem_i($1, $2)', sbB)).toBe(true)
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', sbB)).toBe(false)
    const aaA = [galleri.fagmiljo.A, galleri.id.arkitektB]
    expect(await svar('select intern.er_lokal_admin_i($1, $2)', aaA)).toBe(true)
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', aaA)).toBe(false)
  })

  it('svarer likt med intern.er_medlem_i for alle som ikke er systemarkitekter', async () => {
    for (const p of PERSONLISTE.filter((p) => (PERSONER[p] as { systemarkitekt?: boolean }).systemarkitekt !== true)) {
      for (const f of ['A', 'B'] as const) {
        const args = [galleri.fagmiljo[f], galleri.id[p]]
        expect(await svar('select intern.er_eget_medlem_i($1, $2)', args), `${p} i ${f}`).toBe(
          await svar('select intern.er_medlem_i($1, $2)', args),
        )
      }
    }
  })

  it('gir den innloggede bare sine egne aktive fagmiljøer, også som systemarkitekt', async () => {
    for (const p of PERSONLISTE) {
      expect(await egneFagmiljoer(galleri.id[p]), p).toEqual(egne(p).map((f) => galleri.fagmiljo[f]).sort())
    }
  })

  it('bruker den innloggede når brukeren ikke er oppgitt, og gir nei uten fagmiljø eller bruker', async () => {
    const somInnlogget = (bruker: string, fagmiljo: string) =>
      db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: bruker, role: 'authenticated' })])
        return (await tx.query<{ e: boolean }>('select intern.er_eget_medlem_i($1) as e', [fagmiljo])).rows[0]!.e
      })
    expect(await somInnlogget(galleri.id.systemarkitekt, galleri.fagmiljo.A)).toBe(true)
    expect(await somInnlogget(galleri.id.systemarkitekt, galleri.fagmiljo.B)).toBe(false)
    expect(await somInnlogget(galleri.id.vanligB, galleri.fagmiljo.B)).toBe(true)
    expect(await svar('select intern.er_eget_medlem_i(null, $1)', [galleri.id.vanligA])).toBe(false)
    expect(await svar('select intern.er_eget_medlem_i($1, null)', [galleri.fagmiljo.A])).toBe(false)
    expect(await svar('select intern.er_eget_medlem_i($1)', [galleri.fagmiljo.A])).toBe(false)
  })

  it('teller ikke et invitert medlemskap, heller ikke for en systemarkitekt', async () => {
    const invitert = await opprettBruker(db, { brukernavn: 'test.invitert572', fornavn: 'Inge', etternavn: 'Invitert', rolle: 'user' })
    const arkitekt = await opprettBruker(db, { brukernavn: 'test.arkitekt572', fornavn: 'Aria', etternavn: 'Arkitekt', rolle: 'user' })
    await gjorTilSystemarkitekt(db, arkitekt)
    await db.transaction(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: invitert medlemskap (syntetisk)', true)`)
      for (const bruker of [invitert, arkitekt]) {
        await tx.query(`insert into public.medlemskap (bruker_id, fagmiljo_id, status) values ($1, $2, 'invitert')`, [bruker, galleri.fagmiljo.B])
      }
    })
    for (const bruker of [invitert, arkitekt]) {
      expect(await svar('select intern.er_eget_medlem_i($1, $2)', [galleri.fagmiljo.B, bruker])).toBe(false)
      expect(await egneFagmiljoer(bruker)).not.toContain(galleri.fagmiljo.B)
    }
    // Systemarkitekten er fortsatt «medlem» etter den gamle hjelperen.
    expect(await svar('select intern.er_medlem_i($1, $2)', [galleri.fagmiljo.B, arkitekt])).toBe(true)
  })

  it('teller ikke et arkivert fagmiljø, og ikke et avsluttet medlemskap', async () => {
    const nytt = await opprettFagmiljo(db, { nokkel: 'test-eget-d', navn: 'Testmiljø D', administrator: galleri.id.arkitektB })
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', [nytt, galleri.id.arkitektB])).toBe(true)
    expect(await egneFagmiljoer(galleri.id.arkitektB)).toContain(nytt)
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', [nytt, galleri.id.systemarkitekt])).toBe(false)

    await db.transaction(async (tx) => {
      await tx.query(`select set_config('ousfar.tilgangsgrunn', 'Test: arkivert fagmiljø (syntetisk)', true)`)
      await tx.query(`update public.fagmiljoer set status = 'arkivert' where id = $1`, [nytt])
    })
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', [nytt, galleri.id.arkitektB])).toBe(false)
    expect(await egneFagmiljoer(galleri.id.arkitektB)).toEqual([galleri.fagmiljo.B])
    // avsluttetA har avsluttet medlemskapet i A.
    expect(await svar('select intern.er_eget_medlem_i($1, $2)', [galleri.fagmiljo.A, galleri.id.avsluttetA])).toBe(false)
  })

  it('kan ikke kalles uten innlogging, og intern.er_eget_medlem_i kan ikke kalles fra nettleseren', async () => {
    const feil = (bruker: string | null, sql: string) =>
      som(db, bruker, (tx) => tx.query(sql)).then(
        () => null,
        (e: { code?: string }) => e.code,
      )
    expect(await feil(null, 'select public.mine_egne_fagmiljoer()')).toBe('42501')
    expect(await feil(galleri.id.systemarkitekt, 'select intern.er_eget_medlem_i(gen_random_uuid())')).toBe('42501')
    expect(await feil(galleri.id.vanligA, 'select intern.er_eget_medlem_i(gen_random_uuid())')).toBe('42501')
  })
})

describe('hjelperne som kalles per rad (#1077)', () => {
  /**
   * Hjelperne som kalles per rad fra andre funksjoner. En SQL-funksjon med
   * `set search_path` blir på Postgres 17 (produksjonen) planlagt på nytt for
   * hvert slikt kall; plpgsql beholder planen. Testdatabasen er Postgres 18 og
   * viser ikke forskjellen, så språket kontrolleres her.
   */
  const OMGJORTE = [
    'er_systemarkitekt',
    'har_aktivt_medlemskap',
    'er_medlem_i',
    'er_eget_medlem_i',
    'kan_lese_omfang',
    'kan_vaere_med_i_gruppe',
    'grupperolle',
    'kan_lese_gruppe',
    'chatrolle',
    'kan_lese_gruppechat',
    'kan_skrive_i_gruppechat',
    'kan_lese_samhandling',
    'kan_lese_personal',
    'kan_lese_rekkevidde',
    // Funksjonsbryteren bak Personal: tre lag som kalles for hver rad der
    // (20261220113742_funksjonsbryterhjelpere_plpgsql.sql). Svarene deres
    // prøves i funksjonsbrytere.test.ts.
    'funksjon_tilgjengelig',
    'funksjonstilstand',
    'funksjonsbryteravslag',
  ]
  const erArkitekt = (p: Person) => (PERSONER[p] as { systemarkitekt?: boolean }).systemarkitekt === true
  const somPerson = <T>(p: Person, sql: string, parametre: unknown[] = []) =>
    som(db, galleri.id[p], async (tx) => Object.values((await tx.query<Record<string, T>>(sql, parametre)).rows[0]!)[0] as T)

  /** Gruppene prøven bruker: én i fagmiljø A og én tverrfaglig, med medlemmene sine. */
  const GRUPPER = {
    lokalA: { fagmiljo: 'A' as Fagmiljo | null, ansvarlig: 'adminA' as Person, medlemmer: ['vanligA', 'dobbeltAB'] as Person[] },
    tverrfaglig: { fagmiljo: null as Fagmiljo | null, ansvarlig: 'systemarkitekt' as Person, medlemmer: ['vanligB', 'avsluttetA'] as Person[] },
  }
  const gruppeId: Record<string, string> = {}

  beforeAll(async () => {
    for (const [navn, g] of Object.entries(GRUPPER)) {
      const id = await somPerson<string>(g.ansvarlig, 'select public.opprett_gruppe($1, $2, $3)', [
        `Hjelpergruppe ${navn}`,
        'Syntetisk gruppe',
        g.fagmiljo ? galleri.fagmiljo[g.fagmiljo] : null,
      ])
      for (const m of g.medlemmer) {
        await somPerson(g.ansvarlig, 'select public.inviter_til_gruppe($1, $2)', [id, `test.${m.toLowerCase()}`])
        await somPerson(m, 'select public.svar_paa_gruppeinvitasjon($1, true)', [id])
      }
      gruppeId[navn] = id
    }
  }, 60_000)

  /** Rollen personen har i gruppen etter oppsettet over. */
  const rolleI = (p: Person, navn: keyof typeof GRUPPER): string | null =>
    GRUPPER[navn].ansvarlig === p ? 'ansvarlig' : GRUPPER[navn].medlemmer.includes(p) ? 'medlem' : null

  it('er skrevet i plpgsql, med samme vern som før', async () => {
    const { rows } = await db.query<{ navn: string; sprak: string; flyktighet: string; definer: boolean; oppsett: string[] | null }>(
      `select p.proname as navn, l.lanname as sprak, p.provolatile as flyktighet, p.prosecdef as definer, p.proconfig as oppsett
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_language l on l.oid = p.prolang
       where n.nspname = 'intern' and p.proname = any($1)
       order by 1`,
      [OMGJORTE],
    )
    expect(rows.map((r) => r.navn)).toEqual([...OMGJORTE].sort())
    for (const r of rows) {
      expect(r, r.navn).toMatchObject({ sprak: 'plpgsql', flyktighet: 's', definer: true, oppsett: ['search_path=""'] })
    }
  })

  it('svarer riktig for hele persongalleriet (plpgsql kontrollerer ikke navnene før funksjonen kjøres)', async () => {
    for (const p of PERSONLISTE) {
      const bruker = galleri.id[p]
      const aktiv = harTilgang(p)
      expect(await svar('select intern.er_systemarkitekt($1)', [bruker]), `${p} systemarkitekt`).toBe(erArkitekt(p))
      expect(await svar('select intern.har_aktivt_medlemskap($1)', [bruker]), `${p} aktivt medlemskap`).toBe(aktiv)
      // Uten gruppe og fagmiljø er samhandlingen felles.
      expect(await svar('select intern.kan_lese_samhandling(null, null, $1)', [bruker]), `${p} felles`).toBe(aktiv)
      expect(await svar(`select intern.kan_lese_rekkevidde('felles', null, null, $1)`, [bruker]), `${p} felles`).toBe(aktiv)

      for (const f of ['A', 'B'] as const) {
        const fagmiljo = galleri.fagmiljo[f]
        const medlem = medlemI(p).includes(f)
        expect(await svar('select intern.kan_lese_samhandling($1, null, $2)', [fagmiljo, bruker]), `${p} lokalt i ${f}`).toBe(medlem)
        expect(await svar(`select intern.kan_lese_rekkevidde('fagmiljo', $1, null, $2)`, [fagmiljo, bruker]), `${p} lokalt i ${f}`).toBe(medlem)
        // Personal følger funksjonsbryteren, som bare gjelder egne medlemmer med aktivt medlemskap.
        const personal = await svar(`select intern.funksjon_tilgjengelig('personal', $1, $2)`, [fagmiljo, bruker])
        expect(await svar('select intern.kan_lese_personal($1, $2)', [fagmiljo, bruker]), `${p} personal i ${f}`).toBe(aktiv && personal === true)
        expect(await svar(`select intern.kan_lese_rekkevidde('personal', $1, null, $2)`, [fagmiljo, bruker]), `${p} personal i ${f}`).toBe(
          aktiv && personal === true,
        )
      }

      for (const navn of Object.keys(GRUPPER) as (keyof typeof GRUPPER)[]) {
        const gruppe = gruppeId[navn]!
        const rolle = rolleI(p, navn)
        const fagmiljo = GRUPPER[navn].fagmiljo
        expect(
          await svar('select intern.kan_vaere_med_i_gruppe(g, $2) from public.grupper g where g.id = $1', [gruppe, bruker]),
          `${p} kan være med i ${navn}`,
        ).toBe(aktiv && (fagmiljo === null || medlemI(p).includes(fagmiljo)))
        expect(await svar('select intern.grupperolle($1, $2)', [gruppe, bruker]), `${p} rolle i ${navn}`).toBe(rolle)
        const leser = rolle !== null || erArkitekt(p)
        expect(await svar('select intern.kan_lese_gruppe($1, $2)', [gruppe, bruker]), `${p} leser ${navn}`).toBe(leser)
        // Gruppen avgjør alene når den er oppgitt, uansett fagmiljø og omfang.
        expect(await svar('select intern.kan_lese_samhandling($1, $2, $3)', [galleri.fagmiljo.B, gruppe, bruker]), `${p} i ${navn}`).toBe(leser)
        expect(await svar(`select intern.kan_lese_rekkevidde('gruppe', null, $1, $2)`, [gruppe, bruker]), `${p} i ${navn}`).toBe(leser)
      }
    }
  })

  it('gir nei uten bruker og for det som ikke finnes', async () => {
    const ukjent = '00000000-0000-4000-8000-000000000000'
    for (const [sql, parametre] of [
      ['select intern.er_systemarkitekt(null)', []],
      ['select intern.har_aktivt_medlemskap(null)', []],
      ['select intern.har_aktivt_medlemskap($1)', [ukjent]],
      ['select intern.kan_lese_gruppe($1, $2)', [ukjent, galleri.id.vanligA]],
      ['select intern.kan_lese_gruppe(null, $1)', [galleri.id.systemarkitekt]],
      ['select intern.kan_lese_gruppe($1, null)', [gruppeId.lokalA]],
      ['select intern.kan_lese_samhandling(null, null, null)', []],
      [`select intern.kan_lese_rekkevidde('personal', null, null, $1)`, [galleri.id.vanligA]],
      ['select intern.kan_lese_personal($1, null)', [galleri.fagmiljo.A]],
      ['select intern.kan_vaere_med_i_gruppe(g, null) from public.grupper g where g.id = $1', [gruppeId.lokalA]],
    ] as [string, unknown[]][]) {
      expect(await svar(sql, parametre), sql).toBe(false)
    }
    expect(await svar('select intern.grupperolle($1, $2)', [ukjent, galleri.id.vanligA])).toBeNull()
    expect(await svar('select intern.grupperolle($1, null)', [gruppeId.lokalA])).toBeNull()
    // En systemarkitekt leser en gruppe som finnes, men ikke en som ikke finnes.
    expect(await svar('select intern.kan_lese_gruppe($1, $2)', [gruppeId.lokalA, galleri.id.arkitektB])).toBe(true)
    expect(await svar('select intern.kan_lese_gruppe($1, $2)', [ukjent, galleri.id.arkitektB])).toBe(false)
  })
})
