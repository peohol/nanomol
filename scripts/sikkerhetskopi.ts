/**
 * Kryptert sikkerhetskopi og gjenoppretting (`docs/drift-gjenoppretting.md`):
 *
 *   npm run sikkerhetskopi -- signeringsnokler --ut <mappe>
 *   npm run sikkerhetskopi -- referanse --db-url <ren Supabase> --ut referanse.json
 *   npm run sikkerhetskopi -- ta --db-url <kilde> --api-url <kilde> --referanse referanse.json \
 *       --mottaker <offentlig age-nøkkel> [--mottaker …] --ut <mappe> [--prosjekt <ref>] \
 *       [--kontrollnokkel <privat age-nøkkelfil>]
 *   npm run sikkerhetskopi -- gjenopprett --kopi <fil.tar.age> --identitet <privat age-nøkkelfil> \
 *       --avsender <offentlig signeringsnøkkel> --db-url <nytt, tomt prosjekt> --api-url <samme> \
 *       [--signatur <fil.sig>] [--deler <mappe>] [--arkiv <mappe> | --uten-arkiv] \
 *       [--fjern-krypterte-faktorer]
 *
 * Kopiene i drift (`.github/workflows/sikkerhetskopi.yml`, «Kopiene i drift»):
 *
 *   npm run sikkerhetskopi -- kontroll     nøkkelen og lageret, uten produksjonsdata
 *   npm run sikkerhetskopi -- natt         nattens kopi av produksjonen til lageret, og arkiveringen av avsluttede kurateringer
 *   npm run sikkerhetskopi -- tilsyn       om det finnes en hel kopi fra det siste døgnet
 *   npm run sikkerhetskopi -- stockholmprove  maskinen i Stockholm prøvd med kontrollen, uten produksjonsdata
 *   npm run sikkerhetskopi -- nokkelbytte  ny nøkkel til lageret (`.github/workflows/lagernokkel.yml`)
 *   npm run sikkerhetskopi -- hent --avsender <nøkkelfila eller den offentlige signeringsnøkkelen> --ut <mappe> [--kopi <fil.tar.age>]
 *
 * De fire leser nøkkelen til lageret fra `B2_LAGERNOKKEL` (`keyID:nøkkel`), eller
 * fra `B2_KEY_ID` og `B2_APPLICATION_KEY` (`lagernokkelFraMiljo`).
 * `natt` og `tilsyn` leser også `KOPI_SIGNERINGSNOKKEL`, og `natt` leser
 * `KOPI_MOTTAKERE` (de offentlige age-nøklene, skilt med mellomrom eller
 * komma) og `SUPABASE_ACCESS_TOKEN`. Med `PRODUKSJONSKOPI_PA` av i
 * `src/drift/sikkerhetskopi/drift.ts` gjør `natt` bare `kontroll`.
 *
 * Nøklene leses fra miljøet, aldri fra kommandolinjen: `KOPI_SECRET_KEY` er
 * den hemmelige nøkkelen (service role) for Storage i prosjektet kommandoen
 * gjelder, og `SUPABASE_ACCESS_TOKEN` brukes bare med `--prosjekt`, for
 * Auth-innstillingene og navnene på hemmelighetene. `KOPI_SIGNERINGSNOKKEL` er
 * den private signeringsnøkkelen (PEM) til `ta`; hver kopi får en signatur,
 * `<kopi>.sig`, og `gjenopprett` kontrollerer den mot `--avsender` før noe i
 * kopien åpnes. `signeringsnokler` lager et nytt par.
 *
 * `natt` tar kopien av produksjonen bare på den midlertidige maskinen hos
 * Vercel i Stockholm (`src/drift/sikkerhetskopi/stockholm.ts`); i GitHub ber
 * den appens endepunkt lage maskinen og viser loggen derfra.
 *
 * `--db-url` for `ta` må være en direkte tilkobling eller en tilkobling i
 * sesjonsmodus, fordi kopipunktet holdes i én åpen transaksjon. `pg_dump` må
 * ha minst serverens hovedversjon; ellers settes `KOPI_PG_BILDE` til et
 * Postgres-bilde med den, og dumpene kjøres i Docker.
 *
 * `gjenopprett` nekter produksjonen og et mål som ikke er tomt, og stopper
 * med avvikene hvis noe ikke er likt kilden etterpå. Har kopien tofaktornøkler
 * plattformen har kryptert, begynner den bare med `--fjern-krypterte-faktorer`:
 * de kan ikke leses i et nytt prosjekt, så faktorene fjernes etter kontrollen,
 * og brukerne som må melde inn tofaktor på nytt, skrives ut.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Stopp, gjenopprett, lagReferanse, lesReferanse, summerAv, taKopi } from '../src/drift/sikkerhetskopi/kopi'
import { I_STOCKHOLM, LAGER, NOKKELBYTTE, PRODUKSJONSKOPI_PA } from '../src/drift/sikkerhetskopi/drift'
import { kjorIStockholm, lastHemmeligheter } from '../src/drift/sikkerhetskopi/stockholmJobb'
import { byttNokkel, bytterapport } from '../src/drift/sikkerhetskopi/nokkelbytte'
import { dagensKopi, forbruk, hentKopi, kalltekst, kontrollerNokkel, lagernokkelFraMiljo, lagernokkelIderFraMiljo, lesLageret, provLageret, ryddProver, tilsyn } from '../src/drift/sikkerhetskopi/lager'
import { kjorNatt, lesMottakere, rapporttekst } from '../src/drift/sikkerhetskopi/natt'
import { arkiverKurateringer, arkivklient, arkivrapport } from '../src/drift/kurateringsarkiv'
import { apneProsjekt } from '../src/drift/sikkerhetskopi/prosjekt'
import { aktiverTryggLogg, avsluttMedFeil, masker, oppsummer, settTrinn, skriv } from '../src/drift/sikkerhetskopi/logg'
import { OffentligStopp } from '../src/drift/sikkerhetskopi/feil'
import { PROSJEKT } from '../src/drift/managementApi'
import { lagReferanseMedVersjoner } from '../src/drift/sikkerhetskopi/referanse'
import { offentligFraNokkelfil } from '../src/drift/sikkerhetskopi/nokler'
import { S3 } from '../src/drift/sikkerhetskopi/s3'
import { lagSigneringsnokler, offentligNokkel } from '../src/drift/sikkerhetskopi/signatur'

const MIGRASJONER = resolve(dirname(fileURLToPath(import.meta.url)), '../supabase/migrations')

function valg(navn: string, argv: string[]): string[] {
  const ut: string[] = []
  argv.forEach((a, i) => {
    if (a === `--${navn}` && argv[i + 1]) ut.push(argv[i + 1]!)
  })
  return ut
}

function ett(navn: string, argv: string[]): string {
  const [v] = valg(navn, argv)
  if (!v) throw new Stopp(`Mangler --${navn}.`)
  return v
}

function fraMiljo(navn: string, hva: string): string {
  const v = process.env[navn]
  if (!v) throw new OffentligStopp(`Mangler ${navn} (${hva}).`)
  return v
}

const nokkel = () => fraMiljo('KOPI_SECRET_KEY', 'hemmelig nøkkel for Storage i prosjektet')
const signeringsnokkel = () => fraMiljo('KOPI_SIGNERINGSNOKKEL', 'den private signeringsnøkkelen, PEM')

/** Lageret, etter at nøkkelen er kontrollert: bare kopibøtta, de riktige rettighetene og ingen farlige. */
async function apneLager(): Promise<{ s3: S3; ekstra: string[] }> {
  settTrinn('nøkkelen til lageret')
  const par = lagernokkelFraMiljo()
  if (!par) throw new OffentligStopp(`Mangler nøkkelen til kopilageret (${NOKKELBYTTE.hemmeligheter.par}).`)
  const { id: nokkelId, nokkel: hemmelig } = par
  masker(hemmelig)
  const r = await kontrollerNokkel(nokkelId, hemmelig)
  return { s3: new S3({ endepunkt: r.s3Adresse, region: LAGER.region, bucket: r.bucket, nokkelId, nokkel: hemmelig }), ekstra: r.ekstra }
}

/** Nøkkelen og lageret, med en syntetisk prøvefil; ingen produksjonsdata. */
async function kontroll(): Promise<void> {
  const { s3, ekstra } = await apneLager()
  settTrinn('prøven av lageret')
  const funn = await provLageret(s3)
  const ryddet = await ryddProver(s3)
  const linjer = [
    '## Kontroll av kopilageret',
    '',
    `- Nøkkelen gjelder bare ${LAGER.bucket} på ${LAGER.endepunkt}, med rettighetene jobben trenger og ingen av dem den aldri skal ha.${ekstra.length ? ` Den har også: ${ekstra.join(', ')}.` : ''}`,
    '- Bøtta har Object Lock: en syntetisk prøvefil ble lagt inn låst (Governance), hentet tilbake uendret, og slettingen ble nektet.',
    ...funn.map((f) => `- ${f}`),
    `- ${ryddet} gamle prøvefiler ryddet.`,
    `- Kopiering av produksjonen er ${PRODUKSJONSKOPI_PA ? 'slått på' : 'ikke slått på ennå'}.`,
  ]
  if (process.env.KOPI_SIGNERINGSNOKKEL) {
    const t = tilsyn(await lesLageret(s3, offentligNokkel(signeringsnokkel())), new Date())
    linjer.push(`- ${t.melding}`)
  }
  if (process.env.KOPI_MOTTAKERE) linjer.push(`- ${lesMottakere(process.env.KOPI_MOTTAKERE).length} offentlige age-nøkler å kryptere til.`)
  oppsummer(linjer.join('\n'))
}

/** Kommandoene GitHub-jobben kjører; loggen deres er offentlig og får bare det jobben selv setter sammen (`logg.ts`). */
const DRIFTSKOMMANDOER = new Set(['kontroll', 'natt', 'tilsyn', 'nokkelbytte', 'stockholmprove'])

async function main(argv: string[]): Promise<void> {
  const [kommando, ...resten] = argv
  if (DRIFTSKOMMANDOER.has(kommando ?? '')) aktiverTryggLogg()
  // På maskinen i Stockholm: hemmelighetene fra fila endepunktet la der (`stockholm.ts`).
  if (process.env[I_STOCKHOLM] === 'stockholm') lastHemmeligheter()
  if (kommando === 'signeringsnokler') {
    const ut = ett('ut', resten)
    const privat = join(ut, 'signering.privat.pem')
    if (existsSync(privat)) throw new Stopp(`${privat} finnes alt; en nøkkel overskrives aldri.`)
    mkdirSync(ut, { recursive: true, mode: 0o700 })
    const n = lagSigneringsnokler()
    writeFileSync(privat, n.privat, { mode: 0o600 })
    writeFileSync(join(ut, 'signering.offentlig.pem'), n.offentlig)
    console.log(`Nøklene er skrevet til ${ut}: den private til kopijobben, den offentlige til den som gjenoppretter.`)
  } else if (kommando === 'referanse') {
    const ut = ett('ut', resten)
    writeFileSync(ut, JSON.stringify(lagReferanse(ett('db-url', resten)), null, 2))
    console.log(`Referansen er skrevet til ${ut}.`)
  } else if (kommando === 'ta') {
    const [prosjekt] = valg('prosjekt', resten)
    const [kontrollnokkel] = valg('kontrollnokkel', resten)
    const { fil, forsok } = await taKopi({
      dbUrl: ett('db-url', resten),
      apiUrl: ett('api-url', resten),
      nokkel: nokkel(),
      referanse: lesReferanse(ett('referanse', resten)),
      mottakere: valg('mottaker', resten),
      ut: ett('ut', resten),
      migrasjoner: MIGRASJONER,
      prosjekt,
      token: prosjekt ? process.env.SUPABASE_ACCESS_TOKEN : undefined,
      kontrollnokkel,
      signeringsnokkel: signeringsnokkel(),
    })
    console.log(`Kopien er tatt${forsok > 1 ? ` i forsøk ${forsok}` : ''}: ${fil}`)
  } else if (kommando === 'gjenopprett') {
    const r = await gjenopprett({
      kopi: ett('kopi', resten),
      identitet: ett('identitet', resten),
      dbUrl: ett('db-url', resten),
      apiUrl: ett('api-url', resten),
      nokkel: nokkel(),
      avsender: offentligFraNokkelfil(readFileSync(ett('avsender', resten), 'utf8')),
      signatur: valg('signatur', resten)[0],
      deler: valg('deler', resten)[0],
      arkiv: valg('arkiv', resten)[0],
      utenArkiv: resten.includes('--uten-arkiv'),
      krypterteFaktorer: resten.includes('--fjern-krypterte-faktorer') ? 'fjern' : 'stopp',
    })
    if (r.avvik.length) throw new Stopp(`Gjenopprettingen er ikke lik kilden:\n- ${r.avvik.join('\n- ')}`)
    console.log(`Gjenopprettet og kontrollert på ${r.sekunder} s: like tabeller, filer og tilpasninger.`)
    if (r.fjernedeFaktorer.length) console.log(`Melder inn tofaktor på nytt: ${r.fjernedeFaktorer.join(', ')}`)
  } else if (kommando === 'kontroll') {
    await kontroll()
  } else if (kommando === 'natt') {
    if (!PRODUKSJONSKOPI_PA) {
      // Til den er slått på, kontrollerer nattjobben bare lageret og rører ikke produksjonen.
      skriv('Kopiering av produksjonen er ikke slått på (PRODUKSJONSKOPI_PA i src/drift/sikkerhetskopi/drift.ts). Bare lageret kontrolleres.')
      return kontroll()
    }
    if (process.env[I_STOCKHOLM] !== 'stockholm') {
      // Kopien av produksjonen lages aldri på GitHubs maskiner, bare på maskinen i Stockholm
      // (docs/sikkerhetskopi-personvern.md). Her bygges bare referansen, en ren Supabase uten data, som trenger Docker.
      if (process.env.MODUS === 'natt' || process.env.GITHUB_EVENT_NAME === 'schedule') {
        // Døgnets kopi (modus `natt`) kan startes flere ganger: GitHub kan utsette eller droppe et planlagt
        // tidspunkt, så det finnes flere, og en egen utløser kan starte den samme. Den første tar døgnets kopi,
        // de andre lar den være.
        settTrinn('lageret')
        const { s3 } = await apneLager()
        const dagens = dagensKopi(await lesLageret(s3, offentligNokkel(signeringsnokkel())), new Date())
        if (dagens) return oppsummer(`## Nattens kopi\n\n- Døgnets kopi finnes alt (${dagens.signatur.fil}); ingen ny tas.\n- ${kalltekst(s3.kall)}`)
      }
      settTrinn('prosjektet')
      const { versjoner } = await apneProsjekt()
      settTrinn('referansen')
      const referanse = lagReferanseMedVersjoner(versjoner)
      settTrinn('maskinen i Stockholm')
      skriv('Kopien lages på en midlertidig maskin hos Vercel i Stockholm. Loggen derfra:')
      const logg: string[] = []
      const utgang = await kjorIStockholm({ jobb: 'natt', referanse, linje: (l) => (logg.push(l), skriv(`  ${l}`)) })
      const rapport = logg.findIndex((l) => l.startsWith('## '))
      if (rapport !== -1) oppsummer(logg.slice(rapport).join('\n'))
      if (utgang !== 0) throw new OffentligStopp(`Kopien i Stockholm feilet (utgangskode ${utgang}); se loggen over.`)
      return
    }
    const mottakere = lesMottakere(fraMiljo('KOPI_MOTTAKERE', 'de offentlige age-nøklene'))
    const privat = signeringsnokkel()
    const { s3 } = await apneLager()
    settTrinn('prosjektet')
    const prosjekt = await apneProsjekt()
    settTrinn('referansen')
    // Bygget av GitHub-jobben og sendt hit; uten fila (lokalt, med Docker) bygges den her.
    // Den bygges før databaserollen lages: den bygges synkront og kan vare lenger enn passordet.
    const fil = process.env.KOPI_REFERANSE_FIL
    const referanse = fil ? lesReferanse(fil) : lagReferanseMedVersjoner(prosjekt.versjoner)
    settTrinn('databasen')
    const db = await prosjekt.apneDatabase()
    let rapport
    try {
      rapport = await kjorNatt({
        s3,
        dbUrl: db.dbUrl,
        apiUrl: prosjekt.apiUrl,
        nokkel: prosjekt.nokkel,
        referanse,
        mottakere,
        migrasjoner: MIGRASJONER,
        prosjekt: PROSJEKT,
        token: fraMiljo('SUPABASE_ACCESS_TOKEN', 'tokenet for Management API-et'),
        signeringsnokkel: privat,
      })
    } finally {
      await db.lukk()
    }
    oppsummer(rapporttekst(rapport))
    // Etter kopien, så den fra samme natt alltid har det som tas ut av databasen. En feil her rører ikke kopien.
    settTrinn('kurateringsarkivet')
    const arkiv = await arkiverKurateringer({ s3, klient: arkivklient(prosjekt.apiUrl, prosjekt.nokkel), mottakere })
    oppsummer(arkivrapport(arkiv))
    const varsler = [...rapport.forbruk.varsler, ...arkiv.varsler]
    if (varsler.length) throw new OffentligStopp(`Kopien er tatt, men med varsler:\n- ${varsler.join('\n- ')}`)
  } else if (kommando === 'stockholmprove') {
    // Maskinen i Stockholm prøvd uten produksjonsdata: oppsettet og kontrollen av lageret derfra.
    settTrinn('maskinen i Stockholm')
    skriv('Prøven av maskinen i Stockholm, uten produksjonsdata. Loggen derfra:')
    const utgang = await kjorIStockholm({ jobb: 'kontroll', linje: (l) => skriv(`  ${l}`) })
    if (utgang !== 0) throw new OffentligStopp(`Prøven i Stockholm feilet (utgangskode ${utgang}); se loggen over.`)
    oppsummer('## Prøven av maskinen i Stockholm\n\n- Maskinen ble laget i Stockholm, verktøyene installert, og kontrollen av lageret derfra er grønn.')
  } else if (kommando === 'tilsyn') {
    if (!PRODUKSJONSKOPI_PA) return oppsummer('Kopiering av produksjonen er ikke slått på ennå; det er ingen kopier å holde tilsyn med.')
    const { s3 } = await apneLager()
    const innhold = await lesLageret(s3, offentligNokkel(signeringsnokkel()))
    const t = tilsyn(innhold, new Date(), process.env.KOPI_MOTTAKERE ? lesMottakere(process.env.KOPI_MOTTAKERE) : undefined)
    const f = forbruk(innhold.versjoner, 0, s3.kall)
    oppsummer(`## Tilsyn med kopiene\n\n- ${t.melding}\n- ${innhold.kopier.filter((k) => k.hel).length} hele kopier i lageret.\n- ${kalltekst(s3.kall)}${f.varsler.map((v) => `\n- ${v}`).join('')}`)
    if (!t.ok) throw new OffentligStopp(t.melding)
    if (f.varsler.length) throw new OffentligStopp(f.varsler.join('\n'))
  } else if (kommando === 'nokkelbytte') {
    settTrinn('de midlertidige nøklene')
    // Ikke `fraMiljo`: mangler en av dem, stopper byttNokkel før noe lages, og ryddesteget i arbeidsflyten rydder resten.
    const m = NOKKELBYTTE.midlertidige
    const oppsett = { id: process.env[m.id] || undefined, nokkel: process.env[m.nokkel] || undefined }
    const token = process.env[m.github] || undefined
    for (const v of [oppsett.nokkel, token]) if (v) masker(v)
    // Bare ID-en til den gamle nøkkelen brukes, til å slette den etter byttet; jobben får ikke den gamle nøkkelen selv.
    const parNokkel = process.env[NOKKELBYTTE.hemmeligheter.par]?.split(':').slice(1).join(':')
    if (parNokkel) masker(parNokkel)
    const r = await byttNokkel({ oppsett, gamleIder: lagernokkelIderFraMiljo(), github: { token, repo: fraMiljo('GITHUB_REPOSITORY', 'repoet') } })
    oppsummer(bytterapport(r))
    if (r.stopp) throw new OffentligStopp(r.stopp)
  } else if (kommando === 'hent') {
    const ut = ett('ut', resten)
    mkdirSync(ut, { recursive: true, mode: 0o700 })
    const { s3 } = await apneLager()
    const r = await hentKopi(s3, offentligFraNokkelfil(readFileSync(ett('avsender', resten), 'utf8')), ut, summerAv, valg('kopi', resten)[0])
    console.log(`Kopien fra ${r.laget} er hentet og kontrollert: ${r.kopi}. Gjenopprett med «gjenopprett --kopi ${r.kopi}».`)
  } else {
    throw new Stopp('Bruk: signeringsnokler | referanse | ta | gjenopprett | kontroll | natt | tilsyn | stockholmprove | nokkelbytte | hent (se docs/drift-gjenoppretting.md).')
  }
}

main(process.argv.slice(2)).catch(avsluttMedFeil)
