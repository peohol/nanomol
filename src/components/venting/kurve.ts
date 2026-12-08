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

export interface Kurve {
  /** SVG-stien, fra y-aksen og ett doseringsintervall forbi «nå». */
  sti: string
  /**
   * Hvor langt langs stien streken tegnes gjennom én syklus, ett tall per
   * punkt: til punktet som står ved «nå». Resten av stien er framtiden og
   * tegnes ikke.
   */
  strek: number[]
  /** Hvor langt kurven forskyves mot venstre i løpet av én syklus: ett doseringsintervall. */
  intervallbredde: number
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
 * Streken slutter ved prikken: den tegnes bare så langt langs stien som til
 * punktet ved «nå». En klippekant ville ikke vært nok, fordi bredden på
 * streken rett etter «nå» ville stukket fram der kurven stiger bratt.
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
  const punkter = Array.from({ length: antall + 1 }, (_, i) => `${x(i)} ${y(i)}`)
  const sti = `M${punkter.join('L')}`
  const lengdeTil = [0]
  for (let i = 1; i <= antall; i++) lengdeTil.push(lengdeTil[i - 1]! + Math.hypot(x(i) - x(i - 1), y(i) - y(i - 1)))

  // Ved «nå» står punktet nummer synligeIntervaller·n, og deretter de neste.
  const start = Math.round(synligeIntervaller * n)
  const prikk = Array.from({ length: n + 1 }, (_, k) => y(start + k))
  const strek = Array.from({ length: n + 1 }, (_, k) => avrund(lengdeTil[start + k]!))
  return { sti, strek, intervallbredde: avrund(intervallbredde), prikk, x0, xNa }
}

/** Kurven i appen, beregnet én gang. */
export const KURVE = lagKurve()

/**
 * Bevegelsen som CSS: ett nøkkelbilde per punkt i stien som passerer «nå»,
 * likt fordelt i tid. Kurven forskyves og tegnes til «nå» (`kurve`), og
 * prikken flyttes til kurvens høyde der (`prikk`).
 */
export function bevegelseCss(kurve: Kurve, navn: { kurve: string; prikk: string }): string {
  const siste = kurve.prikk.length - 1
  const bilder = (bilde: (k: number) => string) =>
    kurve.prikk.map((_, k) => `${avrund((k / siste) * 100)}%{${bilde(k)}}`).join('')
  const forskyvning = (k: number) => avrund((-k / siste) * kurve.intervallbredde)
  return (
    `@keyframes ${navn.kurve}{${bilder((k) => `transform:translateX(${forskyvning(k)}px);stroke-dasharray:${kurve.strek[k]}px 999px`)}}` +
    `@keyframes ${navn.prikk}{${bilder((k) => `transform:translateY(${kurve.prikk[k]}px)`)}}`
  )
}
