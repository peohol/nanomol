/**
 * HTTP-hodene `vercel.json` gir en sti, regnet ut slik Vercel gjør det, så det
 * lokale produksjonsbygget (`vite preview`, `vite.config.ts`) svarer med de
 * samme hodene som den publiserte appen, og testene kan si hvilke filer en
 * regel treffer. Uten det ville nettleserens hurtigbuffer oppført seg
 * annerledes i det lokale testmiljøet enn i produksjonen
 * (`docs/ytelse-maling.md`).
 */

/**
 * Navnet filene `index.html` selv laster (inngangen: koden og stilarket før
 * innlogging), får i bygget: `assets/inngang-<sum>.js` og `.css`. Regelen i
 * `vercel.json` som lar nettleseren beholde dem, kjenner dem igjen på navnet;
 * byggeoppsettet (`vite.config.ts`) navngir dem etter det samme.
 */
export const INNGANG = 'inngang'

/** En oppføring under `headers` i `vercel.json`. */
export interface Hoderegel {
  source: string
  headers: readonly { key: string; value: string }[]
}

/**
 * Mønsteret i `source` som et regulært uttrykk for hele stien. Vercel leser
 * `source` som path-to-regexp; her støttes det reglene våre bruker: vanlig
 * tekst og grupper i parentes med et regulært uttrykk i (`/(.*)`,
 * `/assets/((?!klinisk-).*)`). Navngitte deler (`:navn`) og jokertegn utenfor
 * en gruppe kastes det på, så en regel dette ikke forstår, aldri blir lest
 * som noe annet enn Vercel leser.
 */
export function kildemonster(source: string): RegExp {
  let ut = ''
  let dybde = 0
  for (let i = 0; i < source.length; i++) {
    const tegn = source[i]!
    if (tegn === '\\') {
      ut += tegn + (source[++i] ?? '')
    } else if (tegn === '(') {
      dybde++
      ut += tegn
    } else if (tegn === ')') {
      dybde--
      ut += tegn
    } else if (dybde > 0) {
      ut += tegn
    } else if (/[:*+?{}[\]|^$]/.test(tegn)) {
      throw new Error(`Kilden «${source}» i vercel.json bruker «${tegn}» utenfor en gruppe; det kan ikke kontrolleres lokalt.`)
    } else {
      ut += tegn.replace(/[.]/g, '\\$&')
    }
  }
  if (dybde !== 0) throw new Error(`Kilden «${source}» i vercel.json har parenteser som ikke går opp.`)
  return new RegExp(`^${ut}$`)
}

/** Feltene i en regel som leses her. Vilkår på forespørselen (`has`, `missing`) er ikke blant dem. */
const KJENTE_FELT: ReadonlySet<string> = new Set(['source', 'headers'])

/**
 * Hodene reglene gir stien: alle regler som treffer, gjelder, og en senere
 * regel vinner for det samme hodet. En regel med et felt som ikke leses her
 * (som `has` og `missing`, der Vercel også ser på forespørselen), kastes det
 * på, så den aldri gjelder flere forespørsler lokalt enn hos Vercel.
 */
export function hoderFor(regler: readonly Hoderegel[], sti: string): Record<string, string> {
  const ut: Record<string, string> = {}
  for (const regel of regler) {
    const ukjent = Object.keys(regel).find((felt) => !KJENTE_FELT.has(felt))
    if (ukjent) throw new Error(`Regelen for «${regel.source}» i vercel.json har feltet «${ukjent}»; det kan ikke kontrolleres lokalt.`)
    if (!kildemonster(regel.source).test(sti)) continue
    for (const { key, value } of regel.headers) ut[key] = value
  }
  return ut
}

/** Sant når hodene lar nettleseren beholde fila uten å spørre igjen (`immutable`). */
export const beholdes = (hoder: Record<string, string>) => /\bimmutable\b/.test(hoder['Cache-Control'] ?? '')

/** Skriftene: de eneste filene utenom inngangen nettleseren får beholde. */
const SKRIFT = /\.woff2$/

/**
 * Kontrollerer hvilke filer i bygget `vercel.json` lar nettleseren beholde
 * uten å spørre igjen, og gir feilene.
 *
 * Bare det `index.html` selv laster (inngangen), og skriftene, kan beholdes.
 * `index.html` hentes alltid på nytt og peker bare på filer som finnes, så
 * en nettleser spør aldri etter en inngang som er borte. Alt annet hentes av
 * kode som kan være fra en eldre utlegging, og da kan svaret være «finnes
 * ikke». Vercel legger hodene våre også på et slikt svar, så med en regel om å
 * beholde det ville nettleseren husket at fila mangler, også etter at den er
 * tilbake (en tilbakerulling gir de samme filnavnene). Det kliniske innholdet
 * skal uansett spørre innloggingsveggen hver gang.
 *
 * Omvendt skal inngangen treffes av regelen, så den ikke slutter å virke i
 * det stille om navngivingen i bygget endres ({@link INNGANG}).
 */
export function kontrollerMellomlagring({
  regler,
  filer,
  inngangsside,
}: {
  regler: readonly Hoderegel[]
  /** Filene i bygget, som stier fra rota (`assets/inngang-abc.js`). */
  filer: readonly string[]
  /** Innholdet i `index.html`. */
  inngangsside: string
}): string[] {
  const feil: string[] = []
  for (const fil of filer) {
    const varig = beholdes(hoderFor(regler, `/${fil}`))
    const inngang = inngangsside.includes(fil)
    if (varig && !inngang && !SKRIFT.test(fil)) {
      feil.push(`${fil} får beholdes av nettleseren (vercel.json), men lastes ikke av index.html. Bare inngangen og skriftene kan beholdes.`)
    } else if (inngang && !varig) {
      feil.push(`${fil} lastes av index.html, men regelen i vercel.json som lar nettleseren beholde inngangen, treffer den ikke.`)
    }
  }
  return feil
}
