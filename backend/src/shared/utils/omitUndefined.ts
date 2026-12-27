/**
 * Retire les clés `undefined` d'un objet avant une écriture Prisma.
 *
 * `strictUndefinedChecks` rejette tout `undefined` explicite : c'est voulu dans un `where`,
 * mais dans un `data` un champ absent doit simplement garder sa valeur (ou son défaut) en base.
 */
export const omitUndefined = <T extends object>(data: T): T =>
    Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as T;
