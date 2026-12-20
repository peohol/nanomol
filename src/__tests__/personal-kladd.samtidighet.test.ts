/**
 * Personalkalenderen ved samtidige transaksjoner, del 3: vaktplankladden
 * (P4a, #633; docs/personal-database.md, «Kladden»). Oppsettet står i
 * `hjelp/personalsamtidighet.ts`.
 *
 * To publiseringer av den samme kladden, en publisering mot en samtidig
 * endring i kladden og mot en kollegas egen status i den samme cellen
 * (K-KLA-5), og en tilbaketrekking mot en samtidig endring av en publisert
 * vakt: den andre venter og avvises, ingenting går tapt. En planleggers endring
 * i kalenderen og en publisering i samme måned venter på hverandre, i begge
 * rekkefølger, uten vranglås.
 *
 * Bare syntetiske kontoer og medarbeidere, i syntetiske fagmiljøer.
 */
import { addDays } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { Okt, psql, SERVER } from './hjelp/ektepostgres'
import { KONTO, R, S, samtidighetsmiljo, som } from './hjelp/personalsamtidighet'

describe.skipIf(!SERVER)('samtidige endringer i vaktplankladden (ekte Postgres)', () => {
  const { ider, iR, dato, nyDatabase, samtidig } = samtidighetsmiljo()

  // P4a (#633): kladden, publiseringen og tilbaketrekkingen (docs/personal-database.md, «Kladden»).
  describe('når kladden publiseres, endres eller trekkes tilbake samtidig', () => {
    const neste = addDays(dato, 1)
    const tredje = addDays(dato, 2)
    type Kladdendring = { navn: string; dag?: string; status: string | null; fagmiljo?: string; medarbeider?: string }
    /** En kopi av databasen uten publisert omfang: vaktene fra i dag hører til kladden. */
    const utenPublisering = () => {
      const db = nyDatabase()
      psql(db, `delete from personal.vaktplaner;`)
      return db
    }
    const tall = (db: string, sql: string) => {
      const ut = psql(db, sql)
      return ut === '' ? null : Number(ut)
    }
    const kladdendring = (db: string, bruker: string, endringer: Kladdendring[], fagmiljo = S) =>
      `${som(bruker)} select public.personal_endre_kladd(${fagmiljo}, '${JSON.stringify(
        endringer.map(({ navn, dag = dato, status, medarbeider = ider[navn]! }) => ({
          medarbeider,
          dato: dag,
          revisjon: tall(db, `select c.revisjon from personal.kladdceller c where c.medarbeider_id = '${medarbeider}' and c.dato = '${dag}'`),
          erstatter_revisjon: tall(db, `select o.revisjon from personal.oppforinger o where o.medarbeider_id = '${medarbeider}' and o.dato = '${dag}'`),
          status,
        })),
      )}');`
    const kladdrevisjon = (db: string, fagmiljo = S) => tall(db, `select revisjon from personal.kladder where fagmiljo_id = ${fagmiljo}`)
    /**
     * Publiserer kladden slik den står, med de udekkede plassene den gir (det
     * brukeren bekrefter): Vakt 2 den første dagen med bare Vakt 1 i kladden, og
     * hver av vaktene én dag med to.
     */
    const publiser = (db: string, bruker: string, fagmiljo = S, udekket = 1) =>
      `${som(bruker)} select public.personal_publiser_kladd(${fagmiljo}, ${kladdrevisjon(db, fagmiljo)}, ${udekket});`
    const forbered = (db: string, bruker: string, endringer: Kladdendring[], fagmiljo = S) => psql(db, `begin; ${kladdendring(db, bruker, endringer, fagmiljo)} commit;`)
    const operativ = (db: string, fagmiljo = S) =>
      psql(
        db,
        `select coalesce(string_agg(coalesce(m.syntetisk_navn, 'R') || ':' || to_char(o.dato, 'DD') || ':' || o.status_id, ',' order by o.dato, m.syntetisk_navn), '')
         from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id where o.fagmiljo_id = ${fagmiljo}`,
      )
    const dd = (d: string) => d.slice(8)

    it('to publiseringer av den samme kladden: den andre venter og får konflikt (A-PUB-03)', async () => {
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const r = await samtidig(db, 'read committed', publiser(db, KONTO.planlegger1), publiser(db, KONTO.planlegger2))
      expect(r.steg).toBe('PT409')
      expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      expect(psql(db, `select count(*) from personal.publiseringer`)).toBe('1')
    }, 30_000)

    it('en endring i kladden og en publisering: den som kommer sist, venter og avvises, i begge rekkefølger', async () => {
      // Endringen først: publiseringen av den forrige kladden venter og avvises.
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const pub = publiser(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', kladdendring(db, KONTO.planlegger2, [{ navn: 'Noor Aasen', status: 'vakt2' }]), pub)
      expect(r.steg).toBe('PT409')
      expect(operativ(db)).toBe('')
      expect(psql(db, `select count(*) from personal.kladdceller`)).toBe('2')
      // Publiseringen først: endringen venter og avvises, for dagen er publisert nå («… er i publisert plan …»).
      const db2 = utenPublisering()
      forbered(db2, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const r2 = await samtidig(db2, 'read committed', publiser(db2, KONTO.planlegger1), kladdendring(db2, KONTO.planlegger2, [{ navn: 'Noor Aasen', status: 'vakt2' }]))
      expect(r2.steg).toBe('22023')
      expect(operativ(db2)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      expect(psql(db2, `select count(*) from personal.kladder`)).toBe('0')
    }, 60_000)

    it('en kollegas egen status og en publisering i den samme cellen: ingenting går tapt eller overskrives lydløst (K-KLA-5)', async () => {
      const kollega = iR[KONTO.kollega]!
      for (const forst of ['kollega', 'publisering'] as const) {
        const db = utenPublisering()
        psql(db, `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ('${kollega}', 'vakt1', '2026-01-01');`)
        forbered(db, KONTO.planlegger1, [{ navn: 'R', medarbeider: kollega, status: 'vakt1' }], R)
        const egen = `${som(KONTO.kollega)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega, dato, revisjon: null, status: 'ferie' }])}');`
        const pub = publiser(db, KONTO.planlegger1, R)
        const r = forst === 'kollega' ? await samtidig(db, 'read committed', egen, pub) : await samtidig(db, 'read committed', pub, egen)
        // Kollegaen først: vakten i kladden er i konflikt, og publiseringen avvises. Publiseringen først: kollegaens celle har en vakt nå.
        expect(r.steg, forst).toBe(forst === 'kollega' ? '22023' : 'PT409')
        expect(operativ(db, R), forst).toBe(`R:${dd(dato)}:${forst === 'kollega' ? 'ferie' : 'vakt1'}`)
      }
    }, 60_000)

    it('en endring av en publisert vakt og en tilbaketrekking: den som kommer sist, avvises, i begge rekkefølger (A-PUB-09)', async () => {
      const lag = () => {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
        psql(db, `begin; ${publiser(db, KONTO.planlegger1)} commit;`)
        return db
      }
      const publisering = (db: string) => psql(db, `select max(id) from personal.publiseringer`)
      const merknad = (db: string) =>
        `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([
          { medarbeider: ider['Alma Berg'], dato, revisjon: tall(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}'`), status: 'vakt1', merknad: 'Byttet' },
        ])}');`
      const trekk = (db: string) => `${som(KONTO.planlegger1)} select public.personal_trekk_tilbake(${S}, ${publisering(db)});`
      const db = lag()
      // «… fordi kalenderen er endret etter publiseringen …»
      expect((await samtidig(db, 'read committed', merknad(db), trekk(db))).steg).toBe('22023')
      expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1`)
      const db2 = lag()
      expect((await samtidig(db2, 'read committed', trekk(db2), merknad(db2))).steg).toBe('PT409')
      expect(operativ(db2)).toBe('')
    }, 60_000)

    it('en endring i kalenderen som tar en vakt ut av kladden, og en endring av den samme kladdcellen eller en publisering: den som kommer sist, venter og avvises (P4b)', async () => {
      const alma = ider['Alma Berg']!
      const ferie = (db: string) =>
        `${som(KONTO.planlegger1)} select public.personal_endre_kalender_med_kladd(${S}, '${JSON.stringify([{ medarbeider: alma, dato, revisjon: null, status: 'ferie' }])}', '${JSON.stringify([
          { medarbeider: alma, dato, revisjon: tall(db, `select revisjon from personal.kladdceller where medarbeider_id = '${alma}' and dato = '${dato}'`) },
        ])}', '[]');`
      const kladden = (db: string) =>
        psql(db, `select coalesce(string_agg(c.status_id || ':' || to_char(c.dato, 'DD'), ',' order by c.dato), '') from personal.kladdceller c where c.fagmiljo_id = ${S}`)
      const lag = () => {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [
          { navn: 'Alma Berg', status: 'vakt1' },
          { navn: 'Noor Aasen', dag: neste, status: 'vakt2' },
        ])
        return db
      }
      for (const forst of ['ferie', 'kladd'] as const) {
        const db = lag()
        const a = ferie(db)
        const b = kladdendring(db, KONTO.planlegger2, [{ navn: 'Alma Berg', status: 'vakt2' }])
        const r = forst === 'ferie' ? await samtidig(db, 'read committed', a, b) : await samtidig(db, 'read committed', b, a)
        expect(r.steg, forst).toBe('PT409')
        expect([operativ(db), kladden(db)], forst).toEqual(forst === 'ferie' ? [`Alma Berg:${dd(dato)}:ferie`, `vakt2:${dd(neste)}`] : ['', `vakt2:${dd(dato)},vakt2:${dd(neste)}`])
      }
      for (const forst of ['ferie', 'publisering'] as const) {
        const db = lag()
        const a = ferie(db)
        const b = publiser(db, KONTO.planlegger2, S, 2)
        const r = forst === 'ferie' ? await samtidig(db, 'read committed', a, b) : await samtidig(db, 'read committed', b, a)
        expect(r.steg, forst).toBe('PT409')
        expect(operativ(db), forst).toBe(forst === 'ferie' ? `Alma Berg:${dd(dato)}:ferie` : `Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(neste)}:vakt2`)
      }
    }, 90_000)

    it('en planleggers endring i kalenderen og en publisering samme uke venter på hverandre, uten vranglås, i begge rekkefølger', async () => {
      for (const forst of ['endring', 'publisering'] as const) {
        const db = utenPublisering()
        forbered(db, KONTO.planlegger1, [
          { navn: 'Alma Berg', status: 'vakt1' },
          { navn: 'Noor Aasen', dag: neste, status: 'vakt2' },
        ])
        const pub = publiser(db, KONTO.planlegger1, S, 2)
        const endring = `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([{ medarbeider: ider['Tobias Lunde'], dato: tredje, revisjon: null, status: 'ferie' }])}');`
        const r = forst === 'endring' ? await samtidig(db, 'read committed', endring, pub) : await samtidig(db, 'read committed', pub, endring)
        expect(r, forst).toEqual({ steg: '00000', commit: '00000' })
        expect(operativ(db), forst).toBe(`Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(neste)}:vakt2,Tobias Lunde:${dd(tredje)}:ferie`)
      }
    }, 60_000)

    describe('med et automatisk forslag i kladden (P4c, A-PUB-03, K-DAT-5)', () => {
      const grunnlagFra = addDays(dato, -7)
      const grunnlagTil = addDays(dato, 45)
      /** En dag i en annen måned uten kladdcelle, men i grunnlaget. */
      const senere = addDays(dato, 35)
      const request = { from: dato, to: dato, mode: 'repair', allowPublished: false }
      /** Avtrykket av grunnlaget nå, lest for en vaktplanansvarlig som i endepunktet. */
      const avtrykk = (db: string, fagmiljo = S) =>
        psql(
          db,
          `begin; select set_config('request.jwt.claims', '{"sub":"${KONTO.planlegger1}","role":"authenticated"}', true);
           select personal.avtrykk(personal.forslagsgrunnlag(${fagmiljo}, '${grunnlagFra}', '${grunnlagTil}')); commit;`,
        )
          .split('\n')
          .at(-1)!
      /** Forslaget på kladden med avtrykket av grunnlaget nå, slik `personal_lagre_forslag` lagrer det. */
      const medForslag = (db: string, fagmiljo = S) =>
        psql(
          db,
          `update personal.kladder set forslag = jsonb_build_object('request', '${JSON.stringify(request)}'::jsonb, 'notater', '[]'::jsonb,
             'grunnlagFra', '${grunnlagFra}', 'grunnlagTil', '${grunnlagTil}', 'laget', now()), forslag_avtrykk = '${avtrykk(db, fagmiljo)}'
           where fagmiljo_id = ${fagmiljo};`,
        )
      const foreldet = (db: string, fagmiljo = S) =>
        psql(
          db,
          `begin; select set_config('request.jwt.claims', '{"sub":"${KONTO.planlegger1}","role":"authenticated"}', true);
           select personal.forslag_foreldet(k) from personal.kladder k where k.fagmiljo_id = ${fagmiljo}; commit;`,
        )
          .split('\n')
          .at(-1)
      const ferieSenere = (fagmiljo = S, medarbeider = ider['Tobias Lunde']) =>
        `${som(KONTO.planlegger2)} select public.personal_endre_kalender(${fagmiljo}, '${JSON.stringify([{ medarbeider, dato: senere, revisjon: null, status: 'ferie' }])}');`
      /** Et administrativt fritak (`personal_sett_fritak`) på Borte for Noor Aasen den senere dagen. */
      const fritakSenere = (db: string) => {
        const c = JSON.parse(psql(db, `select json_build_object('r', revisjon, 'f', fritak_revisjon) from personal.oppforinger where medarbeider_id = '${ider['Noor Aasen']}' and dato = '${senere}'`)) as {
          r: number
          f: number
        }
        return `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${senere}', true, ${c.r}, ${c.f});`
      }
      const lag = () => {
        const db = utenPublisering()
        psql(db, `begin; ${som(KONTO.planlegger2)} select public.personal_endre_kalender(${S}, '${JSON.stringify([{ medarbeider: ider['Noor Aasen'], dato: senere, revisjon: null, status: 'borte' }])}'); commit;`)
        forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
        medForslag(db)
        expect(foreldet(db)).toBe('f')
        return db
      }

      it('en endring i grunnlaget en annen dag uten kladdcelle, også bare et fritak, og en publisering: publiseringen venter og avviser det endrede grunnlaget', async () => {
        for (const endring of ['status', 'fritak'] as const) {
          const db = lag()
          const r = await samtidig(db, 'read committed', endring === 'status' ? ferieSenere() : fritakSenere(db), publiser(db, KONTO.planlegger1))
          expect(r.steg, endring).toBe('22023')
          expect(foreldet(db), endring).toBe('t')
          expect(psql(db, `select count(*) from personal.publiseringer`), endring).toBe('0')
        }
        // Publiseringen først: endringen venter og lagres etterpå.
        const db = lag()
        expect(await samtidig(db, 'read committed', publiser(db, KONTO.planlegger1), ferieSenere())).toEqual({ steg: '00000', commit: '00000' })
        expect(operativ(db)).toBe(`Alma Berg:${dd(dato)}:vakt1,Noor Aasen:${dd(senere)}:borte,Tobias Lunde:${dd(senere)}:ferie`)
      }, 90_000)

      it('en publisering som selv utvider publisert omfang, gjør ikke sitt eget forslag foreldet', () => {
        const db = lag()
        expect(psql(db, `begin; ${publiser(db, KONTO.planlegger1)} commit;`)).toMatch(/"kladd": ?null/)
        expect(psql(db, `select publisert_til from personal.vaktplaner where fagmiljo_id = ${S}`)).toBe(dato)
      }, 30_000)

      it('en ny stilling for en medarbeider og en publisering i fagmiljøet: publiseringen venter og avviser det endrede grunnlaget (#602)', async () => {
        const kollega = iR[KONTO.kollega]!
        const db = utenPublisering()
        psql(db, `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) values ('${kollega}', 'vakt1', '2026-01-01');`)
        forbered(db, KONTO.planlegger1, [{ navn: 'R', medarbeider: kollega, status: 'vakt1' }], R)
        medForslag(db, R)
        const stilling = `${som(KONTO.admin)} select public.sett_stilling('${KONTO.kollega}', (select s.id from public.stillinger s where s.id is distinct from (select p.stilling_id from public.profiles p where p.id = '${KONTO.kollega}') order by s.navn limit 1));`
        const r = await samtidig(db, 'read committed', stilling, publiser(db, KONTO.planlegger1, R))
        expect(r.steg).toBe('22023')
        expect(foreldet(db, R)).toBe('t')
      }, 30_000)

      it('lagringen av et forslag og en endring i grunnlaget: den som kommer sist, venter, og et endret grunnlag avviser lagringen', async () => {
        const forslag = { request, notater: [], grunnlagFra, grunnlagTil }
        const lagre = (db: string) =>
          `select set_config('role', 'service_role', true); select public.personal_lagre_forslag(${S}, '${KONTO.planlegger1}', null, '[]', '${JSON.stringify(forslag)}', '${avtrykk(db)}');`
        const db = utenPublisering()
        expect((await samtidig(db, 'read committed', ferieSenere(), lagre(db))).steg).toBe('PT409')
        expect(psql(db, `select count(*) from personal.kladder`)).toBe('0')
        const db2 = utenPublisering()
        expect(await samtidig(db2, 'read committed', lagre(db2), ferieSenere())).toEqual({ steg: '00000', commit: '00000' })
        // Forslaget uten endringer står i kladden, og er foreldet etter endringen.
        expect(foreldet(db2)).toBe('t')
      }, 60_000)

      it('holder bare sitt eget fagmiljø: en endring i et annet fagmiljø venter ikke på publiseringen', async () => {
        const db = lag()
        const [a, b] = [new Okt(db), new Okt(db)]
        try {
          expect(await a.kjor('begin;')).toBe('00000')
          expect(await a.kjor(publiser(db, KONTO.planlegger1))).toBe('00000')
          expect(await b.kjor('begin;')).toBe('00000')
          const svar = b.send(ferieSenere(R, iR[KONTO.planlegger2]))()
          expect(await b.venterFortsatt(svar, 500)).toBe(false)
          expect(await svar).toBe('00000')
          expect(await b.kjor('commit;')).toBe('00000')
          expect(await a.kjor('commit;')).toBe('00000')
        } finally {
          a.avslutt()
          b.avslutt()
        }
      }, 30_000)
    })

    it('stopper kladden og publiseringen i repeatable read heller enn å avgjøre dem på gamle data', async () => {
      const db = utenPublisering()
      forbered(db, KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }])
      const okt = new Okt(db)
      try {
        for (const sql of [kladdendring(db, KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'vakt2' }]), publiser(db, KONTO.planlegger1)]) {
          expect(await okt.kjor('begin isolation level repeatable read;')).toBe('00000')
          expect(await okt.kjor(sql)).toBe('25001')
          expect(await okt.kjor('rollback;')).toBe('00000')
        }
      } finally {
        okt.avslutt()
      }
    }, 30_000)
  })
})
