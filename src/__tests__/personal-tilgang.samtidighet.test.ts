/**
 * Personalkalenderen ved samtidige transaksjoner, del 2: tilgangen, fritaket,
 * reglene og påminnelsene (#616, docs/personal-database.md, «Samtidighet»).
 * Oppsettet står i `hjelp/personalsamtidighet.ts`.
 *
 * En kommando som kjøres mens en annen fjerner tilgangen til den som handler,
 * venter på tilgangsendringen og kontrolleres etter den. «Vis som» tas som en
 * tilgangsendring: en lagring som er i gang, blir ferdig først, og en som
 * venter, kontrolleres mot den nye rollen.
 *
 * P4d (#633): grunnlaget for fordelingen leses etter tilgangslåsen, med rollen
 * og dataene fra det samme øyeblikket: en endring av tilgangen som er i gang,
 * blir ferdig først, og en som kommer etter, venter på lesingen.
 *
 * P4e (#643): reglene lagres bare mot grunnlaget virkningen ble regnet ut fra.
 * En endring i kalenderen, kvalifikasjonene eller et medlemskap som er i gang,
 * gjør at lagringen venter og avvises (`PT412`); en endring som kommer etter,
 * venter på lagringen og kontrolleres mot de nye reglene.
 *
 * P6 (#640): en kollega lagrer påminnelsene (den første, en endret eller den
 * siste fjernet) mens en planlegger publiserer en endring av kollegaens dag.
 * Vaktens commit venter på lagringen, i begge rekkefølger, og fasiten er én
 * planlagt påminnelse for en fremtidig egen oppgave når valget står, med det
 * siste klokkeslettet, og ingen når det er fjernet.
 *
 * Bare syntetiske kontoer og medarbeidere, i syntetiske fagmiljøer.
 */
import { addDays, holidaysForYear, weekdayIndex } from '@delt/personal/dates'
import { describe, expect, it } from 'vitest'
import { Okt, psql, SERVER } from './hjelp/ektepostgres'
import { ENHET, KONTO, R, S, samtidighetsmiljo, som } from './hjelp/personalsamtidighet'

describe.skipIf(!SERVER)('samtidige endringer av tilgang, regler og påminnelser i personalkalenderen (ekte Postgres)', () => {
  const { ider, iR, dato, nyDatabase, endre, celler, samtidig, giAdmin, avsluttMedlemskap, fjernAdmin, lagre, versjoner, visSom, simuleringer } = samtidighetsmiljo()

  // Data-API-et kjører hver forespørsel i read committed, og tilgangsendringene krever det (`intern.las_tilgang`).
  describe('når tilgangen fjernes samtidig', () => {
    it('venter med utpekingen av en vaktplanansvarlig, og avviser den når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), `${som(KONTO.admin)} select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger2}', false);`)
      expect(r.steg).toBe('42501')
      expect(psql(db, `select count(*) from personal.vaktplanansvarlige where bruker_id = '${KONTO.planlegger2}' and fagmiljo_id = ${S} and til is null`)).toBe('1')
    }, 30_000)

    it('venter med lagringen av oppsettet, og avviser den når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', fjernAdmin(KONTO.planlegger1), lagre(db)(KONTO.planlegger1))
      expect(r.steg).toBe('42501')
      expect(versjoner(db)).toBe('1')
    }, 30_000)

    it('venter med endringen i kalenderen, og skjuler funksjonen når medlemskapet er avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger1), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }]))
      // Uten medlemskap finnes ikke funksjonen for brukeren (K-SKJ-3).
      expect(r.steg).toBe('P0002')
      expect(celler(db)).toEqual([])
    }, 30_000)

    it('venter med fritaket, og avviser det når administratorrollen er fjernet', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const r = await samtidig(
        db,
        'read committed',
        fjernAdmin(KONTO.admin),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`,
      )
      expect(r.steg).toBe('42501')
      expect(celler(db).map((c) => c.fritak)).toEqual([false])
    }, 30_000)
  })

  // «Vis som» endrer rollen alle kommandoene kontrollerer, og tas som de andre tilgangsendringene.
  describe('når «Vis som» endres samtidig', () => {
    it('lar en lagring som er i gang bli ferdig før rollen senkes', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', lagre(db)(KONTO.admin), visSom(KONTO.admin, 'reader'))
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(versjoner(db)).toBe('1,2')
      expect(psql(db, `select rolle from personal.vis_som where bruker_id = '${KONTO.admin}'`)).toBe('reader')
    }, 30_000)

    it('avviser en lagring som venter på at rollen senkes', async () => {
      for (const [hva, endring] of [
        ['oppsettet', (db: string) => lagre(db)(KONTO.admin)],
        ['kalenderen', () => endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])],
      ] as const) {
        const db = nyDatabase()
        const bruker = hva === 'oppsettet' ? KONTO.admin : KONTO.planlegger1
        const r = await samtidig(db, 'read committed', visSom(bruker, 'reader'), endring(db))
        expect(r.steg, hva).toBe('42501')
        expect(versjoner(db), hva).toBe('1')
        expect(celler(db), hva).toEqual([])
      }
    }, 60_000)

    it('venter på at tilgangen fjernes, og kontrollerer valget mot rollen etterpå', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      // Uten administratorrollen er administratoren en kollega, og «Vis som» kan ikke gi mer.
      expect((await samtidig(db, 'read committed', fjernAdmin(KONTO.admin), visSom(KONTO.admin, 'planner'))).steg).toBe('42501')
      // Uten medlemskap finnes ikke funksjonen for brukeren (K-SKJ-3).
      expect((await samtidig(db, 'read committed', avsluttMedlemskap(KONTO.planlegger2), visSom(KONTO.planlegger2, 'reader'))).steg).toBe('P0002')
      expect(simuleringer(db)).toBe('0')
    }, 60_000)
  })

  // P4d (#633): grunnlaget for forslaget, vurderingen og belastningen leses med rollen fra det samme øyeblikket.
  describe('når tilgangen endres mens grunnlaget for fordelingen leses (K-DAT-1, K-TIL-2)', () => {
    /** Tjenesterollens lesing for planlegger1, som stopper med 22012 når rollen i svaret ikke er `rolle`. */
    const les = (rolle: string) =>
      `select set_config('role', 'service_role', true);
       select 1 / ((public.personal_fordelingsgrunnlag(${S}, '${KONTO.planlegger1}', '${dato}', '${dato}') ->> 'rolle') = '${rolle}')::int;`

    it('venter på at administratorrollen fjernes, og leses med rollen etterpå', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      expect(await samtidig(db, 'read committed', fjernAdmin(KONTO.planlegger1), les('planner'))).toEqual({ steg: '00000', commit: '00000' })
    }, 30_000)

    it('venter på at kalenderredigeringen eller medlemskapet tas bort, og avviser lesingen', async () => {
      for (const [hva, endring, kode] of [
        ['«Vis som»', visSom(KONTO.planlegger1, 'reader'), '42501'],
        ['medlemskapet', avsluttMedlemskap(KONTO.planlegger1), 'P0002'],
      ] as const) {
        const db = nyDatabase()
        expect((await samtidig(db, 'read committed', endring, les('planner'))).steg, hva).toBe(kode)
      }
    }, 60_000)

    it('en lesing som er i gang, blir ferdig med rollen den begynte med, før rollen endres', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      expect(await samtidig(db, 'read committed', les('localAdmin'), fjernAdmin(KONTO.planlegger1))).toEqual({ steg: '00000', commit: '00000' })
    }, 30_000)
  })

  // A-NY-12 (#631): kollegaen endrer egne statuser med den samme kommandoen, låsen og revisjonen som planleggerne.
  describe('når en kollega og en planlegger endrer kollegaens celle samtidig', () => {
    const kollega = () => iR[KONTO.kollega]!
    const endreR = (bruker: string, status: string | null, revisjon: number | null = null) =>
      `${som(bruker)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    const cellen = (db: string) =>
      psql(
        db,
        `select coalesce(string_agg(status_id || ':' || revisjon, ','), '') from personal.oppforinger where medarbeider_id = '${kollega()}' and dato = '${dato}'`,
      )
    const revisjon = (db: string) => Number(cellen(db).split(':')[1])

    it('gir konflikt, ikke lydløs overskriving, hvem som enn kommer først', async () => {
      for (const [forst, andre, status] of [
        [KONTO.planlegger1, KONTO.kollega, 'borte'],
        [KONTO.kollega, KONTO.planlegger1, 'hjemmekontor'],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', endreR(forst, status), endreR(andre, status === 'borte' ? 'hjemmekontor' : 'borte'))
        expect(r.steg, forst).toBe('PT409')
        expect(cellen(db).split(':')[0], forst).toBe(status)
      }
    }, 60_000)

    it('avviser angringen når planleggeren har endret cellen, også mens endringen pågår', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreR(KONTO.kollega, 'hjemmekontor')} commit;`)
      const egen = revisjon(db)
      // Angre er en ny, validert endring fra revisjonen kollegaen så (A-NY-12).
      const r = await samtidig(db, 'read committed', endreR(KONTO.planlegger1, 'borte', egen), endreR(KONTO.kollega, null, egen))
      expect(r.steg).toBe('PT409')
      expect(cellen(db).split(':')[0]).toBe('borte')
      const planleggerens = cellen(db)
      const okt = new Okt(db)
      try {
        expect(await okt.kjor(`begin; ${endreR(KONTO.kollega, null, egen)}`)).toBe('PT409')
        expect(await okt.kjor('rollback;')).toBe('00000')
      } finally {
        okt.avslutt()
      }
      expect(cellen(db)).toBe(planleggerens)
    }, 30_000)

    it('lar kollegaen angre sin egen endring når ingen andre har rørt cellen', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreR(KONTO.kollega, 'hjemmekontor')} commit;`)
      psql(db, `begin; ${endreR(KONTO.kollega, null, revisjon(db))} commit;`)
      expect(cellen(db)).toBe('')
    }, 30_000)
  })

  // Dørklokken (#631) har én rad per fagmiljø og måned, og en endring over flere
  // måneder ringer dem i stigende rekkefølge, så to endringer ikke kan låse hverandre.
  describe('når to endringer over de samme to månedene ringer dørklokken samtidig', () => {
    /** De to første virkedagene i måneden etter `dato` og i måneden etter den. */
    const dager = (() => {
      const virkedag = (d: string) => weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)
      const forste = (maned: string) => {
        const ut: string[] = []
        for (let d = `${maned}-01`; ut.length < 2; d = addDays(d, 1)) if (virkedag(d)) ut.push(d)
        return ut
      }
      const a = addDays(`${dato.slice(0, 7)}-01`, 40).slice(0, 7)
      const b = addDays(`${a}-01`, 40).slice(0, 7)
      return { a, b, i_a: forste(a), i_b: forste(b) }
    })()
    const endreDager = (bruker: string, navn: string, datoer: string[]) =>
      `${som(bruker)} select public.personal_endre_kalender(${S}, '${JSON.stringify(
        datoer.map((d) => ({ medarbeider: ider[navn], dato: d, revisjon: null, status: 'borte' })),
      )}');`

    it('venter heller enn å gi vranglås, når forespørslene lister månedene i motsatt rekkefølge', async () => {
      const db = nyDatabase()
      psql(db, `insert into public.personal_klokker (fagmiljo_id, maned) values (${S}, '${dager.a}-01'), (${S}, '${dager.b}-01') on conflict do nothing;`)
      const holder = new Okt(db)
      const en = new Okt(db)
      const to = new Okt(db)
      try {
        // En tredje holder den andre måneden, så den første endringen står midt i ringingen.
        expect(await holder.kjor(`begin; select 1 from public.personal_klokker where fagmiljo_id = ${S} and maned = '${dager.b}-01' for update;`)).toBe('00000')
        expect(await en.kjor('begin;')).toBe('00000')
        expect(await to.kjor('begin;')).toBe('00000')
        // Den første lister den senere måneden først, den andre den tidligere.
        const svarEn = en.send(endreDager(KONTO.planlegger1, 'Alma Berg', [dager.i_b[0]!, dager.i_a[0]!]))()
        expect(await en.venterFortsatt(svarEn, 500)).toBe(true)
        const svarTo = to.send(endreDager(KONTO.planlegger2, 'Noor Aasen', [dager.i_a[1]!, dager.i_b[1]!]))()
        expect(await to.venterFortsatt(svarTo, 500)).toBe(true)
        expect(await holder.kjor('commit;')).toBe('00000')
        // Uten fast rekkefølge ville den første nå vente på den tidligere måneden, som den andre holder (40P01).
        expect(await svarEn).toBe('00000')
        expect(await to.venterFortsatt(svarTo, 300)).toBe(true)
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await svarTo).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
      } finally {
        holder.avslutt()
        en.avslutt()
        to.avslutt()
      }
      expect(psql(db, `select count(*) from personal.oppforinger where fagmiljo_id = ${S}`)).toBe('4')
    }, 30_000)
  })

  // Fritaksraden og den vanlige raden for samme måned: to slag, men én låserekkefølge (K-DAT-2, K-DAT-3).
  describe('når den ene endrer bare fritaket og den andre det de andre ser, i samme måned', () => {
    /** Fire virkedager i en måned frem, med Borte for Noor Aasen og begge radene i dørklokken. */
    const dager = (() => {
      const maned = addDays(`${dato.slice(0, 7)}-01`, 40).slice(0, 7)
      const ut: string[] = []
      for (let d = `${maned}-01`; ut.length < 4; d = addDays(d, 1)) if (weekdayIndex(d) < 5 && !holidaysForYear(Number(d.slice(0, 4))).has(d)) ut.push(d)
      return ut as [string, string, string, string]
    })()
    const noor = () => ider['Noor Aasen']
    const celle = (db: string, dag: string) =>
      JSON.parse(
        psql(db, `select json_build_object('revisjon', revisjon, 'fritak_revisjon', fritak_revisjon) from personal.oppforinger where medarbeider_id = '${noor()}' and dato = '${dag}'`),
      ) as { revisjon: number; fritak_revisjon: number }
    const endreCeller = (endringer: Record<string, unknown>[]) =>
      `${som(KONTO.admin)} select public.personal_endre_kalender(${S}, '${JSON.stringify(endringer)}');`
    /** Bare fritaket, som endring i `personal_endre_kalender`. */
    const fritak = (db: string, dag: string) => {
      const c = celle(db, dag)
      return { medarbeider: noor(), dato: dag, revisjon: c.revisjon, status: 'borte', fritak: true, fritak_revisjon: c.fritak_revisjon }
    }
    /** Bare fritaket, med `personal_sett_fritak`. */
    const settFritak = (db: string, dag: string) => {
      const c = celle(db, dag)
      return `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${noor()}', '${dag}', true, ${c.revisjon}, ${c.fritak_revisjon});`
    }
    const merknad = (db: string, dag: string) => {
      const c = celle(db, dag)
      return { medarbeider: noor(), dato: dag, revisjon: c.revisjon, status: 'borte', merknad: 'Rom 2', fritak_revisjon: c.fritak_revisjon }
    }
    const forbered = () => {
      const db = nyDatabase()
      psql(db, `begin; ${endreCeller(dager.map((d) => ({ medarbeider: noor(), dato: d, revisjon: null, status: 'borte' })))} commit;`)
      // Fritaksraden finnes også: et fritak gitt og fjernet igjen før testen.
      for (const pa of [true, false]) {
        const c = celle(db, dager[0])
        psql(db, `begin; ${endreCeller([{ medarbeider: noor(), dato: dager[0], revisjon: c.revisjon, status: 'borte', fritak: pa, fritak_revisjon: c.fritak_revisjon }])} commit;`)
      }
      expect(psql(db, `select string_agg(slag, ',' order by slag) from public.personal_klokker where fagmiljo_id = ${S} and maned = '${dager[0].slice(0, 7)}-01'`)).toBe(
        'fritak,kalender',
      )
      return db
    }
    const slutt = (db: string) =>
      psql(
        db,
        `select string_agg(to_char(dato, 'DD') || ':' || fritak || ':' || coalesce(merknad, '-'), ',' order by dato) from personal.oppforinger where medarbeider_id = '${noor()}'`,
      )
    const ventet = (() => {
      const [d1, d2, d3, d4] = dager.map((d) => d.slice(8))
      return `${d1}:true:-,${d2}:false:Rom 2,${d3}:false:Rom 2,${d4}:true:-`
    })()

    for (const vei of ['endre', 'sett_fritak'] as const) {
      it(`lagrer begge når A har tatt fritaket og venter på den vanlige raden som B holder, og B så endrer et fritak (${vei})`, async () => {
        const db = forbered()
        const [d1, d2, d3, d4] = dager
        const [a, b] = [new Okt(db), new Okt(db)]
        try {
          expect(await a.kjor('begin;')).toBe('00000')
          expect(await b.kjor('begin;')).toBe('00000')
          // B lagrer en merknad dag 3 og holder den vanlige raden for måneden.
          expect(await b.kjor(endreCeller([merknad(db, d3)]))).toBe('00000')
          // A endrer bare fritaket dag 1 og så merknaden dag 2, og venter på den vanlige raden.
          if (vei === 'sett_fritak') expect(await a.kjor(settFritak(db, d1))).toBe('00000')
          const svarA = a.send(endreCeller(vei === 'endre' ? [fritak(db, d1), merknad(db, d2)] : [merknad(db, d2)]))()
          expect(await a.venterFortsatt(svarA, 500)).toBe(true)
          // B endrer bare fritaket dag 4. Med fritaksraden låst underveis ville B nå vente på A, og A på B (40P01).
          expect(await b.kjor(vei === 'endre' ? endreCeller([fritak(db, d4)]) : settFritak(db, d4))).toBe('00000')
          expect(await b.kjor('commit;')).toBe('00000')
          expect(await svarA).toBe('00000')
          expect(await a.kjor('commit;')).toBe('00000')
        } finally {
          a.avslutt()
          b.avslutt()
        }
        expect(slutt(db)).toBe(ventet)
      }, 30_000)
    }

    it('lagrer begge når hver kommando har fritaket og merknaden i motsatt rekkefølge, mens en tredje holder den vanlige raden', async () => {
      const db = forbered()
      const [d1, d2, d3, d4] = dager
      const maned = `${d1.slice(0, 7)}-01`
      const [holder, a, b] = [new Okt(db), new Okt(db), new Okt(db)]
      try {
        expect(await holder.kjor(`begin; select 1 from public.personal_klokker where fagmiljo_id = ${S} and maned = '${maned}' and slag = 'kalender' for update;`)).toBe(
          '00000',
        )
        expect(await a.kjor('begin;')).toBe('00000')
        expect(await b.kjor('begin;')).toBe('00000')
        const svarA = a.send(endreCeller([fritak(db, d1), merknad(db, d2)]))()
        expect(await a.venterFortsatt(svarA, 500)).toBe(true)
        const svarB = b.send(endreCeller([merknad(db, d3), fritak(db, d4)]))()
        expect(await b.venterFortsatt(svarB, 500)).toBe(true)
        expect(await holder.kjor('commit;')).toBe('00000')
        expect(await svarA).toBe('00000')
        expect(await a.kjor('commit;')).toBe('00000')
        expect(await svarB).toBe('00000')
        expect(await b.kjor('commit;')).toBe('00000')
      } finally {
        holder.avslutt()
        a.avslutt()
        b.avslutt()
      }
      expect(slutt(db)).toBe(ventet)
      // Begge radene er ringt, fritaksraden ved slutten av transaksjonene.
      expect(psql(db, `select count(*) from public.personal_klokker where fagmiljo_id = ${S} and maned = '${maned}' and siste_endring > now() - interval '1 minute'`)).toBe('2')
    }, 30_000)
  })

  // P4e (#643): reglene lagres bare mot det virkningen ble regnet ut fra. Lagringen tar
  // oppsettlåsen eksklusivt før stempelet leses; det som endrer kalenderen eller
  // medarbeiderne, tar den delt (eller tilgangslåsen), og er da enten med i stempelet
  // eller venter til lagringen er ferdig og kontrolleres mot de nye reglene.
  describe('når reglene lagres mens kalenderen eller medarbeiderne endres (P4e)', () => {
    const stempel = (db: string, f = S) => psql(db, `select personal.virkningsstempel(${f})`)
    const versjonerI = (db: string, f: string) => psql(db, `select string_agg(versjon::text, ',' order by versjon) from personal.oppsett where fagmiljo_id = ${f}`)
    /** `personal_lagre_regler` som den lokale administratoren, med stempelet virkningen ble regnet ut fra. */
    const lagreRegler = (db: string, f: string, st: string, endre: (regler: { statuses: { id: string }[] }) => void = () => undefined) => {
      const regler = JSON.parse(psql(db, `select regler from personal.oppsett where fagmiljo_id = ${f} and versjon = 1`))
      endre(regler)
      return `${som(KONTO.admin)} select public.personal_lagre_regler(${f}, '${JSON.stringify({ enhet: ENHET, regler })}', 1, '${st}');`
    }
    const utenHjemmekontor = (r: { statuses: { id: string }[] }) => {
      r.statuses = r.statuses.filter((x) => x.id !== 'hjemmekontor')
    }

    it('avviser lagringen (PT412) når en endring i kalenderen var i gang, og lagrer ingenting', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }]), lagreRegler(db, S, stempel(db)))
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, S)).toBe('1')
      expect(celler(db).map((c) => c.status)).toEqual(['vakt1'])
    }, 30_000)

    it('lar en endring i kalenderen vente på lagringen og kontrolleres mot de nye reglene', async () => {
      for (const [hva, status, resultat] of [
        ['en status de nye reglene fjerner', 'hjemmekontor', '22023'],
        ['en status de nye reglene beholder', 'vakt1', '00000'],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', lagreRegler(db, S, stempel(db), utenHjemmekontor), endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status }]))
        expect(r.steg, hva).toBe(resultat)
        expect(versjonerI(db, S), hva).toBe('1,2')
        const lagret = psql(db, `select coalesce(string_agg(status_id || ':' || regelversjon, ','), '') from personal.oppforinger where fagmiljo_id = ${S} and dato = '${dato}'`)
        expect(lagret, hva).toBe(resultat === '00000' ? 'vakt1:2' : '')
      }
    }, 60_000)

    it('avviser lagringen når kvalifikasjonene ble endret mens den ventet', async () => {
      const db = nyDatabase()
      const alma = ider['Alma Berg']!
      const rev = psql(db, `select revisjon from personal.medarbeidere where id = '${alma}'`)
      const st = stempel(db)
      const r = await samtidig(
        db,
        'read committed',
        `${som(KONTO.planlegger1)} select public.personal_sett_kvalifikasjoner(${S}, '${alma}', '["vakt1"]', ${rev});`,
        lagreRegler(db, S, st),
      )
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, S)).toBe('1')
    }, 30_000)

    it('avviser lagringen når et medlemskap ble avsluttet mens den ventet, der medlemmene er medarbeiderne', async () => {
      const db = nyDatabase()
      const st = stempel(db, R)
      const r = await samtidig(
        db,
        'read committed',
        `select intern.las_tilgang(null, 'Syntetisk test: medlemskap avsluttet');
         update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R} and status <> 'deaktivert';`,
        lagreRegler(db, R, st),
      )
      expect(r.steg).toBe('PT412')
      expect(versjonerI(db, R)).toBe('1')
    }, 30_000)

    it('lagrer når ingenting er endret, og stempelet er da et annet etterpå', async () => {
      const db = nyDatabase()
      const st = stempel(db)
      expect(psql(db, `begin; ${lagreRegler(db, S, st)} commit;`)).toContain('"version": 2')
      expect(versjonerI(db, S)).toBe('1,2')
      expect(stempel(db)).not.toBe(st)
    }, 30_000)
  })

  // K-DAT-6 (personal.md §8.7 «Ytelse»): et fagmiljø med 30 medarbeidere og statuser hele arbeidsåret.
  describe('når påminnelsene lagres mens kollegaens vakt endres (P6, K-VAR-1), i et fagmiljø der medlemmene er medarbeiderne', () => {
    const kollega = () => iR[KONTO.kollega]!
    type Valg = { status: string; dager: number; kl: string }[]
    const DAGEN_FOER: Valg = [{ status: 'referent', dager: 1, kl: '15:00' }]
    const versjonen = (db: string) => psql(db, `select personal.paaminnelsesversjon(${R}, '${KONTO.kollega}')`)
    /** Kollegaens lagring av valgene, fra versjonen som er lagret nå (som appen). */
    const lagreValg = (db: string, valg: Valg) =>
      `${som(KONTO.kollega)} select public.personal_lagre_paaminnelser(${R}, '${JSON.stringify(valg)}', '${versjonen(db)}');`
    /** Planleggerens publiserte endring av kollegaens dag. */
    const vakt = (status: string | null, revisjon: number | null = null) =>
      `${som(KONTO.planlegger1)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    /** De planlagte påminnelsene til kollegaen, med klokkeslettet i Oslo. */
    const planlagt = (db: string) =>
      psql(
        db,
        `select coalesce(string_agg(to_char(kl at time zone 'Europe/Oslo', 'YYYY-MM-DD HH24:MI'), ',' order by kl), '')
         from intern.enhetsvarsler where formal = 'kalender' and bruker_id = '${KONTO.kollega}' and ferdig_kl is null`,
      )
    const dagenFoer = (kl: string) => `${addDays(dato, -1)} ${kl}`

    /**
     * Lagringen og vakten i hver sin transaksjon, i rekkefølgen `forst`. Den
     * som lagrer valgene, holder låsen for kollegaens påminnelser til den er
     * ferdig, så vaktens commit venter på den (uten vranglås), og avgjør
     * deretter med det som er lagret.
     */
    async function samtidigLagring(db: string, forst: 'lagringen' | 'vakten', valg: Valg, status: string | null, revisjon: number | null = null) {
      const lagring = new Okt(db)
      const endring = new Okt(db)
      const lagre = lagreValg(db, valg)
      try {
        expect(await lagring.kjor('begin;')).toBe('00000')
        expect(await endring.kjor('begin;')).toBe('00000')
        for (const steg of forst === 'lagringen' ? [() => lagring.kjor(lagre), () => endring.kjor(vakt(status, revisjon))] : [() => endring.kjor(vakt(status, revisjon)), () => lagring.kjor(lagre)])
          expect(await steg()).toBe('00000')
        const commit = endring.send('commit;')()
        expect(await endring.venterFortsatt(commit, 500)).toBe(true)
        expect(await lagring.kjor('commit;')).toBe('00000')
        expect(await commit).toBe('00000')
      } finally {
        lagring.avslutt()
        endring.avslutt()
      }
    }

    for (const forst of ['lagringen', 'vakten'] as const) {
      it(`planlegger én påminnelse når den første lagres mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        await samtidigLagring(db, forst, DAGEN_FOER, 'referent')
        expect(planlagt(db)).toBe(dagenFoer('15:00'))
      }, 30_000)

      it(`planlegger ingen når den siste fjernes mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} commit;`)
        await samtidigLagring(db, forst, [], 'referent')
        expect(planlagt(db)).toBe('')
      }, 30_000)

      it(`planlegger den nye når den endres mens en ny vakt publiseres (${forst} først)`, async () => {
        const db = nyDatabase()
        psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} commit;`)
        await samtidigLagring(db, forst, [{ status: 'referent', dager: 1, kl: '08:00' }], 'referent')
        expect(planlagt(db)).toBe(dagenFoer('08:00'))
      }, 30_000)
    }

    it('planlegger én når vakten er publisert før den første påminnelsen lagres', async () => {
      const db = nyDatabase()
      const lagring = new Okt(db)
      const endring = new Okt(db)
      try {
        // Lagringens transaksjon er åpnet før vakten publiseres, men lagrer etterpå.
        expect(await lagring.kjor('begin;')).toBe('00000')
        expect(await endring.kjor(`begin; ${vakt('referent')} commit;`)).toBe('00000')
        expect(await lagring.kjor(lagreValg(db, DAGEN_FOER))).toBe('00000')
        expect(await lagring.kjor('commit;')).toBe('00000')
      } finally {
        lagring.avslutt()
        endring.avslutt()
      }
      expect(planlagt(db)).toBe(dagenFoer('15:00'))
    }, 30_000)

    it('avlyser påminnelsen når vakten fjernes mens valget lagres på nytt', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${lagreValg(db, DAGEN_FOER)} ${vakt('referent')} commit;`)
      expect(planlagt(db)).toBe(dagenFoer('15:00'))
      const revisjon = Number(psql(db, `select revisjon from personal.oppforinger where medarbeider_id = '${kollega()}' and dato = '${dato}'`))
      await samtidigLagring(db, 'lagringen', DAGEN_FOER, null, revisjon)
      expect(planlagt(db)).toBe('')
    }, 30_000)
  })
})
