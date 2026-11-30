/**
 * Nøkkelbyttet for kopilageret (`.github/workflows/lagernokkel.yml`,
 * `docs/drift-gjenoppretting.md`, «Nøkkelen til lageret»). Nettsiden til
 * Backblaze kan ikke lage en nøkkel uten `bypassGovernance`,
 * `writeBucketRetentions` og `writeBuckets`, og nøkkeleieren bruker ingen
 * terminal. Derfor lager GitHub-jobben nøkkelen:
 *
 * 1. Med en midlertidig nøkkel som kan lage nøkler (hovednøkkelen), lagt i
 *    miljøet `backup` av nøkkeleieren, lages en nøkkel som bare gjelder
 *    kopibøtta, med nøyaktig `RETTIGHETER.ny`.
 * 2. Den nye nøkkelen kontrolleres med den samme kontrollen kopijobben gjør
 *    (`kontrollerNokkel`); bestås den ikke, slettes den igjen.
 * 3. Den legges som ett par i én hemmelighet (`NOKKELBYTTE.hemmeligheter.par`),
 *    forseglet til miljøets nøkkel (`forsegling.ts`), så ID og nøkkel byttes
 *    samlet. Den vises aldri.
 * 4. Utfallet er `byttet`, `uendret` (kontrollen eller GitHub avviste, eller
 *    forseglingen feilet før noe ble sendt; den nye nøkkelen slettes) eller `uavklart` (GitHub svarte ikke sikkert; ingen
 *    nøkkel slettes, og kontrollen viser hvilken som er i bruk).
 * 5. Bare etter `byttet` slettes de gamle nøklene og nøkler fra tidligere
 *    bytter, og de to gamle hemmelighetene først når nøklene er bekreftet
 *    borte (så en ny kjøring fortsatt finner dem). Det som ikke kan bekreftes,
 *    gjør kjøringen rød med det som må gjøres for hånd.
 *
 * Backblaze-kallene følger API-versjonene i Backblazes dokumentasjon:
 * innloggingen, bøttelisten og nøkkellisten med v4 (v3 utelater nøkler for
 * flere bøtter); den nye nøkkelen lages med v3 og `bucketId`, så den er en
 * vanlig nøkkel for én bøtte som virker med alle versjonene; en nøkkel slettes
 * med den versjonen som passer typen (v3 for vanlige, v4 for flerbøttenøkler).
 * 6. Til slutt slettes en midlertidig nøkkel som ikke er hovednøkkelen.
 *
 * De midlertidige hemmelighetene og tokenet ryddes av ryddesteget i
 * arbeidsflyten, som kjører også når denne delen feiler eller blir avbrutt. Hovednøkkelen trekkes tilbake av
 * nøkkeleieren med en ny hovednøkkel etter hver kjøring.
 *
 * Alt jobben skriver, er faste tekster og tall (`logg.ts`).
 */
import { OffentligStopp } from './feil'
import { forsegl } from './forsegling'
import { kontrollerNokkel, nokkelpar } from './lager'
import { feiltekst, lagLogg, masker, settTrinn } from './logg'
import { LAGER, NOKKELBYTTE, RETTIGHETER } from './drift'

export interface Bytteoppsett {
  /** Den midlertidige nøkkelen som kan lage nøkler (`writeKeys`, `listKeys`, `deleteKeys`, `listBuckets`). */
  oppsett: { id?: string; nokkel?: string }
  /**
   * ID-ene til nøklene kopijobben har brukt (fra paret og fra `B2_KEY_ID`),
   * som slettes etter et vellykket bytte (`lagernokkelIderFraMiljo`).
   */
  gamleIder?: readonly string[]
  /** Et token som kan skrive hemmelighetene i miljøet (ryddesteget trekker det tilbake). */
  github: { token?: string; repo: string }
  b2Adresse?: string
  githubAdresse?: string
  naa?: Date
  /** Venting mellom forsøkene når Backblaze ennå ikke kjenner den nye nøkkelen. */
  vent?: (ms: number) => Promise<void>
}

/** `byttet`: kopijobben har den nye nøkkelen. `uendret`: den har den gamle. `uavklart`: GitHub svarte ikke sikkert. */
export type Bytteutfall = 'byttet' | 'uendret' | 'uavklart'

export interface Bytteresultat {
  utfall: Bytteutfall
  /** Hvorfor byttet stoppet eller ikke ble fullført (fast tekst), eller `null`. */
  stopp: string | null
  slettedeNokler: number
  oppsettsnokkel: 'slettet' | 'hovednøkkel' | 'ikke slettet'
  funn: string[]
}

const logg = lagLogg('nøkkelbytte')
const sov = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))

interface B2Konto {
  kontoId: string
  apiUrl: string
  token: string
  rettigheter: string[]
}

/** Et kall til Backblazes eget API; en feil gir bare kallet og statusen. */
async function b2<T>(konto: B2Konto, kall: string, kropp: Record<string, unknown>, versjon: 'v3' | 'v4'): Promise<T> {
  const svar = await fetch(`${konto.apiUrl}/b2api/${versjon}/${kall}`, {
    method: 'POST',
    headers: { authorization: konto.token, 'content-type': 'application/json' },
    body: JSON.stringify(kropp),
  }).catch(() => {
    throw new OffentligStopp(`Backblaze svarer ikke (${kall}).`)
  })
  if (!svar.ok) throw new OffentligStopp(`Backblaze svarte ${svar.status} på ${kall}.`)
  return (await svar.json()) as T
}

/** En nøkkel fra v4 av `b2_list_keys`; `bucketIds` er `null` for en nøkkel som gjelder alle bøtter. */
interface Nokkelinfo {
  applicationKeyId: string
  keyName: string
  bucketIds: string[] | null
}

/** Alle nøklene `b2_list_keys` gir i en versjon, side for side. */
async function listNokler(konto: B2Konto, versjon: 'v3' | 'v4'): Promise<{ applicationKeyId: string; keyName: string; bucketIds?: string[] | null }[]> {
  const ut: { applicationKeyId: string; keyName: string; bucketIds?: string[] | null }[] = []
  let start: string | null | undefined
  do {
    const side = await b2<{ keys: { applicationKeyId: string; keyName: string; bucketIds?: string[] | null }[]; nextApplicationKeyId?: string | null }>(
      konto,
      'b2_list_keys',
      { accountId: konto.kontoId, maxKeyCount: 1000, ...(start ? { startApplicationKeyId: start } : {}) },
      versjon,
    )
    ut.push(...side.keys)
    start = side.nextApplicationKeyId
  } while (start)
  return ut
}

/**
 * Alle nøklene i kontoen (v4, som også viser nøkler for flere bøtter), og
 * hvilke av dem som er vanlige nøkler: de v3 også viser. Typen avgjør hvilken
 * versjon av `b2_delete_key` som virker (Backblaze, «b2_delete_key»).
 */
async function nokkeloversikt(konto: B2Konto): Promise<{ alle: Nokkelinfo[]; vanlige: Set<string> }> {
  const alle = (await listNokler(konto, 'v4')).map((n) => ({ applicationKeyId: n.applicationKeyId, keyName: n.keyName, bucketIds: n.bucketIds ?? null }))
  const vanlige = new Set((await listNokler(konto, 'v3')).map((n) => n.applicationKeyId))
  return { alle, vanlige }
}

async function loggInn(id: string, nokkel: string, adresse: string): Promise<B2Konto> {
  const svar = await fetch(`${adresse}/b2api/v4/b2_authorize_account`, {
    headers: { authorization: `Basic ${Buffer.from(`${id}:${nokkel}`).toString('base64')}` },
  }).catch(() => {
    throw new OffentligStopp('Backblaze svarer ikke (b2_authorize_account).')
  })
  if (!svar.ok) throw new OffentligStopp(`Backblaze godtok ikke den midlertidige nøkkelen (${svar.status}). Sjekk at keyID og nøkkelen er limt inn riktig.`)
  // v4: rettighetene står under `allowed` (i v3 står de rett under `storageApi`).
  const k = (await svar.json()) as { accountId: string; authorizationToken: string; apiInfo: { storageApi: { apiUrl: string; allowed?: { capabilities?: string[] } } } }
  return { kontoId: k.accountId, apiUrl: k.apiInfo.storageApi.apiUrl, token: k.authorizationToken, rettigheter: k.apiInfo.storageApi.allowed?.capabilities ?? [] }
}

/** Hemmelighetene i miljøet `backup` med GitHubs API. */
function githubMiljo(g: Bytteoppsett['github'], adresse: string) {
  const sti = `${adresse}/repos/${g.repo}/environments/${encodeURIComponent(NOKKELBYTTE.miljo)}/secrets`
  const kall = (metode: string, del: string, kropp?: unknown) =>
    fetch(del.startsWith('?') ? `${sti}${del}` : `${sti}/${del}`, {
      method: metode,
      headers: {
        authorization: `Bearer ${g.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'ousfar-nokkelbytte',
        ...(kropp ? { 'content-type': 'application/json' } : {}),
      },
      body: kropp ? JSON.stringify(kropp) : undefined,
    }).catch(() => {
      throw new OffentligStopp(`GitHub svarer ikke (${metode} ${del}).`)
    })
  return {
    async offentligNokkel(): Promise<{ id: string; nokkel: Uint8Array }> {
      const svar = await kall('GET', 'public-key')
      if (!svar.ok) throw new OffentligStopp(`GitHub godtok ikke tokenet for miljøet ${NOKKELBYTTE.miljo} (${svar.status}). Tokenet må gjelde ousfar og kunne skrive hemmeligheter i miljøer.`)
      const k = (await svar.json()) as { key_id?: unknown; key?: unknown }
      const nokkel = typeof k.key === 'string' ? new Uint8Array(Buffer.from(k.key, 'base64')) : new Uint8Array()
      // Kontrolleres før nøkkelen lages, så en feil her aldri etterlater en nøkkel.
      if (typeof k.key_id !== 'string' || !k.key_id || nokkel.length !== 32) throw new OffentligStopp(`GitHub ga ikke en gyldig nøkkel å forsegle til for miljøet ${NOKKELBYTTE.miljo}.`)
      return { id: k.key_id, nokkel }
    },
    /**
     * `lagret` ved 2xx; `avvist` ved 4xx og når noe feiler før lagringen er
     * sendt (GitHub har ikke lagret noe); `uavklart` ved 5xx eller når svaret
     * uteble: da kan verdien være lagret.
     */
    async skriv(navn: string, verdi: string, mottaker: { id: string; nokkel: Uint8Array }): Promise<'lagret' | 'avvist' | 'uavklart'> {
      let boks: Uint8Array
      try {
        boks = forsegl(new TextEncoder().encode(verdi), mottaker.nokkel)
      } catch {
        return 'avvist'
      }
      const svar = await kall('PUT', navn, { encrypted_value: Buffer.from(boks).toString('base64'), key_id: mottaker.id }).catch(() => null)
      if (svar?.ok) return 'lagret'
      return svar && svar.status < 500 ? 'avvist' : 'uavklart'
    },
    /**
     * Sletter hemmelighetene og gir dem som fortsatt kan finnes. 404 på en
     * sletting beviser ikke fravær (GitHub svarer også 404 uten tilgang), så
     * fraværet bekreftes med en innlogget liste over navnene i miljøet. Kan den
     * ikke leses, gis alle som ikke bekreftet slettet.
     */
    async slett(navner: readonly string[]): Promise<string[]> {
      for (const navn of navner) await kall('DELETE', navn).catch(() => null)
      const svar = await kall('GET', '?per_page=100').catch(() => null)
      if (!svar?.ok) return [...navner]
      const liste = (await svar.json().catch(() => null)) as { total_count?: number; secrets?: { name?: string }[] } | null
      const finnes = liste?.secrets?.map((x) => x.name)
      if (!finnes || (liste?.total_count ?? 0) > finnes.length) return [...navner]
      return navner.filter((n) => finnes.includes(n))
    },
  }
}

/** Byttet; se fila. Resultatet sier sikkert hvilken nøkkel kopijobben har, og hva som ble ryddet i Backblaze. */
export async function byttNokkel(valg: Bytteoppsett): Promise<Bytteresultat> {
  const b2Adresse = valg.b2Adresse ?? 'https://api.backblazeb2.com'
  const githubAdresse = valg.githubAdresse ?? 'https://api.github.com'
  const vent = valg.vent ?? sov
  const naa = valg.naa ?? new Date()
  const github = githubMiljo(valg.github, githubAdresse)
  const h = NOKKELBYTTE.hemmeligheter
  const r: Bytteresultat = { utfall: 'uendret', stopp: null, slettedeNokler: 0, oppsettsnokkel: 'ikke slettet', funn: [] }
  let konto: B2Konto | null = null

  async function bytt(): Promise<void> {
    settTrinn('den midlertidige nøkkelen')
    const m = NOKKELBYTTE.midlertidige
    const tomme = [
      [valg.oppsett.id, m.id],
      [valg.oppsett.nokkel, m.nokkel],
      [valg.github.token, m.github],
    ].flatMap(([verdi, navn]) => (verdi ? [] : [navn!]))
    if (tomme.length) throw new OffentligStopp(`Mangler ${tomme.join(', ')} i miljøet ${NOKKELBYTTE.miljo}.`)
    const k = (konto = await loggInn(valg.oppsett.id!, valg.oppsett.nokkel!, b2Adresse))
    const mangler = ['writeKeys', 'listKeys', 'deleteKeys', 'listBuckets'].filter((x) => !k.rettigheter.includes(x))
    if (mangler.length) throw new OffentligStopp(`Den midlertidige nøkkelen kan ikke lage og slette nøkler (mangler ${mangler.join(', ')}). Bruk hovednøkkelen (Master Application Key).`)

    settTrinn('bøtta')
    type Botte = { bucketId: string; bucketName: string; fileLockConfiguration?: { isClientAuthorizedToRead?: boolean; value?: { isFileLockEnabled?: boolean } | null } }
    const { buckets } = await b2<{ buckets: Botte[] }>(k, 'b2_list_buckets', { accountId: k.kontoId, bucketName: LAGER.bucket }, 'v4')
    const botte = buckets.find((b) => b.bucketName === LAGER.bucket)
    if (!botte) throw new OffentligStopp(`Fant ikke bøtta ${LAGER.bucket}.`)
    // Object Lock må være bekreftet på; en status nøkkelen ikke får lese, regnes ikke som på.
    const laas = botte.fileLockConfiguration
    if (laas?.isClientAuthorizedToRead !== true || laas.value?.isFileLockEnabled !== true) throw new OffentligStopp(`Bøtta ${LAGER.bucket} har ikke bekreftet Object Lock.`)

    // Før nøkkelen lages: et token som ikke virker, skal ikke etterlate en nøkkel ingen har.
    settTrinn('miljøet i GitHub')
    const mottaker = await github.offentligNokkel()

    settTrinn('den nye nøkkelen')
    const navn = `${NOKKELBYTTE.navnPrefiks}${naa.toISOString().slice(0, 16).replace(/\D/g, '')}`
    // v3 med `bucketId`: en vanlig nøkkel for én bøtte (v4 lager en flerbøttenøkkel, som v3-innlogging ikke godtar).
    const ny = await b2<{ applicationKeyId: string; applicationKey: string }>(
      k,
      'b2_create_key',
      { accountId: k.kontoId, keyName: navn, bucketId: botte.bucketId, capabilities: [...RETTIGHETER.ny] },
      'v3',
    )
    masker(ny.applicationKey)
    logg(`Ny nøkkel ${navn} laget for ${LAGER.bucket}.`)
    const slettNy = (hvorfor: string) =>
      b2(k, 'b2_delete_key', { applicationKeyId: ny.applicationKeyId }, 'v3').then(
        () => logg(`Nøkkelen ${navn} er slettet igjen (${hvorfor}).`),
        () => r.funn.push(`Nøkkelen ${navn} (${hvorfor}) kunne ikke slettes; slett den i Backblaze.`),
      )

    settTrinn('kontrollen av den nye nøkkelen')
    try {
      for (let forsok = 1; ; forsok++) {
        try {
          const { rettigheter } = await kontrollerNokkel(ny.applicationKeyId, ny.applicationKey, `${b2Adresse}/b2api/v4/b2_authorize_account`)
          // Nøyaktig det byttet ba om, ikke bare minstekravene uten de forbudte.
          const ekstra = rettigheter.filter((x) => !(RETTIGHETER.ny as readonly string[]).includes(x))
          const mangler = RETTIGHETER.ny.filter((x) => !rettigheter.includes(x))
          if (ekstra.length || mangler.length) throw new OffentligStopp(`Den nye nøkkelen har ikke nøyaktig rettighetene byttet ba om (${[...ekstra.map((x) => `+${x}`), ...mangler.map((x) => `-${x}`)].join(', ')}).`)
          break
        } catch (e) {
          // En ny nøkkel kan bruke noen sekunder på å bli kjent; bare innloggingen prøves igjen.
          if (forsok >= 5 || !/godtok ikke nøkkelen/.test((e as Error).message)) throw e
          await vent(3000 * forsok)
        }
      }
    } catch (e) {
      await slettNy('besto ikke kontrollen')
      throw e
    }
    logg('Den nye nøkkelen besto kontrollen: bare kopibøtta og nøyaktig rettighetene jobben trenger.')

    // Én hemmelighet, så ID og nøkkel aldri kan komme ut av takt.
    settTrinn('hemmeligheten i GitHub')
    const lagring = await github.skriv(h.par, nokkelpar(ny.applicationKeyId, ny.applicationKey), mottaker)
    if (lagring === 'avvist') {
      await slettNy('lagringen i GitHub ble ikke gjort')
      throw new OffentligStopp(`Lagringen av ${h.par} ble ikke gjort (GitHub avviste den, eller den kunne ikke sendes); kopijobben har fortsatt den gamle nøkkelen.`)
    }
    if (lagring === 'uavklart') {
      // Kan være lagret: verken den nye eller den gamle nøkkelen slettes, så kopijobben har en nøkkel som virker.
      r.utfall = 'uavklart'
      throw new OffentligStopp(`GitHub svarte ikke sikkert på lagringen av ${h.par}. Ingen nøkkel er slettet; kjør kontrollen for å se hvilken som er i bruk, og så byttet på nytt.`)
    }
    r.utfall = 'byttet'
    logg(`${h.par} er byttet i miljøet ${NOKKELBYTTE.miljo}.`)

    // Ryddingen etter et bytte må bekreftes; det som ikke kan bekreftes, gjør kjøringen rød med det som må gjøres for hånd.
    settTrinn('de gamle nøklene')
    const ufullfort: string[] = []
    const gamleIder = [...new Set(valg.gamleIder ?? [])].filter((id) => id && id !== ny.applicationKeyId && id !== valg.oppsett.id)
    const manuelt = (nokkel: string) => `I Backblaze, under Application Keys: slett ${nokkel}, men ikke «${navn}».`
    const botter = (n: Nokkelinfo) => n.bucketIds ?? []
    // Bare en nøkkel som gjelder kopibøtta alene, slettes.
    const bareKopibotta = (n: Nokkelinfo) => botter(n).length > 0 && botter(n).every((b) => b === botte.bucketId)
    // En nøkkel med jobbens navn som bare gjelder andre bøtter, er ikke kopijobbens og røres ikke.
    const naarKopibotta = (n: Nokkelinfo) => botter(n).length === 0 || botter(n).includes(botte.bucketId)
    const feil = (e: unknown) => (e instanceof OffentligStopp ? e.message.replace(/\.$/, '') : 'ukjent feil')

    const oversikt = await nokkeloversikt(k).catch((e: unknown) => {
      ufullfort.push(
        `Nøklene i Backblaze kunne ikke listes (${feil(e)}), så ingen gammel nøkkel er slettet. ${manuelt(`nøkkelen kopijobben brukte før og eldre nøkler som begynner med «${NOKKELBYTTE.navnPrefiks}»`)}`,
      )
      return null
    })
    let gjenstar = gamleIder.length > 0
    if (oversikt) {
      const gamle = oversikt.alle.filter(
        (n) =>
          n.applicationKeyId !== ny.applicationKeyId &&
          n.applicationKeyId !== valg.oppsett.id &&
          (gamleIder.includes(n.applicationKeyId) || (n.keyName.startsWith(NOKKELBYTTE.navnPrefiks) && naarKopibotta(n))),
      )
      const sendt: Nokkelinfo[] = []
      for (const n of gamle) {
        if (!bareKopibotta(n)) {
          ufullfort.push(`Nøkkelen «${n.keyName}» gjelder ikke bare ${LAGER.bucket}, så jobben slettet den ikke. ${manuelt(`nøkkelen «${n.keyName}»`)}`)
          continue
        }
        const versjon = oversikt.vanlige.has(n.applicationKeyId) ? 'v3' : 'v4'
        const sletting = await b2(k, 'b2_delete_key', { applicationKeyId: n.applicationKeyId }, versjon).then(
          () => null,
          (e: unknown) => e,
        )
        if (sletting) ufullfort.push(`Nøkkelen «${n.keyName}» kunne ikke slettes (${feil(sletting)}). ${manuelt(`nøkkelen «${n.keyName}»`)}`)
        else sendt.push(n)
      }
      // Slettingen regnes som gjort først når en ny, fullstendig liste viser at nøklene er borte.
      const etter = await listNokler(k, 'v4').catch((e: unknown) => {
        ufullfort.push(`Slettingen av de gamle nøklene kunne ikke bekreftes (${feil(e)}). ${manuelt(sendt.map((n) => `«${n.keyName}»`).join(' og ') || 'den gamle nøkkelen')}`)
        return null
      })
      if (etter) {
        const finnes = new Set(etter.map((n) => n.applicationKeyId))
        for (const n of sendt) {
          if (finnes.has(n.applicationKeyId)) ufullfort.push(`Nøkkelen «${n.keyName}» finnes fortsatt etter slettingen. ${manuelt(`nøkkelen «${n.keyName}»`)}`)
          else r.slettedeNokler++
        }
        gjenstar = gamleIder.some((id) => finnes.has(id))
        if (gamleIder.some((id) => !oversikt.alle.some((n) => n.applicationKeyId === id))) logg('En gammel nøkkel fantes ikke lenger i Backblaze.')
      }
    }

    // De gamle hemmelighetene holder ID-en til den gamle nøkkelen til den er bekreftet borte, så en ny kjøring finner den.
    const gamleHemmeligheter = Object.values(h.gamle)
    if (gjenstar) {
      ufullfort.push(`${gamleHemmeligheter.join(' og ')} står i miljøet ${NOKKELBYTTE.miljo} til den gamle nøkkelen er bekreftet slettet, så en ny kjøring av byttet finner og sletter den. Slettes nøkkelen for hånd, kan de to slettes i GitHub etterpå.`)
    } else {
      const igjen = await github.slett(gamleHemmeligheter)
      if (igjen.length) ufullfort.push(`Slett ${igjen.join(' og ')} i miljøet ${NOKKELBYTTE.miljo} i GitHub (sletting ikke bekreftet).`)
    }
    if (ufullfort.length) throw new OffentligStopp(`Byttet er gjort, men ryddingen er ikke fullført:\n  - ${ufullfort.join('\n  - ')}`)
  }

  try {
    await bytt()
  } catch (e) {
    r.stopp = e instanceof OffentligStopp ? e.message : `Nøkkelbyttet stoppet (${feiltekst(e)}).`
  }
  // En midlertidig nøkkel som ikke er hovednøkkelen, slettes; hovednøkkelen trekkes tilbake av nøkkeleieren.
  settTrinn('den midlertidige nøkkelen i Backblaze')
  if (!konto && valg.oppsett.id && valg.oppsett.nokkel) konto = await loggInn(valg.oppsett.id, valg.oppsett.nokkel, b2Adresse).catch(() => null)
  if (konto && valg.oppsett.id === konto.kontoId) r.oppsettsnokkel = 'hovednøkkel'
  else if (konto) {
    // Den midlertidige nøkkelen kan være av begge typer; v4 er prøvd først, så v3.
    const slett = (versjon: 'v3' | 'v4') => b2(konto!, 'b2_delete_key', { applicationKeyId: valg.oppsett.id }, versjon)
    const slettet = await slett('v4').catch(() => slett('v3')).then(
      () => true,
      () => false,
    )
    r.oppsettsnokkel = slettet ? 'slettet' : 'ikke slettet'
  }
  return r
}

/** Oppsummeringen til GitHub: hvilken nøkkel kopijobben har, og hva nøkkeleieren må gjøre. */
export function bytterapport(r: Bytteresultat): string {
  const utfall = {
    byttet: `Byttet: kopijobben har en ny nøkkel som bare gjelder ${LAGER.bucket}, med nøyaktig rettighetene den trenger (${RETTIGHETER.ny.join(', ')}).`,
    uendret: 'Uendret: kopijobben har fortsatt den gamle nøkkelen.',
    uavklart: 'Uavklart: GitHub svarte ikke sikkert, så det er ukjent om kopijobben har den nye eller den gamle nøkkelen. Begge virker fortsatt.',
  }[r.utfall]
  const oppsett = {
    slettet: 'Den midlertidige nøkkelen er slettet i Backblaze.',
    hovednøkkel: 'Den midlertidige nøkkelen var hovednøkkelen, som ikke kan slettes. Lag en ny hovednøkkel i Backblaze nå, så slutter den som lå i GitHub, å virke.',
    'ikke slettet': 'Den midlertidige nøkkelen ble ikke slettet i Backblaze. Slett den der nå (eller lag en ny hovednøkkel, var det hovednøkkelen).',
  }[r.oppsettsnokkel]
  return [
    '## Nøkkelbyttet for kopilageret',
    '',
    `- ${utfall}`,
    ...(r.stopp ? [`- Stoppet: ${r.stopp}`] : []),
    `- ${r.slettedeNokler} gamle nøkler slettet i Backblaze.`,
    `- ${oppsett}`,
    ...r.funn.map((f) => `- ${f}`),
  ].join('\n')
}
