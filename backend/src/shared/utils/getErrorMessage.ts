// À part des contrôleurs : `Error` y désigne le helper HTTP de `responses.ts`, pas la classe native
export const getErrorMessage = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback;
