/**
 * Feilen når en handling hører til en annen konto enn den som er logget inn
 * i fanen nå (`kontobundet.ts`, `chatvarsler/enhet.ts`): den er ikke utført.
 */
export const ANNEN_KONTO = 'Du er ikke lenger logget inn som den som gjorde valget, så det er ikke lagret.'

export class AnnenKonto extends Error {
  constructor() {
    super(ANNEN_KONTO)
    this.name = 'AnnenKonto'
  }
}
