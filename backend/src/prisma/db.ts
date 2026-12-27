import { PrismaPg } from '@prisma/adapter-pg';
import { postgres_db, postgres_host, postgres_password, postgres_port, postgres_user } from '../shared/secrets/secrets';
import { containsNaN } from '../shared/utils/containsNaN';
import { PrismaClient } from './build/client';

const connectionString = `postgresql://${postgres_user}:${postgres_password}@${postgres_host}:${postgres_port}/${postgres_db}`;

export const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    // Des contrôleurs renvoient le message d'erreur au client : ne pas y inclure d'extrait du code source
    errorFormat: 'minimal',
}).$extends({
    query: {
        $allModels: {
            // Prisma convertit NaN en NULL sans erreur : un identifiant invalide filtrerait (ou écrirait) des NULL
            $allOperations: ({ model, operation, args, query }) => {
                if (containsNaN(args)) throw new Error(`Valeur numérique invalide (NaN) dans ${model}.${operation}`);
                return query(args);
            },
        },
    },
});
