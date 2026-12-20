/**
 * Nettleserkontrollen av selve personalkalenderen (P3, #631,
 * `docs/personal.md` §8.11) i det lokale testmiljøet (docs/qa-testmiljo.md),
 * med bare syntetiske kontoer og de syntetiske medarbeiderne i Sandkasse.
 * Inngangen og at kalenderen er skjult for andre, kontrolleres av
 * `personalnettleser.ts`.
 *
 * - K1–K2 visningene: uke som standard med i dag markert, D/U/M/L og T med
 *   tastaturet, tidslinjen og dagsvisningen;
 * - K2c dagsvisningen med lange statuser, merknad og tid, gruppert etter
 *   stilling og tilstedeværelse: gruppekortene to og to side om side på PC
 *   (1440, 1000 og 940 px, nær grensen), ett per rad på mobil (390–420 px,
 *   kortet på begge sider av radens brytepunkt), statusen under navnet bare i
 *   kort smalere enn `--dag-kort-min`, og navn og status leses helt uten
 *   avkorting eller sidelengs rulling (#679);
 * - K2b siktet i tidslinjen: pekeren og tastaturfokuset på en celle markerer
 *   raden til venstre med navnet og kolonnen over med datoen, og den siste
 *   aktive interaksjonen styrer (#646);
 * - K2d bredere tidslinje: bare tidslinjen bruker vinduets bredde, like
 *   mye luft til vinduets kanter på begge sider (også ved chatboblen) og høyst
 *   sidemargen (#701, §10.4), mens fanene, verktøylinjen og
 *   uka har standardbredden; navnene står fast og siden ruller ikke sidelengs,
 *   på PC (1100–1920 px) og mobil, i lyst og mørkt tema (#701, A-UX-ÅR-01);
 * - K3–K4 statusboblen med mus: sett, med klokkeslettet synlig uten
 *   «Merknad» og pilknappen til dagen ved datoen (#839), ny innlasting, angre og gjør om med tastaturet
 *   (A-BOB-03, A-ANG-01, A-MRK-05);
 * - K5 overtakelse av vakt med fasiten (A-OVT-01–03);
 * - K6 flytting med dra og slipp og angre (A-FLY-01, A-FLY-05);
 * - K7 bare tastatur: Enter åpner, Tab og Enter velger, Escape lukker med
 *   fokus tilbake (A-BOB-06, K-UI-2);
 * - K8 sanntid i en annen fane uten ny innlasting, og angre over en annens
 *   endring avvises (K-KON-5, A-NY-12);
 * - K9 «Vis som» kollega med egen medarbeider: egne statuser fra i dag, ikke
 *   andres, ikke vakter og ikke tidligere dager (K-TIL-6, A-NY-17/18);
 * - K10 filtrene huskes etter ny innlasting (A-FLT-02–04);
 * - K11 smal skjerm med berøring, lyst og mørkt tema: dagsvisning uten
 *   sidelengs rulling og boblen som bunnark (A-NY-16, K-UI-3);
 * - K11b arket dras ned i håndtaket: under 20 % av høyden smetter det tilbake,
 *   fra 20 % lukkes det av seg selv uten å slippe (#783);
 * - K10b verktøylinjen på PC har samme høyde i alle visningene og ukene, så
 *   «Fremhev» og fullsideknappen står stille når visningen eller uka byttes
 *   (1440 og 1024 px, #1111);
 * - K10c statusmenyen for egen rad i uka (1024×768 og 1440×900): menyen åpner
 *   under cellen, dekker verken cellen eller datooverskriftene, og alle
 *   statusene synes uten rulling, også med en status satt; ved 1024×768 rulles
 *   siden så cellen står under overskriftene (#1111);
 * - K11c smal skjerm: verktøylinjen er én kort liste med visningsnavnene skrevet
 *   helt ut, den første raden i kalenderen står på skjermen uten rulling i
 *   dag, måned og tidslinje (390 og 320 px), og for en medarbeider over
 *   y=420 i tidslinjen ved 390×844 (uten månedsraden på telefon), og
 *   filtrene, angre, «Velg flere» og visningens egne valg står i «Filtre og
 *   valg», som lukkes når «Velg flere» slås på (#1111);
 * - K12 mørkt tema på PC;
 * - K13 vaktplankladden (P4b): en vakt etter publisert plan har stiplet ramme,
 *   står bare i kladden, låses i boblen og er usynlig for en kollega
 *   (A-PUB-01, A-PUB-04, K-KLA-1);
 * - K14 fanen Vaktfordeling: publisering med bekreftelse av de udekkede
 *   plassene og tilbaketrekking (A-PUB-02, A-PUB-03, A-PUB-09);
 * - K15 fanen i mørkt tema og på smal skjerm, og «Avbryt» med bekreftelse (A-PUB-10).
 * - K16 «Lag forslag» (P4c): serverendepunktet (`behandleFordeling`, med
 *   Supabase Auth og tjenesterollen i den lokale databasen) legger forslaget i
 *   kladden uten å sende vaktfritaket til nettleseren, en endring i
 *   kalenderen gjør det foreldet, og «Oppdater forslaget» fornyer det
 *   (A-PUB-03, A-FRI-04).
 * - K17 vaktbelastningen (P4d): med tallene for lokal administrator, og uten
 *   dem, også i svaret, for vaktplanansvarlig; endringene åpner ingen
 *   vurdering, og «Hvordan fordeles vaktene?» er lukket til den åpnes
 *   (#672, A-FKL-01, A-BEL-01–05).
 * - K18 fanen Regler (P4e): statuskatalogen skrivebeskyttet, bemanningen
 *   endret med bare tastaturet, virkningen før lagring og en ny versjon fra i
 *   dag, i lyst og mørkt tema og på smal skjerm; en vaktplanansvarlig i
 *   «Vis som» har ikke fanen (A-REG-01–06, A-NY-15, K-UI-2/3). Oppsettet
 *   lagres tilbake som det var, som enda en versjon samme dag (A-REG-05).
 * - K19 regelsiden med fast bemanning som i piloten (P7c, A-REG-07): ingen
 *   redigering av bemanningen, bare stillingene medarbeiderne har, info-ikonet
 *   med tastatur og med trykk på smal skjerm, handlingslinjen nederst, og
 *   gjennomgangen med den dynamiske prognoseteksten (75/25 % → 60/40 %,
 *   uten tabell) før noe lagres, i lyst og mørkt tema og på smal skjerm.
 *   Oppsettet settes tilbake til det som gjaldt før, som en ny versjon.
 *
 * Registreringene i Sandkasse fra neste uke og utover, kladden og
 * publiseringene fjernes før og etter, så kjøringen kan gjentas.
 *   QA_SKJERMBILDER=<mappe> [QA_PUNKTER=K2c,K11c] npx vite-node src/__tests__/qa/personalkalendernettleser.ts
 */
import { addDays, startOfWeek, todayIn } from '@delt/personal/dates'
import { lokalSql, sikreAdministrator, startLokalDatabase } from './lokalmiljo'
import { apneFiltreOgValg, bilde, byttFagmiljo, erstattDagene, glemVisSom, GRUNN, innen, kalenderhjelp, kjorMigrasjonsblokk, krev, logg, lukkFiltreOgValg, punkt, rapport, SANDKASSE, sikreSandkasse, trykkTast, velgVisning, vent, type Side } from './personalhjelp'
import { apneTestmiljo } from './testmiljo'
import { arbeidsfagmiljoet } from './fagmiljovalg'

const s = await startLokalDatabase()
const adminpassord = await sikreAdministrator(s)
const adminId = lokalSql(s, `select id from public.profiles where username = 'qa-admin'`)
const sandkasse = sikreSandkasse(s, adminId)

const {
  sql,
  id,
  statusI,
  kladdcelle,
  kladden,
  celle,
  boble,
  tilKalenderen,
  settStatus,
  angreNavn,
  angreEtter,
  lukkBoble,
  visSomKollega,
  avsluttVisSom,
  tilVaktfordelingen,
  svarFraFordelingen,
  medFordelingen,
  iDb: iDbI,
} = kalenderhjelp(s, sandkasse, () => miljo.url)

const I_DAG = todayIn('Europe/Oslo')
const MAN = startOfWeek(addDays(I_DAG, 7))
const TIR = addDays(MAN, 1)
const ONS = addDays(MAN, 2)
const TOR = addDays(MAN, 3)
const FRE = addDays(MAN, 4)
const NAVN = { alma: 'Alma Berg', jonas: 'Jonas Vik', maja: 'Maja Holte', sanna: 'Sanna Myhre', emil: 'Emil Østby' }

function rydd() {
  sql(`delete from personal.kladder where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.publiseringsceller c using personal.publiseringer x where x.id = c.publisering_id and x.fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.publiseringer where fagmiljo_id = '${sandkasse}'`)
  sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato >= '${MAN}'`)
  glemVisSom(s, adminId)
}
rydd()
/** Publisert omfang i Sandkasse: vakter etter datoen hører til kladden (P4). */
const publiserTil = (dag: string) =>
  sql(
    `insert into personal.vaktplaner (fagmiljo_id, publisert_til) values ('${sandkasse}', '${dag}') on conflict (fagmiljo_id) do update set publisert_til = excluded.publisert_til`,
  )
// Kalenderen prøves først som den operative planen: neste uke er publisert (K1–K12). Kladden prøves etter det (K13–K17).
publiserTil(addDays(FRE, 7))
logg(`Sandkasse ${sandkasse}, neste uke fra ${MAN}`)

/** Til uke-visningen for neste uke. */
async function nesteUke(side: Side) {
  await side.keyboard.press('u')
  await side.getByRole('button', { name: 'I dag' }).first().click()
  await side.getByRole('button', { name: 'Neste' }).click()
  await innen(10_000, 'neste uke', () => celle(side, NAVN.alma, MAN).isVisible())
}
let gjeldende: Side = null
/** Angre-knappen før den første endringen (K3). */
let ingenAngre = ''
/** `QA_PUNKTER=K2c,K11c`: bare de punktene. Noen bygger på det forrige (K3–K4, K13–K16) og kjøres da sammen. */
const VALGTE = process.env.QA_PUNKTER?.split(',').map((x) => x.trim())
/** Et punkt med skjermbilde når det feiler. */
const kpunkt = async (kode: string, arbeid: () => Promise<string | void>) => {
  const id = kode.split(' ')[0]!
  if (VALGTE && !VALGTE.includes(id)) return
  await punkt(kode, async () => {
    try {
      return await arbeid()
    } catch (e) {
      if (gjeldende) await bilde(gjeldende, `feil-${id}`)
      throw e
    }
  })
}
/** Venter til databasen har statusen, med meldingene i kalenderen når den ikke får den. */
const iDb = (navn: string, dag: string, status: string) => iDbI(navn, dag, status, gjeldende)

/** Gruppekortene i dagsvisningen, avrundet: venstre kant, topp og høyre kant. */
const gruppekort = (side: Side): Promise<{ v: number; t: number; h: number }[]> =>
  side.evaluate(() =>
    [...document.querySelectorAll('.dag__gruppe')].map((g) => {
      const r = g.getBoundingClientRect()
      return { v: Math.round(r.left), t: Math.round(r.top), h: Math.round(r.right) }
    }),
  )
/** Bredden gruppekortene har å dele, og om to kort à minstebredden (`--dag-kort-min`) får plass side om side. */
const plassTilKort = (side: Side): Promise<{ bredde: number; minst: number; to: boolean }> =>
  side.evaluate(() => {
    const grupper = document.querySelector<HTMLElement>('.dag__grupper')!
    const stil = getComputedStyle(grupper)
    const prove = document.createElement('div')
    prove.style.width = stil.getPropertyValue('--dag-kort-min')
    grupper.append(prove)
    const minst = prove.getBoundingClientRect().width
    prove.remove()
    const bredde = grupper.getBoundingClientRect().width
    return { bredde: Math.round(bredde), minst: Math.round(minst), to: bredde >= 2 * minst + (parseFloat(stil.columnGap) || 0) }
  })
/** Det i dagsvisningen som ikke leses helt: avkortet navn eller status, noe utenfor raden, eller sidelengs rulling. */
const uleselig = (side: Side): Promise<string[]> =>
  side.evaluate(() => {
    const feil: string[] = []
    const kuttet = (el: Element) => el.scrollWidth > el.clientWidth + 1
    for (const rad of document.querySelectorAll<HTMLElement>('.dag__rad')) {
      const r = rad.getBoundingClientRect()
      const hvem = rad.querySelector('.dag__navn')?.firstChild?.textContent ?? '?'
      for (const el of rad.querySelectorAll('.dag__navn, .kalendermerke__navn, .kalendermerke__tid'))
        if (kuttet(el)) feil.push(`${hvem}: «${el.textContent}» er avkortet`)
      for (const el of rad.querySelectorAll('.dag__navn, .dag__status > *')) {
        const e = el.getBoundingClientRect()
        if (e.right > r.right + 1 || e.left < r.left - 1) feil.push(`${hvem}: «${el.textContent}» går utenfor raden`)
      }
    }
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) feil.push('siden ruller sidelengs')
    return feil
  })
/** Rader som ikke følger kortets brytepunkt: statusen under navnet når kortet er smalere enn `--dag-kort-min`, ellers ved siden av. */
const radbrudd = (side: Side): Promise<string[]> =>
  side.evaluate(() => {
    const feil: string[] = []
    const grupper = document.querySelector<HTMLElement>('.dag__grupper')
    if (!grupper) return ['ingen dagsvisning']
    const prove = document.createElement('div')
    prove.style.width = getComputedStyle(grupper).getPropertyValue('--dag-kort-min')
    grupper.append(prove)
    const grense = prove.getBoundingClientRect().width
    prove.remove()
    for (const kort of document.querySelectorAll<HTMLElement>('.dag__gruppe')) {
      const smalt = kort.getBoundingClientRect().width < grense
      for (const rad of kort.querySelectorAll<HTMLElement>('.dag__rad')) {
        const navn = rad.querySelector('.dag__navn')!.getBoundingClientRect()
        const status = rad.querySelector('.dag__status')!.getBoundingClientRect()
        if (status.top >= navn.bottom - 1 !== smalt)
          feil.push(`${Math.round(kort.getBoundingClientRect().width)} px kort (grense ${grense} px): statusen står ${smalt ? 'ved siden av' : 'under'} navnet`)
      }
    }
    return feil
  })
/**
 * Velger inndelingen i dagsvisningen med bryteren, og gir tilbake den som var valgt. På smale flater står bryteren i
 * «Filtre og valg» (#1111): skuffen åpnes for valget og lukkes etterpå, så dagen under kan måles.
 */
async function grupperEtter(side: Side, til: 'Stilling' | 'Tilstedeværelse'): Promise<string> {
  await apneFiltreOgValg(side)
  const bryter = side.getByRole('slider', { name: 'Grupper etter' })
  const for_ = (await bryter.getAttribute('aria-valuetext')) ?? ''
  if (for_ !== til) {
    await bryter.focus()
    await side.keyboard.press(til === 'Stilling' ? 'ArrowRight' : 'ArrowLeft')
    await innen(5_000, `Grupper etter ${til}`, async () => (await bryter.getAttribute('aria-valuetext')) === til)
  }
  await lukkFiltreOgValg(side)
  return for_
}

const miljo = await apneTestmiljo()
try {
  const admin: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 1440, height: 900 } })
  gjeldende = admin
  await medFordelingen(admin)
  const konsoll: string[] = []
  admin.on('pageerror', (e: Error) => konsoll.push(e.message))
  // Feil som en feilgrense fanger, kommer bare i konsollen.
  admin.on('console', (m: Side) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) konsoll.push(m.text().slice(0, 500))
  })
  // Avviste kall til kalenderen skrives ut, så en feil i kontrollen kan forklares.
  admin.on('request', (r: Side) => {
    if (process.env.QA_SPOR && /\/rpc\/personal_/.test(r.url())) logg(`  -> ${r.url().split('/').pop()} ${r.postData()?.slice(0, 300)}`)
  })
  admin.on('response', async (r: Side) => {
    if (/\/rest\/v1\//.test(r.url()) && r.status() >= 400) logg(`  ${r.status()} ${r.url().split('/').pop()}: ${await r.text().catch(() => '')}`)
  })
  await admin.goto(`${miljo.url}/#/`)
  await admin.locator('button.menyknapp').waitFor({ timeout: 30_000 })
  if ((await arbeidsfagmiljoet(admin)) !== SANDKASSE) await byttFagmiljo(admin, SANDKASSE)

  await kpunkt('K1 uke som standard: alle de syntetiske medarbeiderne, «Uke N» og i dag markert for skjermlesere', async () => {
    await tilKalenderen(admin)
    // Visningen huskes fra forrige gang; uke er standarden for en ny bruker.
    await admin.keyboard.press('u')
    await admin.keyboard.press('t')
    const tittel = await admin.locator('.kal__tittel').first().innerText()
    krev(/^Uke \d+/.test(tittel), `tittelen ${tittel}`)
    const rader = await admin.locator('tbody th').count()
    const antall = Number(
      lokalSql(s, `select count(*) from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and (aktiv_til is null or aktiv_til >= current_date)`),
    )
    krev(rader >= antall, `${rader} rader, ${antall} medarbeidere`)
    krev((await admin.locator('[aria-current="date"]').count()) > 0, 'ingen aria-current="date"')
    await bilde(admin, 'k01-uke')
    return `${tittel}, ${rader} rader`
  })

  await kpunkt('K2 D/M/L/U og T med tastaturet, med tidslinjen og dagsvisningen', async () => {
    const valgt = async (): Promise<string> => (await admin.getByRole('slider', { name: 'Visning' }).getAttribute('aria-valuetext')) ?? ''
    for (const [tast, navn] of [
      ['d', 'dag'],
      ['m', 'måned'],
      ['l', 'tidslinje'],
      ['u', 'uke'],
    ] as const) {
      await admin.locator('body').click({ position: { x: 5, y: 5 } })
      await trykkTast(admin, tast)
      await innen(10_000, `visningen ${navn}`, async () => new RegExp(navn, 'i').test(await valgt()))
      await vent(400)
      await bilde(admin, `k02-${navn}`)
      // Rutenettet ruller i sin egen ramme: siden blir aldri bredere enn vinduet.
      const bredde: { side: number; vindu: number } = await admin.evaluate(() => ({
        side: document.documentElement.scrollWidth,
        vindu: document.documentElement.clientWidth,
      }))
      krev(bredde.side <= bredde.vindu, `${navn}: siden er ${bredde.side} px bred i et vindu på ${bredde.vindu} px`)
      krev((await admin.locator('.kalender').count()) > 0, `kalenderen forsvant i visningen ${navn}: ${konsoll.join(' | ')}`)
    }
    await admin.keyboard.press('t')
    await innen(5_000, 'i dag', async () => (await admin.locator('[aria-current="date"]').count()) > 0)
  })

  await kpunkt('K2c dagsvisningen: to gruppekort side om side på PC, ett per rad på mobil, med navn og status lesbare (#679)', async () => {
    // Lange statuser, merknad og tid for alle på mandag neste uke (tom før punktet, ryddes etter).
    const STATUSER = ['hjemmekontor', 'undervisning', 'onske-fri', 'avspasering', 'opplaering', 'forskning']
    const navn = lokalSql(s, `select syntetisk_navn from personal.medarbeidere where fagmiljo_id = '${sandkasse}' and aktiv_fra <= '${MAN}' and (aktiv_til is null or aktiv_til >= '${MAN}') order by syntetisk_navn`).split('\n')
    sql(
      navn
        .map((n, i) => {
          const tid = i % 2 ? '480, 930' : 'null, null'
          const merknad = i % 3 ? 'null' : `'Kurs i Bergen hele dagen'`
          return `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fra_min, til_min, merknad, regelversjon) select '${sandkasse}', '${id(n)}', '${MAN}', '${STATUSER[i % STATUSER.length]}', ${tid}, ${merknad}, (personal.oppsett_for('${sandkasse}', '${MAN}')).versjon`
        })
        .join('; '),
    )
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const valgt = { admin: '', mobil: '' }
    const sjekket: string[] = []
    try {
      for (const [side, hvem, bredder] of [
        // Fra 1100 px har innholdet plass til to kort; smalere avgjør bredden innholdet har igjen mellom kantknappene (#1114).
        [admin, 'admin', [1440, 1100, 1000, 940]],
        // Rundt radens brytepunkt (kortet 24rem = 384 px) fra begge sider: kort à ca. 358, 380, 381, 382 og 386 px.
        [mobil, 'mobil', [390, 412, 415, 416, 420]],
      ] as const) {
        await tilKalenderen(side, `#/personal/kalender/dag/${MAN}`)
        await innen(10_000, 'statusene', async () => (await side.locator('.dag__rad .kalendermerke__navn').count()) >= navn.length)
        for (const bredde of bredder) {
          await side.setViewportSize({ width: bredde, height: side === admin ? 900 : 844 })
          for (const inndeling of ['Stilling', 'Tilstedeværelse'] as const) {
            const for_ = await grupperEtter(side, inndeling)
            valgt[hvem] ||= for_
            await vent(300)
            const k = await gruppekort(side)
            const [a, b] = k as [(typeof k)[0], (typeof k)[0]]
            krev(k.length >= 2, `${bredde} px, ${inndeling}: bare ${k.length} gruppe`)
            const plass = await plassTilKort(side)
            krev(side === admin ? bredde < 1100 || plass.to : !plass.to, `${bredde} px, ${inndeling}: innholdet er ${plass.bredde} px bredt (kortet minst ${plass.minst} px)`)
            if (plass.to) {
              krev(a.t === b.t && b.v > a.h, `${bredde} px, ${inndeling}: de to første kortene står ikke side om side: ${JSON.stringify(k)}`)
              krev(k.slice(2).every((x) => x.t > a.t), `${bredde} px, ${inndeling}: et tredje kort står på samme rad: ${JSON.stringify(k)}`)
            } else krev(k.every((x, i) => x.v === a.v && (!i || x.t > (k[i - 1]?.t ?? 0))), `${bredde} px, ${inndeling}: kortene står ikke under hverandre: ${JSON.stringify(k)}`)
            const brudd = await radbrudd(side)
            krev(!brudd.length, `${bredde} px, ${inndeling}: ${brudd.slice(0, 3).join('; ')}`)
            const feil = await uleselig(side)
            krev(!feil.length, `${bredde} px, ${inndeling}: ${feil.slice(0, 4).join('; ')}`)
            await bilde(side, `k02c-${bredde}-${inndeling === 'Stilling' ? 'stilling' : 'tilstede'}`)
            sjekket.push(`${bredde}/${inndeling}: ${k.length} kort à ${a.h - a.v} px${plass.to ? '' : ', ett per rad'}`)
          }
        }
        if (valgt[hvem] === 'Stilling') await grupperEtter(side, 'Stilling')
      }
    } finally {
      await admin.setViewportSize({ width: 1440, height: 900 })
      await mobil.context().close()
      sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato = '${MAN}'`)
      await tilKalenderen(admin)
    }
    return sjekket.join(', ')
  })

  await kpunkt('K2b tidslinjen: pekeren og tastaturfokuset markerer raden til venstre og kolonnen over cellen, ikke mer (#646)', async () => {
    await admin.locator('body').click({ position: { x: 5, y: 5 } })
    await trykkTast(admin, 'l')
    await innen(10_000, 'tidslinjen', async () => (await admin.locator('.rutenett--tidslinje').count()) > 0)
    /** Siktet slik siden har det: hvilke elementer som er merket, og om laget over dem har farge. */
    const siktet = (navn: string, dag: string) =>
      admin.evaluate(
        ([person, d]: string[]) => {
          const knapp = document.querySelector<HTMLElement>(`button[data-mal-person="${person}"][data-mal-dato="${d}"]`)!
          const td = knapp.closest('td')!
          const rad = td.parentElement as HTMLTableRowElement
          const merket = [...document.querySelectorAll('.rutenett--tidslinje [data-sikte]')]
          const farge = (el: Element | null) => (el ? getComputedStyle(el, '::after').backgroundColor : '')
          const hode = document.querySelector(`[data-dato-hode="${d}"]`)
          return {
            antall: merket.length,
            ventet: td.cellIndex + rad.sectionRowIndex + 1,
            navn: !!rad.cells[0]?.hasAttribute('data-sikte'),
            dato: !!hode?.hasAttribute('data-sikte'),
            selv: td.hasAttribute('data-sikte'),
            farge: farge(rad.cells[0] ?? null),
            cellefarge: farge(rad.cells[td.cellIndex - 1]?.querySelector('.celle') ?? null),
          }
        },
        [id(navn), dag],
      )
    const gjennomsiktig = (f: string) => !f || f === 'rgba(0, 0, 0, 0)' || f === 'transparent'
    const kontroller = (hva: string, x: Awaited<ReturnType<typeof siktet>>) => {
      krev(x.navn && x.dato && !x.selv, `${hva}: navnet ${x.navn}, datoen ${x.dato}, cellen selv ${x.selv}`)
      krev(x.antall === x.ventet, `${hva}: ${x.antall} merket, ventet ${x.ventet}`)
      krev(!gjennomsiktig(x.farge) && !gjennomsiktig(x.cellefarge), `${hva}: ingen farge (${x.farge}, ${x.cellefarge})`)
    }
    await celle(admin, NAVN.emil, I_DAG).hover()
    const peker = await siktet(NAVN.emil, I_DAG)
    kontroller('pekeren', peker)
    await bilde(admin, 'k02b-sikte')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await bilde(admin, 'k02b-sikte-moerkt')
    kontroller('mørkt tema', await siktet(NAVN.emil, I_DAG))
    await admin.emulateMedia({ colorScheme: 'light' })
    await admin.mouse.move(5, 5)
    await innen(3_000, 'siktet borte når pekeren går ut', async () => (await admin.locator('[data-sikte]').count()) === 0)
    // Med tastaturet: piltastene flytter fokuset, og siktet følger det, også med pekeren parkert over en annen celle.
    await celle(admin, NAVN.emil, I_DAG).hover()
    await celle(admin, NAVN.jonas, I_DAG).focus()
    await admin.keyboard.press('ArrowRight')
    const neste = await admin.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.malDato ?? '')
    krev(neste > I_DAG, `fokuset flyttet til ${neste}`)
    kontroller('tastaturet med pekeren parkert', await siktet(NAVN.jonas, neste))
    // En ekte pekerbevegelse gir pekeren styringen tilbake, og når pekeren går ut, tar fokuset over igjen.
    await celle(admin, NAVN.emil, I_DAG).hover({ position: { x: 3, y: 3 } })
    kontroller('pekeren igjen', await siktet(NAVN.emil, I_DAG))
    await admin.mouse.move(5, 5)
    kontroller('fokuset når pekeren går ut', await siktet(NAVN.jonas, neste))
    await admin.locator('body').click({ position: { x: 5, y: 5 } })
    await innen(3_000, 'siktet borte når fokuset går ut', async () => (await admin.locator('[data-sikte]').count()) === 0)
    return `${peker.antall} celler merket`
  })

  await kpunkt('K2d bredere tidslinje: bare tidslinjen bruker vinduets bredde med like sidemarger, verktøylinjene og uka beholder bredden, ingen sidelengs rulling av siden (#701, A-UX-ÅR-01, §10.4)', async () => {
    type Mal = { v: number; h: number; b: number }
    /** Målene i vinduet: fanene, verktøylinjen og rammen rundt rutenettet. */
    const mal = (side: Side) =>
      side.evaluate(() => {
        const r = (el: Element | null) => {
          const b = el!.getBoundingClientRect()
          return { v: Math.round(b.left), h: Math.round(b.right), b: Math.round(b.width) }
        }
        const ramme = document.querySelector<HTMLElement>('.kalender .rutenett-ramme')
        // Sidemargen slik CSS regner den ut (`--kal-tidslinje-sidemarg` er en clamp()).
        const prove = document.createElement('div')
        prove.style.width = 'var(--kal-tidslinje-sidemarg)'
        document.querySelector('.kalender')!.append(prove)
        const sidemarg = prove.getBoundingClientRect().width
        prove.remove()
        return {
          faner: r(document.querySelector('.kalenderfaner')),
          // På smale flater er verktøylinjen listen i siden (#1111).
          verktoy: r(document.querySelector('.kal__verktoy, .fullside__list')),
          ramme: ramme ? r(ramme) : null,
          rullerInni: !!ramme && ramme.scrollWidth > ramme.clientWidth,
          side: document.documentElement.scrollWidth,
          vindu: document.documentElement.clientWidth,
          sidemarg,
        }
      })
    /** Bytter visning med hurtigtasten (også på mobil). */
    const visning = async (side: Side, tast: string) => {
      await side.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await trykkTast(side, tast)
      const ar = tast === 'l'
      await innen(10_000, ar ? 'tidslinjen' : `visningen ${tast}`, async () => (await side.locator('.rutenett--tidslinje').count()) > 0 === ar)
      await vent(400)
    }
    const lik = (x: Mal, y: Mal) => Math.abs(x.v - y.v) <= 1 && Math.abs(x.b - y.b) <= 1
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const sjekket: string[] = []
    try {
      // Sammenlignet med uka på PC; på mobil er uka en dagsliste, så der sammenlignes det med dagen.
      for (const [side, hvem, bredder, forst] of [
        [admin, 'pc', [1440, 1920, 1100], 'u'],
        [mobil, 'mobil', [390], 'd'],
      ] as const) {
        gjeldende = side
        await tilKalenderen(side)
        for (const bredde of bredder) {
          await side.setViewportSize({ width: bredde, height: side === admin ? 900 : 844 })
          await visning(side, forst)
          const uke = await mal(side)
          await visning(side, 'l')
          const ar = await mal(side)
          const { verktoy } = ar
          const hva = `${hvem} ${bredde} px`
          krev(ar.ramme, `${hva}: fant ikke tidslinjen`)
          const ramme = ar.ramme!
          // Fanene og verktøylinjen har samme bredde og plass som i uka/dagen (standardbredden), og uka er ikke bredere enn dem.
          krev(lik(ar.faner, uke.faner), `${hva}: fanene ${JSON.stringify(ar.faner)}, i uka ${JSON.stringify(uke.faner)}`)
          krev(lik(verktoy, uke.verktoy), `${hva}: verktøylinjen ${JSON.stringify(verktoy)}, i uka ${JSON.stringify(uke.verktoy)}`)
          if (uke.ramme) krev(uke.ramme.b <= uke.verktoy.b + 1, `${hva}: uka ${uke.ramme.b} px, verktøylinjen ${uke.verktoy.b} px`)
          // Året: aldri smalere enn standardbredden, innenfor vinduet, like mye luft til vinduets kanter på begge sider
          // (chatboblen står øverst og får ingen egen marg) og ikke mer enn sidemargen.
          const venstre = ramme.v
          const hoyre = ar.vindu - ramme.h
          krev(ramme.b >= verktoy.b - 1, `${hva}: tidslinjen ${ramme.b} px er smalere enn verktøylinjen ${verktoy.b} px`)
          krev(venstre >= 0 && hoyre >= 0, `${hva}: tidslinjen går utenfor vinduet (${venstre}, ${hoyre})`)
          krev(Math.abs(venstre - hoyre) <= 1, `${hva}: ulik luft på sidene (${venstre}, ${hoyre})`)
          if (hvem === 'pc') {
            krev(venstre <= ar.sidemarg + 1, `${hva}: ${venstre} px luft, sidemargen er ${ar.sidemarg} px`)
            krev(ramme.b > verktoy.b, `${hva}: tidslinjen ${ramme.b} px er ikke bredere enn verktøylinjen ${verktoy.b} px`)
          }
          krev(ar.rullerInni, `${hva}: tidslinjen ruller ikke sidelengs inni rammen`)
          krev(ar.side <= ar.vindu && uke.side <= uke.vindu, `${hva}: siden er ${ar.side} px bred i et vindu på ${ar.vindu} px`)
          // Navnene står fast når rutenettet rulles langt til høyre.
          const fast = await side.evaluate(() => {
            const r = document.querySelector<HTMLElement>('.tidslinje__ramme')!
            r.scrollLeft = 4000
            return { navn: Math.round(r.querySelector('tbody .radhode')!.getBoundingClientRect().left - r.getBoundingClientRect().left), rullet: r.scrollLeft }
          })
          krev(fast.rullet > 0 && fast.navn >= 0 && fast.navn <= 2, `${hva}: navnekolonnen står ${fast.navn} px inn etter ${fast.rullet} px rulling`)
          if (bredde !== 1100) {
            // Tilbake til i dag før skjermbildene.
            await trykkTast(side, 't')
            await vent(400)
            await bilde(side, `k02d-${hvem}-${bredde}-lyst`)
            await side.emulateMedia({ colorScheme: 'dark' })
            // Temaet glir over; vent til fargene står.
            await vent(700)
            await bilde(side, `k02d-${hvem}-${bredde}-moerkt`)
            await side.emulateMedia({ colorScheme: 'light' })
          }
          sjekket.push(`${hva}: år ${ramme.b} px (luft ${venstre}/${hoyre}), verktøylinjen ${verktoy.b} px`)
        }
      }
    } finally {
      gjeldende = admin
      await admin.setViewportSize({ width: 1440, height: 900 })
      await mobil.context().close()
      await tilKalenderen(admin)
    }
    return sjekket.join('; ')
  })

  // Også når bare noen punkter kjøres (`QA_PUNKTER`), står admin i kalenderen i neste uke herfra.
  await tilKalenderen(admin)
  await nesteUke(admin)

  await kpunkt('K3 statusboblen: Ferie lagres straks, og «Hele dagen» står uten at Merknad trykkes (#839)', async () => {
    ingenAngre = await angreNavn(admin)
    await settStatus(admin, NAVN.alma, MAN, 'Ferie')
    await iDb(NAVN.alma, MAN, 'ferie')
    const heleDagen = boble(admin).getByRole('switch', { name: 'Hele dagen' })
    await innen(5_000, '«Hele dagen» i boblen', () => heleDagen.isVisible())
    krev(await heleDagen.isChecked(), '«Hele dagen» er ikke valgt som standard')
    krev((await boble(admin).getByRole('textbox', { name: 'Merknad' }).count()) === 0, 'merknadsfeltet står uten at Merknad er trykket')
    await bilde(admin, 'k03-boble')
    // Pilknappen til dagsvisningen står rett til høyre for datoen i hodet, med snakkeboblen ved hover (#839).
    const pil = boble(admin).getByRole('button', { name: 'Gå til dagsvisning på denne dagen' })
    const plass = await pil.evaluate((el: Element) => {
      const dato = el.closest('.statusboble__dato')
      const tekst = document.createRange()
      if (dato?.firstChild) tekst.selectNodeContents(dato.firstChild)
      return { iHodet: !!el.closest('.statusboble__hode'), tekstSlutt: tekst.getBoundingClientRect().right, pil: el.getBoundingClientRect().left }
    })
    krev(plass.iHodet && plass.pil >= plass.tekstSlutt, `pilknappen står ikke til høyre for datoen i hodet: ${JSON.stringify(plass)}`)
    krev((await boble(admin).getByRole('button', { name: 'Åpne dagen' }).count()) === 0, '«Åpne dagen» står fortsatt nederst')
    await pil.hover()
    await innen(3_000, 'snakkeboblen ved pilknappen', () => admin.getByText('Gå til dagsvisning på denne dagen', { exact: true }).first().isVisible())
    await bilde(admin, 'k03-pilknapp')
    await admin.mouse.move(1, 1)
    await lukkBoble(admin)
  })

  await kpunkt('K4 angre og gjør om med Ctrl+Z og Ctrl+Y, uten melding ved vellykket endring, og endringen står etter ny innlasting', async () => {
    await angreEtter(admin, ingenAngre)
    await iDb(NAVN.alma, MAN, '')
    // Gjør om finnes først når svaret på angringen er kommet tilbake i kalenderen, ikke bare i databasen.
    await innen(10_000, 'Gjør om tilgjengelig', async () => (await admin.getByRole('button', { name: /^Gjør om: / }).count()) > 0)
    await admin.keyboard.press('Control+y')
    await iDb(NAVN.alma, MAN, 'ferie')
    const meldinger = await admin.locator('.kmelding').count()
    krev(meldinger === 0, `${meldinger} meldinger`)
    await admin.reload()
    await nesteUke(admin)
    const etikett = await celle(admin, NAVN.alma, MAN).getAttribute('aria-label')
    krev(/Ferie/.test(etikett ?? ''), `cellen etter ny innlasting: ${etikett}`)
    return etikett ?? ''
  })

  await kpunkt('K5 overtakelse: Maja overtar Vakt 1 fra Jonas, Jonas står uten status, én angre', async () => {
    await settStatus(admin, NAVN.jonas, TIR, 'Vakt 1')
    await bilde(admin, 'k05-jonas')
    await iDb(NAVN.jonas, TIR, 'vakt1')
    await lukkBoble(admin)
    const forrige = await angreNavn(admin)
    await settStatus(admin, NAVN.maja, TIR, 'Vakt 1')
    const sporsmal = boble(admin).getByText(`Vakt 1 er allerede tildelt ${NAVN.jonas}. Vil du overta vakten?`)
    await innen(5_000, 'spørsmålet om overtakelse', () => sporsmal.isVisible())
    await bilde(admin, 'k05-overta')
    await boble(admin).getByRole('button', { name: 'Overta vakten' }).click()
    await iDb(NAVN.maja, TIR, 'vakt1')
    await iDb(NAVN.jonas, TIR, '')
    await lukkBoble(admin)
    await angreEtter(admin, forrige)
    await iDb(NAVN.jonas, TIR, 'vakt1')
    await iDb(NAVN.maja, TIR, '')
  })

  await kpunkt('K6 dra og slipp: Almas Ferie flyttes fra mandag til onsdag, og angres med én angre', async () => {
    const forrige = await angreNavn(admin)
    const kilde = celle(admin, NAVN.alma, MAN).locator('[data-flytt]').first()
    const mal = celle(admin, NAVN.alma, ONS)
    const a = (await kilde.boundingBox())!
    const b = (await mal.boundingBox())!
    await admin.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await admin.mouse.down()
    for (let i = 1; i <= 12; i++) await admin.mouse.move(a.x + ((b.x - a.x) * i) / 12 + a.width / 2, a.y + ((b.y - a.y) * i) / 12 + a.height / 2)
    await vent(200)
    await bilde(admin, 'k06-drar')
    await admin.mouse.up()
    await iDb(NAVN.alma, ONS, 'ferie')
    await iDb(NAVN.alma, MAN, '')
    await angreEtter(admin, forrige)
    await iDb(NAVN.alma, MAN, 'ferie')
    await iDb(NAVN.alma, ONS, '')
  })

  await kpunkt('K7 bare tastatur: Enter åpner, Tab og Enter velger, Escape lukker med fokus tilbake', async () => {
    const c = celle(admin, NAVN.sanna, TOR)
    await c.focus()
    await admin.keyboard.press('Enter')
    await innen(5_000, 'statusboblen', () => boble(admin).isVisible())
    let funnet = false
    for (let i = 0; i < 30 && !funnet; i++) {
      funnet = await admin.evaluate(() => document.activeElement?.textContent?.trim() === 'Forskning')
      if (!funnet) await admin.keyboard.press('Tab')
    }
    krev(funnet, 'fant ikke Forskning med Tab')
    await admin.keyboard.press('Enter')
    await iDb(NAVN.sanna, TOR, 'forskning')
    await admin.keyboard.press('Escape')
    await innen(5_000, 'fokus tilbake på cellen', async () =>
      admin.evaluate(
        ([p, d]: string[]) => {
          const a = document.activeElement as HTMLElement | null
          return a?.dataset.malPerson === p && a?.dataset.malDato === d
        },
        [id(NAVN.sanna), TOR],
      ),
    )
  })

  await kpunkt('K8 sanntid i en annen fane, og angre over en annens endring avvises', async () => {
    const annen: Side = await admin.context().newPage()
    try {
      await tilKalenderen(annen)
      await nesteUke(annen)
      await settStatus(admin, NAVN.emil, TOR, 'Hjemmekontor')
      await iDb(NAVN.emil, TOR, 'hjemmekontor')
      await lukkBoble(admin)
      const ms = await innen(10_000, 'endringen i den andre fanen', async () =>
        /Hjemmekontor/.test((await celle(annen, NAVN.emil, TOR).getAttribute('aria-label')) ?? ''),
      )
      // En annen endrer cellen (merknad direkte i databasen), og angre i den første fanen avvises.
      sql(`update personal.oppforinger set merknad = 'Endret av en annen' where medarbeider_id = '${id(NAVN.emil)}' and dato = '${TOR}'`)
      await innen(10_000, 'den nye merknaden i den første fanen', async () =>
        /Endret av en annen/.test((await celle(admin, NAVN.emil, TOR).getAttribute('aria-label')) ?? ''),
      )
      await admin.keyboard.press('Control+z')
      await innen(5_000, 'meldingen om at det ikke kan angres', () => admin.locator('.kmelding').filter({ hasText: 'kan ikke angres' }).isVisible())
      krev(statusI(NAVN.emil, TOR) === 'hjemmekontor', 'angret over en annens endring')
      await bilde(admin, 'k08-ikke-angre')
      return `sanntid etter ${ms} ms`
    } finally {
      await annen.close()
    }
  })

  await kpunkt('K9 «Vis som» kollega som Alma: egne statuser fra i dag, ikke andres, ikke vakter, ikke tidligere dager', async () => {
    await visSomKollega(admin, NAVN.alma)
    await nesteUke(admin)
    await settStatus(admin, NAVN.alma, FRE, 'Ferie')
    await iDb(NAVN.alma, FRE, 'ferie')
    const vakt = boble(admin).getByRole('button', { name: 'Vakt 1', exact: true })
    krev((await vakt.count()) === 0 || (await vakt.getAttribute('aria-disabled')) === 'true', 'Vakt 1 kan velges av en kollega')
    await lukkBoble(admin)
    // En annens celle (P7c): tom er den inaktiv og åpner ingenting; med en status vises den bare til lesing.
    const annen = celle(admin, NAVN.jonas, FRE)
    if ((await annen.getAttribute('aria-disabled')) === 'true') {
      // aria-disabled stopper Playwrights klikk; en bruker kan likevel klikke, og ingenting skal skje.
      await annen.click({ force: true })
      await vent(400)
      krev((await boble(admin).count()) === 0, 'en annens tomme celle åpnet boblen')
    } else {
      await annen.click()
      await innen(5_000, 'leseboblen for en annen', () => boble(admin).isVisible())
      krev((await boble(admin).getByText('Du kan bare endre dine egne statuser.').count()) === 0, 'sperreteksten står for en annens celle')
      krev((await boble(admin).getByRole('toolbar').count()) === 0, 'verktøylinjen står for en annens celle')
    }
    await bilde(admin, 'k09-kollega-annen')
    await lukkBoble(admin)
    await admin.getByRole('button', { name: 'Forrige' }).click()
    await admin.getByRole('button', { name: 'Forrige' }).click()
    const igaar = addDays(I_DAG, -1)
    if (await celle(admin, NAVN.alma, igaar).isVisible()) {
      await celle(admin, NAVN.alma, igaar).click()
      await innen(5_000, 'boblen for i går', () => boble(admin).getByText('Tidligere dager rettes av vaktplanansvarlig.').isVisible())
      await lukkBoble(admin)
    }
    await avsluttVisSom(admin)
  })

  await kpunkt('K10 filtrene: Helg og Fremhev huskes etter ny innlasting', async () => {
    await tilKalenderen(admin)
    const helg = admin.locator('.filterpille').filter({ hasText: /Helg/ }).first()
    const for_ = await helg.getAttribute('aria-pressed')
    await helg.click()
    await innen(5_000, 'helg byttet', async () => (await helg.getAttribute('aria-pressed')) !== for_)
    await vent(1_000)
    await admin.reload()
    await innen(20_000, 'kalenderen etter ny innlasting', async () => (await admin.locator('.filterpille').count()) > 0)
    // Valget kommer fra kontoen, som kan hentes etter at kalenderen først er tegnet.
    const helgEtter = () => admin.locator('.filterpille').filter({ hasText: /Helg/ }).first().getAttribute('aria-pressed')
    await innen(10_000, `Helg etter ny innlasting (før: ${for_})`, async () => (await helgEtter()) !== for_)
    await admin.locator('.filterpille').filter({ hasText: /Helg/ }).first().click()
    await admin
      .locator('.filterpille')
      .filter({ hasText: /Fremhev/ })
      .first()
      .click()
    await innen(5_000, 'Fremhev', () => admin.getByRole('dialog', { name: 'Fremhev statuser' }).isVisible())
    await bilde(admin, 'k10-fremhev')
    await admin.keyboard.press('Escape')
  })

  await kpunkt('K11 smal skjerm med berøring, lyst og mørkt: dagsvisning, ingen sidelengs rulling, boblen som bunnark', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await tilKalenderen(mobil)
      for (const tema of ['light', 'dark'] as const) {
        await mobil.emulateMedia({ colorScheme: tema })
        await vent(300)
        const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
        krev(m.side <= m.bredde, `${tema}: siden ruller sidelengs: ${m.side} > ${m.bredde}`)
        await bilde(mobil, `k11-mobil-${tema}`)
      }
      const forste = mobil.locator('button[data-mal-person]').first()
      await forste.tap()
      await innen(5_000, 'bunnarket', () => mobil.locator('[role="dialog"]').last().isVisible())
      const ark: { bunn: number; hoyde: number; bredde: number } = await mobil.evaluate(() => {
        const r = [...document.querySelectorAll('[role="dialog"]')].pop()!.getBoundingClientRect()
        return { bunn: Math.round(r.bottom), hoyde: window.innerHeight, bredde: Math.round(r.width) }
      })
      await bilde(mobil, 'k11-mobil-ark')
      krev(ark.bunn >= ark.hoyde - 2 && ark.bredde >= 380, `boblen er ikke et bunnark: ${JSON.stringify(ark)}`)
      await mobil.emulateMedia({ colorScheme: 'light' })
    } finally {
      await mobil.context().close()
    }
  })

  await kpunkt('K11b smal skjerm: arket dras ned i håndtaket, smetter tilbake under 20 % og lukkes av seg selv fra 20 % (#783)', async () => {
    const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const cdp = await mobil.context().newCDPSession(mobil)
    const ror = (type: string, y?: number, x = 195) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y: Math.round(y) }] })
    const ark = mobil.locator('.boble[data-ark]')
    const topp = async () => Math.round((await ark.boundingBox())?.y ?? -1)
    /** Fingeren fra håndtaket og `andel` av arkets høyde ned, i små steg, uten å slippe. */
    const drNed = async (andel: number) => {
      const hank = await mobil.locator('.ark__hank').boundingBox()
      const h = (await ark.boundingBox())?.height ?? 0
      krev(hank && h > 0, 'arket eller håndtaket vises ikke')
      const y0 = hank.y + hank.height / 2
      await ror('touchStart', y0)
      for (let i = 1; i <= 10; i++) {
        await ror('touchMove', y0 + (h * andel * i) / 10)
        await vent(25)
      }
      return h
    }
    try {
      gjeldende = mobil
      await tilKalenderen(mobil)
      await mobil.locator('button[data-mal-person]').first().tap()
      await innen(5_000, 'bunnarket', () => ark.isVisible())
      await vent(400)
      const start = await topp()
      const h = await drNed(0.15)
      const underveis = await topp()
      await bilde(mobil, 'k11b-drar')
      krev(underveis - start >= h * 0.12, `arket følger ikke fingeren: toppen ${start} → ${underveis} px (høyde ${Math.round(h)} px)`)
      await ror('touchEnd')
      await vent(600)
      krev(await ark.isVisible(), 'arket lukket seg etter et drag på 15 %')
      krev(Math.abs((await topp()) - start) <= 1, `arket smatt ikke tilbake: toppen ${await topp()} px, før ${start} px`)
      await drNed(0.25)
      await innen(2_000, 'at arket lukker seg uten å slippe', async () => (await mobil.locator('.boble[data-ark]').count()) === 0)
      krev((await mobil.locator('.ark-slor').count()) === 0, 'sløret står igjen')
      await ror('touchEnd')
      return `høyde ${Math.round(h)} px, 15 % smatt tilbake, 25 % lukket uten å slippe`
    } finally {
      gjeldende = admin
      await cdp.detach().catch(() => undefined)
      await mobil.context().close()
    }
  })

  await kpunkt('K10b PC: verktøylinjen har samme høyde i alle visningene og ukene, så filtrene og fullsideknappen står stille (#1111)', async () => {
    const ut: string[] = []
    for (const bredde of [1440, 1024]) {
      const pc: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: bredde, height: 800 } })
      try {
        gjeldende = pc
        const mal: string[] = []
        // To uker med ulik undertittel (ukenummer og årsskifte), og hver visning.
        for (const [tast, dag] of [['u', MAN], ['u', addDays(MAN, 14)], ['d', MAN], ['m', MAN], ['l', MAN]] as const) {
          await tilKalenderen(pc, `#/personal/kalender/dag/${dag}`)
          await pc.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
          await trykkTast(pc, tast)
          await vent(500)
          const y: { fremhev: number; fullside: number } = await pc.evaluate(() => {
            const topp = (v: string) => Math.round(document.querySelector(v)!.getBoundingClientRect().top + scrollY)
            return { fremhev: topp('.kal__filtre .filterpille'), fullside: topp('[data-fullsideknapp]') }
          })
          mal.push(`${tast} ${dag}: ${y.fremhev}/${y.fullside}`)
        }
        const ulike = new Set(mal.map((m) => m.split(': ')[1]))
        krev(ulike.size === 1, `${bredde} px: filtrene eller fullsideknappen flytter seg med visningen: ${mal.join(' | ')}`)
        ut.push(`${bredde} px: ${[...ulike][0]}`)
      } finally {
        gjeldende = admin
        await pc.context().close()
      }
    }
    return ut.join(', ')
  })

  await kpunkt('K10c PC: statusmenyen for egen rad dekker ikke datoene, og alle statusene synes uten rulling (#1111)', async () => {
    const ut: string[] = []
    for (const [bredde, hoyde] of [[1024, 768], [1440, 900]] as const) {
      const pc: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: bredde, height: hoyde } })
      try {
        gjeldende = pc
        await tilKalenderen(pc, `#/personal/kalender/dag/${MAN}`)
        await visSomKollega(pc, NAVN.alma)
        await trykkTast(pc, 'u')
        await innen(10_000, 'uka', () => celle(pc, NAVN.alma, TIR).isVisible())
        for (const medStatus of [false, true]) {
          await pc.evaluate(() => window.scrollTo(0, 0))
          await celle(pc, NAVN.alma, TIR).click()
          await innen(5_000, 'statusmenyen', () => boble(pc).isVisible())
          if (medStatus) {
            await boble(pc).getByRole('button', { name: /^Hjemmekontor/ }).first().click()
            await innen(10_000, 'Hjemmekontor lagret', async () => statusI(NAVN.alma, TIR) === 'hjemmekontor')
          }
          await vent(500)
          const m: { boble: [number, number]; ruller: number; hode: number; celle: [number, number]; side: string | null } = await pc.evaluate(() => {
            const b = [...document.querySelectorAll<HTMLElement>('section.boble[role="dialog"]')].pop()!
            const r = b.getBoundingClientRect()
            const inn = b.querySelector('.boble__innhold')!
            const c = document.querySelector('[data-boble-aapen]')!.getBoundingClientRect()
            return {
              boble: [Math.round(r.top), Math.round(r.bottom)],
              ruller: inn.scrollHeight - inn.clientHeight,
              hode: Math.round(document.querySelector('.kal__flate thead')!.getBoundingClientRect().bottom),
              celle: [Math.round(c.top), Math.round(c.bottom)],
              side: b.dataset.side ?? null,
            }
          })
          await bilde(pc, `k10c-${bredde}-${medStatus ? 'status' : 'tom'}`)
          const hvor = `${bredde}×${hoyde}${medStatus ? ' med status' : ''}`
          krev(m.side === 'under' && m.boble[0] >= m.celle[1], `${hvor}: menyen står ikke under cellen (${JSON.stringify(m)})`)
          krev(m.celle[0] >= m.hode - 1, `${hvor}: overskriftene dekker cellen (${JSON.stringify(m)})`)
          krev(m.ruller <= 1, `${hvor}: ${m.ruller} px må rulles inni menyen`)
          krev(m.boble[1] <= hoyde, `${hvor}: menyen går under vinduets kant`)
          ut.push(`${hvor}: celle ${m.celle[0]}, meny ${m.boble[0]}–${m.boble[1]}`)
          await pc.keyboard.press('Escape')
          await innen(2_000, 'menyen lukket', async () => (await boble(pc).count()) === 0 || !(await boble(pc).isVisible()))
        }
        sql(`delete from personal.oppforinger where fagmiljo_id = '${sandkasse}' and dato = '${TIR}' and medarbeider_id = '${id(NAVN.alma)}'`)
        await avsluttVisSom(pc)
      } finally {
        gjeldende = admin
        await pc.context().close()
      }
    }
    return ut.join(', ')
  })

  await kpunkt('K11c smal skjerm: kort verktøylinje, kalenderen på skjermen uten rulling, og filtrene og valgene i «Filtre og valg» (#1111)', async () => {
    const ut: string[] = []
    for (const [bredde, hoyde] of [[390, 844], [320, 640]] as const) {
      const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: bredde, height: hoyde }, hasTouch: true, isMobile: true })
      try {
        gjeldende = mobil
        await tilKalenderen(mobil, `#/personal/kalender/dag/${MAN}`)
        const liste = mobil.locator('.fullside__list[data-i-siden]')
        await innen(10_000, 'listen i siden', () => liste.isVisible())
        krev((await mobil.locator('.kal__filtre').count()) === 0, 'filterraden står fortsatt under verktøylinjen')
        const navn: string[] = await mobil.locator('.trinnbryter', { has: mobil.getByRole('slider', { name: 'Visning' }) }).locator('.trinnbryter__valg').allInnerTexts()
        krev(navn.map((n) => n.trim()).join() === 'Dag,Måned,Tidslinje', `visningene heter ${navn.join()}`)
        for (const visning of ['Dag', 'Måned', 'Tidslinje']) {
          await velgVisning(mobil, visning)
          await vent(500)
          const m: { liste: number; avstand: number; rad: number; vindu: number; side: number; bredde: number } = await mobil.evaluate(() => {
            const boks = (v: string) => document.querySelector(v)?.getBoundingClientRect()
            const l = boks('.fullside__list')!
            return {
              liste: Math.round(l.height),
              avstand: Math.round(boks('.kal__flate')!.top - l.bottom),
              // Den første dagen eller cellen som faktisk tegnes (måneden har også dager uten egen boks).
              rad: Math.round([...document.querySelectorAll('.kal__flate [data-mal-dato]')].map((e) => e.getBoundingClientRect()).find((b) => b.height > 0)?.top ?? -1),
              vindu: innerHeight,
              side: document.documentElement.scrollWidth,
              bredde: innerWidth,
            }
          })
          await bilde(mobil, `k11c-${bredde}-${visning.toLowerCase()}`)
          krev(m.side <= m.bredde, `${bredde} px ${visning}: siden ruller sidelengs: ${m.side} > ${m.bredde}`)
          // Navigasjonen på én rad og visningsvelgeren med knappene på neste: ingen tredje rad.
          krev(m.liste <= 132, `${bredde} px ${visning}: verktøylinjen er ${m.liste} px høy`)
          krev(m.avstand <= 24, `${bredde} px ${visning}: ${m.avstand} px mellom verktøylinjen og kalenderen`)
          // Den første dagen eller raden begynner på skjermen, også for administratoren, som har «Vis som» (ca. 110 px) over fanene.
          krev(m.rad > 0 && m.rad + 24 <= m.vindu, `${bredde} px ${visning}: den første raden står ikke på skjermen uten rulling (fra ${m.rad} av ${m.vindu} px)`)
          if (visning !== 'Måned') ut.push(`${bredde} px ${visning}: første rad fra ${m.rad} av ${m.vindu} px`)
        }
        // Skuffen: lukket står valgene ikke i veien, åpen har den filtrene, angre og visningens egne valg.
        const skuff = mobil.locator('.fullside__skuff')
        krev((await skuff.getAttribute('data-apen')) === null, 'skuffen er åpen før trykket')
        await apneFiltreOgValg(mobil)
        await innen(2_000, 'skuffen', async () => (await skuff.getAttribute('data-apen')) !== null)
        for (const knapp of [/^(Angre: |Ingenting å angre)/, /^Fremhev/, /^Helg/, 'Velg flere']) krev(await skuff.getByRole('button', { name: knapp }).first().isVisible(), `${knapp} står ikke i skuffen`)
        krev(await skuff.getByRole('group', { name: 'Hopp til måned' }).isVisible(), 'hurtignavigasjonen i tidslinjen står ikke i skuffen')
        await bilde(mobil, `k11c-${bredde}-skuff`)
        const trang: string[] = await skuff.locator('button:visible').evaluateAll((k: HTMLElement[]) =>
          k.filter((x) => x.getBoundingClientRect().height < 43).map((x) => `${(x.textContent ?? x.getAttribute('aria-label') ?? '').trim()} ${Math.round(x.getBoundingClientRect().height)} px`),
        )
        krev(!trang.length, `trykkflater under 44 px i skuffen: ${trang.join(', ')}`)
        // «Velg flere» trenger kalenderen under: skuffen lukkes av seg selv.
        await skuff.getByRole('button', { name: 'Velg flere' }).tap()
        await innen(2_000, 'skuffen lukket etter «Velg flere»', async () => (await skuff.getAttribute('data-apen')) === null)
        krev(await mobil.getByRole('region', { name: 'Flervalg' }).isVisible(), 'flervalget kom ikke')
        await apneFiltreOgValg(mobil)
        await skuff.getByRole('button', { name: 'Velg flere' }).tap()
        await innen(2_000, 'flervalget av', async () => (await mobil.getByRole('region', { name: 'Flervalg' }).count()) === 0)
        // Dagsvisningens egne valg står også i skuffen.
        await velgVisning(mobil, 'Dag')
        await apneFiltreOgValg(mobil)
        for (const valg of ['Grupper etter', 'Sorter etter']) krev(await skuff.getByRole('slider', { name: valg }).isVisible(), `«${valg}» står ikke i skuffen`)
        krev((await mobil.locator('.kal__flate .dag__valg').count()) === 0, '«Grupper etter» står også over dagen')
        await mobil.keyboard.press('Escape')
        if (hoyde === 844) {
          // A4-03: som en medarbeider (kollegaens faner, uten «Vis som», som administratoren har over fanene) står den første
          // raden i tidslinjen under y=420 ved 390×844, også med raden for aktivitetene.
          await visSomKollega(mobil, NAVN.alma)
          await velgVisning(mobil, 'Tidslinje')
          await vent(500)
          const forste: number = await mobil.getByRole('group', { name: 'Vis som' }).evaluate((g: HTMLElement) => {
            g.style.display = 'none'
            const topp = [...document.querySelectorAll('.kal__flate [data-mal-dato]')].map((e) => e.getBoundingClientRect()).find((b) => b.height > 0)?.top ?? -1
            g.style.display = ''
            return Math.round(topp)
          })
          await avsluttVisSom(mobil)
          krev(forste > 0 && forste <= 420, `${bredde} px Tidslinje: den første raden står på ${forste} px for en medarbeider`)
          ut.push(`${bredde} px Tidslinje som medarbeider: første rad fra ${forste} px`)
        }
      } finally {
        gjeldende = admin
        await mobil.context().close()
      }
    }
    return ut.join(', ')
  })

  await kpunkt('K12 mørkt tema på PC: uke, måned og tidslinjen', async () => {
    await admin.emulateMedia({ colorScheme: 'dark' })
    for (const tast of ['u', 'm', 'l']) {
      await admin.locator('body').click({ position: { x: 5, y: 5 } })
      await trykkTast(admin, tast)
      await vent(600)
      await bilde(admin, `k12-moerkt-${tast}`)
    }
    await admin.emulateMedia({ colorScheme: 'light' })
  })

  await kpunkt(
    'K13 kladden: en vakt etter publisert plan har stiplet ramme, står ikke i den operative planen, låses i boblen, og en kollega ser den ikke',
    async () => {
      rydd()
      publiserTil(addDays(MAN, -1))
      await tilKalenderen(admin)
      await nesteUke(admin)
      await settStatus(admin, NAVN.alma, MAN, 'Vakt 1')
      await innen(10_000, 'vakten i kladden', async () => kladdcelle(NAVN.alma, MAN) === 'vakt1|false')
      krev(statusI(NAVN.alma, MAN) === '', `vakten står i den operative planen: ${statusI(NAVN.alma, MAN)}`)
      await innen(5_000, 'Lås i boblen', () => boble(admin).getByRole('button', { name: 'Lås', exact: true }).isVisible())
      await boble(admin).getByRole('button', { name: 'Lås', exact: true }).click()
      await innen(10_000, 'vakten låst i kladden', async () => kladdcelle(NAVN.alma, MAN) === 'vakt1|true')
      await lukkBoble(admin)
      await innen(5_000, 'stiplet ramme', async () => (await celle(admin, NAVN.alma, MAN).locator('[data-kladd]').count()) > 0)
      await bilde(admin, 'k13-kladd')
      await visSomKollega(admin)
      await nesteUke(admin)
      const etikett = (await celle(admin, NAVN.alma, MAN).getAttribute('aria-label')) ?? ''
      krev(!/Vakt 1/.test(etikett) && (await celle(admin, NAVN.alma, MAN).locator('[data-kladd]').count()) === 0, `kollegaen ser kladden: ${etikett}`)
      await bilde(admin, 'k13-kollega')
      await avsluttVisSom(admin)
      return etikett
    },
  )

  await kpunkt('K14 Vaktfordeling: kladden oppsummert, publisering med bekreftelse av de udekkede plassene og tilbaketrekking', async () => {
    await tilVaktfordelingen(admin)
    const kladd = admin.locator('.vaktfordeling__kladd')
    await innen(10_000, 'kladden', () => kladd.getByText('Ikke publisert').isVisible())
    await bilde(admin, 'k14-kladd')
    await kladd.getByRole('button', { name: 'Publiser forslag' }).click()
    const bekreft = admin.getByRole('dialog', { name: 'Publisere med udekkede plasser?' })
    await innen(5_000, 'bekreftelsen av de udekkede plassene', () => bekreft.isVisible())
    await bilde(admin, 'k14-bekreft')
    await bekreft.getByRole('button', { name: /^Publiser med / }).click()
    await iDb(NAVN.alma, MAN, 'vakt1')
    krev(kladdcelle(NAVN.alma, MAN) === '', 'kladden står etter publiseringen')
    await innen(10_000, 'publisert til og med', () => admin.getByText('Publisert til og med').isVisible())
    await admin.getByRole('button', { name: 'Trekk tilbake siste publisering' }).click()
    const trekk = admin.getByRole('dialog', { name: 'Trekk tilbake siste publisering?' })
    await innen(5_000, 'bekreftelsen av tilbaketrekkingen', () => trekk.isVisible())
    await trekk.getByRole('button', { name: 'Trekk tilbake', exact: true }).click()
    await iDb(NAVN.alma, MAN, '')
    await innen(10_000, 'kladden igjen', async () => kladdcelle(NAVN.alma, MAN) === 'vakt1|true')
    await innen(10_000, 'kladden vist igjen', () => kladd.getByText('Ikke publisert').isVisible())
  })

  await kpunkt('K15 Vaktfordeling i mørkt tema og på smal skjerm, og «Avbryt» forkaster kladden', async () => {
    await admin.emulateMedia({ colorScheme: 'dark' })
    await vent(300)
    await bilde(admin, 'k15-moerkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    await admin.setViewportSize({ width: 390, height: 844 })
    try {
      await vent(300)
      const m: { side: number; bredde: number } = await admin.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(admin, 'k15-smal')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await admin.setViewportSize({ width: 1440, height: 900 })
    }
    await admin.locator('.vaktfordeling__kladd').getByRole('button', { name: 'Avbryt', exact: true }).click()
    const forkast = admin.getByRole('dialog', { name: 'Forkaste kladden?' })
    await innen(5_000, 'bekreftelsen av Avbryt', () => forkast.isVisible())
    await bilde(admin, 'k15-avbryt')
    await forkast.getByRole('button', { name: 'Forkast kladden', exact: true }).click()
    await innen(10_000, 'kladden forkastet', async () => kladdcelle(NAVN.alma, MAN) === '')
    await innen(10_000, 'ingen kladd', () => admin.getByText('Det er ingen kladd nå.', { exact: false }).isVisible())
    krev(statusI(NAVN.alma, MAN) === '', 'Avbryt endret den operative planen')
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
  })

  await kpunkt('K16 «Lag forslag» legger forslaget i kladden uten vaktfritaket, og «Oppdater forslaget» fornyer et foreldet forslag', async () => {
    rydd()
    publiserTil(addDays(MAN, -1))
    // Et vaktfritak i perioden: fordelingen bruker det, nettleseren får det ikke.
    sql(
      `insert into personal.oppforinger (fagmiljo_id, medarbeider_id, dato, status_id, fritak, regelversjon) select '${sandkasse}', '${id(NAVN.emil)}', '${ONS}', 'borte', true, (personal.oppsett_for('${sandkasse}', '${ONS}')).versjon`,
    )
    await tilVaktfordelingen(admin)
    const skjema = admin.locator('.vaktfordeling__forslag')
    await skjema.getByLabel('Fra').fill(MAN)
    await skjema.getByLabel('Til').fill(addDays(FRE, 7))
    await skjema.getByRole('slider', { name: 'Hva skal gjøres' }).focus()
    await admin.keyboard.press('ArrowRight')
    krev(
      (await skjema.getByRole('slider', { name: 'Hva skal gjøres' }).getAttribute('aria-valuetext')) === 'Fordel på nytt',
      'modusen er ikke «Fordel på nytt»',
    )
    await bilde(admin, 'k16-skjema')
    await skjema.getByRole('button', { name: 'Lag forslag' }).click()
    await innen(60_000, 'forslaget i kladden', async () => /^[1-9]\d*\|true$/.test(kladden()))
    const kladd = admin.locator('.vaktfordeling__kladd')
    await innen(10_000, 'kladden vist', () => kladd.getByText('Ikke publisert').isVisible())
    // Svaret på forslaget: fanen kan hente vaktbelastningen samtidig, og det svaret kan komme sist.
    const svar = [...svarFraFordelingen].reverse().find((x) => !x.startsWith('{"belastning"')) ?? ''
    krev(/"kladd"/.test(svar) && !/exempt|fritak|forslagsgrunnlag|avtrykk/.test(svar), `svaret til nettleseren: ${svar.slice(0, 300)}`)
    await bilde(admin, 'k16-forslag')
    const etter = kladden()

    // En endring i kalenderen gjør forslaget foreldet.
    sql(
      erstattDagene(['fagmiljo_id', 'medarbeider_id', 'dato', 'status_id', 'regelversjon'], [`('${sandkasse}', '${id(NAVN.jonas)}', '${TOR}', 'ferie', (personal.oppsett_for('${sandkasse}', '${TOR}')).versjon)`]),
    )
    await tilVaktfordelingen(admin)
    await innen(10_000, 'forslaget foreldet', () => kladd.getByText('Oppdater forslaget for en ny vurdering', { exact: false }).isVisible())
    krev(await kladd.getByRole('button', { name: 'Publiser forslag' }).isDisabled(), 'et foreldet forslag kan publiseres')
    await bilde(admin, 'k16-foreldet')
    await kladd.getByRole('button', { name: 'Oppdater forslaget' }).click()
    await innen(60_000, 'forslaget fornyet', async () => (await kladd.getByText('Oppdater forslaget for en ny vurdering', { exact: false }).count()) === 0)
    krev(!(await kladd.getByRole('button', { name: 'Publiser forslag' }).isDisabled()), 'det fornyede forslaget kan ikke publiseres')
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `kladden ${etter}, deretter ${kladden()}`
  })

  await kpunkt('K17 vaktbelastningen med tallene for lokal administrator og uten dem for vaktplanansvarlig, og «Hvordan fordeles vaktene?»', async () => {
    // Bygger på forslaget fra K16, som står i kladden.
    await tilVaktfordelingen(admin)
    const belastning = admin.locator('.vaktfordeling__belastning')
    const tabell = belastning.getByRole('table', { name: /^Vaktbelastning for/ })
    const kolonner = async () => (await tabell.getByRole('columnheader').allInnerTexts()).map((k: string) => k.trim())
    await innen(60_000, 'vaktbelastningen', async () => (await tabell.count()) > 0 && (await belastning.getAttribute('aria-busy')) === 'false')
    const med = await kolonner()
    // Kolonnene har et info-ikon («i») etter navnet (P7c, #672).
    krev(
      ['Medarbeider', 'Vakter fra før', 'Endring', 'Vakter etter publisering', 'Forventet', 'Avvik'].every((k) => med.some((x: string) => x.replace(/\s*i$/, '') === k)),
      `kolonnene for lokal administrator: ${med.join(', ')}`,
    )
    krev(!med.some((x: string) => /Ledige dager/.test(x)), 'ledige dager står fortsatt i tabellen')
    krev((await belastning.locator('.avvik__stolpe').count()) > 0, 'ingen avviksstolper')
    await bilde(admin, 'k17-belastning')

    // Endringene er tekst, og den samlede forklaringen er lukket til den åpnes (#672).
    krev((await admin.locator('.vaktfordeling__endringer button').count()) === 0, 'en celle i endringene er en knapp')
    krev((await admin.getByText(/Vis vurdering/).count()) === 0, '«Vis vurdering» står fortsatt')
    const forklaring = admin.locator('.vaktfordeling__forslag details').filter({ hasText: 'Hvordan fordeles vaktene?' })
    const apen = () => forklaring.evaluate((d: HTMLDetailsElement) => d.open)
    krev(!(await apen()), 'forklaringen står åpen fra start')
    await forklaring.locator('summary').click()
    await innen(5_000, 'forklaringen åpen', async () => (await apen()) && (await forklaring.getByText(/dekke flest mulig vakter/).isVisible()))
    krev(!/\d/.test(await forklaring.innerText()), 'forklaringen har tall')
    await bilde(admin, 'k17-forklaring')

    // Som vaktplanansvarlig: ingen tall som kan avsløre et vaktfritak, verken i visningen eller i svaret.
    const visSom = admin.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption({ label: 'Vaktplanansvarlig' })
    await innen(15_000, 'som vaktplanansvarlig', async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'planner')
    await tilVaktfordelingen(admin)
    await innen(60_000, 'vaktbelastningen uten tallene', async () => (await tabell.count()) > 0 && !(await kolonner()).some((k: string) => k.startsWith('Forventet')))
    const svar = svarFraFordelingen.filter((x) => x.startsWith('{"belastning"')).at(-1) ?? ''
    krev(/"exemptionDetails":false/.test(svar) && !/"expected":-?\d/.test(svar), `belastningen til vaktplanansvarlig: ${svar.slice(0, 300)}`)
    krev(!svarFraFordelingen.some((x) => x.startsWith('{"vurdering"')), 'nettleseren har hentet en vurdering')
    await avsluttVisSom(admin)
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `kolonnene ${med.join(', ')}`
  })

  await kpunkt('K18 Regler: bemanningen endres med tastaturet, virkningen vises før lagring, og en vaktplanansvarlig har ikke fanen', async () => {
    rydd()
    const versjon = () => Number(lokalSql(s, `select max(versjon) from personal.oppsett where fagmiljo_id = '${sandkasse}'`))
    const for_ = versjon()
    await admin.goto(`${miljo.url}/#/personal/regler`)
    await admin.reload()
    await innen(20_000, 'fanen Regler', () => admin.getByRole('table', { name: 'Statuser' }).isVisible())
    const katalog = admin.getByRole('table', { name: 'Statuser' })
    krev((await katalog.locator('input, select, button').count()) === 0, 'statuskatalogen kan endres')
    krev(await katalog.getByRole('cell', { name: 'Alltid' }).first().isVisible(), 'vaktfritaket mangler i katalogen')
    krev(!(await admin.locator('details', { hasText: 'Avanserte valg' }).evaluate((d: HTMLDetailsElement) => d.open)), 'de avanserte valgene er åpne')
    await bilde(admin, 'k18-regler')

    // Bare tastaturet: fokus på Vakt 2 fredag, mellomrom krysser av.
    const fredag = admin.getByRole('checkbox', { name: 'Vakt 2 på fredag' })
    await fredag.focus()
    await admin.keyboard.press('Space')
    krev(!(await fredag.isChecked()), 'Vakt 2 på fredag ble ikke endret')
    const lagring = admin.getByRole('region', { name: 'Ulagrede endringer' })
    await lagring.getByRole('button', { name: 'Gjennomgå endringer' }).focus()
    await admin.keyboard.press('Enter')
    const virkning = admin.getByRole('dialog', { name: 'Hva vil de foreslåtte endringene medføre?' })
    await innen(20_000, 'virkningen', () => virkning.getByRole('table', { name: 'Endret behov og dekning' }).isVisible())
    await bilde(admin, 'k18-virkning')
    await admin.emulateMedia({ colorScheme: 'dark' })
    await vent(300)
    await bilde(admin, 'k18-virkning-moerkt')
    await admin.emulateMedia({ colorScheme: 'light' })
    krev(versjon() === for_, 'oppsettet ble lagret før «Lagre»')
    await virkning.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(10_000, 'lagret', () => admin.getByText('Reglene er lagret og gjelder fra i dag.').isVisible())
    krev(versjon() === for_ + 1, `versjonen er ${versjon()}, ventet ${for_ + 1}`)
    const fra = lokalSql(s, `select gjelder_fra from personal.oppsett where fagmiljo_id = '${sandkasse}' and versjon = ${for_ + 1}`)
    krev(fra === I_DAG, `den nye versjonen gjelder fra ${fra}`)

    // Smal skjerm i mørkt tema: tabellene ruller inni rammen, ikke siden.
    await admin.emulateMedia({ colorScheme: 'dark' })
    await admin.setViewportSize({ width: 390, height: 844 })
    try {
      await vent(300)
      const m: { side: number; bredde: number } = await admin.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
      await bilde(admin, 'k18-smal-moerkt')
      krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
    } finally {
      await admin.setViewportSize({ width: 1440, height: 900 })
      await admin.emulateMedia({ colorScheme: 'light' })
    }

    // Tilbake som det var: enda en versjon samme dag.
    await admin.getByRole('checkbox', { name: 'Vakt 2 på fredag' }).check()
    await lagring.getByRole('button', { name: 'Gjennomgå endringer' }).click()
    await innen(20_000, 'virkningen', () => virkning.getByRole('button', { name: 'Lagre', exact: true }).isEnabled())
    await virkning.getByRole('button', { name: 'Lagre', exact: true }).click()
    await innen(10_000, 'lagret igjen', async () => versjon() === for_ + 2)

    // En vaktplanansvarlig (i «Vis som») har ikke fanen, og adressen blir kalenderen.
    const visSom = admin.getByRole('group', { name: 'Vis som' })
    await visSom.getByRole('combobox', { name: 'Rolle' }).selectOption({ label: 'Vaktplanansvarlig' })
    await innen(15_000, 'som vaktplanansvarlig', async () => (await visSom.getByRole('combobox', { name: 'Rolle' }).inputValue()) === 'planner')
    await innen(10_000, 'adressen blir kalenderen', async () => admin.url().endsWith('#/personal/kalender'))
    krev((await admin.getByRole('navigation', { name: 'Kalender' }).getByRole('link', { name: 'Regler' }).count()) === 0, 'vaktplanansvarlig ser Regler')
    await avsluttVisSom(admin)
    krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    return `versjon ${for_} → ${versjon()}`
  })

  await kpunkt('K19 Regler med fast bemanning: bare relevante valg, info-ikonet, handlingslinjen og gjennomgangen før lagring', async () => {
    rydd()
    const versjon = () => Number(lokalSql(s, `select max(versjon) from personal.oppsett where fagmiljo_id = '${sandkasse}'`))
    const start = versjon()
    // Vaktikonene med tallet (`shield-1`, `shield-2`) som Sandkasse har i produksjonen; den lokale Sandkasse lages etter migrasjonen.
    kjorMigrasjonsblokk(s, 'personal_egne_statuser', 'vaktikoner')
    const for_ = versjon()
    // Bare datablokken: hele migrasjonen ville lagt tilbake eldre versjoner av funksjonene (for eksempel kontrollen av oppsettets form før #843).
    kjorMigrasjonsblokk(s, 'personal_fast_bemanning', 'fast_bemanning')
    krev(versjon() === for_ + 1, 'migrasjonen ga ingen ny versjon med fast bemanning')
    try {
      await admin.setViewportSize({ width: 1440, height: 900 })
      await admin.goto(`${miljo.url}/#/personal/regler`)
      await admin.reload()
      await innen(20_000, 'fanen Regler', () => admin.getByRole('table', { name: 'Statuser' }).isVisible())
      krev((await admin.getByRole('heading', { name: 'Bemanningsbehov' }).count()) === 0, 'bemanningen kan endres')
      krev((await admin.getByRole('checkbox').count()) === 0, 'det står avkrysninger for bemanningen')
      krev((await admin.getByText(/Antall per dag/).count()) === 0, '«Antall per dag» står')
      krev(await admin.getByText('Disse reglene kan ikke endres her. Kontakt systemarkitekten hvis du ønsker å endre dem.').isVisible(), 'statusteksten mangler')
      const stillinger = await admin.getByRole('table', { name: 'Rollevekt' }).getByRole('rowheader').allTextContents()
      krev(JSON.stringify(stillinger) === JSON.stringify(['LIS', 'Overlege']), `rollevekten gjelder ${stillinger.join(', ')}`)
      await bilde(admin, 'k19-regler')

      // Info-ikonet med tastaturet: fokus gir boblen med forklaringen.
      await admin.getByText('Avanserte valg').click()
      const info = admin.getByRole('button', { name: 'Om avstand mellom vakter' })
      await info.focus()
      await admin.keyboard.press('Shift+Tab')
      await admin.keyboard.press('Tab')
      await innen(5_000, 'boblen ved tastaturfokus', () => admin.locator('.tipsboble', { hasText: 'tett på hverandre' }).isVisible())
      await bilde(admin, 'k19-info-tastatur')

      // Rollevekten med tastaturet, og handlingslinjen nederst i vinduet.
      const felt = admin.getByRole('textbox', { name: 'Rollevekt for LIS på Vakt 1' })
      await felt.focus()
      await admin.keyboard.press('Control+A')
      await admin.keyboard.type('1')
      const lagring = admin.getByRole('region', { name: 'Ulagrede endringer' })
      await innen(5_000, 'handlingslinjen', () => lagring.isVisible())
      const linje = await lagring.boundingBox()
      krev(linje !== null && linje.y + linje.height <= 900 && linje.y > 600, `handlingslinjen står ikke nederst: ${JSON.stringify(linje)}`)
      await bilde(admin, 'k19-handlingslinje')
      await lagring.getByRole('button', { name: 'Gjennomgå endringer' }).focus()
      await admin.keyboard.press('Enter')
      const dialog = admin.getByRole('dialog', { name: 'Hva vil de foreslåtte endringene medføre?' })
      const vurdering = dialog.getByRole('region', { name: 'Vurdering av Vakt 1' })
      await innen(20_000, 'prognosen', () => vurdering.isVisible())
      // Den dynamiske teksten, ikke en tabell: seks LIS og fire overleger fra 2:1 til 1:1 (A-REG-07).
      krev(await vurdering.getByText('Altså har LIS-gruppen 75 % (12 av 16) og Overlege-gruppen 25 % (4 av 16) av vaktene.').isVisible(), 'dagens fordeling mangler')
      krev(await vurdering.getByText(/^LIS 60 % \(6 av 10\) av vaktene\. Dette tilsvarer 20 % færre vakter per medarbeider\.$/).isVisible(), 'endringen per medarbeider mangler')
      krev((await dialog.getByRole('table').count()) === 0, 'gjennomgangen har en tabell')
      const punkter = await dialog.locator('ul').evaluateAll((l: Element[]) => l.map((u) => getComputedStyle(u).listStyleType))
      krev(punkter.length > 0 && punkter.every((p: string) => p === 'disc'), `listene har ikke punkter: ${punkter.join(', ')}`)
      krev(versjon() === for_ + 1, 'oppsettet ble lagret før «Lagre»')
      krev((await dialog.getByText(/Vurdert til og med/).count()) === 0, 'kontrollhorisonten vises')
      await bilde(admin, 'k19-gjennomgang')
      await dialog.getByRole('region', { name: 'Forutsetninger' }).scrollIntoViewIfNeeded()
      await bilde(admin, 'k19-gjennomgang-nederst')
      await dialog.getByRole('region', { name: 'Endringene' }).scrollIntoViewIfNeeded()
      await admin.emulateMedia({ colorScheme: 'dark' })
      await vent(300)
      await bilde(admin, 'k19-gjennomgang-moerkt')
      await admin.emulateMedia({ colorScheme: 'light' })
      await dialog.getByRole('button', { name: 'Tilbake' }).click()

      // Smal skjerm med berøring: info-ikonet viser boblen ved trykk, siden ruller ikke sidelengs,
      // og «Forkast endringer» tar utkastet bort.
      const mobil: Side = await miljo.brukerside('qa-admin', adminpassord, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      try {
        await mobil.goto(`${miljo.url}/#/personal/regler`)
        await innen(20_000, 'fanen Regler på mobil', () => mobil.getByRole('table', { name: 'Statuser' }).isVisible())
        await mobil.getByText('Avanserte valg').tap()
        await mobil.getByRole('button', { name: 'Om belastning for Vakt 1' }).tap()
        await innen(5_000, 'boblen ved trykk', () => mobil.locator('.tipsboble', { hasText: 'spres i tid' }).isVisible())
        const m: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
        await bilde(mobil, 'k19-smal-trykk')
        krev(m.side <= m.bredde, `siden ruller sidelengs: ${m.side} > ${m.bredde}`)
        // Utkastet er bevart per fane i økten; på mobil endres en vekt og forkastes.
        const vekt = mobil.getByRole('textbox', { name: 'Rollevekt for Overlege på Vakt 2' })
        await vekt.tap()
        await vekt.fill('3')
        const mobillinje = mobil.getByRole('region', { name: 'Ulagrede endringer' })
        await innen(5_000, 'handlingslinjen på mobil', () => mobillinje.isVisible())
        await bilde(mobil, 'k19-smal-handlingslinje')
        // Gjennomgangen på smal skjerm: teksten brytes, og siden ruller ikke sidelengs.
        await mobillinje.getByRole('button', { name: 'Gjennomgå endringer' }).tap()
        const mobildialog = mobil.getByRole('dialog', { name: 'Hva vil de foreslåtte endringene medføre?' })
        await innen(20_000, 'prognosen på mobil', () => mobildialog.getByRole('region', { name: 'Vurdering av Vakt 2' }).isVisible())
        const md: { side: number; bredde: number } = await mobil.evaluate(() => ({ side: document.documentElement.scrollWidth, bredde: window.innerWidth }))
        krev(md.side <= md.bredde, `gjennomgangen ruller sidelengs: ${md.side} > ${md.bredde}`)
        await bilde(mobil, 'k19-smal-gjennomgang')
        await mobildialog.getByRole('group', { name: 'Endringen per medarbeider' }).scrollIntoViewIfNeeded()
        await bilde(mobil, 'k19-smal-gjennomgang-resultat')
        await mobildialog.getByRole('button', { name: 'Tilbake' }).tap()
        await mobillinje.getByRole('button', { name: 'Forkast endringer' }).tap()
        await innen(5_000, 'forkastet på mobil', async () => (await mobillinje.count()) === 0)
      } finally {
        await mobil.context().close()
      }
      await admin.getByRole('button', { name: 'Forkast endringer' }).click()
      await innen(5_000, 'forkastet', async () => (await lagring.count()) === 0)
      krev(versjon() === for_ + 1, 'noe ble lagret')
      krev(konsoll.length === 0, `feil i siden: ${konsoll.join(' | ')}`)
    } finally {
      await admin.setViewportSize({ width: 1440, height: 900 })
      await admin.emulateMedia({ colorScheme: 'light' })
      // Tilbake til oppsettet som gjaldt før, som en ny versjon (arbeidsforløpet krever pilotoppsettet).
      lokalSql(
        s,
        `begin; select set_config('ousfar.tilgangsgrunn', '${GRUNN}', true);
         insert into personal.oppsett (fagmiljo_id, versjon, gjelder_fra, tidssone, arbeidsaar_start, skjul_helg, regler)
         select o.fagmiljo_id, (select max(versjon) + 1 from personal.oppsett where fagmiljo_id = o.fagmiljo_id),
           greatest(personal.i_dag(o.fagmiljo_id), (select max(gjelder_fra) from personal.oppsett where fagmiljo_id = o.fagmiljo_id)),
           o.tidssone, o.arbeidsaar_start, o.skjul_helg, o.regler
         from personal.oppsett o where o.fagmiljo_id = '${sandkasse}' and o.versjon = ${start};
         commit;`,
      )
    }
    return `versjon ${for_} → ${versjon()}`
  })
} finally {
  rydd()
  await miljo.avslutt()
  rapport()
}
