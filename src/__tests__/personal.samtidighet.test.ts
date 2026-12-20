/**
 * Personalkalenderen ved samtidige transaksjoner, på ekte Postgres med hele
 * databasestrukturen (#616, docs/personal-database.md, «Samtidighet»; K-DAT-3).
 * Oppsettet står i `hjelp/personalsamtidighet.ts`; de andre delene av
 * samtidigheten står i `personal-*.samtidighet.test.ts` (delt for CI, #1084).
 *
 * To planleggere endrer den samme cellen, eller gir den samme vakten til hver
 * sin medarbeider samme dag, samtidig. Den andre venter på låsen for datoen og
 * avvises når den første er ferdig: med konflikt (`PT409`) eller med
 * regelbruddet. Ingen endring går tapt, og grensene holder også rett i
 * tabellen. Fritaket mot en samtidig statusendring, to lagringer av
 * oppsettet, og oppsettet mot kalenderen gir det samme. I `repeatable read`
 * stoppes endringene (`25001`).
 *
 * P2c (#620): i et syntetisk fagmiljø som ikke er testmiljø, der medlemmene er
 * medarbeiderne, ryddes en registrering eller kvalifikasjon som ble lagret like
 * før medlemskapet ble avsluttet, og en som venter på avslutningen, avvises,
 * også rett i tabellen. To endringer av innstillingene fra den samme revisjonen
 * gir konflikt.
 *
 * Bare syntetiske kontoer og medarbeidere, i syntetiske fagmiljøer.
 */
import { describe, expect, it } from 'vitest'
import { Okt, psql, SERVER } from './hjelp/ektepostgres'
import { ENHET, KONTO, R, S, samtidighetsmiljo, som } from './hjelp/personalsamtidighet'

describe.skipIf(!SERVER)('samtidige endringer i personalkalenderen (ekte Postgres)', () => {
  const { ider, iR, dato, nyDatabase, endre, celler, samtidig, giAdmin, lagre, versjoner, visSom, simuleringer } = samtidighetsmiljo()

  describe('i read committed, som data-API-et bruker', () => {
    it('gir konflikt når to lagrer oppsettet fra den samme versjonen', async () => {
      const db = nyDatabase()
      giAdmin(db, KONTO.planlegger1)
      const r = await samtidig(db, 'read committed', lagre(db)(KONTO.admin), lagre(db)(KONTO.planlegger1))
      expect(r.steg).toBe('PT409')
      expect(versjoner(db)).toBe('1,2')
    }, 30_000)

    it('gir konflikt, ikke tap, når to legger inn en status i den samme tomme cellen', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }]), endre(KONTO.planlegger2, [{ navn: 'Alma Berg', status: 'ferie' }]))
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('gir konflikt når to endrer den samme cellen fra den samme revisjonen', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])} commit;`)
      const revisjon = celler(db)[0]!.revisjon
      const r = await samtidig(
        db,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Alma Berg', revisjon, status: 'ferie' }]),
        endre(KONTO.planlegger2, [{ navn: 'Alma Berg', revisjon, status: 'hjemmekontor' }]),
      )
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => c.status)).toEqual(['ferie'])
    }, 30_000)

    it('gir vakten til bare én når to tildeler den til hver sin samme dag', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'vakt1' }]), endre(KONTO.planlegger2, [{ navn: 'Tobias Lunde', status: 'vakt1' }]))
      // Regelbruddet: «Vakt 1 er alt tildelt samme dag.»
      expect(r.steg).toBe('22023')
      expect(celler(db).filter((c) => c.status === 'vakt1').map((c) => c.navn)).toEqual(['Alma Berg'])
    }, 30_000)

    it('holder grensen rett i tabellen, forbi kommandoene', async () => {
      const db = nyDatabase()
      const ny = (navn: string) =>
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider[navn]}', '${dato}', 'vakt1', 1);`
      const r = await samtidig(db, 'read committed', ny('Alma Berg'), ny('Tobias Lunde'))
      // Den andre venter på datoen, og stoppes av grensen ved commit.
      expect([r.steg, r.commit]).toEqual(['00000', '23514'])
      expect(celler(db).filter((c) => c.status === 'vakt1').map((c) => c.navn)).toEqual(['Alma Berg'])
    }, 30_000)

    it('holder kombinasjonsreglene rett i tabellen når to legger inn hver sin status samme dag (#1028)', async () => {
      // Sandkasse har ingen kombinasjoner: to registreringer samme dag kan aldri stå sammen.
      const db = nyDatabase()
      const ny = (status: string) =>
        `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider['Alma Berg']}', '${dato}', '${status}', 1);`
      const r = await samtidig(db, 'read committed', ny('borte'), ny('hjemmekontor'))
      // Den andre venter på datoen, og stoppes av kombinasjonskontrollen ved commit.
      expect([r.steg, r.commit]).toEqual(['00000', '23514'])
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('avviser den andre av to nye registreringer samme dag med registreringsformen når de ikke kan kombineres (#1028)', async () => {
      const db = nyDatabase()
      const ny = (bruker: string, status: string) =>
        `${som(bruker)} select public.personal_endre_kalender(${S}, '${JSON.stringify([
          { medarbeider: ider['Alma Berg'], dato, oppforing: null, revisjon: null, status },
        ])}');`
      const r = await samtidig(db, 'read committed', ny(KONTO.planlegger1, 'borte'), ny(KONTO.planlegger2, 'hjemmekontor'))
      // «Borte kan ikke kombineres med hjemmekontor.»: ingenting fjernes uten at det er bedt om.
      expect(r.steg).toBe('22023')
      expect(celler(db).map((c) => [c.navn, c.status])).toEqual([['Alma Berg', 'borte']])
    }, 30_000)

    it('gir konflikt når fritaket settes mens statusen endres', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const r = await samtidig(
        db,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'hjemmekontor' }]),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`,
      )
      expect(r.steg).toBe('PT409')
      expect(celler(db).map((c) => [c.status, c.fritak])).toEqual([['hjemmekontor', false]])
    }, 30_000)

    it('gir en vanlig konflikt eller en lagret endring, ingen vranglås, når fritaket og flere celler samme dag endres samtidig', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const fritak = `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`
      const merknad = endre(KONTO.planlegger1, [
        { navn: 'Tobias Lunde', status: 'ferie' },
        { navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', merknad: 'Rom 2' },
      ])
      // Fritaket først: merknaden har den samme revisjonen og lagres etterpå.
      expect(await samtidig(db, 'read committed', fritak, merknad)).toEqual({ steg: '00000', commit: '00000' })
      // Merknaden først: fritaket mot den gamle revisjonen er en vanlig konflikt.
      const db2 = nyDatabase()
      psql(db2, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o2 = celler(db2)[0]!
      const r = await samtidig(
        db2,
        'read committed',
        endre(KONTO.planlegger1, [
          { navn: 'Tobias Lunde', status: 'ferie' },
          { navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', merknad: 'Rom 2' },
        ]),
        `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o2.revisjon}, ${o2.fritak_revisjon});`,
      )
      expect(r.steg).toBe('PT409')
      // Begge rekkefølgene lagrer hele merknadsendringen; fritaket bare når det kom først.
      expect(celler(db).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', true], ['Tobias Lunde', 'ferie', false]])
      expect(celler(db2).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', false], ['Tobias Lunde', 'ferie', false]])
    }, 30_000)

    it('lagrer en status med fritak i én transaksjon: et samtidig fritak eller en samtidig status gir konflikt for hele endringen', async () => {
      // Angre som gjenoppretter Borte med fritak for Noor og samtidig en annen celle, mens fritaket endres av en annen.
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const angre = endre(KONTO.admin, [
        { navn: 'Tobias Lunde', status: 'ferie' },
        { navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon },
      ])
      const fritak = `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`
      const r = await samtidig(db, 'read committed', fritak, angre)
      expect(r.steg).toBe('PT409')
      // Ingen del av angringen er lagret: Tobias har ingen status, og fritaket er det den andre satte.
      expect(celler(db).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'borte', true]])

      // En samtidig ny status i den samme cellen: angringen med fritak avvises helt.
      const db2 = nyDatabase()
      psql(db2, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'hjemmekontor' }])} commit;`)
      const o2 = celler(db2)[0]!
      const r2 = await samtidig(
        db2,
        'read committed',
        endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'ferie' }]),
        endre(KONTO.admin, [
          { navn: 'Tobias Lunde', status: 'ferie' },
          { navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', fritak: true },
        ]),
      )
      expect(r2.steg).toBe('PT409')
      expect(celler(db2).map((c) => [c.navn, c.status, c.fritak])).toEqual([['Noor Aasen', 'ferie', false]])
    }, 30_000)

    it('lar ikke en foreldet sletting eller erstatning fjerne et nyere fritak, i begge rekkefølger, og ikke angre over det', async () => {
      const borte = `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`
      const resultat = (db: string) => celler(db).map((c) => [c.navn, c.status, c.fritak])
      for (const ny of [null, 'hjemmekontor'] as const) {
        // A gir fritak (den ordinære revisjonen er den samme); B fjerner eller erstatter med fritaksrevisjonen fra før.
        const db = nyDatabase()
        psql(db, borte)
        const o = celler(db)[0]!
        const gi = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon }])
        const fjern = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: ny, fritak_revisjon: o.fritak_revisjon }])
        expect((await samtidig(db, 'read committed', gi, fjern)).steg, `fritak først, så ${ny ?? 'sletting'}`).toBe('PT409')
        expect(resultat(db)).toEqual([['Noor Aasen', 'borte', true]])
        // Motsatt rekkefølge: B først, så avvises fritaket fra den gamle hentingen.
        const db2 = nyDatabase()
        psql(db2, borte)
        const o2 = celler(db2)[0]!
        const fjern2 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: ny, fritak_revisjon: o2.fritak_revisjon }])
        const gi2 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o2.revisjon, status: 'borte', fritak: true, fritak_revisjon: o2.fritak_revisjon }])
        expect((await samtidig(db2, 'read committed', fjern2, gi2)).steg, `${ny ?? 'sletting'} først, så fritak`).toBe('PT409')
        expect(resultat(db2)).toEqual(ny ? [['Noor Aasen', ny, false]] : [])
      }
      // Angre etter en annens fritak: B satte Borte i stedet for Ferie, A gir fritak, B angrer til Ferie med det B så.
      const db3 = nyDatabase()
      psql(db3, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'ferie' }])} commit;`)
      psql(db3, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: celler(db3)[0]!.revisjon, status: 'borte' }])} commit;`)
      const b = celler(db3)[0]!
      const gi3 = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: b.revisjon, status: 'borte', fritak: true, fritak_revisjon: b.fritak_revisjon }])
      const angre = endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: b.revisjon, status: 'ferie', fritak_revisjon: b.fritak_revisjon }])
      expect((await samtidig(db3, 'read committed', gi3, angre)).steg).toBe('PT409')
      expect(resultat(db3)).toEqual([['Noor Aasen', 'borte', true]])
    }, 60_000)

    it('lar ikke en merknad eller angre av den bygge på et eldre fritak, i begge rekkefølger og begge retninger', async () => {
      const merknad = (db: string) => psql(db, `select coalesce(string_agg(coalesce(merknad, '-'), ','), '') from personal.oppforinger where dato = '${dato}'`)
      const tilstand = (db: string) => [...celler(db).map((c) => [c.navn, c.status, c.fritak]), merknad(db)]
      for (const [for_, etter] of [
        [false, true],
        [true, false],
      ] as const) {
        const start = (db: string) => {
          psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
          if (for_) {
            const o = celler(db)[0]!
            psql(db, `begin; ${endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', fritak: true, fritak_revisjon: o.fritak_revisjon }])} commit;`)
          }
          return celler(db)[0]!
        }
        // Hele cellen slik A ser den, med fritaket endret.
        const fritak = (o: { revisjon: number; fritak_revisjon: number }, tekst?: string) =>
          endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', ...(tekst ? { merknad: tekst } : {}), fritak: etter, fritak_revisjon: o.fritak_revisjon }])
        const notat = (o: { revisjon: number; fritak_revisjon: number }, tekst?: string) =>
          endre(KONTO.admin, [{ navn: 'Noor Aasen', revisjon: o.revisjon, status: 'borte', ...(tekst ? { merknad: tekst } : {}), fritak_revisjon: o.fritak_revisjon }])

        // A endrer fritaket mens B lagrer en merknad fra den samme hentingen, i begge rekkefølger.
        const db = nyDatabase()
        const o = start(db)
        expect((await samtidig(db, 'read committed', fritak(o), notat(o, 'Rom 2'))).steg, `fritak ${etter}, så merknad`).toBe('PT409')
        expect(tilstand(db)).toEqual([['Noor Aasen', 'borte', etter], '-'])
        const db2 = nyDatabase()
        const o2 = start(db2)
        expect((await samtidig(db2, 'read committed', notat(o2, 'Rom 2'), fritak(o2))).steg, `merknad, så fritak ${etter}`).toBe('PT409')
        expect(tilstand(db2)).toEqual([['Noor Aasen', 'borte', for_], 'Rom 2'])

        // B har lagret merknaden; A endrer fritaket; B angrer merknaden med det B fikk tilbake: avvist, fritaket står.
        const b = celler(db2)[0]!
        expect((await samtidig(db2, 'read committed', fritak(b, 'Rom 2'), notat(b))).steg).toBe('PT409')
        expect(tilstand(db2)).toEqual([['Noor Aasen', 'borte', etter], 'Rom 2'])
      }
    }, 60_000)

    it('tar datoen før raden også for fritaket, så ingen venter i ring', async () => {
      const db = nyDatabase()
      psql(db, `begin; ${endre(KONTO.planlegger1, [{ navn: 'Noor Aasen', status: 'borte' }])} commit;`)
      const o = celler(db)[0]!
      const [en, to, tre] = [new Okt(db), new Okt(db), new Okt(db)]
      try {
        expect(await en.kjor(`begin; ${endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'ferie' }])}`)).toBe('00000')
        const fritak = to.send(`begin; ${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Noor Aasen']}', '${dato}', true, ${o.revisjon}, ${o.fritak_revisjon});`)()
        expect(await to.venterFortsatt(fritak, 500)).toBe(true)
        // Fritaket venter på datoen uten å holde raden: en tredje får raden straks.
        expect(await tre.kjor(`begin; select 1 from personal.oppforinger where medarbeider_id = '${ider['Noor Aasen']}' and dato = '${dato}' for update nowait; rollback;`)).toBe('00000')
        expect(await en.kjor('commit;')).toBe('00000')
        expect(await fritak).toBe('00000')
        expect(await to.kjor('commit;')).toBe('00000')
      } finally {
        en.avslutt()
        to.avslutt()
        tre.avslutt()
      }
    }, 30_000)

    describe('når oppsettet fjerner en status samtidig som den tas i bruk', () => {
      const utenHjemmekontor = (db: string) => {
        const regler = JSON.parse(psql(db, `select regler from personal.oppsett where fagmiljo_id = ${S} and versjon = 1`))
        regler.statuses = regler.statuses.filter((x: { id: string }) => x.id !== 'hjemmekontor')
        return `${som(KONTO.admin)} select public.personal_lagre_oppsett(${S}, '${JSON.stringify({
          enhet: ENHET,
          regler,
        })}', 1);`
      }
      const direkte = `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) select ${S}, id, '${dato}', 'hjemmekontor', 1 from personal.medarbeidere where syntetisk_navn = 'Alma Berg';`

      it('avviser registreringen når oppsettet lagres først, også rett i tabellen', async () => {
        for (const [hva, registrering, feil] of [
          ['kommandoen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'hjemmekontor' }]), '22023'],
          ['tabellen', direkte, '23514'],
        ] as const) {
          const db = nyDatabase()
          const r = await samtidig(db, 'read committed', utenHjemmekontor(db), registrering)
          expect(r.steg, hva).toBe(feil)
          expect(versjoner(db), hva).toBe('1,2')
          expect(celler(db), hva).toEqual([])
        }
      }, 60_000)

      it('avviser oppsettet når registreringen lagres først', async () => {
        for (const [hva, registrering] of [
          ['kommandoen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'hjemmekontor' }])],
          ['tabellen', direkte],
        ] as const) {
          const db = nyDatabase()
          const r = await samtidig(db, 'read committed', registrering, utenHjemmekontor(db))
          expect(r.steg, hva).toBe('22023')
          expect(versjoner(db), hva).toBe('1')
          expect(celler(db).map((c) => c.status), hva).toEqual(['hjemmekontor'])
        }
      }, 60_000)
    })
  })

  // P2c (#620): medarbeiderne i R følger medlemskapene (B13, K-MED-3), og
  // innstillingene har en revisjon per medarbeider (K-MED-2).
  describe('når medlemskapet eller innstillingene endres samtidig, i et fagmiljø der medlemmene er medarbeiderne', () => {
    const kollega = () => iR[KONTO.kollega]!
    const endreR = (bruker: string, status: string, revisjon: number | null = null) =>
      `${som(bruker)} select public.personal_endre_kalender(${R}, '${JSON.stringify([{ medarbeider: kollega(), dato, revisjon, status }])}');`
    const direkteR = () =>
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${R}, '${kollega()}', '${dato}', 'borte', 1);`
    /** Det `avslutt_medlemskap` gjør, for kollegaen i R. */
    const avsluttKollega = `select intern.las_tilgang(null, 'Syntetisk test: medlemskap avsluttet');
      update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R} and status <> 'deaktivert';`
    const cellerR = (db: string) =>
      psql(db, `select coalesce(string_agg(status_id, ',' order by dato), '') from personal.oppforinger where medarbeider_id = '${kollega()}'`)
    const aapen = (db: string) => psql(db, `select count(*) from personal.medarbeiderperioder where medarbeider_id = '${kollega()}' and til is null`)
    const revisjon = (db: string) => Number(psql(db, `select revisjon from personal.medarbeidere where id = '${kollega()}'`))
    const kvalifikasjoner = (bruker: string, statuser: string[], rev: number) =>
      `${som(bruker)} select public.personal_sett_kvalifikasjoner(${R}, '${kollega()}', '${JSON.stringify(statuser)}', ${rev});`
    const vaktandel = (bruker: string, prosent: number, rev: number) =>
      `${som(bruker)} select public.personal_lagre_vaktandel(${R}, '${kollega()}', '${JSON.stringify({ ordinary: [{ from: dato, percent: prosent }], temporary: [] })}', ${rev});`
    const aktiveKvalifikasjoner = (db: string) =>
      psql(db, `select coalesce(string_agg(status_id, ',' order by status_id), '') from personal.kvalifikasjoner where medarbeider_id = '${kollega()}' and til is null`)

    it('rydder en registrering som ble lagret like før medlemskapet ble avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', endreR(KONTO.planlegger1, 'borte'), avsluttKollega)
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(cellerR(db)).toBe('')
      expect(aapen(db)).toBe('0')
    }, 30_000)

    it('avviser en registrering som venter på at medlemskapet avsluttes', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', avsluttKollega, endreR(KONTO.planlegger1, 'borte'))
      // «… var ikke registrert som medarbeider denne dagen.»
      expect(r.steg).toBe('22023')
      expect(cellerR(db)).toBe('')
    }, 30_000)

    it('holder det samme rett i tabellen, der bare oppsettet låses', async () => {
      const direkte = direkteR()
      const db = nyDatabase()
      expect(await samtidig(db, 'read committed', direkte, avsluttKollega)).toEqual({ steg: '00000', commit: '00000' })
      expect(cellerR(db)).toBe('')
      const db2 = nyDatabase()
      expect((await samtidig(db2, 'read committed', avsluttKollega, direkte)).steg).toBe('23514')
      expect(cellerR(db2)).toBe('')
    }, 60_000)

    it('avviser en endring av innstillingene som venter på at medlemskapet avsluttes', async () => {
      for (const [hva, endring] of [
        ['kvalifikasjonene', (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev)],
        ['vaktandelen', (rev: number) => vaktandel(KONTO.planlegger1, 50, rev)],
      ] as const) {
        const db = nyDatabase()
        const r = await samtidig(db, 'read committed', avsluttKollega, endring(revisjon(db)))
        // «… er ikke lenger medarbeider.», ikke en konflikt.
        expect(r.steg, hva).toBe('22023')
        expect(aktiveKvalifikasjoner(db), hva).toBe('')
        expect(psql(db, `select count(*) from personal.vaktandeler where medarbeider_id = '${kollega()}'`), hva).toBe('0')
      }
    }, 60_000)

    it('avslutter kvalifikasjonene som ble satt like før medlemskapet ble avsluttet', async () => {
      const db = nyDatabase()
      const r = await samtidig(db, 'read committed', kvalifikasjoner(KONTO.planlegger1, ['vakt1'], revisjon(db)), avsluttKollega)
      expect(r).toEqual({ steg: '00000', commit: '00000' })
      expect(aktiveKvalifikasjoner(db)).toBe('')
    }, 30_000)

    it('gir konflikt, ikke tap, når to endrer innstillingene fra den samme revisjonen', async () => {
      for (const [hva, forst, andre, resultat] of [
        [
          'kvalifikasjonene',
          (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev),
          (rev: number) => kvalifikasjoner(KONTO.planlegger2, ['vakt2'], rev),
          (db: string) => aktiveKvalifikasjoner(db),
        ],
        [
          'vaktandelen',
          (rev: number) => vaktandel(KONTO.planlegger1, 50, rev),
          (rev: number) => vaktandel(KONTO.planlegger2, 80, rev),
          (db: string) => psql(db, `select plan -> 'ordinary' -> 0 ->> 'percent' from personal.vaktandeler where medarbeider_id = '${kollega()}'`),
        ],
        [
          'kvalifikasjonene mot vaktandelen',
          (rev: number) => kvalifikasjoner(KONTO.planlegger1, ['vakt1'], rev),
          (rev: number) => vaktandel(KONTO.planlegger2, 80, rev),
          (db: string) => `${aktiveKvalifikasjoner(db)}|${psql(db, `select count(*) from personal.vaktandeler where medarbeider_id = '${kollega()}'`)}`,
        ],
      ] as const) {
        const db = nyDatabase()
        const rev = revisjon(db)
        const r = await samtidig(db, 'read committed', forst(rev), andre(rev))
        expect(r.steg, hva).toBe('PT409')
        expect(resultat(db), hva).toBe(hva === 'vaktandelen' ? '50' : hva === 'kvalifikasjonene' ? 'vakt1' : 'vakt1|0')
        expect(revisjon(db), hva).toBe(rev + 1)
      }
    }, 90_000)
  })

  // Kontrollene etter en lås ville sett tilstanden fra før ventingen (`personal.krev_ferske_data`).
  describe('i repeatable read', () => {
    /** Det som endrer kalenderen eller oppsettet, med navnet i testen. */
    const endringer = (db: string): [string, string][] => [
      ['lagring av oppsettet', lagre(db)(KONTO.admin)],
      ['utpeking', `${som(KONTO.admin)} select public.personal_sett_vaktplanansvarlig(${S}, '${KONTO.planlegger1}', true);`],
      ['kvalifikasjon rett i tabellen', `insert into personal.kvalifikasjoner (medarbeider_id, status_id, fra) select id, 'vakt1', '2099-01-01' from personal.medarbeidere limit 1;`],
      ['endring i kalenderen', endre(KONTO.planlegger1, [{ navn: 'Alma Berg', status: 'borte' }])],
      ['fritak', `${som(KONTO.admin)} select public.personal_sett_fritak(${S}, '${ider['Alma Berg']}', '${dato}', true, 1, 1);`],
      ['oppføring rett i tabellen', `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, regelversjon) values (${S}, '${ider['Alma Berg']}', '${dato}', 'borte', 1);`],
      ['kvalifikasjonene', `${som(KONTO.planlegger1)} select public.personal_sett_kvalifikasjoner(${R}, '${iR[KONTO.kollega]}', '["vakt1"]', 1);`],
      ['vaktandelen', `${som(KONTO.planlegger1)} select public.personal_lagre_vaktandel(${R}, '${iR[KONTO.kollega]}', '{"ordinary":[{"from":"${dato}","percent":50}],"temporary":[]}', 1);`],
      ['avsluttet medlemskap', `update public.medlemskap set status = 'deaktivert', til = now() where bruker_id = '${KONTO.kollega}' and fagmiljo_id = ${R};`],
      ['«Vis som»', visSom(KONTO.admin, 'reader')],
    ]

    it('stopper endringene heller enn å avgjøre dem på gamle data', async () => {
      const db = nyDatabase()
      for (const [hva, sql] of endringer(db)) {
        const okt = new Okt(db)
        try {
          expect(await okt.kjor('begin isolation level repeatable read;')).toBe('00000')
          expect(await okt.kjor(sql), hva).toBe('25001')
        } finally {
          okt.avslutt()
        }
      }
      expect(versjoner(db)).toBe('1')
      expect(celler(db)).toEqual([])
      expect(psql(db, `select count(*) from personal.medarbeiderperioder where medarbeider_id = '${iR[KONTO.kollega]}' and til is null`)).toBe('1')
      expect(simuleringer(db)).toBe('0')
    }, 30_000)
  })
})
