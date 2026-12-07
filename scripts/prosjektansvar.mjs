/**
 * Kontrollen «Prosjektansvar» (`docs/prosjektansvar.md` §6): hver PR har ett
 * prosjekt og viser til Issue-et med arbeidsoppgaven, og den ansvarlige
 * systemarkitekten utledes fra Issue-et.
 *
 * - Prosjektet er nøyaktig én prosjektetikett, en av `prosjekter` i
 *   `.github/prosjektansvar.json`, den samme på PR-en og Issue-et. Den avgjør
 *   hvilket prosjekt som eier, kontrollerer og slår sammen PR-en.
 * - Arbeidsoppgaven er Issue-et PR-en viser til under «## Arbeidsoppgave».
 * - Personen er nøyaktig én assignee på Issue-et, en av systemarkitektene, og
 *   den samme på alle Issue-ene PR-en viser til. Den avgjør hvem sitt prosjekt
 *   som kontrollerer. PR-ens egne assignees, PR-forfatteren, grennavnet og
 *   navn i fritekst teller ikke.
 * - Unntak i overgangen fra ChatGPT-kontroll (§10): en PR med en etikett i
 *   `ansvarligPaPr` (den gamle ordningens etikett) skal også ha den samme ene
 *   ansvarlige som assignee på PR-en, slik den gamle ordningen krevde.
 *
 * Kontrollen ser bare på merkingen, ikke på om den er riktig: det vurderer den
 * som kontrollerer PR-en. Prosjektene og systemarkitektene står i
 * `.github/prosjektansvar.json`. Kravene om ansvarlig og arbeidsoppgave gjelder
 * PR-er som er opprettet etter at den fila kom på standardgrenen; eldre PR-er
 * får bare en advarsel, så de kan fullføres slik de ble startet. Tidspunktet er
 * den eldste commiten på standardgrenen som endret fila, så en ny prosjektetikett
 * eller systemarkitekt flytter det ikke; fila må derfor ikke flyttes eller
 * erstattes.
 *
 * **Betrodd kjøring.** Den påkrevde kontrollen kjøres av
 * `.github/workflows/prosjektansvar.yml`, alltid fra standardgrenen (hendelsene
 * `workflow_run` og `issues`), og sjekker aldri ut eller kjører kode fra PR-en.
 * PR-en og Issue-ene hentes som data fra GitHub. Resultatet skrives på PR-ens
 * siste commit som en commit-status med navnet «Prosjektansvar», som er den
 * regelsettet på `main` krever, og som en check run med samme navn og hele
 * forklaringen. (GitHub teller ikke check runs som en arbeidsflyt lager
 * gjennom Checks-API-et, som påkrevde sjekker; en commit-status fra den samme
 * arbeidsflyten teller.) En PR som endrer skriptet, regelfila eller
 * arbeidsflytene, vurderes derfor med versjonen på `main`; endringen virker
 * først når den er slått sammen.
 *
 * - `workflow_run`: «Prosjektansvar – utløser» (som kjører ved hver endring
 *   av en PR, uten tilganger og uten å kjøre noe) er ferdig. Vurderer PR-ene
 *   med den commiten.
 * - `issues`: et Issue har fått ny ansvarlig eller etikett, eller er slettet
 *   eller flyttet. Vurderer på nytt alle åpne PR-er som viser til det, så en
 *   grønn kontroll aldri blir stående på et foreldet grunnlag.
 *
 * **Statusetiketter.** En statusetikett (`statusetiketter` i regelfila, som
 * `status:pauset`) kommer i tillegg til prosjektetiketten og teller aldri som
 * en. Har den `sperrer`, blir kontrollen rød så lenge PR-en eller et Issue den
 * viser til under «Arbeidsoppgave», har den, også for PR-er fra før
 * overgangen. Den sperrer derfor sammenslåing selv om Draft oppheves ved en
 * feil, og blir grønn igjen når etiketten er fjernet. Etikettendringer på PR-en
 * og på Issue-et utløser begge en ny vurdering.
 *
 * **Etikettene.** Regelfila er også fasiten for selve etikettene i GitHub
 * (navn, farge og beskrivelse). `node scripts/prosjektansvar.mjs etiketter`,
 * kjørt av `.github/workflows/prosjektetiketter.yml` når fila endres på `main`,
 * oppretter manglende etiketter og retter farge og beskrivelse. Den sletter
 * eller omdøper aldri en etikett som ikke lenger står i fila.
 *
 * Vanlig JavaScript uten avhengigheter: arbeidsflytene trenger verken `npm ci`
 * eller hemmeligheter.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Fila med prosjektene og systemarkitektene, fra repoets rot. */
export const REGLER_STI = '.github/prosjektansvar.json'
/** Navnet på check run-en regelsettet på `main` krever. */
export const KONTROLLNAVN = 'Prosjektansvar'

/** Alt som begynner slik, regnes som et forsøk på prosjektetikett, også en feilstavet. */
const PREFIKS = 'ansvar:'
/** Statusetikettene begynner slik, så de aldri kan forveksles med en prosjektetikett. */
const STATUSPREFIKS = 'status:'
/** GitHub godtar høyst så mange tegn i navnet og beskrivelsen av en etikett. */
const NAVN_MAKS = 50
const BESKRIVELSE_MAKS = 100

/**
 * Leser og sjekker `.github/prosjektansvar.json`.
 * @returns {{ prosjekter: Map<string, string>, etiketter: Map<string, { navn: string, farge: string, beskrivelse: string }>, statusetiketter: Map<string, { navn: string, farge: string, beskrivelse: string, sperrer: boolean }>, ansvarligPaPr: string[], systemarkitekter: Map<string, string> }}
 *   `prosjekter` gir prosjektnavnet for hver etikett, `etiketter` hele oppføringen.
 *   `statusetiketter` er valgfri i fila og tom når den mangler.
 *   `ansvarligPaPr` er valgfri: etikettene som også krever den ansvarlige som
 *   assignee på PR-en (den gamle ordningen i overgangen, §10).
 */
export function lesRegler(tekst = readFileSync(new URL(`../${REGLER_STI}`, import.meta.url), 'utf8')) {
  const { prosjekter, statusetiketter = {}, ansvarligPaPr = [], systemarkitekter } = JSON.parse(tekst)
  const ordbok = (verdi, hva, gyldig, tom = false) => {
    if (!verdi || typeof verdi !== 'object' || Array.isArray(verdi) || (!tom && Object.keys(verdi).length === 0)) throw new Error(`${REGLER_STI}: «${hva}» mangler eller er tom.`)
    for (const [nøkkel, innhold] of Object.entries(verdi)) if (!nøkkel.trim() || !gyldig(innhold)) throw new Error(`${REGLER_STI}: ugyldig «${hva}»: ${nøkkel}.`)
    return new Map(Object.entries(verdi))
  }
  const tekstfelt = (v, maks = Infinity) => typeof v === 'string' && v.trim().length > 0 && v.length <= maks
  const etikettfelt = (e) => Boolean(e) && typeof e === 'object' && tekstfelt(e.navn) && /^[0-9a-f]{6}$/.test(e.farge) && tekstfelt(e.beskrivelse, BESKRIVELSE_MAKS)
  /** Etikettene i en del av fila: riktig prefiks, og navn GitHub kan opprette. */
  const etikettdel = (verdi, hva, slag, prefiks, gyldig, tom) => {
    const del = ordbok(verdi, hva, gyldig, tom)
    for (const etikett of del.keys()) {
      if (!etikett.startsWith(prefiks)) throw new Error(`${REGLER_STI}: ${slag} ${etikett} skal begynne med ${prefiks}.`)
      if (etikett.length > NAVN_MAKS || etikett !== etikett.trim()) throw new Error(`${REGLER_STI}: ${slag} ${etikett} kan ikke opprettes i GitHub (høyst ${NAVN_MAKS} tegn, uten mellomrom først eller sist).`)
    }
    return del
  }
  const etiketter = etikettdel(prosjekter, 'prosjekter', 'prosjektetiketten', PREFIKS, etikettfelt)
  const status = etikettdel(statusetiketter, 'statusetiketter', 'statusetiketten', STATUSPREFIKS, (e) => etikettfelt(e) && [undefined, true, false].includes(e.sperrer), true)
  if (!Array.isArray(ansvarligPaPr) || !ansvarligPaPr.every((e) => tekstfelt(e, NAVN_MAKS) && e === e.trim())) throw new Error(`${REGLER_STI}: «ansvarligPaPr» skal være en liste med etikettnavn.`)
  const utdrag = ({ navn, farge, beskrivelse }) => ({ navn, farge, beskrivelse })
  return {
    prosjekter: new Map([...etiketter].map(([etikett, p]) => [etikett, p.navn])),
    etiketter: new Map([...etiketter].map(([etikett, e]) => [etikett, utdrag(e)])),
    statusetiketter: new Map([...status].map(([etikett, e]) => [etikett, { ...utdrag(e), sperrer: e.sperrer === true }])),
    ansvarligPaPr,
    systemarkitekter: ordbok(systemarkitekter, 'systemarkitekter', (navn) => tekstfelt(navn)),
  }
}

const REGLER = lesRegler()
/** De gyldige etikettene og prosjektet hver av dem gir ansvaret til. */
export const PROSJEKTETIKETTER = REGLER.prosjekter
/** GitHub-brukerne som kan være ansvarlige, med navnet de har i meldingene. */
export const SYSTEMARKITEKTER = REGLER.systemarkitekter
/** Statusetikettene, som `status:pauset`, med om de sperrer sammenslåing. */
export const STATUSETIKETTER = REGLER.statusetiketter

const PAA_NYTT = 'Kontrollen kjøres på nytt når PR-en eller Issue-et endres.'
const DOK = 'docs/prosjektansvar.md'
const ramsOpp = (ord) => (liste) => (liste.length < 2 ? liste.join('') : `${liste.slice(0, -1).join(', ')} ${ord} ${liste.at(-1)}`)
const oppramsing = ramsOpp('eller')
const opplisting = ramsOpp('og')
const unike = (liste) => [...new Set(liste.map((e) => e.trim()))]
const person = (login, regler) => `${regler.systemarkitekter.get(login) ?? login} (${login})`

/**
 * Vurderer prosjektetikettene på en PR eller et Issue.
 * @param {string[]} etiketter Navnene på alle etikettene.
 * @returns {{ ok: true, etikett: string, prosjekt: string, melding: string } | { ok: false, melding: string }}
 */
export function vurderEtiketter(etiketter, regler = REGLER, hvem = 'PR-en') {
  const forsok = unike(etiketter).filter((e) => e.toLowerCase().startsWith(PREFIKS))
  const gyldige = oppramsing([...regler.prosjekter.keys()])
  const retting = `Sett nøyaktig én av ${gyldige}, etter hvilket prosjekt som eier oppgaven (${DOK}). ${PAA_NYTT}`
  if (forsok.length === 0) return { ok: false, melding: `${hvem} mangler prosjektetikett. ${retting}` }
  if (forsok.length > 1) {
    return { ok: false, melding: `${hvem} har ${forsok.length} prosjektetiketter (${forsok.join(', ')}), men skal ha nøyaktig én. Behold bare etiketten til prosjektet som eier oppgaven (${DOK}). ${PAA_NYTT}` }
  }
  const [etikett] = forsok
  const prosjekt = regler.prosjekter.get(etikett)
  if (!prosjekt) return { ok: false, melding: `«${etikett}» er ikke en gyldig prosjektetikett. ${retting}` }
  return { ok: true, etikett, prosjekt, melding: `${prosjekt} eier ${hvem} (${etikett}).` }
}

/**
 * Vurderer assignee-feltet: nøyaktig én, og en av systemarkitektene.
 * @param {string[]} ansvarlige GitHub-brukerne som er satt som assignee.
 */
export function vurderAnsvarlige(ansvarlige, regler = REGLER, hvem = 'Issue-et') {
  const liste = unike(ansvarlige)
  const lovlige = oppramsing([...regler.systemarkitekter.keys()])
  const retting = `Sett nøyaktig én assignee: systemarkitekten som har oppgaven (${lovlige}). Et navn i teksten teller ikke (${DOK}). ${PAA_NYTT}`
  if (liste.length === 0) return { ok: false, melding: `${hvem} har ingen ansvarlig. ${retting}` }
  if (liste.length > 1) return { ok: false, melding: `${hvem} har ${liste.length} ansvarlige (${liste.join(', ')}), men skal ha nøyaktig én. Behold bare systemarkitekten som har oppgaven. ${PAA_NYTT}` }
  const [login] = liste
  if (!regler.systemarkitekter.has(login)) return { ok: false, melding: `${login} er ikke en av systemarkitektene i ${REGLER_STI}. ${retting}` }
  return { ok: true, login, melding: `${person(login, regler)} er ansvarlig.` }
}

/**
 * De sperrende statusetikettene (som `status:pauset`) blant etikettene på en
 * PR eller et Issue, med navnet slik det står i regelfila. Store og små
 * bokstaver teller ikke, som i GitHub.
 * @param {string[]} etiketter Navnene på alle etikettene.
 * @returns {string[]}
 */
export function sperrendeEtiketter(etiketter, regler = REGLER) {
  const har = new Set(etiketter.map((e) => e.trim().toLowerCase()))
  return [...regler.statusetiketter].filter(([etikett, { sperrer }]) => sperrer && har.has(etikett.toLowerCase())).map(([etikett]) => etikett)
}

/**
 * Vurderer de sperrende statusetikettene på PR-en og Issue-ene den viser til.
 * @param {{ hvem: string, etiketter: string[] }[]} merket PR-en og Issue-ene.
 * @returns {{ sperret: string[], feil: string[] }} Etikettene som sperrer, og én forklaring per etikett.
 */
export function vurderSperrer(merket, regler = REGLER) {
  const sperret = []
  const feil = []
  for (const [etikett, { navn }] of regler.statusetiketter) {
    const hvem = merket.filter((m) => sperrendeEtiketter(m.etiketter, regler).includes(etikett)).map((m) => m.hvem)
    if (hvem.length === 0) continue
    sperret.push(etikett)
    feil.push(`${navn}: ${opplisting(hvem)} har etiketten ${etikett}, som sperrer kontroll og sammenslåing. Etiketten fjernes fra både PR-en og Issue-et først når arbeidet uttrykkelig er gjenopptatt (${DOK}). ${PAA_NYTT}`)
  }
  return { sperret, feil }
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Finner Issue-numrene PR-beskrivelsen viser til under «## Arbeidsoppgave»:
 * `#12`, `Refs #12`, `Closes #12`, `eier/repo#12` eller lenken til Issue-et.
 * Kommentarer i malen og henvisninger andre steder i teksten teller ikke.
 */
export function arbeidsoppgaver(tekst, repo) {
  const del = (tekst ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/^##[ \t]+/m).find((d) => /^Arbeidsoppgave\b/i.test(d))
  if (!del) return []
  const [eier, navn] = repo.split('/').map(esc)
  const mønster = new RegExp(`(?:https://github\\.com/${eier}/${navn}/issues/|(?<![\\w/.-])${eier}/${navn}#|(?<![\\w/&])#)(\\d+)\\b`, 'gi')
  return [...new Set([...del.matchAll(mønster)].map((m) => Number(m[1])))]
}

/**
 * Vurderer en PR med Issue-ene den viser til.
 * @param {object} a
 * @param {{ nummer: number, opprettet: string, tekst: string, etiketter: string[], ansvarlige?: string[] }} a.pr
 *   `ansvarlige` (assignees på PR-en) teller bare når PR-en har en etikett i
 *   `ansvarligPaPr` (den gamle ordningen i overgangen).
 * @param {Map<number, { erPr: boolean, etiketter: string[], ansvarlige: string[], opprettetAv?: string, viaApp?: boolean } | null>} a.saker
 *   Issue-ene, med `null` for et nummer som ikke er et Issue i repoet.
 * @param {string | null} a.aktivertKl Da kravet om ansvarlig og arbeidsoppgave
 *   begynte å gjelde, eller `null` når det ennå ikke gjelder.
 * @param {string} a.repo `eier/navn`.
 * @param {string[]} [a.etterligning] Funn fra `finnEtterligning`; de er alltid feil.
 * @returns {{ ok: boolean, overgang: boolean, sperret: string[], feil: string[], advarsler: string[], melding: string }}
 *   `sperret` er de sperrende statusetikettene (som `status:pauset`) på PR-en eller Issue-ene.
 */
export function vurderPr({ pr, saker, aktivertKl, repo, etterligning = [], regler = REGLER }) {
  const etikett = vurderEtiketter(pr.etiketter, regler)
  const numre = arbeidsoppgaver(pr.tekst, repo)
  const eierskap = []
  /** Den ansvarlige på hvert Issue som har nøyaktig én gyldig. */
  const ansvarligPerSak = new Map()
  if (numre.length === 0) {
    eierskap.push(`PR-en viser ikke til en arbeidsoppgave. Skriv «Refs #N» (eller «Closes #N» når PR-en fullfører oppgaven) under «## Arbeidsoppgave» i beskrivelsen, der #N er Issue-et med oppgaven. ${PAA_NYTT}`)
  }
  for (const nummer of numre) {
    const sak = saker.get(nummer)
    if (!sak) {
      eierskap.push(`#${nummer} under «Arbeidsoppgave» er ikke et Issue i ${repo}. Vis til Issue-et med oppgaven.`)
      continue
    }
    if (sak.erPr) {
      eierskap.push(`#${nummer} under «Arbeidsoppgave» er en PR, ikke et Issue. Vis til Issue-et med oppgaven.`)
      continue
    }
    const sakEtikett = vurderEtiketter(sak.etiketter, regler, `Issue #${nummer}`)
    if (!sakEtikett.ok) eierskap.push(sakEtikett.melding)
    else if (etikett.ok && sakEtikett.etikett !== etikett.etikett) {
      eierskap.push(`Issue #${nummer} har prosjektetiketten ${sakEtikett.etikett}, men PR-en ${etikett.etikett}. De skal være like: rett den som er feil (${DOK}).`)
    }
    const sakAnsvar = vurderAnsvarlige(sak.ansvarlige, regler, `Issue #${nummer}`)
    if (!sakAnsvar.ok) {
      const forslag = sak.ansvarlige.length === 0 && !sak.viaApp && regler.systemarkitekter.has(sak.opprettetAv ?? '')
        ? ` Det ble opprettet direkte i GitHub av ${person(sak.opprettetAv, regler)}.`
        : ''
      eierskap.push(`${sakAnsvar.melding}${forslag}`)
    } else ansvarligPerSak.set(nummer, sakAnsvar.login)
  }
  const ansvarlige = unike([...ansvarligPerSak.values()])
  if (ansvarlige.length > 1) {
    const hvem = [...ansvarligPerSak].map(([n, login]) => `#${n} ${login}`)
    eierskap.push(`Issue-ene PR-en viser til, har ulike ansvarlige (${opplisting(hvem)}). En PR har én ansvarlig: del arbeidet, eller overfør Issue-ene uttrykkelig til den samme (${DOK}). ${PAA_NYTT}`)
  }
  // Den gamle ordningen i overgangen (§10): den ansvarlige står også på PR-en.
  const merkeSmå = new Set(pr.etiketter.map((e) => e.trim().toLowerCase()))
  const gammel = (regler.ansvarligPaPr ?? []).find((e) => merkeSmå.has(e.toLowerCase()))
  if (gammel) {
    const prAnsvar = vurderAnsvarlige(pr.ansvarlige ?? [], regler, 'PR-en')
    if (!prAnsvar.ok) eierskap.push(`PR-en har etiketten «${gammel}» og kontrolleres etter den gamle ordningen, som krever den ansvarlige som assignee også på PR-en. ${prAnsvar.melding}`)
    else if (ansvarlige.length === 1 && prAnsvar.login !== ansvarlige[0]) {
      eierskap.push(`PR-en er tildelt ${prAnsvar.login}, men Issue-et ${ansvarlige[0]}. Med etiketten «${gammel}» skal de være den samme; ved en overføring endres begge, og ved reserveoverlevering settes PR-ens assignee til Issue-ets (${DOK} §10). ${PAA_NYTT}`)
    }
  }

  const merket = [{ hvem: 'PR-en', etiketter: pr.etiketter }]
  for (const nummer of numre) {
    const sak = saker.get(nummer)
    if (sak && !sak.erPr) merket.push({ hvem: `Issue #${nummer}`, etiketter: sak.etiketter })
  }
  const sperre = vurderSperrer(merket, regler)

  const overgang = !aktivertKl || Date.parse(pr.opprettet) < Date.parse(aktivertKl)
  const feil = [...sperre.feil, ...(etikett.ok ? [] : [etikett.melding]), ...(overgang ? [] : eierskap), ...etterligning]
  const advarsler = overgang
    ? eierskap.map((m) => `PR-en ble opprettet før kravet om ansvarlig og arbeidsoppgave gjaldt, og kan fullføres uten. ${m}`)
    : []
  const ok = feil.length === 0
  let melding
  if (!ok) melding = feil.join('\n')
  else if (eierskap.length === 0) {
    const sakliste = opplisting(numre.map((n) => `#${n}`))
    const [login] = ansvarlige
    const kontrollor = gammel
      ? `Den kontrolleres etter den gamle ordningen av ChatGPT-prosjektet ${etikett.prosjekt} hos ${regler.systemarkitekter.get(login)} (overgangen, ${DOK} §10).`
      : `Den kontrolleres og slås sammen av PR-kontrolløren i ${etikett.prosjekt} hos ${regler.systemarkitekter.get(login)}.`
    melding = `${etikett.prosjekt} eier PR-en (${etikett.etikett}), og ${person(login, regler)} er ansvarlig etter Issue ${sakliste}. ${kontrollor}`
  } else {
    melding = `${etikett.prosjekt} eier PR-en (${etikett.etikett}) og kontrollerer den.`
  }
  return { ok, overgang, sperret: sperre.sperret, feil, advarsler, melding }
}

// ------------------------------------------------------- Etterligning

/** Filene kontrollen består av. En PR som endrer dem, vurderes likevel med versjonen på `main`. */
export const KONTROLLFILER = [
  '.github/workflows/prosjektansvar.yml',
  '.github/workflows/prosjektansvar-utloser.yml',
  '.github/workflows/prosjektetiketter.yml',
  'scripts/prosjektansvar.mjs',
  REGLER_STI,
]

/** Hendelser som kjører en arbeidsflyt slik den er på en gren eller i en PR. */
const GRENHENDELSE = '(?:pull_request(?:_target)?|push|workflow_dispatch|merge_group)'
const GRENHENDELSER = new RegExp(`^\\s*on:\\s*\\[?[^\\n]*\\b${GRENHENDELSE}\\b|^\\s{2,}${GRENHENDELSE}\\s*:|^\\s*-\\s*${GRENHENDELSE}\\s*$`, 'm')

/**
 * Finner arbeidsflyter i en PR som kunne lage en falsk «Prosjektansvar»: en
 * arbeidsflyt som kan kjøre kode fra en gren eller PR (`pull_request`,
 * `pull_request_target`, `push`, `workflow_dispatch` eller `merge_group`) og
 * enten har en jobb med det navnet, eller kan skrive check runs eller statuser
 * (`checks: write`, `statuses: write`, `write-all` eller ingen `permissions` i
 * det hele tatt, der standardtilgangen gjelder). Den betrodde kontrollen kjøres
 * bare av `workflow_run` og `issues`, alltid fra `main`, og er ikke berørt.
 * @param {{ sti: string, innhold: string }[]} filer Endrede filer under `.github/workflows/` slik de er i PR-en.
 * @returns {string[]} Én forklaring per fil som må rettes.
 */
export function finnEtterligning(filer) {
  const funn = []
  for (const { sti, innhold } of filer) {
    const tekst = innhold.replace(/#.*$/gm, '')
    if (!GRENHENDELSER.test(tekst)) continue
    const navn = new RegExp(`^\\s*(name:\\s*['"]?${KONTROLLNAVN}['"]?|${KONTROLLNAVN}:)\\s*$`, 'mi').test(tekst)
    const skriv = /\b(checks|statuses)\s*:\s*write\b|write-all/.test(tekst)
    const utenTilgang = !/^permissions\s*:/m.test(tekst)
    if (navn) funn.push(`${sti} kan kjøre kode fra en gren eller PR og har en jobb som heter «${KONTROLLNAVN}», som kan etterligne den påkrevde kontrollen. Gi jobben et annet navn.`)
    if (skriv || utenTilgang) {
      funn.push(`${sti} kan kjøre kode fra en gren eller PR og kan skrive check runs eller statuser (${skriv ? 'checks/statuses: write' : 'ingen permissions-blokk'}), og kunne dermed etterligne kontrollen «${KONTROLLNAVN}». Gi den en permissions-blokk på toppnivå uten checks- og statuses-skrivetilgang.`)
    }
  }
  return funn
}

// ---------------------------------------------------------------- GitHub

/** En liten klient for GitHubs REST-API. `null` når noe ikke finnes (404/410). */
export function lagGithub({ token, fetch = globalThis.fetch, api = 'https://api.github.com' }) {
  return async function github(sti, { metode = 'GET', finnes = false, data } = {}) {
    const svar = await fetch(`${api}/${sti}`, {
      method: metode,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'ousfar-prosjektansvar',
        ...(data ? { 'content-type': 'application/json' } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    })
    if (finnes && (svar.status === 404 || svar.status === 410)) return null
    if (!svar.ok) throw new Error(`GitHub svarte ${svar.status} på ${metode} ${sti}: ${(await svar.text()).slice(0, 300)}`)
    const tekst = await svar.text()
    return tekst ? JSON.parse(tekst) : null
  }
}

/** Alle elementene i en liste fra GitHub, side for side. */
export async function alle(github, sti) {
  const resultat = []
  for (let side = 1; ; side++) {
    const liste = await github(`${sti}${sti.includes('?') ? '&' : '?'}per_page=100&page=${side}`)
    resultat.push(...liste)
    if (liste.length < 100) return resultat
  }
}

/** PR-en slik kontrollen trenger den. */
export const somPr = (pr) => ({
  nummer: pr.number,
  opprettet: pr.created_at,
  tekst: pr.body ?? '',
  etiketter: pr.labels.map((l) => l.name),
  ansvarlige: pr.assignees.map((a) => a.login),
})

/** Issue-et slik kontrollen trenger det, eller `null` når det ikke (lenger) er i repoet. */
export function somSak(sak, repo) {
  if (!sak || !sak.repository_url?.toLowerCase().endsWith(`/repos/${repo.toLowerCase()}`)) return null
  return {
    erPr: Boolean(sak.pull_request),
    etiketter: sak.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    ansvarlige: sak.assignees.map((a) => a.login),
    opprettetAv: sak.user?.login,
    viaApp: Boolean(sak.performed_via_github_app),
  }
}

/**
 * Da kravet om ansvarlig og arbeidsoppgave begynte å gjelde: da `REGLER_STI`
 * kom på standardgrenen (den eldste commiten der som endrer fila), eller
 * `null` hvis den ikke er der ennå.
 */
export async function hentAktivering(github, repo, gren) {
  const commits = await alle(github, `repos/${repo}/commits?sha=${encodeURIComponent(gren)}&path=${encodeURIComponent(REGLER_STI)}`)
  return commits.at(-1)?.commit.committer.date ?? null
}

/** Arbeidsflytene blant de endrede filene, slik de er på PR-ens siste commit (som data, aldri kjørt). */
async function arbeidsflyter(github, repo, filer, sha) {
  const ut = []
  for (const f of filer.filter((f) => f.status !== 'removed' && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.filename))) {
    const innhold = await github(`repos/${repo}/contents/${f.filename.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`)
    ut.push({ sti: f.filename, innhold: Buffer.from(innhold.content, 'base64').toString('utf8') })
  }
  return ut
}

/**
 * Grunnlaget en vurdering bygger på: PR-en og Issue-ene den viser til, med
 * Issue-ene hentet på nytt fra GitHub. `nøkkel` er likt når to grunnlag gir
 * samme vurdering, så en kjøring kan se om noe er endret underveis.
 */
export async function hentGrunnlag(github, repo, rå) {
  const pr = somPr(rå)
  const saker = new Map()
  for (const n of arbeidsoppgaver(pr.tekst, repo)) saker.set(n, somSak(await github(`repos/${repo}/issues/${n}`, { finnes: true }), repo))
  const nøkkel = JSON.stringify({ sha: rå.head?.sha, pr, saker: [...saker] })
  return { pr, saker, nøkkel }
}

/** Vurderer en PR (rådata fra GitHub) med ny tilstand fra GitHub. */
export async function kontrollerPr(github, repo, rå, gren) {
  const { pr, saker, nøkkel } = await hentGrunnlag(github, repo, rå)
  const filer = await alle(github, `repos/${repo}/pulls/${pr.nummer}/files`)
  const etterligning = finnEtterligning(await arbeidsflyter(github, repo, filer, rå.head.sha))
  const vurdering = vurderPr({ pr, saker, aktivertKl: await hentAktivering(github, repo, gren), repo, etterligning })
  const endrerKontrollen = filer.map((f) => f.filename).filter((f) => KONTROLLFILER.includes(f))
  if (endrerKontrollen.length) {
    vurdering.advarsler.push(`PR-en endrer kontrollen selv (${endrerKontrollen.join(', ')}). Den er vurdert med versjonen på main; endringen virker først når den er slått sammen, så den skal kontrolleres særskilt.`)
  }
  return { ...vurdering, grunnlag: nøkkel }
}

/** De åpne PR-ene som viser til Issue-et under «Arbeidsoppgave». */
export async function prerForSak(github, repo, sak) {
  return (await alle(github, `repos/${repo}/pulls?state=open`)).filter((pr) => arbeidsoppgaver(pr.body, repo).includes(sak))
}

/** De åpne PR-ene som har commiten øverst. */
export async function prerForSha(github, repo, sha) {
  return (await alle(github, `repos/${repo}/pulls?state=open`)).filter((pr) => pr.head.sha === sha)
}

/** Tittelen på resultatet: navnet på en sperrende statusetikett (som «Pauset») går foran antall feil. */
const tittelFor = (v, regler = REGLER) => {
  if (v.sperret?.length) return opplisting(v.sperret.map((e) => regler.statusetiketter.get(e)?.navn ?? e))
  return v.ok ? (v.advarsler.length ? 'Godkjent, med advarsler' : 'Godkjent') : `${v.feil.length} feil må rettes`
}

/**
 * Skriver commit-statusen «Prosjektansvar», som regelsettet krever, på
 * PR-ens siste commit. Beskrivelsen er kort (GitHub tillater 140 tegn);
 * forklaringen står i check run-en lenken går til.
 */
async function meldStatus(github, repo, sha, state, beskrivelse, lenke) {
  await github(`repos/${repo}/statuses/${sha}`, {
    metode: 'POST',
    data: { context: KONTROLLNAVN, state, description: beskrivelse.slice(0, 140), ...(lenke ? { target_url: lenke } : {}) },
  })
}

/** Høyst så mange vurderinger i én kjøring når grunnlaget endres underveis. */
export const MAKS_RUNDER = 3

/**
 * Sammenligner grunnlaget en vurdering bygde på, med PR-en og Issue-ene slik
 * de er nå:
 * - `uendret`: det samme.
 * - `endret`: noe er endret; `ny` er PR-en slik den er nå.
 * - `utgått`: PR-en er lukket eller har fått en ny commit, som får sin egen
 *   kjøring; statusen på den gamle commiten betyr ikke noe lenger.
 * - `ukjent`: grunnlaget kunne ikke hentes, eller vurderingen hadde ikke noe.
 * @returns {Promise<{ tilstand: 'uendret' | 'endret' | 'utgått' | 'ukjent', ny?: object }>}
 */
export async function sammenlignGrunnlag(github, repo, rå, grunnlag) {
  if (!grunnlag) return { tilstand: 'ukjent' }
  try {
    const ny = await github(`repos/${repo}/pulls/${rå.number}`, { finnes: true })
    if (!ny || ny.state !== 'open' || ny.head?.sha !== rå.head.sha) return { tilstand: 'utgått' }
    return (await hentGrunnlag(github, repo, ny)).nøkkel === grunnlag ? { tilstand: 'uendret' } : { tilstand: 'endret', ny }
  } catch {
    return { tilstand: 'ukjent' }
  }
}

/** En vurdering som sperrer fordi grunnlaget ikke kunne bekreftes. */
const ubekreftet = (v, hvorfor) => ({
  ...v,
  ok: false,
  feil: [`Kontrollen kunne ikke bekrefte at PR-en og Issue-ene er uendret siden vurderingen (${hvorfor}), og sperrer derfor. Den kjøres på nytt ved neste endring av PR-en eller Issue-et.`, ...(v.ok ? [] : v.feil)],
})

/**
 * Vurderer PR-en og skriver resultatet på PR-ens siste commit: som
 * commit-statusen «Prosjektansvar» (den regelsettet krever) og som en check
 * run med samme navn og hele forklaringen. Begge startes som «pågår» før
 * vurderingen, så en gammel grønn ikke gjelder mens den nye lages; feiler
 * vurderingen, blir begge røde.
 *
 * To kjøringer kan vurdere samme PR samtidig (en fra PR-en og en fra
 * Issue-et, som når en pause settes eller oppheves på begge), og GitHub gir
 * ingen rekkefølge mellom dem. Derfor:
 * - En grønn vurdering skrives bare når PR-en og Issue-ene er hentet på nytt
 *   og er uendret; ellers vurderes de på nytt.
 * - Etter at resultatet er skrevet, hentes de igjen. Er noe endret, settes
 *   statusen til «pågår» (så en grønn ikke står) og PR-en vurderes på nytt.
 * - Kan grunnlaget ikke bekreftes, eller er rundene brukt opp mens det
 *   fortsatt endres, ender kjøringen rød. Neste endring gir en ny kjøring.
 * Det gjør ikke kjøringene atomiske, men en grønn status står bare når den
 * kjøringen som skrev den, etterpå har funnet grunnlaget uendret.
 */
export async function vurderOgMeld(github, repo, rå, gren, lenke) {
  const sha = rå.head.sha
  const kontroll = await github(`repos/${repo}/check-runs`, {
    metode: 'POST',
    data: { name: KONTROLLNAVN, head_sha: sha, status: 'in_progress', ...(lenke ? { details_url: lenke } : {}) },
  })
  const detaljer = kontroll.html_url || lenke
  const skriv = async (v) => {
    const linjer = [...(v.ok ? [v.melding] : v.feil), ...v.advarsler]
    await github(`repos/${repo}/check-runs/${kontroll.id}`, {
      metode: 'PATCH',
      data: {
        status: 'completed',
        conclusion: v.ok ? 'success' : 'failure',
        output: { title: tittelFor(v), summary: linjer.map((l) => `- ${l}`).join('\n').slice(0, 65000) },
      },
    })
    await meldStatus(github, repo, sha, v.ok ? 'success' : 'failure', v.ok ? tittelFor(v) : `${tittelFor(v)}: se detaljer`, detaljer)
  }
  await meldStatus(github, repo, sha, 'pending', 'Vurderes', detaljer)
  let v
  let gjeldende = rå
  for (let runde = 1; ; runde++) {
    const siste = runde >= MAKS_RUNDER
    try {
      v = await kontrollerPr(github, repo, gjeldende, gren)
    } catch (e) {
      v = { ok: false, overgang: false, feil: [`Kontrollen kunne ikke fullføres: ${e.message}. Den kjøres på nytt ved neste endring av PR-en eller Issue-et.`], advarsler: [], melding: '' }
    }
    // Grønt skrives bare på et grunnlag som er bekreftet uendret.
    if (v.ok) {
      const før = await sammenlignGrunnlag(github, repo, gjeldende, v.grunnlag)
      if (før.tilstand === 'utgått') break
      if (før.tilstand === 'endret' && !siste) {
        gjeldende = før.ny
        continue
      }
      if (før.tilstand !== 'uendret') v = ubekreftet(v, før.tilstand === 'endret' ? 'endret under hver vurdering' : 'kunne ikke hentes')
    }
    await skriv(v)
    if (!v.grunnlag) break
    // Etterkontroll: en annen kjøring kan ha endret grunnlaget eller skrevet imens.
    const etter = await sammenlignGrunnlag(github, repo, gjeldende, v.grunnlag)
    if (etter.tilstand === 'uendret' || etter.tilstand === 'utgått') break
    if (etter.tilstand === 'endret' && !siste) {
      await meldStatus(github, repo, sha, 'pending', 'Vurderes på nytt', detaljer)
      gjeldende = etter.ny
      continue
    }
    if (v.ok) {
      v = ubekreftet(v, etter.tilstand === 'endret' ? 'endret under hver vurdering' : 'kunne ikke hentes')
      await skriv(v)
    }
    break
  }
  const { grunnlag, ...resultat } = v
  return { nummer: rå.number, ...resultat }
}

// ------------------------------------------------------------ Etikettene

/**
 * Gjør prosjekt- og statusetikettene i GitHub like regelfila: oppretter en som mangler,
 * og retter navnets store og små bokstaver, farge og beskrivelse på en som
 * avviker. Sletter eller omdøper aldri en etikett som ikke står i fila, så
 * eldre Issues og PR-er beholder sin.
 * @returns {Promise<string[]>} Én linje per etikett om hva som ble gjort.
 */
export async function synkEtiketter(github, repo, regler = REGLER) {
  const logg = []
  for (const [navn, { farge, beskrivelse }] of [...regler.etiketter, ...regler.statusetiketter]) {
    const sti = `repos/${repo}/labels/${encodeURIComponent(navn)}`
    const finnes = await github(sti, { finnes: true })
    if (!finnes) {
      await github(`repos/${repo}/labels`, { metode: 'POST', data: { name: navn, color: farge, description: beskrivelse } })
      logg.push(`${navn}: opprettet.`)
    } else if (finnes.name !== navn || finnes.color?.toLowerCase() !== farge || (finnes.description ?? '') !== beskrivelse) {
      await github(sti, { metode: 'PATCH', data: { new_name: navn, color: farge, description: beskrivelse } })
      logg.push(`${navn}: rettet etter ${REGLER_STI}.`)
    } else logg.push(`${navn}: uendret.`)
  }
  return logg
}

// ---------------------------------------------------------------- Kjøring

function oppsummer(tittel, linjer) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${tittel}\n\n${linjer.map((l) => `- ${l}`).join('\n')}\n`)
}

async function kjor() {
  const repo = process.env.GITHUB_REPOSITORY
  const github = lagGithub({ token: process.env.GH_TOKEN })
  if (process.argv[2] === 'etiketter') {
    const logg = await synkEtiketter(github, repo)
    for (const l of logg) console.log(l)
    oppsummer('Prosjektetiketter', logg)
    return
  }
  const hendelse = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const gren = hendelse.repository.default_branch
  const navn = process.env.GITHUB_EVENT_NAME

  let prer
  if (navn === 'workflow_run') prer = await prerForSha(github, repo, hendelse.workflow_run.head_sha)
  else if (navn === 'issues') prer = await prerForSak(github, repo, hendelse.issue.number)
  else throw new Error(`Ukjent hendelse ${navn}.`)

  const lenke = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined
  const logg = []
  for (const pr of prer) {
    const v = await vurderOgMeld(github, repo, pr, gren, lenke)
    logg.push(`#${v.nummer}: ${v.ok ? 'grønn' : 'rød'}. ${v.ok ? v.melding : v.feil.join(' ')}${v.advarsler.length ? ` Advarsler: ${v.advarsler.join(' ')}` : ''}`)
  }
  if (prer.length === 0) logg.push(navn === 'issues' ? `Ingen åpne PR-er viser til #${hendelse.issue.number}.` : 'Ingen åpne PR-er har denne commiten øverst.')
  for (const l of logg) console.log(l)
  oppsummer('Prosjektansvar', logg)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tittel = process.argv[2] === 'etiketter' ? 'Synken av prosjektetikettene feilet' : `Kontrollen «${KONTROLLNAVN}» feilet`
  kjor().catch((e) => {
    for (const linje of e.message.split('\n')) console.log(`::error title=${tittel}::${linje}`)
    process.exitCode = 1
  })
}
