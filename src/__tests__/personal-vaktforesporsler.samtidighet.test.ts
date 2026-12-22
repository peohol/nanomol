/**
 * Vaktbyttene med en kollega som har fri, ved samtidige transaksjoner på ekte
 * Postgres (#1258, docs/personal-database.md «Vaktforespørslene»). Oppsettet
 * står i `hjelp/personalsamtidighet.ts`.
 *
 * Alma og Tobias har hvert sitt bytte som venter på Noor, om den samme
 * vakten. Mens den ene hendelsen pågår (varslet kommer, Noor godtar, gir bort
 * vakten, den tas bort eller byttet trekkes), kommer den andre. Uansett
 * rekkefølge er Noors vakt reservert av høyst én, ingen av de avsluttede har
 * en reservasjon igjen, og hver dag har den vakten én eier. Bare syntetiske
 * medarbeidere.
 */
import { addDays } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { psql, SERVER } from './hjelp/ektepostgres'
import { KONTO, S, samtidighetsmiljo, som } from './hjelp/personalsamtidighet'

describe.skipIf(!SERVER)('samtidige vaktbytter med en som har fri (ekte Postgres)', () => {
  const { ider, dato, nyDatabase, endre, samtidig } = samtidighetsmiljo()
  const HVEM = { 'Alma Berg': KONTO.admin, 'Tobias Lunde': KONTO.planlegger1, 'Noor Aasen': KONTO.planlegger2 } as const
  type Navn = keyof typeof HVEM
  const [d1, d2, d3] = [dato, addDays(dato, 1), addDays(dato, 2)]
  const DAG: Record<Navn, string> = { 'Alma Berg': d1, 'Tobias Lunde': d2, 'Noor Aasen': d3 }

  /** En database der Alma og Tobias har foreslått hvert sitt bytte med Noors vakt, som ikke er varslet ennå. */
  function medToVentende() {
    const db = nyDatabase()
    psql(
      db,
      `begin; select set_config('ousfar.tilgangsgrunn', 'Vaktforespørsler på i testmiljøet for samtidighetstesten', true);
       insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-vaktforesporsler', ${S}, 'på')
       on conflict on constraint funksjonsbrytere_pkey do update set tilstand = 'på'; commit;
       ${(Object.keys(HVEM) as Navn[]).map((n) => `begin; ${endre(KONTO.planlegger1, [{ navn: n, dato: DAG[n], status: 'vakt1' }])} commit;`).join('\n')}
       ${(Object.keys(HVEM) as Navn[]).map((n) => `begin; ${som(HVEM[n])} select public.personal_vis_som(${S}, null, '${ider[n]}'); commit;`).join('\n')}`,
    )
    const vakt = Object.fromEntries((Object.keys(HVEM) as Navn[]).map((n) => [n, psql(db, `select id || ',' || revisjon from personal.oppforinger where medarbeider_id = '${ider[n]}' and dato = '${DAG[n]}'`).split(',')])) as unknown as Record<Navn, [string, string]>
    const opprett = (n: Navn, kropp: Record<string, unknown>) =>
      `select public.personal_opprett_vaktforesporsel(${S}, '${HVEM[n]}', jsonb_build_object('oppforing', '${vakt[n][0]}', 'revisjon', ${vakt[n][1]}, 'sluttfrist', now() + interval '10 days') || '${JSON.stringify(kropp)}'::jsonb`
    const bytte = (n: Navn) =>
      `${opprett(n, { art: 'bytte', motpart_oppforing: vakt['Noor Aasen'][0], motpart_revisjon: Number(vakt['Noor Aasen'][1]) })}
        || jsonb_build_object('varsling', jsonb_build_object('kl', now() + interval '1 day', 'frist', now() + interval '3 days'), 'vurderes', now() + interval '1 day'));`
    psql(db, `${bytte('Alma Berg')}`)
    psql(db, `${bytte('Tobias Lunde')}`)
    const f = Object.fromEntries((['Alma Berg', 'Tobias Lunde'] as const).map((n) => [n, psql(db, `select id from personal.vaktforesporsler where initiativtaker = '${ider[n]}'`)])) as Record<'Alma Berg' | 'Tobias Lunde', string>

    /** Steget serveren tar når Noor er tilbake, slik det ble regnet før det andre skjedde. */
    const varsle = (n: 'Alma Berg' | 'Tobias Lunde') => {
      const [varsles, vurderes] = psql(db, `select varsles_kl || ',' || vurderes_kl from personal.vaktforesporsler where id = '${f[n]}'`).split(',')
      const forbi = n === 'Tobias Lunde' ? [f['Alma Berg']] : []
      return `select public.personal_vaktforesporsel_steg(${S}, '${f[n]}', '${JSON.stringify({ aktiv: null, spurt: 0, venter: { varsles, vurderes } })}',
        jsonb_build_object('varsle', jsonb_build_object('svarfrist', now() + interval '2 days', 'revisjon', ${vakt[n][1]}, 'motpart_revisjon', ${vakt['Noor Aasen'][1]}, 'forbi', '${JSON.stringify(forbi)}'::jsonb)));`
    }
    const godta = (n: 'Alma Berg' | 'Tobias Lunde') =>
      `select public.personal_godta_vaktforesporsel(${S}, '${HVEM['Noor Aasen']}', '${f[n]}', '${JSON.stringify([n, 'Noor Aasen' as const].map((x) => ({ id: vakt[x][0], revisjon: Number(vakt[x][1]) })))}');`
    const giBort = `${opprett('Noor Aasen', { art: 'overtakelse' })});`
    const trekk = (n: 'Alma Berg' | 'Tobias Lunde') => `${som(HVEM[n])} select public.personal_trekk_vaktforesporsel(${S}, '${f[n]}');`
    const taBort = endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', dato: d3, revisjon: Number(vakt['Noor Aasen'][1]), status: null }])

    /** Tilstandene, etter at det som alltid skal holde, er kontrollert. */
    const utfall = () => {
      const rad = JSON.parse(
        psql(
          db,
          `select json_build_object(
             'alma', (select tilstand || case when varsles_kl is null then '' else ' venter' end from personal.vaktforesporsler where id = '${f['Alma Berg']}'),
             'tobias', (select tilstand || case when varsles_kl is null then '' else ' venter' end from personal.vaktforesporsler where id = '${f['Tobias Lunde']}'),
             'aktivemedNoor', (select count(*) from personal.vaktforesporsler where tilstand = 'aktiv' and varsles_kl is null and '${vakt['Noor Aasen'][0]}' in (oppforing_id::text, motpart_oppforing_id::text)),
             'ventermedReservert', (select count(*) from personal.vaktforesporsler v join personal.vaktforesporsel_vakter r on r.oppforing_id = v.motpart_oppforing_id and r.foresporsel_id <> v.id where v.tilstand = 'aktiv'),
             'lose', (select count(*) from personal.vaktforesporsel_vakter r join personal.vaktforesporsler v on v.id = r.foresporsel_id where v.tilstand <> 'aktiv'),
             'dobbelt', (select count(*) from (select dato from personal.oppforinger where status_id = 'vakt1' group by dato having count(*) > 1) x))`,
        ),
      ) as Record<string, unknown>
      expect(Number(rad.aktivemedNoor)).toBeLessThanOrEqual(1)
      expect(rad).toMatchObject({ ventermedReservert: 0, lose: 0, dobbelt: 0 })
      return [rad.alma, rad.tobias]
    }
    return { db, varsle, godta, giBort, trekk, taBort, utfall }
  }
  type Miljo = ReturnType<typeof medToVentende>

  it.each<[string, (m: Miljo) => string, (m: Miljo) => string, string, string[]]>([
    ['begge varsles: bare den første, og den andre faller bort', (m) => m.varsle('Alma Berg'), (m) => m.varsle('Tobias Lunde'), '00000', ['aktiv', 'bortfalt']],
    ['Noor godtar den nyeste mens den eldste varsles', (m) => m.godta('Tobias Lunde'), (m) => m.varsle('Alma Berg'), '00000', ['bortfalt', 'gjennomfort']],
    ['den eldste varsles mens Noor godtar den nyeste', (m) => m.varsle('Alma Berg'), (m) => m.godta('Tobias Lunde'), 'PT409', ['aktiv', 'bortfalt']],
    ['Noor godtar begge', (m) => m.godta('Alma Berg'), (m) => m.godta('Tobias Lunde'), 'PT409', ['gjennomfort', 'bortfalt']],
    ['Noor gir bort vakten mens den eldste varsles', (m) => m.giBort, (m) => m.varsle('Alma Berg'), '00000', ['bortfalt', 'bortfalt']],
    ['den eldste varsles mens Noor gir bort vakten', (m) => m.varsle('Alma Berg'), (m) => m.giBort, 'PT409', ['aktiv', 'bortfalt']],
    ['byttet trekkes mens det varsles', (m) => m.trekk('Alma Berg'), (m) => m.varsle('Alma Berg'), '00000', ['trukket', 'aktiv venter']],
    ['Noor godtar mens byttet trekkes', (m) => m.godta('Alma Berg'), (m) => m.trekk('Alma Berg'), 'PT409', ['gjennomfort', 'bortfalt']],
    ['byttet trekkes mens Noor godtar', (m) => m.trekk('Alma Berg'), (m) => m.godta('Alma Berg'), 'PT409', ['trukket', 'aktiv venter']],
    ['vakten tas bort av planleggeren mens byttet varsles', (m) => m.taBort, (m) => m.varsle('Alma Berg'), '00000', ['bortfalt', 'bortfalt']],
  ])('%s', async (_, forst, andre, kode, tilstander) => {
    const m = medToVentende()
    const r = await samtidig(m.db, 'read committed', forst(m), andre(m))
    expect(r.steg).toBe(kode)
    expect(m.utfall()).toEqual(tilstander)
  }, 60_000)

  it('vakten tas bort rett etter at byttet er varslet: byttet avsluttes, og ingen reservasjon står igjen', async () => {
    const m = medToVentende()
    expect(await samtidig(m.db, 'read committed', m.varsle('Alma Berg'), m.taBort)).toEqual({ steg: '00000', commit: '00000' })
    expect(m.utfall()).toEqual(['ugyldig', 'bortfalt'])
  }, 60_000)
})
