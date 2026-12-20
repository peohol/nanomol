/**
 * HTTP-hodene `vercel.json` gir en sti, regnet ut slik Vercel gjør det, så det
 * lokale produksjonsbygget (`vite preview`, `vite.config.ts`) svarer med de
 * samme hodene som den publiserte appen, og testene kan si hvilke filer en
 * regel treffer. Uten det ville nettleserens hurtigbuffer oppført seg
 * annerledes i det lokale testmiljøet enn i produksjonen
 * (`docs/ytelse-maling.md`).
 */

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
