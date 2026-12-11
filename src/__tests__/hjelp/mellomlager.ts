/**
 * Mellomlageret og den felles dørklokkekanalen (#898) lever i modulene, som i
 * appen mellom to sider. Mellom testene i en fil tømmes de, så en test ikke
 * ser det en annen hentet, og en kanal fra en annen test ikke tar ringingene.
 * Importeres etter `vi.mock`, så det er de samme modulene som flatene bruker.
 */
export async function nullstillMellomlageret(): Promise<void> {
  const [{ tomMellomlageret }, { stoppKanalene }] = await Promise.all([import('../../personal/kalender/mellomlager'), import('../../personal/kalender/klokke')])
  tomMellomlageret()
  stoppKanalene()
}
