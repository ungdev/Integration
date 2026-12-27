import { db } from '../../prisma/db';

export const initChallenge = async () => {
    const existingChall = await db.challenges.findFirst();

    // Si il n'y a pas de ligne existante, insérer une nouvelle ligne
    if (!existingChall) {
        await db.challenges.create({
            data: {
                title: 'Free',
                description: 'Chalenge de réfrence pour les points gratuits',
                category: 'Free',
                points: 0,
                created_by: 1,
            },
        });
    }
};
