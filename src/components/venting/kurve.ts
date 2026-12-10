/**
 * Konsentrasjonskurven i venteindikatoren (`docs/venteindikator.md`).
 *
 * Kurven er ikke tegnet for hånd: den er konsentrasjonen i sentralkompartmentet
 * i en tokompartmentmodell med førsteordens absorpsjon og eliminasjon, ved
 * gjentatt ekstravaskulær dosering og steady state. Dose, biotilgjengelighet
 * og distribusjonsvolum forkortes bort, fordi kurven normaliseres til sitt
 * eget toppunkt.
 *
 * Alt beregnes én gang, når modulen lastes: stien som tegnes og
 * nøkkelbildene prikken følger. Indikatoren selv beregner ingenting mens den
 * står; bevegelsen er ren CSS.
 */

/** Modellens parametere (h⁻¹) og doseringsintervallet τ (h). */
export const MODELL = { ka: 2.2, k10: 0.25, k12: 0.45, k21: 0.35, tau: 6 } as const

export type Modell = { ka: number; k10: number; k12: number; k21: number; tau: number }

/** Disposisjonskonstantene α > β: røttene til s² − (k10 + k12 + k21)s + k10·k21. */
export function disposisjon({ k10, k12, k21 }: Modell): { alfa: number; beta: number } {
  const sum = k10 + k12 + k21
  const rot = Math.sqrt(sum * sum - 4 * k10 * k21)
  return { alfa: (sum + rot) / 2, beta: (sum - rot) / 2 }
}

/**
 * Konsentrasjonen ved steady state, `t` timer etter siste dose (uansett hvor
 * mange intervaller `t` spenner over: kurven er periodisk med τ). Enheten er
 * dose/volum; den normaliseres der den brukes.
 *
 * Etter én dose er C(t) = Σ Aᵢ·e^(−λᵢt) over λ ∈ {α, β, ka}, med
 * Aᵢ = ka·(k21 − λᵢ) / Π(λⱼ − λᵢ) for j ≠ i. Ved steady state blir hvert ledd
 * summen av en geometrisk rekke over alle tidligere doser: e^(−λt)/(1 − e^(−λτ)).
 */
export function steadyState(t: number, modell: Modell = MODELL): number {
  const { ka, k21, tau } = modell
  const { alfa, beta } = disposisjon(modell)
  const fase = ((t % tau) + tau) % tau
  const lambdaer = [alfa, beta, ka]
  return lambdaer.reduce((sum, li, i) => {
    const nevner = lambdaer.reduce((produkt, lj, j) => (j === i ? produkt : produkt * (lj - li)), 1)
    const a = (ka * (k21 - li)) / nevner
    return sum + (a * Math.exp(-li * fase)) / (1 - Math.exp(-li * tau))
  }, 0)
}

/**
 * Tegningen i et 48 × 48-rutenett, som logoen (`public/favicon.svg`).
 * Y-aksen står ved `x0`, x-aksen ved `y0`. Kurven slutter, og prikken står,
 * ved `xNa` («nå»). Toppunktet ligger ved `yTopp`.
 */
export const RUTENETT = {
  storrelse: 48,
  x0: 11,
  y0: 37.5,
  aksetopp: 9.5,
  akseslutt: 39.5,
  xNa: 36,
  yTopp: 13,
  /** Hvor mange doseringsintervaller som er synlige samtidig. */
  synligeIntervaller: 2.5,
  /**
   * Punkter per doseringsintervall. Partall, så nåtiden alltid treffer et
   * punkt, og valgt så punktene står med nøyaktig samme avstand (0,2) også
   * etter avrundingen til tre desimaler: da går prikken og kurven i helt
   * samme takt (se `lagKurve`).
   */
  punkterPerIntervall: 50,
} as const

export type Punkt = readonly [x: number, y: number]

export interface Kurve {
  /** Punktene langs kurven, likt fordelt, fra y-aksen og ett doseringsintervall forbi «nå». */
  punkter: readonly Punkt[]
  /** Midtlinjen gjennom punktene som SVG-sti. */
  sti: string
  /** Hvor langt kurven forskyves mot venstre i løpet av én syklus: ett doseringsintervall. */
  intervallbredde: number
  /** Stiens bredde, fra y-aksen til ett intervall forbi «nå». */
  bredde: number
  /** Prikkens høyde gjennom én syklus, ett tall per punkt, likt fordelt i tid. Første og siste er like. */
  prikk: number[]
  /** Kurvens x ved y-aksen og ved «nå». */
  x0: number
  xNa: number
}

const avrund = (tall: number) => Math.round(tall * 1000) / 1000

/**
 * Stien og prikkens bane, beregnet fra modellen.
 *
 * Kurven forskyves jevnt ett intervall mot venstre per syklus og hopper så
 * tilbake; fordi kurven er periodisk med τ, ser hoppet ut som om ingenting
 * skjedde. Prikken står ved «nå» og får en høyde per punkt i stien som
 * passerer der, i samme tidstakt. Både stien og prikken går rettlinjet
 * mellom de samme punktene, så prikken ligger nøyaktig på kurven hele tiden,
 * ikke bare i punktene.
 *
 * Framtiden, alt til høyre for «nå», klippes bort av vinduet kurven glir i
 * (`Venteindikator.tsx`), og streken tegnes med `strekflate`, så ingenting
 * av framtiden når inn foran prikken.
 */
export function lagKurve(modell: Modell = MODELL, rutenett: typeof RUTENETT = RUTENETT): Kurve {
  const { x0, y0, xNa, yTopp, synligeIntervaller, punkterPerIntervall: n } = rutenett
  const intervallbredde = (xNa - x0) / synligeIntervaller
  const dt = modell.tau / n
  // Toppunktet mellom punktene finnes fint nok ved å se tett.
  const topp = Math.max(...Array.from({ length: n * 20 }, (_, i) => steadyState((i * dt) / 20, modell)))
  const y = (i: number) => avrund(y0 - (steadyState(i * dt, modell) / topp) * (y0 - yTopp))
  const x = (i: number) => avrund(x0 + (i * intervallbredde) / n)

  // Stien går fra y-aksen til ett intervall forbi «nå», så den rekker å
  // forskyves et helt intervall uten at enden kommer til syne.
  const antall = Math.round((synligeIntervaller + 1) * n)
  const punkter = Array.from({ length: antall + 1 }, (_, i): Punkt => [x(i), y(i)])
  const sti = `M${punkter.map(([px, py]) => `${px} ${py}`).join('L')}`

  // Ved «nå» står punktet nummer synligeIntervaller·n, og deretter de neste.
  const start = Math.round(synligeIntervaller * n)
  const prikk = Array.from({ length: n + 1 }, (_, k) => y(start + k))
  return { punkter, sti, intervallbredde: avrund(intervallbredde), bredde: avrund(x(antall) - x0), prikk, x0, xNa }
}

/** Kurven i appen, beregnet én gang. */
export const KURVE = lagKurve()

/**
 * Pennen streken tegnes med: en halv ellipse, dobbelt så bred som høy, som
 * bare rekker til høyre for punktet den står på. En vanlig strek rekker like
 * langt til begge sider, så der kurven stiger bratt rett etter «nå», ville
 * den ha stukket opp foran prikken selv om alt til høyre for «nå» klippes
 * bort. Med denne pennen når ingen del av framtiden til venstre for sitt
 * eget punkt.
 */
const PENN: readonly Punkt[] = Array.from({ length: 13 }, (_, i) => {
  const vinkel = ((i - 6) * Math.PI) / 12
  return [2 * Math.cos(vinkel), Math.sin(vinkel)]
})
/** Pennens halve høyde per strekbredde, valgt så streken i snitt er like tykk som strekbredden. */
export const PENN_HOYDE = 1 / 2.15

/** Det konvekse skallet rundt punktene, i fast omløpsretning (Andrews algoritme). */
function skall(punkter: Punkt[]): Punkt[] {
  const sortert = [...punkter].sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const kryss = (o: Punkt, p: Punkt, q: Punkt) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0])
  const halvdel = (rekke: Punkt[]) => {
    const kant: Punkt[] = []
    for (const p of rekke) {
      while (kant.length >= 2 && kryss(kant[kant.length - 2]!, kant[kant.length - 1]!, p) <= 0) kant.pop()
      kant.push(p)
    }
    return kant.slice(0, -1)
  }
  return [...halvdel(sortert), ...halvdel(sortert.reverse())]
}

/**
 * Streken langs punktene som en fylt flate, tegnet med `PENN` i
 * strekbredden `bredde`: ett skall rundt pennen i begge ender av hvert
 * stykke av kurven, samlet i én sti.
 */
export function strekflate(punkter: readonly Punkt[], bredde: number): string {
  const b = bredde * PENN_HOYDE
  const penn = ([x, y]: Punkt) => PENN.map(([px, py]): Punkt => [avrund(x + px * b), avrund(y + py * b)])
  return punkter
    .slice(1)
    .map((p, i) => `M${skall([...penn(punkter[i]!), ...penn(p)]).map(([x, y]) => `${x} ${y}`).join('L')}Z`)
    .join('')
}

/**
 * Bevegelsen som CSS. Bare `transform` på vanlige HTML-elementer, så
 * nettleseren kan la den gå på egen hånd, uavhengig av alt annet siden
 * gjør: ellers står figuren stille nettopp mens appen har mest å gjøre.
 *
 * Kurven (`kurve`) forskyves jevnt ett intervall i løpet av syklusen, regnet
 * i prosent av stiens egen bredde. Prikken (`prikk`) får ett nøkkelbilde per
 * punkt i stien som passerer «nå», likt fordelt i tid, i prosent av figurens
 * høyde.
 */
export function bevegelseCss(kurve: Kurve, navn: { kurve: string; prikk: string }, storrelse = RUTENETT.storrelse): string {
  const siste = kurve.prikk.length - 1
  const prosent = (del: number) => `${Number((del * 100).toFixed(5))}%`
  const bilder = kurve.prikk.map((y, k) => `${prosent(k / siste)}{transform:translateY(${prosent(y / storrelse)})}`)
  return (
    `@keyframes ${navn.kurve}{from{transform:translateX(0)}to{transform:translateX(-${prosent(kurve.intervallbredde / kurve.bredde)})}}` +
    `@keyframes ${navn.prikk}{${bilder.join('')}}`
  )
}
