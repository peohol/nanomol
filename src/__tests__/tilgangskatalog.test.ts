/**
 * Katalogvaktene (P1.1, docs/ousfar-nasjonal-p0-kartlegging.md §6.4): ingen
 * tabell som nettleseren når, uten radsikkerhet, og ingen funksjon som
 * nettleseren kan kalle, uten erklært kontroll. Vaktene skal stoppe nye hull
 * før rettighetene per fagmiljø kommer i P2, og de bevises med et hull som
 * lages med vilje.
 */
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FUNKSJONSKONTROLLER } from './data/funksjonskontroller'
import { nyDatabase } from './hjelp/testdatabase'
import {
  avvikFraErklaeringene,
  kallbareFunksjoner,
  tabellerUtenRadsikkerhet,
  visningerUtenInvoker,
} from './hjelp/tilgangskatalog'

let db: PGlite

beforeAll(async () => {
  db = await nyDatabase()
}, 120_000)

afterAll(async () => {
  await db.close()
})

describe('katalogvaktene', () => {
  it('finner ingen tabell uten radsikkerhet og ingen visning som går forbi den', async () => {
    expect(await tabellerUtenRadsikkerhet(db)).toEqual([])
    expect(await visningerUtenInvoker(db)).toEqual([])
  })

  it('har en erklært kontroll for hver funksjon nettleseren kan kalle, og ingen til overs', async () => {
    const funksjoner = await kallbareFunksjoner(db)
    expect(funksjoner.length).toBe(Object.keys(FUNKSJONSKONTROLLER).length)
    expect(avvikFraErklaeringene(funksjoner)).toEqual([])
  })

  it('gir ikke nettleseren noen funksjon med fagmiljøene utenom svaret om eget medlemskap', async () => {
    const signaturer = (await kallbareFunksjoner(db)).map((f) => f.signatur)
    // P2.0 og hjelperne for P2a–d svarer bare om den innloggede selv. P3:
    // administrasjonen av medlemskapene, som kontrollerer myndigheten selv
    // (`medlemskapsmyndighet`), og et nytt fagmiljø for systemarkitektene. P6:
    // gruppene, som kontrollerer myndigheten i gruppen selv (`gruppemyndighet`).
    expect(signaturer.filter((s) => /fagmilj|medlemskap|systemrolle|tilgang/.test(s)).sort()).toEqual([
      'avslutt_gruppemedlemskap(gruppe uuid, bruker uuid)',
      'avslutt_medlemskap(bruker uuid, fagmiljo uuid)',
      // #736: den innloggede fjerner en av sine egne tilgangsnøkler (ingen fagmiljøer).
      'fjern_tilgangsnokkel(nokkel uuid)',
      'gi_medlemskap(bruker uuid, fagmiljo uuid)',
      // #736: den ferske økten godkjenner sin egen nye tilgangsnøkkel (ingen fagmiljøer).
      'godkjenn_tilgangsnokkel(utfordring uuid, nokkel text)',
      'har_aktivt_medlemskap()',
      // #736: tilgangsnøklene, bare om den innloggede selv og om piloten står på (ingen fagmiljøer).
      'kan_bruke_tilgangsnokler()',
      'legg_til_medlem(brukernavn text, fagmiljo uuid)',
      // P5: redaktøransvaret, som kontrollerer myndigheten i fagmiljøet selv (`redaktormyndighet`).
      'les_redaktoransvar(fagmiljo uuid)',
      'medlemsoversikt(fagmiljo uuid)',
      'min_medlemskapsstatus()',
      'mine_administrerte_fagmiljoer()',
      // #572: fagmiljøene den innloggede selv er aktivt medlem av, uten systemarkitektunntak.
      'mine_egne_fagmiljoer()',
      // #598: fagmiljøene der den innloggede selv har en funksjon.
      'mine_fagmiljoer_med_funksjon(funksjon text)',
      // #631: fagmiljøene der den innloggede selv kan gi vaktfritak, til dørklokken.
      'mine_fritaksfagmiljoer()',
      'mine_lesbare_fagmiljoer()',
      // #633: fagmiljøene der den innloggede selv har en handling i kalenderen, til dørklokken.
      'mine_personalfagmiljoer(handling text)',
      // P5: fagmiljøene den innloggede selv kan endre utkastene i.
      'mine_redigerbare_fagmiljoer()',
      // P4b: fagmiljøet fortolkningen gjelder for den innloggede selv.
      'mitt_arbeidsfagmiljo()',
      'opprett_fagmiljo(navn text)',
      'opprett_gruppe(navn text, beskrivelse text, fagmiljo uuid)',
      // #616: personalkalenderen i ett fagmiljø, etter funksjonen og rollen der (`personal`).
      'personal_aktiviteter(fagmiljo uuid, fra date, til date)',
      'personal_aktivitetsendringer(fagmiljo uuid, sok jsonb)',
      'personal_aktivitetslogg(fagmiljo uuid, rot uuid)',
      'personal_aktivitetsserier(fagmiljo uuid, fra date, til date)',
      'personal_angre_aktivitet(fagmiljo uuid, logg bigint)',
      'personal_avbryt_kladd(fagmiljo uuid, forventet_revisjon bigint)',
      'personal_avklar_feriesak(fagmiljo uuid, sak uuid)',
      'personal_avsla_vaktforesporsel(fagmiljo uuid, foresporsel uuid)',
      'personal_avslutt_kalenderabonnement(fagmiljo uuid)',
      'personal_bekreft_ferie(fagmiljo uuid, bekreftelse uuid, vurderinger jsonb)',
      'personal_endre_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date, aktivitet jsonb)',
      'personal_endre_kalender(fagmiljo uuid, endringer jsonb)',
      'personal_endre_kalender_med_kladd(fagmiljo uuid, endringer jsonb, kladd_ut jsonb, kladd_inn jsonb)',
      'personal_endre_kladd(fagmiljo uuid, endringer jsonb)',
      'personal_endre_perioder(fagmiljo uuid, endring jsonb, valg jsonb)',
      'personal_endre_perioder_flere(fagmiljo uuid, endringer jsonb)',
      'personal_endre_statusserie(fagmiljo uuid, serie uuid, forventet_revisjon bigint, deler jsonb, kilde jsonb, utelat jsonb, unntak jsonb)',
      'personal_endringshistorikk(fagmiljo uuid, sok jsonb)',
      'personal_ferie(fagmiljo uuid)',
      'personal_ferie_arkiv(fagmiljo uuid, fra date, til date)',
      'personal_ferie_kalender(fagmiljo uuid)',
      'personal_ferie_saker(fagmiljo uuid)',
      'personal_ferieansvarlige(fagmiljo uuid)',
      'personal_feriebeskjeder(fagmiljo uuid)',
      'personal_feriegodkjenning(fagmiljo uuid, medarbeider uuid, dato date)',
      // #1157: det som fjernes i kalenderen når et medlemskap avsluttes, for den lokale administratoren som kan avslutte det.
      'personal_fjernes_ved_avslutning(fagmiljo uuid, bruker uuid)',
      'personal_forlop(fagmiljo uuid, fra date, til date)',
      'personal_gjenopprett(fagmiljo uuid, endringer jsonb, gjenoppretting jsonb)',
      'personal_gjenopprett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, dato date)',
      'personal_gjenopprett_aktivitetsforekomst(fagmiljo uuid, logg bigint, foer boolean, serie uuid, dato date, revisjon integer)',
      'personal_gjenopprett_aktivitetsversjon(fagmiljo uuid, logg bigint, foer boolean, revisjon integer)',
      'personal_gjenopprett_feriesak(fagmiljo uuid, sak uuid, datoer date[])',
      'personal_gjenopprett_serieforekomst(fagmiljo uuid, serie uuid, dato date, revisjon bigint)',
      'personal_grunnlag(fagmiljo uuid)',
      'personal_historikk(fagmiljo uuid, fra date, til date)',
      'personal_kalender(fagmiljo uuid, fra date, til date)',
      'personal_kalenderabonnement(fagmiljo uuid)',
      'personal_kan(fagmiljo uuid, handlinger text[])',
      'personal_kladd(fagmiljo uuid)',
      'personal_kvitter_feriebeskjeder(fagmiljo uuid, beskjeder uuid[])',
      'personal_lagre_kalenderabonnement(fagmiljo uuid, valg jsonb, ny_lenke boolean, forventet timestamp with time zone)',
      'personal_lagre_oppsett(fagmiljo uuid, oppsett jsonb, forventet_versjon integer)',
      'personal_lagre_paaminnelser(fagmiljo uuid, paaminnelser jsonb, forventet_versjon text)',
      'personal_lagre_regler(fagmiljo uuid, oppsett jsonb, forventet_versjon integer, forventet_stempel text)',
      'personal_lagre_statusserie(fagmiljo uuid, medarbeider uuid, deler jsonb, kilde jsonb, utelat jsonb)',
      'personal_lagre_vaktandel(fagmiljo uuid, medarbeider uuid, vaktandel jsonb, forventet_revisjon bigint)',
      'personal_medlemmer(fagmiljo uuid)',
      'personal_omgjor_ferievedtak(fagmiljo uuid, vedtak uuid, beslutning text, datoer date[])',
      'personal_opprett_aktivitet(fagmiljo uuid, aktivitet jsonb)',
      'personal_overfor_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, fra date, ny_eier uuid)',
      'personal_paaminnelser(fagmiljo uuid)',
      'personal_publiser_kladd(fagmiljo uuid, forventet_revisjon bigint, bekreftet_udekket integer)',
      'personal_registreringshistorikk(fagmiljo uuid, medarbeider uuid, fra date, til date)',
      'personal_seriedekning(fagmiljo uuid)',
      'personal_sett_ferieansvarlig(fagmiljo uuid, medarbeider uuid, ansvarlig boolean)',
      'personal_sett_fritak(fagmiljo uuid, medarbeider uuid, dato date, fritak boolean, forventet_revisjon bigint, forventet_fritak_revisjon bigint, status text)',
      'personal_sett_kvalifikasjoner(fagmiljo uuid, medarbeider uuid, statuser jsonb, forventet_revisjon bigint)',
      'personal_sett_oppstart(fagmiljo uuid, medarbeider uuid, oppstart date, forventet_revisjon bigint, bekreftet jsonb)',
      'personal_sett_slutt(fagmiljo uuid, medarbeider uuid, slutt date, forventet_revisjon bigint, bekreftet jsonb)',
      'personal_sett_vaktplanansvarlig(fagmiljo uuid, bruker uuid, ansvarlig boolean)',
      'personal_slett_aktivitet(fagmiljo uuid, serie uuid, revisjon integer, omfang text, dato date)',
      'personal_slett_ferieavslag(fagmiljo uuid, vedtak uuid)',
      'personal_slettede_aktiviteter(fagmiljo uuid)',
      'personal_statusopphav(fagmiljo uuid, medarbeider uuid, dato date, oppforing uuid)',
      'personal_statusserier(fagmiljo uuid)',
      'personal_stillingsperioder(fagmiljo uuid, fra date, til date)',
      'personal_trekk_tilbake(fagmiljo uuid, publisering bigint)',
      'personal_trekk_vaktforesporsel(fagmiljo uuid, foresporsel uuid)',
      'personal_vaktforesporsel(fagmiljo uuid, foresporsel uuid)',
      'personal_vaktforesporsel_vist(fagmiljo uuid, foresporsler uuid[])',
      'personal_vaktforesporsler(fagmiljo uuid)',
      'personal_velg_bort_aktivitet(fagmiljo uuid, forekomst text, dato date, alle boolean, bort boolean)',
      'personal_virkningsgrunnlag(fagmiljo uuid)',
      'personal_vis_som(fagmiljo uuid, rolle text, medarbeider uuid)',
      'personal_vurder_ferie(fagmiljo uuid, medarbeider uuid, art text, fra date, til date, deler jsonb, revisjon integer)',
      'sett_fagmiljoadministrator(bruker uuid, fagmiljo uuid, administrator boolean)',
      // #598: funksjonsbryterne og testmiljøene, bare for systemarkitektene.
      'sett_funksjonsbryter(funksjon text, fagmiljo uuid, tilstand text, begrunnelse text)',
      'sett_testmiljo(fagmiljo uuid, testmiljo boolean, begrunnelse text)',
      // Personsøket: hvem administratoren kan legge til (`medlemskapsmyndighet`).
      'sok_medlemskandidater(fagmiljo uuid, sok text)',
      'tildel_redaktoransvar(bruker uuid, omrade text, ressurs uuid, fagmiljo uuid, merknad text)',
      'tilgangsnokkel_pilot()',
      // Den innloggede velger selv arbeidsfagmiljøet blant egne aktive medlemskap.
      'velg_arbeidsfagmiljo(fagmiljo uuid)',
    ])
    expect(FUNKSJONSKONTROLLER['velg_arbeidsfagmiljo(fagmiljo uuid)']).toBe('eier')
    for (const s of signaturer.filter((s) => /fagmilj|medlemskap/.test(s) && !/^(har_|min_|mine_|mitt_|velg_)/.test(s))) {
      expect(FUNKSJONSKONTROLLER[s], s).toMatch(/^(medlemskapsmyndighet|gruppemyndighet|redaktormyndighet|systemarkitekt|personal)$/)
    }
  })

  it('stopper en ny tabell uten radsikkerhet og en ny funksjon uten erklæring', async () => {
    await db.exec('begin')
    try {
      await db.exec(`
        create table public.hull (id int);
        create view public.hullvisning as select 1 as id;
        create function public.hullfunksjon() returns int language sql security definer as 'select 1';
      `)
      expect(await tabellerUtenRadsikkerhet(db)).toEqual(['hull'])
      expect(await visningerUtenInvoker(db)).toEqual(['hullvisning'])
      expect(avvikFraErklaeringene(await kallbareFunksjoner(db))).toEqual([
        'hullfunksjon(): kan kalles fra nettleseren, men har ingen erklært kontroll',
      ])
    } finally {
      await db.exec('rollback')
    }
  })

  it('stopper en erklæring som ikke stemmer med funksjonen', async () => {
    const funksjoner = await kallbareFunksjoner(db)
    expect(
      avvikFraErklaeringene(funksjoner, {
        ...FUNKSJONSKONTROLLER,
        'les_stoffer_utvalg(sidetilstand objekttilstand, sider uuid[])': 'admin',
        'les_kjemi(cider integer[])': 'radsikkerhet',
        'mine_varsler()': 'offentlig',
        'borte()': 'innlogget',
      }),
    ).toEqual([
      'les_kjemi(cider integer[]): erklært «radsikkerhet», men er security definer og går forbi radsikkerheten',
      'les_stoffer_utvalg(sidetilstand objekttilstand, sider uuid[]): erklært «admin», men er ikke security definer',
      'mine_varsler(): erklært «offentlig», men er security definer og går forbi radsikkerheten',
      'borte(): erklært, men kan ikke kalles fra nettleseren',
    ])
  })

  it('godtar «rekkevidde» bare for en security definer-funksjon som kaller en av hjelperne for rekkevidde', async () => {
    await db.exec('begin')
    try {
      await db.exec(`
        create function public.med_rekkevidde(f uuid) returns boolean language sql stable security definer
          set search_path = '' as 'select intern.er_medlem_i(f)';
        create function public.med_lesbare() returns int language sql stable security definer
          set search_path = '' as 'select cardinality(public.mine_lesbare_fagmiljoer())';
        create function public.uten_rekkevidde() returns int language sql security definer as 'select 1';
        create function public.som_innlogget(f uuid) returns boolean language sql stable
          as 'select intern.er_medlem_i(f)';
        revoke all on function public.med_rekkevidde(uuid), public.med_lesbare(), public.uten_rekkevidde(),
          public.som_innlogget(uuid) from public, anon;
        grant execute on function public.med_rekkevidde(uuid), public.med_lesbare(), public.uten_rekkevidde(),
          public.som_innlogget(uuid) to authenticated;
      `)
      const erklaert = {
        ...FUNKSJONSKONTROLLER,
        'med_rekkevidde(f uuid)': 'rekkevidde',
        'med_lesbare()': 'rekkevidde',
        'uten_rekkevidde()': 'rekkevidde',
        'som_innlogget(f uuid)': 'rekkevidde',
      } as const
      expect(avvikFraErklaeringene(await kallbareFunksjoner(db), erklaert).sort()).toEqual([
        'som_innlogget(f uuid): erklært «rekkevidde», men er ikke security definer',
        'uten_rekkevidde(): erklært «rekkevidde», men kaller ingen av hjelperne for rekkevidde',
      ])
    } finally {
      await db.exec('rollback')
    }
  })
})
