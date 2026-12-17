/**
 * Serverendepunktet `/api/pubchem-synk`, som synkroniserer de kjemiske
 * grunndataene fra PubChem (`docs/kjemi.md`). Vercel kaller det hver uke med
 * `GET` og `Authorization: Bearer <CRON_SECRET>`; en systemarkitekt kan be om
 * det samme med `POST` og sin egen innlogging («Hent på nytt» i «Datakilder»).
 *
 * Etter en sammenslåing som legger til forbindelser, kaller arbeidsflyten
 * `PUBCHEM_ARBEIDSFLYT` med `POST ?bare=nye` og et OIDC-token: da kjøres
 * den vanlige synkroniseringen (alle forbindelsene i samme kall, med de samme
 * kontrollene) bare når noen av forbindelsene ennå ikke har data, og ellers
 * spørres PubChem ikke.
 */
import { kallMot } from '../legemiddeldata/lager.js'
import { erSystemarkitekt, hvem, serverklient, svar, type Arkitektsjekk, type Githubsjekk, type Miljo } from '../server/tilgang.js'
import { hentedeMot, lagKjemilager } from './lager.js'
import { lagPubchemApi, type PubchemApi } from './pubchem.js'
import { ikkeHentede, synkroniserKjemi, type Kjemisynkresultat, type Kjemisynkvalg } from './synk.js'

export const PUBCHEM_ARBEIDSFLYT = '.github/workflows/pubchem-nye.yml'

type Synkroniser = (valg: Pick<Kjemisynkvalg, 'lager' | 'api' | 'utlostAv'>) => Promise<Kjemisynkresultat>
type Hentede = (cider: number[]) => Promise<readonly number[]>

export async function behandlePubchemSynk(
  foresporsel: Request,
  miljo: Miljo,
  {
    synkroniser = synkroniserKjemi,
    arkitektsjekk = erSystemarkitekt,
    githubsjekk,
    api,
    hentede,
  }: { synkroniser?: Synkroniser; arkitektsjekk?: Arkitektsjekk; githubsjekk?: Githubsjekk; api?: PubchemApi; hentede?: Hentede } = {},
): Promise<Response> {
  if (foresporsel.method !== 'GET' && foresporsel.method !== 'POST') return svar(405, { feil: 'Bare GET og POST.' })
  const utlostAv = await hvem(foresporsel, miljo, arkitektsjekk, { arbeidsflyt: PUBCHEM_ARBEIDSFLYT, sjekk: githubsjekk })
  if (!utlostAv) return svar(401, { feil: 'Ikke tilgang.' })

  const klient = serverklient(miljo)
  if (!klient) return svar(500, { feil: 'Mangler oppkoblingen mot databasen.' })
  const kall = kallMot(klient)

  let nye: string[] | undefined
  if (new URL(foresporsel.url).searchParams.get('bare') === 'nye') {
    nye = await ikkeHentede(hentede ?? hentedeMot(kall))
    if (nye.length === 0) return svar(200, { status: 'ingen_nye', nye })
  }

  const resultat = await synkroniser({ lager: lagKjemilager(kall), api: api ?? lagPubchemApi(), utlostAv })
  // En feilet kjøring er logget i databasen; statuskoden gjør den synlig i Vercel og GitHub også.
  return svar(resultat.status === 'feilet' ? 502 : 200, nye ? { ...resultat, nye } : resultat)
}

