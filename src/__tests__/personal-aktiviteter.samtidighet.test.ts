/**
 * Personalkalenderen ved samtidige transaksjoner, del 4: felles aktiviteter,
 * gjentakende statuser og perioder, og svartidene med et helt år med data
 * (docs/personal-database.md, «Samtidighet»). Oppsettet står i
 * `hjelp/personalsamtidighet.ts`.
 *
 * #701: to endringer av den samme felles aktiviteten fra den samme revisjonen
 * (hele serien, en deling mot én forekomst, en overføring mot eierens endring)
 * gir konflikt (`PT409`) uten tap eller dubletter, og en endring som venter på
 * at medlemskapet, administratorrollen eller aktivitetene fjernes, avvises.
 *
 * Bare syntetiske kontoer og medarbeidere, i syntetiske fagmiljøer.
 */
import { addDays, todayIn } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { Okt, psql, SERVER } from './hjelp/ektepostgres'
import { KONTO, S, samtidighetsmiljo, som } from './hjelp/personalsamtidighet'

describe.skipIf(!SERVER)('samtidige endringer av aktiviteter, gjentakelser og perioder (ekte Postgres)', () => {
  const { ider, dato, nyDatabase, endre, samtidig, giAdmin, avsluttMedlemskap, fjernAdmin, medGjentakelser } = samtidighetsmiljo()

  // Felles aktiviteter (#701, docs/personal-aktiviteter.md §9.5): en kommando låser hele roten til serien den gjelder
  // (`personal.las_aktivitet`), så to endringer av den samme serien fra den samme revisjonen gir konflikt, og en
  // endring som venter på en tilgangsendring eller på at aktivitetene slås av, kontrolleres etter den.
  describe('når to endrer den samme aktiviteten, eller tilgangen endres, samtidig (#701)', () => {
    /** En ny database med aktivitetene på i Sandkasse og en ukentlig aktivitet planlegger 1 eier, fire tirsdager fra `dato`. */
    function aktivitetsdatabase(): { db: string; serie: string } {
      const db = nyDatabase()
      psql(
        db,
        `begin;
         select set_config('ousfar.tilgangsgrunn', 'Aktivitetene på i testmiljøet for samtidighetstesten', true);
         insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-aktiviteter', ${S}, 'på')
           on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand;
         commit;
         begin; ${som(KONTO.planlegger1)} select public.personal_opprett_aktivitet(${S}, '${JSON.stringify(aktiviteten('Fagmøte'))}'); commit;`,
      )
      return { db, serie: psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S}`) }
    }
    const aktiviteten = (tittel: string, start = dato) => ({
      kategori: 'mote',
      tittel,
      beskrivelse: null,
      start,
      dager: 1,
      fra: 9 * 60,
      til: 10 * 60,
      regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall: 4 } },
      malgruppe: { type: 'alle' },
    })
    const endreAktivitet = (bruker: string, serie: string, omfang: string, fra: string | null, tittel: string, revisjon: number | string = 1) =>
      `${som(bruker)} select public.personal_endre_aktivitet(${S}, '${serie}', ${revisjon}, '${omfang}', ${fra ? `'${fra}'` : 'null'}, '${JSON.stringify(aktiviteten(tittel, fra ?? dato))}');`
    const overforAktivitet = (bruker: string, serie: string, fra: string) =>
      `${som(bruker)} select public.personal_overfor_aktivitet(${S}, '${serie}', 1, '${fra}', '${KONTO.planlegger2}');`
    /** Segmentene: tittel, eier og revisjon, i rekkefølge. */
    const segmenter = (db: string) =>
      JSON.parse(
        psql(
          db,
          `select coalesce(json_agg(json_build_object('tittel', tittel, 'eier', eier, 'gyldig_fra', gyldig_fra) order by coalesce(gyldig_fra, start)), '[]')
           from personal.aktivitetsserier where fagmiljo_id = ${S}`,
        ),
      ) as { tittel: string; eier: string | null; gyldig_fra: string | null }[]
    /** Forekomstene de fire ukene, med unntakene (`personal.aktivitetsforekomster`). */
    const forekomster = (db: string) =>
      psql(db, `select string_agg(dato || ' ' || tittel, ',' order by dato) from personal.aktivitetsforekomster(${S}, '${dato}', '${addDays(dato, 27)}')`)
    const uker = [0, 7, 14, 21].map((d) => addDays(dato, d))

    it('gir konflikt, ikke tap, når eieren og den lokale administratoren endrer hele serien fra den samme revisjonen', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(db, 'read committed', endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens'), endreAktivitet(KONTO.admin, serie, 'hele', null, 'Administratorens'))
      expect(r.steg).toBe('PT409')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Eierens'])
      expect(forekomster(db)).toBe(uker.map((d) => `${d} Eierens`).join(','))
    }, 30_000)

    it('gir konflikt, uten dubletter, når eieren deler serien og den lokale administratoren endrer bare én forekomst', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(
        db,
        'read committed',
        endreAktivitet(KONTO.planlegger1, serie, 'fremtidige', uker[2]!, 'Fra uke tre'),
        endreAktivitet(KONTO.admin, serie, 'bare_denne', uker[3]!, 'Bare uke fire'),
      )
      expect(r.steg).toBe('PT409')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte', 'Fra uke tre'])
      expect(psql(db, `select count(*) from personal.aktivitetsunntak`)).toBe('0')
      expect(forekomster(db)).toBe([`${uker[0]} Fagmøte`, `${uker[1]} Fagmøte`, `${uker[2]} Fra uke tre`, `${uker[3]} Fra uke tre`].join(','))
    }, 30_000)

    it('gir konflikt når eieren endrer serien mens den lokale administratoren overfører den, i begge rekkefølger', async () => {
      for (const forst of ['overføringen', 'endringen'] as const) {
        const { db, serie } = aktivitetsdatabase()
        const overforing = overforAktivitet(KONTO.admin, serie, uker[1]!)
        const endring = endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens')
        const r = await samtidig(db, 'read committed', forst === 'overføringen' ? overforing : endring, forst === 'overføringen' ? endring : overforing)
        expect(r.steg, forst).toBe('PT409')
        if (forst === 'overføringen') {
          expect(segmenter(db).map((x) => [x.tittel, x.eier]), forst).toEqual([
            ['Fagmøte', KONTO.planlegger1],
            ['Fagmøte', KONTO.planlegger2],
          ])
        } else {
          expect(segmenter(db).map((x) => [x.tittel, x.eier]), forst).toEqual([['Eierens', KONTO.planlegger1]])
        }
        expect(psql(db, `select count(*) from personal.aktivitetslogg`), forst).toBe('2')
      }
    }, 60_000)

    it('gir konflikt når to eiere endrer hver sin del av den samme serien fra den samme revisjonen (roten er låst)', async () => {
      const { db, serie } = aktivitetsdatabase()
      psql(db, `begin; ${overforAktivitet(KONTO.admin, serie, uker[2]!)} commit;`)
      const revisjon = psql(db, `select r.revisjon from personal.aktivitetsrotter r join personal.aktivitetsserier s on s.rot = r.rot where s.id = '${serie}'`)
      const andre = psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S} and gyldig_fra is not null`)
      const r = await samtidig(
        db,
        'read committed',
        endreAktivitet(KONTO.planlegger1, serie, 'bare_denne', uker[0]!, 'Første', revisjon),
        endreAktivitet(KONTO.planlegger2, andre, 'bare_denne', uker[3]!, 'Fjerde', revisjon),
      )
      expect(r.steg).toBe('PT409')
      expect(psql(db, `select count(*) from personal.aktivitetsunntak`)).toBe('1')
      expect(forekomster(db)).toBe([`${uker[0]} Første`, `${uker[1]} Fagmøte`, `${uker[2]} Fagmøte`, `${uker[3]} Fagmøte`].join(','))
    }, 30_000)

    it('gir konflikt når eieren angrer mens den lokale administratoren endrer den samme serien, i begge rekkefølger', async () => {
      for (const forst of ['angringen', 'endringen'] as const) {
        const { db, serie } = aktivitetsdatabase()
        psql(db, `begin; ${endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Eierens')} commit;`)
        const logg = psql(db, `select max(id) from personal.aktivitetslogg`)
        const angring = `${som(KONTO.planlegger1)} select public.personal_angre_aktivitet(${S}, ${logg});`
        const endring = endreAktivitet(KONTO.admin, serie, 'hele', null, 'Administratorens', 2)
        const r = await samtidig(db, 'read committed', forst === 'angringen' ? angring : endring, forst === 'angringen' ? endring : angring)
        expect(r.steg, forst).toBe('PT409')
        expect(segmenter(db).map((x) => x.tittel), forst).toEqual([forst === 'angringen' ? 'Fagmøte' : 'Administratorens'])
        expect(psql(db, `select count(*) from personal.aktivitetslogg`), forst).toBe('3')
        expect(psql(db, `select revisjon from personal.aktivitetsrotter`), forst).toBe('3')
      }
    }, 60_000)

    it('venter med eierens endring, og skjuler funksjonen når medlemskapet er avsluttet', async () => {
      const { db, serie } = aktivitetsdatabase()
      const r = await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger1), endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Etter avsluttet medlemskap'))
      expect(r.steg).toBe('P0002')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)

    it('venter med overføringen, og avviser den når administratorrollen er fjernet', async () => {
      const { db, serie } = aktivitetsdatabase()
      giAdmin(db, KONTO.planlegger2)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), overforAktivitet(KONTO.admin, serie, uker[1]!))
      expect(r.steg).toBe('42501')
      expect(segmenter(db).map((x) => x.eier)).toEqual([KONTO.planlegger1])
    }, 30_000)

    it('venter med en ny aktivitet, og skjuler funksjonen når aktivitetene slås av', async () => {
      const { db } = aktivitetsdatabase()
      const r = await samtidig(
        db,
        'read committed',
        `select intern.las_tilgang(null, 'Syntetisk test: aktivitetene slått av');
         update public.funksjonsbrytere set tilstand = 'av' where funksjon = 'personal-aktiviteter' and fagmiljo_id = ${S};`,
        `${som(KONTO.planlegger2)} select public.personal_opprett_aktivitet(${S}, '${JSON.stringify(aktiviteten('For sent'))}');`,
      )
      expect(r.steg).toBe('P0002')
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)

    it('stopper endringen i repeatable read (25001)', async () => {
      const { db, serie } = aktivitetsdatabase()
      const en = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level repeatable read;')).toBe('00000')
        expect(await en.kjor(endreAktivitet(KONTO.planlegger1, serie, 'hele', null, 'Uten lås'))).toBe('25001')
        await en.kjor('rollback;')
      } finally {
        en.avslutt()
      }
      expect(segmenter(db).map((x) => x.tittel)).toEqual(['Fagmøte'])
    }, 30_000)
  })

  describe('når en gjentakende status endres samtidig med serien eller cellene (#701, A2)', () => {
    /** Tre tirsdager fra `dato`, som én del. */
    const deler = (status: string, antall = 3) =>
      JSON.stringify([{ fra: dato, anker: dato, status, regel: { frekvens: 'uke', intervall: 1, ukedager: [2], slutt: { type: 'antall', antall } } }])
    const lagreSerie = (bruker: string, status = 'hjemmekontor', navn = 'Alma Berg', antall = 3) =>
      `${som(bruker)} select public.personal_lagre_statusserie(${S}, '${ider[navn]}', '${deler(status, antall)}', null, null);`
    const endreSerie = (bruker: string, serie: { id: string; revisjon: string }, status: string) =>
      `${som(bruker)} select public.personal_endre_statusserie(${S}, '${serie.id}', ${serie.revisjon}, '${deler(status)}', null, null, null);`
    const serien = (db: string, navn = 'Alma Berg') => {
      const [id, revisjon] = psql(db, `select id || ',' || personal.serierevisjon(id) from personal.statusserier where medarbeider_id = '${ider[navn]}'`).split(',')
      return { id: id!, revisjon: revisjon! }
    }
    const revisjonPaa = (db: string, d: string) =>
      Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${d}'`))
    /** Koden en kommando gir i en egen transaksjon som rulles tilbake. */
    async function prov(db: string, sql: string) {
      const okt = new Okt(db)
      try {
        expect(await okt.kjor('begin;')).toBe('00000')
        const kode = await okt.kjor(sql)
        await okt.kjor('rollback;')
        return kode
      } finally {
        okt.avslutt()
      }
    }

    it('revisjonen fanger to endringer på hver sin dag, også når den siste lagres først og serien leses imellom', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      // Seks tirsdager, så to av dem er i hver sin måned (dørklokken låser én rad per måned).
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1, 'hjemmekontor', 'Alma Berg', 6)} commit;`)
      // En tirsdag i en annen måned er endret for seg og gitt seriens innhold igjen: den kan knyttes til serien igjen.
      const d2 = [7, 14, 21, 28, 35].map((n) => addDays(dato, n)).find((d) => d.slice(0, 7) !== dato.slice(0, 7))!
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', dato: d2, revisjon: revisjonPaa(db, d2), status: 'ferie' }])} commit;`)
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', dato: d2, revisjon: revisjonPaa(db, d2), status: 'hjemmekontor' }])} commit;`)
      const s = serien(db)
      const en = new Okt(db)
      const to = new Okt(db)
      let lest: { id: string; revisjon: string }
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Den første endrer den første tirsdagen i kalenderen («Bare denne dagen»), uten å låse serien …
        expect(await en.kjor(endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon: revisjonPaa(db, dato), status: 'ferie' }]))).toBe('00000')
        // … den andre knytter den andre tirsdagen til serien igjen og lagres først.
        expect(
          await to.kjor(`${som(KONTO.planlegger2)} select public.personal_gjenopprett_serieforekomst(${S}, '${s.id}', '${d2}', ${revisjonPaa(db, d2)});`),
        ).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
        // Klienten leser serien etter den andre og før den første.
        lest = serien(db)
        expect(await en.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(serien(db).revisjon).not.toBe(lest.revisjon)
      expect(await prov(db, endreSerie(KONTO.planlegger1, lest, 'forskning'))).toBe('PT409')
      expect(await prov(db, endreSerie(KONTO.planlegger1, serien(db), 'forskning'))).toBe('00000')
    }, 30_000)

    it('ingen vranglås: utvidelsen før et forslag venter på en annen serie som endres i de samme dagene, uten å holde dagene', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} ${lagreSerie(KONTO.planlegger1, 'hjemmekontor', 'Noor Aasen')} commit;`)
      // Begge seriene har dagene sine igjen å skrive (som før timejobben).
      psql(db, `update personal.statusserier set materialisert_til = '${addDays(dato, -1)}';`)
      const b = serien(db, 'Noor Aasen')
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Endringen av den andre serien har låst serieraden (kommandoens første lås) …
        expect(await to.kjor(`select 1 from personal.statusserier where id = '${b.id}' for no key update;`)).toBe('00000')
        // … utvidelsen før forslaget venter på den, uten å ha låst noen dag …
        const dekning = en.send(`${som(KONTO.planlegger1)} select public.personal_seriedekning(${S});`)()
        expect(await en.venterFortsatt(dekning, 500)).toBe(true)
        // … så endringen får dagene og blir ferdig, og utvidelsen etter den.
        expect(await to.kjor(endreSerie(KONTO.planlegger2, b, 'forskning'))).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
        expect(await dekning).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(psql(db, `select string_agg(o.status_id, ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${ider['Noor Aasen']}' and o.serie is not null`)).toBe(
        'forskning,forskning,forskning',
      )
    }, 30_000)
    const statuser = (db: string) =>
      psql(db, `select string_agg(o.status_id || ':' || (o.serie is not null), ',' order by o.dato) from personal.oppforinger o where o.medarbeider_id = '${ider['Alma Berg']}' and o.dato >= '${dato}'`)

    it('gir konflikt når to endrer serien fra den samme revisjonen, og den første står helt', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const r = await samtidig(db, 'read committed', endreSerie(KONTO.planlegger1, s, 'forskning'), endreSerie(KONTO.planlegger2, s, 'borte'))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('forskning:true,forskning:true,forskning:true')
      expect(psql(db, `select count(*) from personal.statusseriehistorikk`)).toBe('2')
    }, 30_000)

    it('en celle endret i en forekomst gir serien ny revisjon: en serieendring fra revisjonen før avvises', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]), endreSerie(KONTO.planlegger2, s, 'borte'))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('ferie:false,hjemmekontor:true,hjemmekontor:true')
      expect(psql(db, `select dato || ':' || art from personal.statusserieunntak`)).toBe(`${dato}:endret`)
    }, 30_000)

    it('ingen vranglås: en celleendring som har låst dagen, blir ferdig mens serieendringen venter, og serieendringen avvises', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        expect(await en.kjor('begin isolation level read committed;')).toBe('00000')
        expect(await to.kjor('begin isolation level read committed;')).toBe('00000')
        // Den første har låst dagen (som kalenderkommandoen gjør først) …
        expect(await en.kjor(`select personal.las_oppsett(${S}); select personal.las_dag(${S}, '${dato}');`)).toBe('00000')
        // … den andre låser serien og venter på dagen …
        const svar = to.send(endreSerie(KONTO.planlegger2, s, 'borte'))()
        expect(await to.venterFortsatt(svar, 500)).toBe(true)
        // … og den første endrer forekomsten: unntaket og den nye revisjonen uten å vente på serien.
        expect(await en.kjor(endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]))).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await svar).toBe('PT409')
        expect(await to.kjor('rollback;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
      }
      expect(statuser(db)).toBe('ferie:false,hjemmekontor:true,hjemmekontor:true')
      expect(psql(db, `select string_agg(hendelse, ',' order by revisjon) from personal.statusseriehistorikk`)).toBe('endring,unntak')
    }, 30_000)

    it('ingen vranglås: en celleendring venter på en serieendring i den samme dagen, og avvises når forekomsten er byttet', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      psql(db, `begin; ${lagreSerie(KONTO.planlegger1)} commit;`)
      const s = serien(db)
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider['Alma Berg']}' and dato = '${dato}'`))
      const r = await samtidig(db, 'read committed', endreSerie(KONTO.planlegger2, s, 'borte'), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]))
      expect(r.steg).toBe('PT409')
      expect(statuser(db)).toBe('borte:true,borte:true,borte:true')
    }, 30_000)

    it('en ny serie venter på en celle som lagres i den samme dagen, og ser den som opptatt', async () => {
      const db = nyDatabase()
      medGjentakelser(db)
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'ferie' }]), lagreSerie(KONTO.planlegger2))
      expect(r.steg).toBe('22023')
      expect(statuser(db)).toBe('ferie:false')
      expect(psql(db, `select count(*) from personal.statusserier`)).toBe('0')
    }, 30_000)
  })

  describe('når en periodeendring lagres samtidig med en annen endring (#862)', () => {
    const uka = () => [0, 1, 2, 3].map((n) => addDays(dato, n - 1)) as [string, string, string, string]
    /** En periodeendring (`personal_endre_perioder`) med cellene og seriene for `navn`, og valgene. */
    const periode = (bruker: string, navn: string, status: string, ekstra: Record<string, unknown>, valg: Record<string, string> | null = null) =>
      `${som(bruker)} select public.personal_endre_perioder(${S}, '${JSON.stringify({ medarbeider: ider[navn], status, ...ekstra })}', ${valg ? `'${JSON.stringify(valg)}'` : 'null'});`
    const vakt = (navn: string, d: string, revisjon: number | null, status: string | null) => ({ medarbeider: ider[navn], dato: d, revisjon, status, tid: null, merknad: null })
    const revisjon = (db: string, navn: string, d: string) =>
      Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${ider[navn]}' and dato = '${d}'`))
    const statuser = (db: string, fra: string, til: string) =>
      psql(
        db,
        `select string_agg(o.dato || ' ' || m.syntetisk_navn || ' ' || o.status_id, ', ' order by o.dato, m.syntetisk_navn)
         from personal.oppforinger o join personal.medarbeidere m on m.id = o.medarbeider_id where o.fagmiljo_id = ${S} and o.dato between '${fra}' and '${til}'`,
      )

    it('gir den samme vakten til bare én når to tar den over samtidig, uten vranglås', async () => {
      const db = nyDatabase()
      const [man, tir] = uka()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Maja Holte', dato: tir, status: 'vakt1' }])} commit;`)
      const r = revisjon(db, 'Maja Holte', tir)
      const ta = (bruker: string, navn: string) =>
        periode(
          bruker,
          navn,
          'vakt1',
          { celler: [vakt('Maja Holte', tir, r, null), vakt(navn, man, null, 'vakt1'), vakt(navn, tir, null, 'vakt1')], overtakelser: [{ medarbeider: ider['Maja Holte'], dato: tir }] },
          { overtakelse: 'bekreft' },
        )
      const svar = await samtidig(db, 'read committed', ta(KONTO.planlegger1, 'Alma Berg'), ta(KONTO.planlegger2, 'Tobias Lunde'))
      // Den andre venter på datoene og avvises: Majas vakt har en ny revisjon (tom).
      expect(svar.steg).toBe('PT409')
      expect(statuser(db, man, tir)).toBe(`${man} Alma Berg vakt1, ${tir} Alma Berg vakt1`)
    }, 30_000)

    it('venter på en vanlig endring samme uke og omvendt, uten vranglås, når perioden er en serie', async () => {
      for (const forst of ['periode', 'vanlig'] as const) {
        const db = nyDatabase()
        medGjentakelser(db)
        const [man, , ons, tor] = uka()
        const ferie = periode(KONTO.planlegger1, 'Alma Berg', 'ferie', {
          serier: [{ art: 'ny', deler: [{ fra: man, anker: man, til: tor, status: 'ferie', regel: { frekvens: 'dag', intervall: 1, slutt: { type: 'aldri' } } }], utelat: [] }],
        })
        const vanlig = endre(KONTO.planlegger2, [
          { navn: 'Tobias Lunde', dato: tor, status: 'hjemmekontor' },
          { navn: 'Tobias Lunde', dato: ons, status: 'hjemmekontor' },
        ])
        const svar = forst === 'periode' ? await samtidig(db, 'read committed', ferie, vanlig) : await samtidig(db, 'read committed', vanlig, ferie)
        expect(svar.steg, forst).toBe('00000')
        expect(svar.commit, forst).toBe('00000')
        expect(statuser(db, man, tor).split(', ').filter((x) => x.includes('Alma Berg'))).toEqual([man, addDays(man, 1), ons, tor].map((d) => `${d} Alma Berg ferie`))
      }
    }, 60_000)
  })

  describe('med 30 medarbeidere og statuser hele arbeidsåret', () => {
    const FRIST_MS = 1000
    const ar = Number(todayIn('Europe/Oslo').slice(0, 4))
    const fra = `${ar}-01-01`
    const til = `${ar}-12-31`

    /**
     * Fyller Sandkasse rett i tabellene, som superbruker og uten utløserne:
     * det er lesingen som måles. 18 syntetiske medarbeidere til, og for hver
     * hverdag én med Vakt 1, én med Vakt 2 og resten med andre statuser, med
     * noen tomme celler.
     */
    const fyll = (db: string) =>
      psql(
        db,
        `begin;
         set local session_replication_role = replica;
         insert into personal.medarbeidere (fagmiljo_id, syntetisk_navn, aktiv_fra)
         select ${S}, 'Ytelse ' || chr(64 + i), '${fra}' from generate_series(1, 18) i;
         with m as (select id, row_number() over (order by id) n from personal.medarbeidere where fagmiljo_id = ${S}),
         d as (select dag::date, row_number() over (order by dag) k from generate_series('${fra}'::date, '${til}'::date, '1 day') dag where extract(isodow from dag) < 6)
         insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon, merknad)
         select ${S}, m.id, d.dag,
           case (m.n + d.k) % 30 when 0 then 'vakt1' when 1 then 'vakt2'
             else (array['borte', 'ferie', 'hjemmekontor', 'forskning', 'undervisning', 'avspasering', 'onske-fri', 'opplaering'])[1 + (m.n * 7 + d.k) % 8] end,
           1, case when (m.n + d.k) % 11 = 0 then 'Syntetisk merknad' end
         from m cross join d where (m.n * 3 + d.k) % 9 <> 0
           and not exists (select 1 from personal.oppforinger o where o.medarbeider_id = m.id and o.dato = d.dag);
         commit;
         analyze personal.oppforinger;
         select count(*) from personal.medarbeidere where fagmiljo_id = ${S};`,
      )

    /** Kjøretiden til ett kall som den innloggede, målt av psql, og tallet kallet gir. */
    const tidFor = (db: string, bruker: string, sporring: string) => {
      const ut = psql(
        db,
        `begin; ${som(bruker)}
         \\timing on
         ${sporring};
         \\timing off
         commit;`,
      )
      const tid = /Time: ([\d.]+) ms/.exec(ut)
      const antall = /^(\d+)$/m.exec(ut)
      return { ms: Number(tid![1]), antall: Number(antall![1]) }
    }
    /** Kjøretiden til ett kall av `personal_kalender` for hele året. */
    const kjoretid = (db: string, bruker: string) =>
      tidFor(db, bruker, `select jsonb_array_length(public.personal_kalender(${S}, '${fra}', '${til}') -> 'oppforinger')`)

    it('svarer på under ett sekund for hele året, for administratoren, planleggeren og en kollega (K-DAT-6)', () => {
      const db = nyDatabase()
      expect(fyll(db).split('\n').at(-1)).toBe('30')
      // Kollegaen får i tillegg serverens vurdering av kvalifikasjonen per vakt (P7b); ingen av de syntetiske
      // medarbeiderne er kvalifisert, så hver vakt vurderes og flagges.
      psql(db, `insert into public.medlemskap (bruker_id, fagmiljo_id) values ('${KONTO.kollega}', ${S});`)
      const lagret = Number(psql(db, `select count(*) from personal.oppforinger where fagmiljo_id = ${S} and dato between '${fra}' and '${til}'`))
      expect(lagret).toBeGreaterThan(30 * 250 * 0.85)
      for (const [hvem, bruker] of [
        ['lokal administrator', KONTO.admin],
        ['vaktplanansvarlig', KONTO.planlegger1],
        ['kollega', KONTO.kollega],
      ] as const) {
        const { ms, antall } = kjoretid(db, bruker)
        expect(antall, hvem).toBe(lagret)
        expect(ms, `K-DAT-6: personal_kalender for ${ar} som ${hvem} tok ${ms} ms med ${antall} oppføringer, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
      }
    }, 120_000)

    it('gir de felles aktivitetene for det lengste tidsrommet på under ett sekund, med realistiske gjentakelser og unntak (#701, A-AKT-09)', () => {
      const db = nyDatabase()
      expect(fyll(db).split('\n').at(-1)).toBe('30')
      const fagmiljo = psql(db, `select ${S}`)
      const iDag = psql(db, `select personal.i_dag(${S})`)
      const slutt = addDays(iDag, 399)
      const personer = JSON.parse(psql(db, `select json_agg(id) from (select id from personal.medarbeidere where fagmiljo_id = ${S} order by id limit 10) m`)) as string[]
      const uke = (ukedager: number[], intervall = 1) => ({ frekvens: 'uke', intervall, ukedager, slutt: { type: 'aldri' } })
      const grunn = { kategori: 'mote', beskrivelse: null, start: iDag, dager: 1, fra: 9 * 60, til: 10 * 60, regel: null, malgruppe: { type: 'alle' } }
      // Ukemøter hver hverdag, et morgenmøte, noe sosialt annenhver uke, informasjon hver fjerde uke, en
      // prosjektgruppe for ti, og tjue enkeltaktiviteter (noen over flere dager) gjennom året.
      const aktiviteter = [
        ...[1, 2, 3, 4, 5].map((d) => ({ tittel: `Ukemøte ${d}`, regel: uke([d]) })),
        { tittel: 'Morgenmøte', regel: uke([1, 2, 3, 4, 5]), fra: 8 * 60, til: 8 * 60 + 15 },
        { tittel: 'Fredagskaffe', kategori: 'sosialt', regel: uke([5], 2), fra: null, til: null },
        { tittel: 'Informasjon fra ledelsen', kategori: 'informasjon', regel: uke([3], 4) },
        { tittel: 'Prosjektgruppe', regel: uke([2]), malgruppe: { type: 'personer', personer } },
        ...Array.from({ length: 20 }, (_, i) => ({ tittel: `Enkeltaktivitet ${i + 1}`, kategori: 'paaminnelse', start: addDays(iDag, i * 17), dager: 1 + (i % 3) })),
      ]
      psql(
        db,
        `begin;
         select set_config('ousfar.tilgangsgrunn', 'Aktivitetene på i testmiljøet for ytelsestesten', true);
         insert into public.funksjonsbrytere (funksjon, fagmiljo_id, tilstand) values ('personal-aktiviteter', ${S}, 'på')
           on conflict on constraint funksjonsbrytere_pkey do update set tilstand = excluded.tilstand;
         commit;
         begin; ${som(KONTO.planlegger1)}
         ${aktiviteter.map((a) => `select public.personal_opprett_aktivitet(${S}, '${JSON.stringify({ ...grunn, ...a })}');`).join('\n')}
         commit;`,
      )
      // Et slettet unntak i hver serie, og en flyttet forekomst i morgenmøtet.
      const unntak = psql(
        db,
        `select string_agg(format('select public.personal_slett_aktivitet(%L, %L, 1, %L, %L);', '${fagmiljo}', serie_id, 'bare_denne', dato), ' ')
         from (select distinct on (serie_id) serie_id, dato from personal.aktivitetsforekomster(${S}, '${addDays(iDag, 10)}', '${addDays(iDag, 40)}') where gjentas order by serie_id, dato) x`,
      )
      psql(db, `begin; ${som(KONTO.planlegger1)} ${unntak} commit;`)
      const morgen = psql(db, `select id from personal.aktivitetsserier where fagmiljo_id = ${S} and tittel = 'Morgenmøte'`)
      const flyttes = psql(db, `select min(dato) from personal.aktivitetsforekomster(${S}, '${addDays(iDag, 50)}', '${addDays(iDag, 80)}') where serie_id = '${morgen}'`)
      const flyttet = { ...grunn, ...aktiviteter[5], start: flyttes, fra: 8 * 60 + 30, til: 8 * 60 + 45, regel: null, tittel: 'Morgenmøte (flyttet)' }
      psql(db, `begin; ${som(KONTO.planlegger1)} select public.personal_endre_aktivitet(${S}, '${morgen}', 2, 'bare_denne', '${flyttes}', '${JSON.stringify(flyttet)}'); commit;`)
      expect(Number(psql(db, `select count(*) from personal.aktivitetsunntak u join personal.aktivitetsserier s on s.id = u.serie_id where s.fagmiljo_id = ${S}`))).toBe(10)

      // Kollegaen ser som en av de ti i prosjektgruppen («Vis som» i testmiljøet).
      psql(db, `insert into public.medlemskap (bruker_id, fagmiljo_id) values ('${KONTO.kollega}', ${S});`)
      psql(db, `begin; ${som(KONTO.kollega)} select public.personal_vis_som(${S}, null, '${personer[0]}'); commit;`)
      const forventet = Number(psql(db, `select count(*) from personal.aktivitetsforekomster(${S}, '${iDag}', '${slutt}')`))
      expect(forventet).toBeGreaterThan(600)
      const kollega = tidFor(db, KONTO.kollega, `select jsonb_array_length(public.personal_aktiviteter(${S}, '${iDag}', '${slutt}'))`)
      // Alle forekomstene angår henne, uten dubletter.
      expect(kollega.antall).toBe(forventet)
      expect(
        Number(
          psql(db, `begin; ${som(KONTO.kollega)} select count(distinct f ->> 'id') from jsonb_array_elements(public.personal_aktiviteter(${S}, '${iDag}', '${slutt}')) f; commit;`).split('\n').find((l) => /^\d+$/.test(l)),
        ),
      ).toBe(forventet)
      expect(kollega.ms, `A-AKT-09: personal_aktiviteter for 400 dager tok ${kollega.ms} ms med ${kollega.antall} forekomster, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
      const admin = tidFor(db, KONTO.admin, `select jsonb_array_length(public.personal_aktivitetsserier(${S}, '${iDag}', '${slutt}') -> 'serier')`)
      expect(admin.antall).toBe(aktiviteter.length)
      console.log(`[ytelse] A-AKT-09: ${kollega.antall} forekomster på ${kollega.ms} ms, ${admin.antall} serier på ${admin.ms} ms`)
      expect(admin.ms, `A-AKT-09: personal_aktivitetsserier for 400 dager tok ${admin.ms} ms, over ${FRIST_MS} ms`).toBeLessThan(FRIST_MS)
    }, 120_000)
  })
})
