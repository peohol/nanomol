import type { Analyttkatalog } from './analyttkatalog'
import { CHATADRESSE, chatadresse, SAMTALETYPER, type Samtalenokkel, type Samtaletype } from '@delt/chatvarsel'
import { STOFFREGISTER, stoffslug, type Stoffregister } from './stoffregister'
import { LENKESLAG } from '../direktelenker/mal'

// Adressene til chatten står ved varslene på enheten, som lager dem på
// serveren (`supabase/functions/_delt/chatvarsel.ts`), og brukes herfra.
export { CHATADRESSE, chatadresse, SAMTALETYPER, type Samtalenokkel, type Samtaletype }

/**
 * Adressene i appen.
 *
 * Appen åpner på forsiden, `#/`. Fortolkningen har sin egen adresse,
 * `#/fortolkning`, med søket. Når en analytt er
 * valgt, er fortolkningen av den en side med sin egen adresse, etter
 * analyttens nøkkel ({@link fortolkningsnokkel}), så den kan ha sine egne
 * diskusjoner og et varsel kan lede dit:
 *
 *   #/fortolkning/hbup
 *
 * Administratorene redigerer reglene og kommentarene fortolkningen gir, på en
 * egen adresse under den:
 *
 *   #/fortolkning/hbup/rediger
 *
 * Har modulen flere deler av reglene, kan adressen peke på én av dem, og
 * eventuelt et detaljkort i den, som på en fagside:
 *
 *   #/fortolkning/diaz-dmi-oxa/rediger/fortolkning-dmi/simulator
 *
 * Resten av tilstanden i fortolkningen — søket, valget i steg 2 — lever i
 * appen, ikke i adressefeltet. Fagsidene har hver sin adresse, slik at de kan
 * bokmerkes, deles og åpnes direkte.
 *
 * En fagside er alltid en stoffside, og adressen er stoffets stabile nøkkel i
 * stoffregisteret (`src/domain/stoffregister.ts`) — aldri en analyttkode:
 *
 *   #/stoff/bupropion
 *
 * Adressen står etter `#`. Da er det nettleseren alene som leser den: siden
 * som lastes, er den samme uansett adresse, innloggingsveggen på kanten ser
 * den aldri, og ingenting på serveren må vite at sidene finnes. En side åpnet
 * fra et bokmerke før innlogging, står der fortsatt etterpå.
 *
 * Etter nøkkelen kan adressen peke på et sted på siden: en seksjon, og
 * eventuelt et detaljkort i den. Siden åpner da stedet og ruller dit:
 *
 *   #/stoff/bupropion/farmakokinetikk
 *   #/stoff/bupropion/farmakokinetikk/<kort-ID>
 *
 * Seksjonene og kortene har faste nøkler (se `src/components/seksjoner/`).
 *
 * Eldre adresser leses fortsatt, men bare for å sende videre til den
 * kanoniske ({@link kanoniskAdresse}):
 *
 * - `#/stoff/Valproat`, etter navnet eller et alias, går til stoffets nøkkel.
 * - `#/analytt/HBUP`, også med et sted etter koden, går til fortolkningen av
 *   koden: `#/fortolkning/hbup`. Fortolkningen og fagsidene er adskilte
 *   domener (`docs/domener.md`), så en analyttkode fører aldri til en fagside.
 *   En kode katalogen ikke kjenner, åpner fortolkningen.
 *
 * Søket i fagstoffet har sin egen side, med søket i adressen, så et søk kan
 * bokmerkes og deles:
 *
 *   #/sok?q=kvetiapin
 *
 * Stoffregisteret har en helside, der det også redigeres:
 *
 *   #/stoffregister
 *
 * Verktøyene har en oversikt og hver sin side, etter den stabile ID-en i
 * verktøyregisteret (`src/verktoy/register.ts`). Det som er fylt inn i et
 * verktøy, står ikke i adressen:
 *
 *   #/verktoy
 *   #/verktoy/trappe-ned-antidepressiv
 *
 * En tidligere versjon av en fagside har sin egen adresse, etter nummeret i
 * sideversjonene, og en kurateringsgren etter ID-en, så de kan deles og
 * åpnes fra en lenke:
 *
 *   #/versjon/bupropion/3
 *   #/kuratering/<gren-ID>
 *
 * Gruppene har en oversikt, og hver gruppe sin side etter ID-en, med
 * medlemmene og diskusjonene i gruppen, fanene med idéene og oppgavene i
 * gruppen, hver med én idé eller oppgave etter ID-en, og chatten:
 *
 *   #/grupper
 *   #/grupper/<gruppe-ID>
 *   #/grupper/<gruppe-ID>/ideer
 *   #/grupper/<gruppe-ID>/ideer/<idé-ID>
 *   #/grupper/<gruppe-ID>/oppgaver
 *   #/grupper/<gruppe-ID>/oppgaver/<oppgave-ID>
 *   #/grupper/<gruppe-ID>/chat
 *
 * Chatten har en helside med samtalene og den valgte samtalen side om side
 * (D4a, docs/gruppechat.md, «Chatmenyen»). Den er den samme chatten som i
 * chatmenyen, bare utvidet:
 *
 *   #/chat
 *   #/chat/gruppe/<gruppe-ID>
 *   #/chat/direkte/<samtale-ID>
 *
 * Endringsforslagene (P5, docs/redaktorer-og-forslag.md) har «Mine forslag»,
 * fanen med forslagene til behandling, og hvert forslag sin side etter ID-en:
 *
 *   #/forslag
 *   #/forslag/til-behandling
 *   #/forslag/<forslags-ID>
 *
 * Personal (OUSFAR Personal, docs/personal.md §8.8) har sidene etter
 * {@link PERSONALFANER}, side om side under `#/personal/` (#925):
 *
 *   #/personal/kalender
 *   #/personal/min-plan
 *   #/personal/aktiviteter
 *   #/personal/vaktfordeling
 *   #/personal/ferie
 *   #/personal/medarbeidere
 *   #/personal/regler
 *
 * `#/personal` alene er stedet brukeren sist var i Personal (siden, og i
 * kalenderen visningen og datoen), eller kalenderen første gang. En dag i
 * dagsvisningen, som forsiden og «Min plan» lenker til:
 *
 *   #/personal/kalender/dag/2026-12-01
 *
 * Adressen et varsel fra kalenderen (P6) har hos serveren, legger fagmiljøet
 * det gjelder, til slutt, så den aldri åpner kalenderen i et annet fagmiljø
 * enn sitt eget (selve varselet på enheten åpner bare `#/personal`,
 * docs/chatvarsler.md, «Hva varselet viser»):
 *
 *   #/personal/kalender/dag/2026-12-01/<fagmiljø-ID>
 *   #/personal/min-plan/<fagmiljø-ID>
 *
 * Uten side er det stedet brukeren sist var i Personal i fagmiljøet, som
 * varslene om diskusjonene der lenker til (#970):
 *
 *   #/personal/<fagmiljø-ID>
 *
 * En vaktforespørsel (#1242), som e-posten og varslene lenker til, er «Min
 * plan» med forespørselen åpen:
 *
 *   #/personal/foresporsel/<forespørsel-ID>/<fagmiljø-ID>
 *
 * De eldre adressene under `#/kalender` (fram til #925, også i varsler som
 * alt er sendt) leses fortsatt og skrives om til de nye
 * ({@link kanoniskAdresse}): `#/kalender` er kalenderen, `#/kalender/mine`
 * «Min plan» og `#/kalender/<side>` de andre sidene. «Min plan» het «Mine
 * vakter» fram til #1007, og `#/personal/mine-vakter` (også i varsler som
 * alt er sendt) skrives om til `#/personal/min-plan` på samme måte.
 *
 * Bare den som har personalfunksjonen i fagmiljøet hen arbeider i, ser den.
 * For alle andre er adressen nøyaktig som en ukjent adresse
 * (`src/personaltilgang.ts`, K-SKJ-2).
 *
 * En adresse appen ikke kjenner, er siden «Siden finnes ikke», med adressen
 * slik den sto. Den tolkes aldri som fortolkningen eller forsiden, så en feil
 * i en lenke ikke sender brukeren et sted hen ikke ba om.
 */

export type Rute =
  | { side: 'forside' }
  | {
      /** En adresse appen ikke kjenner. */
      side: 'ukjent'
      /** Adressen slik den sto, så adressefeltet ikke skrives om. */
      adresse: string
    }
  | {
      side: 'fortolkning'
      /** Nøkkelen til analytten som fortolkes ({@link fortolkningsnokkel}). Utelatt uten analytt. */
      analytt?: string
      /** Reglene og kommentarene for analytten redigeres. Bare med en analytt. */
      rediger?: true
      /** Seksjonen og eventuelt detaljkortet på redigeringssiden adressen peker på. Bare med `rediger`. */
      sted?: readonly string[]
    }
  | {
      side: 'stoff'
      /** Stoffets nøkkel i stoffregisteret, f.eks. «bupropion». */
      stoff: string
      /** Seksjonen og eventuelt detaljkortet adressen peker på. Utelatt når den peker på siden. */
      sted?: readonly string[]
    }
  | {
      side: 'sok'
      /** Søket, slik det ble skrevet. Tomt gir en side som ber om et søk. */
      q: string
    }
  | { side: 'stoffregister' }
  | {
      side: 'verktoy'
      /** Verktøyets ID i verktøyregisteret. Utelatt på oversikten. */
      verktoy?: string
    }
  | {
      side: 'versjon'
      /** Stoffets nøkkel. */
      stoff: string
      /** Nummeret på versjonen av fagsiden. */
      nr: number
    }
  | {
      side: 'kuratering'
      /** ID-en til kurateringsgrenen. */
      gren: string
    }
  | {
      side: 'grupper'
      /** ID-en til gruppen. Utelatt på oversikten. */
      gruppe?: string
      /** Fanen i gruppen: idéene eller oppgavene. Utelatt for oversikten over gruppen. */
      fane?: Gruppefane
      /** ID-en til én idé eller oppgave i fanen. */
      element?: string
    }
  | {
      side: 'chat'
      /** Samtalen som er valgt. Utelatt på oversikten. */
      samtale?: Samtalenokkel
    }
  | {
      side: 'forslag'
      /** ID-en til ett forslag. Utelatt på oversikten. */
      forslag?: string
      /** Fanen på oversikten: «Til behandling». Utelatt for «Mine forslag». */
      fane?: Forslagsfane
    }

  | {
      side: 'personal'
      /** Siden i Personal. Utelatt: stedet brukeren sist var i Personal (`#/personal`). */
      fane?: Personalfane
      /** Dagen kalenderen åpner på, i dagsvisningen. Bare med `fane: 'kalender'`. */
      dag?: string
      /**
       * Fagmiljøet adressen gjelder (fra et varsel). Utelatt: fagmiljøet
       * brukeren arbeider i. Et annet fagmiljø åpnes bare etter et bytte til
       * det (`kalenderbytte` i src/personaltilgang.ts).
       */
      fagmiljo?: string
      /**
       * En vaktforespørsel (#1242), fra lenken i e-posten, varselet eller
       * bjella: «Min plan» med forespørselen åpen. Bare med `fane: 'min-plan'`.
       */
      foresporsel?: string
    }

/**
 * Sidene i Personal, slik de står i adressen og i rekkefølgen de står i
 * fanerekken og menyen. Navnene, ikonene og hvem som ser hver av dem, står i
 * `PERSONALSIDER` (`src/personaltilgang.ts`).
 */
export const PERSONALFANER = ['kalender', 'min-plan', 'aktiviteter', 'vaktfordeling', 'ferie', 'medarbeidere', 'regler'] as const
export type Personalfane = (typeof PERSONALFANER)[number]

/** Fanene på forslagsoversikten utenom «Mine forslag». */
export type Forslagsfane = 'behandling'

/** Forsiden, der appen åpner. */
export const FORSIDE: Rute = { side: 'forside' }

/** Fortolkningssøket, uten noen analytt valgt. */
export const FORTOLKNING: Rute = { side: 'fortolkning' }

/** Adressen til forsiden. */
export const FORSIDEADRESSE = '#/'

/** Adressen til fortolkningssøket. */
export const FORTOLKNINGSADRESSE = '#/fortolkning'

/** Forsiden: ingen adresse, eller en som ikke er en side i appen (et anker, `#innhold`). */
const FORSIDEN = /^(?:#(?!\/.)(?:\/)?.*)?$/

/**
 * Delen av appen et varsel om en diskusjon eller idé hører til, uten tråden
 * (`#/diskusjon`, `#/ide`): det enheten åpner når den ikke kan vise
 * varselet selv (docs/enhetsvarsler.md). Det er ingen egen side, så den
 * åpner forsiden, med det nye i trådene man følger.
 */
const LENKEDEL = new RegExp(`^#/(?:${LENKESLAG.join('|')})/?$`, 'i')

const FORTOLKNINGSSOK = /^#\/fortolkning\/?$/i

const FORTOLKNINGSSIDE = /^#\/fortolkning\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/(rediger)((?:\/[^/?#]+)*))?\/?$/i

/** Leddet etter nøkkelen i adressen til redigeringen av en fortolkning. */
const REDIGER = 'rediger'

/**
 * Nøkkelen til fortolkningssiden for en analyttkode, slik den står i adressen
 * og i diskusjonene: små bokstaver, og ledd som «DIAZ · DMI · OXA» bundet med
 * bindestrek («diaz-dmi-oxa»).
 */
export function fortolkningsnokkel(kode: string): string {
  return kode
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join('-')
}

/** Ruten til fortolkningen, med analytten som fortolkes når det er en. */
export function fortolkningsrute(kode?: string | null): Rute {
  const analytt = kode ? fortolkningsnokkel(kode) : ''
  return analytt ? { side: 'fortolkning', analytt } : FORTOLKNING
}

/** Ruten til redigeringen av reglene og kommentarene for analytten med koden. */
export function redigeringsrute(kode: string): Rute {
  return {
    side: 'fortolkning',
    analytt: fortolkningsnokkel(kode),
    rediger: true,
  }
}

/** Sant når ruten er redigeringen av en fortolkning. */
export function erRedigering(rute: Rute): boolean {
  return rute.side === 'fortolkning' && rute.rediger === true
}

const STOFF = /^#\/stoff\/([^/?#]+)((?:\/[^/?#]+)*)\/?$/i

/** Adressene fra før fagsidene fikk stoffets nøkkel. Leses bare for å sende videre til fortolkningen. */
const GAMMEL_ANALYTT = /^#\/analytt\/([^/?#]+)((?:\/[^/?#]+)*)\/?$/i

const SOK = /^#\/sok\/?(?:\?(.*))?$/i

const STOFFREGISTERSIDE = /^#\/stoffregister\/?$/i

const VERKTOYSIDE = /^#\/verktoy(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/i

const VERSJON = /^#\/versjon\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([1-9][0-9]{0,8})\/?$/i

/** En ID slik databasen lager dem. */
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/** Sant når verdien er en ID slik databasen lager dem. */
export const erId = (verdi: string): boolean => new RegExp(`^${ID}$`, 'i').test(verdi)

const KURATERING = new RegExp(`^#\\/kuratering\\/(${ID})\\/?$`, 'i')

/** Fanene i en gruppe, slik de står i adressen. */
export const GRUPPEFANER = ['ideer', 'oppgaver', 'chat'] as const
export type Gruppefane = (typeof GRUPPEFANER)[number]

const GRUPPER = new RegExp(`^#\\/grupper(?:\\/(${ID})(?:\\/(${GRUPPEFANER.join('|')})(?:\\/(${ID}))?)?)?\\/?$`, 'i')

const CHAT = new RegExp(`^#\\/chat(?:\\/(${SAMTALETYPER.join('|')})\\/(${ID}))?\\/?$`, 'i')

/** Leddet i adressen til fanen «Til behandling». */
const TIL_BEHANDLING = 'til-behandling'

const FORSLAG = new RegExp(`^#\\/forslag(?:\\/(${ID}|${TIL_BEHANDLING}))?\\/?$`, 'i')

const PERSONAL = new RegExp(`^#\\/personal(?:\\/(${PERSONALFANER.join('|')})(?:\\/(${ID}))?|\\/(${ID}))?\\/?$`, 'i')
const PERSONALDAG = new RegExp(`^#\\/personal\\/kalender\\/dag\\/(\\d{4}-\\d{2}-\\d{2})(?:\\/(${ID}))?\\/?$`, 'i')
/** En vaktforespørsel (#1242): `#/personal/foresporsel/<ID>/<fagmiljø-ID>`, som e-posten og varslene lenker til. */
const PERSONALFORESPORSEL = new RegExp(`^#\\/personal\\/foresporsel\\/(${ID})(?:\\/(${ID}))?\\/?$`, 'i')

/** Sidene under de eldre adressene `#/kalender/<side>` (før #925), med siden de er i dag. */
const GAMLE_KALENDERFANER: Readonly<Record<string, Personalfane>> = {
  mine: 'min-plan',
  aktiviteter: 'aktiviteter',
  vaktfordeling: 'vaktfordeling',
  medarbeidere: 'medarbeidere',
  regler: 'regler',
}
/** Sidene som har byttet navn i adressen, med siden de er i dag («Mine vakter» ble «Min plan», #1007). */
const GAMLE_PERSONALFANER: Readonly<Record<string, Personalfane>> = {
  'mine-vakter': 'min-plan',
}
const GAMMEL_PERSONALFANE = new RegExp(`^#\\/personal\\/(${Object.keys(GAMLE_PERSONALFANER).join('|')})(?:\\/(${ID}))?\\/?$`, 'i')
const GAMMEL_KALENDER = new RegExp(`^#\\/kalender(?:\\/(${Object.keys(GAMLE_KALENDERFANER).join('|')}))?(?:\\/(${ID}))?\\/?$`, 'i')
const GAMMEL_KALENDERDAG = new RegExp(`^#\\/kalender\\/dag\\/(\\d{4}-\\d{2}-\\d{2})(?:\\/(${ID}))?\\/?$`, 'i')

/** En dag som finnes (`2026-12-01`), ikke bare med formen til en. */
function erDato(dag: string): boolean {
  const d = new Date(`${dag}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dag
}

/**
 * Adressen til en side i Personal, til en dag i kalenderens dagsvisning, eller
 * uten side til stedet brukeren sist var (`#/personal`), med fagmiljøet til
 * slutt når den gjelder et bestemt.
 */
/** Adressen til en vaktforespørsel (#1242), med fagmiljøet den gjelder. Den samme som `personal.vaktforesporsel_sti` i databasen. */
export function foresporselsadresse(foresporsel: string, fagmiljo?: string): string {
  return `#/personal/foresporsel/${foresporsel}${fagmiljo ? `/${fagmiljo}` : ''}`
}

export function personaladresse(fane?: Personalfane, dag?: string, fagmiljo?: string): string {
  const sti = dag ? `#/personal/kalender/dag/${dag}` : fane ? `#/personal/${fane}` : '#/personal'
  return fagmiljo ? `${sti}/${fagmiljo}` : sti
}

/** Ruten til en side i Personal, med fagmiljøet fra adressen når den har et. En dag er alltid i kalenderen. */
function personalrute(del: { fane?: Personalfane; dag?: string }, fagmiljo: string | undefined): Rute {
  return {
    side: 'personal',
    ...(del.dag ? { fane: 'kalender', dag: del.dag } : del),
    ...(fagmiljo ? { fagmiljo: fagmiljo.toLowerCase() } : {}),
  }
}

/** Ruten for en adresse i Personal, også de eldre under `#/kalender`, eller `undefined`. */
function lesPersonal(hash: string): Rute | undefined {
  const foresporsel = PERSONALFORESPORSEL.exec(hash)
  if (foresporsel)
    return {
      side: 'personal',
      fane: 'min-plan',
      foresporsel: foresporsel[1]!.toLowerCase(),
      ...(foresporsel[2] ? { fagmiljo: foresporsel[2].toLowerCase() } : {}),
    }
  const dag = PERSONALDAG.exec(hash) ?? GAMMEL_KALENDERDAG.exec(hash)
  if (dag) return erDato(dag[1]!) ? personalrute({ dag: dag[1]! }, dag[2]) : undefined
  const side = PERSONAL.exec(hash)
  if (side) return personalrute(side[1] ? { fane: side[1].toLowerCase() as Personalfane } : {}, side[2] ?? side[3])
  const gammel = GAMMEL_KALENDER.exec(hash)
  if (gammel)
    return personalrute(
      {
        fane: gammel[1] ? GAMLE_KALENDERFANER[gammel[1].toLowerCase()]! : 'kalender',
      },
      gammel[2],
    )
  const omdopt = GAMMEL_PERSONALFANE.exec(hash)
  if (omdopt) return personalrute({ fane: GAMLE_PERSONALFANER[omdopt[1]!.toLowerCase()]! }, omdopt[2])
  return undefined
}

/** Adressen til helsiden for stoffregisteret. */
export const STOFFREGISTERADRESSE = '#/stoffregister'

/** Adressen til verktøyoversikten, eller til ett verktøy etter ID-en. */
export function verktoyadresse(id?: string): string {
  return id ? `#/verktoy/${encodeURIComponent(id)}` : '#/verktoy'
}

/** Flest ledd i stedet: seksjonen og detaljkortet. */
const MAKS_STEDSLEDD = 2

/**
 * Ruten adressen peker på. Et navn eller et alias gir ruten til stoffet det
 * fører til, og en gammel analyttadresse ruten til fortolkningen av koden;
 * {@link kanoniskAdresse} sier om adressefeltet bør skrives om. En adresse
 * appen ikke kjenner, gir siden «Siden finnes ikke» ({@link ukjent}).
 */
export function lesRute(hash: string, register: Stoffregister = STOFFREGISTER, katalog?: Analyttkatalog): Rute {
  if (FORSIDEN.test(hash) || LENKEDEL.test(hash)) return FORSIDE
  if (FORTOLKNINGSSOK.test(hash)) return FORTOLKNING
  const sok = SOK.exec(hash)
  if (sok) return { side: 'sok', q: new URLSearchParams(sok[1] ?? '').get('q') ?? '' }
  if (STOFFREGISTERSIDE.test(hash)) return { side: 'stoffregister' }
  const verktoy = VERKTOYSIDE.exec(hash)
  if (verktoy) return verktoy[1] ? { side: 'verktoy', verktoy: verktoy[1].toLowerCase() } : { side: 'verktoy' }
  const versjon = VERSJON.exec(hash)
  if (versjon?.[1] && versjon[2])
    return {
      side: 'versjon',
      stoff: versjon[1].toLowerCase(),
      nr: Number(versjon[2]),
    }
  const gren = KURATERING.exec(hash)
  if (gren?.[1]) return { side: 'kuratering', gren: gren[1].toLowerCase() }
  const gruppe = GRUPPER.exec(hash)
  if (gruppe) {
    const [, id, fane, element] = gruppe
    if (!id) return { side: 'grupper' }
    return {
      side: 'grupper',
      gruppe: id.toLowerCase(),
      ...(fane ? { fane: fane.toLowerCase() as Gruppefane } : {}),
      ...(fane && element ? { element: element.toLowerCase() } : {}),
    }
  }
  const chat = CHAT.exec(hash)
  if (chat) {
    const [, type, id] = chat
    return type && id
      ? {
          side: 'chat',
          samtale: {
            type: type.toLowerCase() as Samtaletype,
            id: id.toLowerCase(),
          },
        }
      : { side: 'chat' }
  }
  const forslag = FORSLAG.exec(hash)
  if (forslag) {
    const ledd = forslag[1]?.toLowerCase()
    if (!ledd) return { side: 'forslag' }
    return ledd === TIL_BEHANDLING ? { side: 'forslag', fane: 'behandling' } : { side: 'forslag', forslag: ledd }
  }
  const personal = lesPersonal(hash)
  if (personal) return personal
  const fortolkning = FORTOLKNINGSSIDE.exec(hash)
  if (fortolkning?.[1]) {
    const analytt = fortolkning[1].toLowerCase()
    if (!fortolkning[2]) return { side: 'fortolkning', analytt }
    const sted = lesSted(fortolkning[3] ?? '')
    return sted ? { side: 'fortolkning', analytt, rediger: true, sted } : { side: 'fortolkning', analytt, rediger: true }
  }
  const stoff = lesSide(STOFF, hash)
  if (stoff) {
    // Et kjent navn eller alias fører til stoffets nøkkel; en nøkkel
    // registeret ikke har (en ny side i databasen), står som den er.
    const slug = register.kanonisk(stoff.nokkel)?.slug ?? stoffslug(stoff.nokkel)
    return slug ? stoffrute(slug, stoff.sted) : ukjent(hash)
  }
  const analytt = lesSide(GAMMEL_ANALYTT, hash)
  if (analytt) return fortolkningsrute(katalog?.finn(analytt.nokkel)?.fortolkning.kode)
  return ukjent(hash)
}

/** Siden for en adresse appen ikke kjenner. */
export function ukjent(hash: string): Rute {
  return { side: 'ukjent', adresse: hash }
}

function stoffrute(stoff: string, sted?: readonly string[]): Rute {
  return sted && sted.length > 0 ? { side: 'stoff', stoff, sted } : { side: 'stoff', stoff }
}

/**
 * Den kanoniske adressen når `hash` er en adresse til en fagside skrevet på en
 * annen måte — et navn eller et alias — eller en gammel analyttadresse, ellers
 * `null`. Appen skriver adressefeltet om til den uten å legge noe nytt i
 * historikken, så den gamle adressen ikke blir stående. En gammel
 * analyttadresse går til fortolkningen av koden, eller til fortolkningen når
 * koden er ukjent.
 */
export function kanoniskAdresse(hash: string, register: Stoffregister = STOFFREGISTER, katalog?: Analyttkatalog): string | null {
  if (GAMMEL_ANALYTT.test(hash)) return adresse(lesRute(hash, register, katalog))
  if (GAMMEL_KALENDER.test(hash) || GAMMEL_KALENDERDAG.test(hash) || GAMMEL_PERSONALFANE.test(hash)) {
    const rute = lesPersonal(hash)
    return rute ? adresse(rute) : null
  }
  if (LENKEDEL.test(hash)) return FORSIDEADRESSE
  if (!STOFF.test(hash)) return null
  const rute = lesRute(hash, register, katalog)
  if (rute.side !== 'stoff') return null
  const kanonisk = adresse(rute)
  return kanonisk === hash || kanonisk === hash.replace(/\/$/, '') ? null : kanonisk
}

/** Nøkkelen og stedet i en adresse til en fagside. */
function lesSide(monster: RegExp, hash: string): { nokkel: string; sted?: string[] } | undefined {
  const treff = monster.exec(hash)
  if (!treff?.[1]) return undefined
  let nokkel: string
  try {
    nokkel = decodeURIComponent(treff[1]).trim()
  } catch {
    return undefined
  }
  if (!nokkel) return undefined
  const sted = lesSted(treff[2] ?? '')
  return sted ? { nokkel, sted } : { nokkel }
}

/**
 * Stedsleddene etter nøkkelen. Et sted med flere ledd enn siden har nivåer,
 * eller som ikke lar seg lese, gir siden uten sted — ikke en annen side.
 */
function lesSted(hale: string): string[] | undefined {
  const ledd = hale.split('/').filter(Boolean)
  if (ledd.length === 0 || ledd.length > MAKS_STEDSLEDD) return undefined
  try {
    return ledd.map((l) => decodeURIComponent(l))
  } catch {
    return undefined
  }
}

/** Adressen til en rute, slik den står i adressefeltet. */
export function adresse(rute: Rute): string {
  switch (rute.side) {
    case 'forside':
      return FORSIDEADRESSE
    case 'ukjent':
      return rute.adresse
    case 'stoff':
      return stoffadresse(rute.stoff, rute.sted)
    case 'sok':
      return sokeside(rute.q)
    case 'stoffregister':
      return STOFFREGISTERADRESSE
    case 'verktoy':
      return verktoyadresse(rute.verktoy)
    case 'versjon':
      return versjonsadresse(rute.stoff, rute.nr)
    case 'kuratering':
      return kurateringsadresse(rute.gren)
    case 'grupper':
      return gruppeadresse(rute.gruppe, rute.fane, rute.element)
    case 'forslag':
      return forslagsadresse(rute.forslag, rute.fane)
    case 'chat':
      return chatadresse(rute.samtale)
    case 'personal':
      return rute.foresporsel ? foresporselsadresse(rute.foresporsel, rute.fagmiljo) : personaladresse(rute.fane, rute.dag, rute.fagmiljo)
    default:
      if (!rute.analytt) return FORTOLKNINGSADRESSE
      if (!rute.rediger) return `#/fortolkning/${rute.analytt}`
      return ['#/fortolkning', rute.analytt, REDIGER, ...(rute.sted ?? []).map(encodeURIComponent)].join('/')
  }
}

/** Adressen til en versjon av fagsiden for et stoff. */
export function versjonsadresse(slug: string, nr: number): string {
  return `#/versjon/${encodeURIComponent(slug)}/${nr}`
}

/** Adressen til en kurateringsgren. */
export function kurateringsadresse(gren: string): string {
  return `#/kuratering/${gren}`
}

/**
 * Adressen til ett forslag etter ID-en, ellers til oversikten: «Mine forslag»,
 * eller fanen «Til behandling». Med en ID vinner den over fanen.
 */
export function forslagsadresse(forslag?: string, fane?: Forslagsfane): string {
  if (forslag) return `#/forslag/${forslag}`
  return fane === 'behandling' ? `#/forslag/${TIL_BEHANDLING}` : '#/forslag'
}

/**
 * Adressen til gruppeoversikten, til én gruppe etter ID-en, til en fane i
 * gruppen, eller til én idé eller oppgave i fanen.
 */
export function gruppeadresse(gruppe?: string, fane?: Gruppefane, element?: string): string {
  if (!gruppe) return '#/grupper'
  return ['#/grupper', gruppe, fane, fane && element].filter(Boolean).join('/')
}

/** Adressen til søkesiden for et søk. */
export function sokeside(q: string): string {
  return q ? `#/sok?${new URLSearchParams({ q })}` : '#/sok'
}

/** Adressen til fagsiden for et stoff, etter nøkkelen, eventuelt til et sted på den. */
export function stoffadresse(slug: string, sted: readonly string[] = []): string {
  return ['#/stoff', ...[slug, ...sted].map(encodeURIComponent)].join('/')
}

/**
 * Siden ruten står på, uten stedet på den og uten søket: `forside`, `ukjent`, `fortolkning`,
 * `fortolkning/hbup`, `fortolkning/hbup/rediger`, `stoff/bupropion`, `sok`,
 * `stoffregister`, `verktoy`, `verktoy/<ID>`, `versjon/bupropion/3`, `kuratering/<gren-ID>`,
 * `grupper`, `grupper/<gruppe-ID>`, `chat`, `forslag`, `forslag/til-behandling`, `forslag/<forslags-ID>`, `personal` og `personal/<side>`. Det er formen områdene i endringsloggen skrives på
 * (`src/oppdatering/sider.ts`), og det som skifter når brukeren går til en
 * annen side — ikke når en seksjon åpnes eller søket skrives om.
 */
export function sidesti(rute: Rute): string {
  switch (rute.side) {
    case 'stoff':
      return `stoff/${rute.stoff}`
    case 'versjon':
      return `versjon/${rute.stoff}/${rute.nr}`
    case 'kuratering':
      return `kuratering/${rute.gren}`
    case 'verktoy':
      return rute.verktoy ? `verktoy/${rute.verktoy}` : 'verktoy'
    case 'grupper':
      return rute.gruppe ? `grupper/${rute.gruppe}` : 'grupper'
    case 'personal':
      // En dag er den samme siden som kalenderen: å bla til en dag er ikke å gå til en annen side.
      return personaladresse(rute.fane).slice(2)
    case 'forslag':
      return adresse(rute).slice(2)
    case 'fortolkning':
      return ['fortolkning', rute.analytt, rute.rediger ? REDIGER : undefined].filter(Boolean).join('/')
    default:
      return rute.side
  }
}

export function sammeRute(a: Rute, b: Rute): boolean {
  return adresse(a) === adresse(b)
}
