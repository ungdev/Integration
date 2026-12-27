/** Comme `Number()`, mais une valeur vide donne NaN (rejeté par le client Prisma) au lieu de 0. */
export const toNumber = (value: unknown): number =>
    value === null || (typeof value === 'string' && value.trim() === '') ? NaN : Number(value);
