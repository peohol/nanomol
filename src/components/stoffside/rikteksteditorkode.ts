import { senere } from '../../oppdatering/senere'

/**
 * Rikteksteditoren som kode som hentes når den trengs (`senere`), og ikke
 * noe mer: appen forhåndslaster den herfra (`App.tsx`) uten å dra med seg
 * plassen den står på mens den hentes (`Rikteksteditorlast.tsx`), som viser
 * teksten med lesevisningen og hører hjemme i pakkene med skjemaene.
 */
export const Rikteksteditor = senere(() => import('./Rikteksteditor'), 'Rikteksteditor')
