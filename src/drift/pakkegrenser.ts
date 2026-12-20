import type { Pakkegrense } from './pakkekontroll'

/**
 * Hvor mye kode nettleseren høyst skal måtte hente for de delene av appen som
 * avgjør hvor fort den kommer opp, komprimert (gzip). Byggingen stopper når en
 * grense brytes (`vite.config.ts`, `pakkekontroll`).
 *
 * Grensene ligger et par prosent over det bygget er i dag, så vanlig arbeid
 * får plass, men ikke et bibliotek eller en datafil som havner i feil pakke.
 * Brytes en grense: hent det nye først når det trengs (`senere`), eller hev
 * grensen her og si hvorfor i PR-en. Blir en del vesentlig mindre, senkes
 * grensen i samme PR, så gevinsten ikke spises opp i det stille.
 */
export const PAKKEGRENSER: readonly Pakkegrense[] = [
  // Det alle henter før innlogging, og hver gang appen åpnes.
  { navn: 'Inngangen (før innlogging)', modul: 'src/main.tsx', gzip: 160 * 1024 },
  // Resten av det som må til før forsiden kan vises.
  { navn: 'Hoveddelen (etter innlogging)', modul: 'src/App.tsx', utenom: 'src/main.tsx', gzip: 236 * 1024 },
  // Tillegget når en fagside åpnes: siden og forbindelsesdataene. Redigeringsverktøyet skal ikke være med.
  { navn: 'Fagsiden (tillegget når den åpnes)', modul: 'src/components/stoffside/Stoffside.tsx', utenom: 'src/App.tsx', gzip: 95 * 1024 },
]
