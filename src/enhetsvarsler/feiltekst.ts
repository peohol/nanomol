/** Teksten som vises for en feil: meldingen, eller en generell tekst. Brukes også før innlogging (`Uavklartevarsler`). */
const UVENTET = 'Noe gikk galt. Prøv igjen.'

export const feiltekst = (aarsak: unknown): string => (aarsak instanceof Error && aarsak.message ? aarsak.message : UVENTET)
