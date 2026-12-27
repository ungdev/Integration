/** Cherche un NaN dans une valeur, y compris dans les objets et tableaux imbriqués. */
export const containsNaN = (value: unknown): boolean => {
    if (typeof value === 'number') return Number.isNaN(value);
    if (value instanceof Date || typeof value !== 'object' || value === null) return false;

    return Object.values(value).some(containsNaN);
};
