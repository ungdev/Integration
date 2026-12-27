import { db } from '../prisma/db';

/**
 * Créer une réservation de tente entre 2 utilisateurs.
 */
export const createTent = async (userId1: number, userId2: number) => {
    if (userId1 === userId2) {
        throw new Error('Impossible de réserver une tente avec soi-même.');
    }

    // Vérifier si l'un des deux a déjà une tente
    const existing = await db.user_tent.findFirst({
        where: {
            OR: [{ user_id_1: { in: [userId1, userId2] } }, { user_id_2: { in: [userId1, userId2] } }],
        },
    });

    if (existing) {
        throw new Error('Un des utilisateurs a déjà une tente.');
    }

    return await db.user_tent.create({ data: { user_id_1: userId1, user_id_2: userId2 } });
};

/**
 * Annuler une tente (par l'un ou l'autre des utilisateurs).
 */
export const cancelTent = async (userId1: number) => {
    return await db.user_tent.deleteMany({ where: { OR: [{ user_id_1: userId1 }, { user_id_2: userId1 }] } });
};

/**
 * Récupérer la tente d'un utilisateur.
 */
export const getTentByUser = async (userId: number) => {
    return await db.user_tent.findMany({ where: { OR: [{ user_id_1: userId }, { user_id_2: userId }] } });
};

/**
 * Récupérer toutes les tentes (avec infos des 2 utilisateurs).
 */
export const getAllTents = async () => {
    const userSelect = { first_name: true, last_name: true, email: true, majeur: true } as const;
    const tents = await db.user_tent.findMany({
        include: { user_1: { select: userSelect }, user_2: { select: userSelect } },
    });

    return tents.map(({ user_id_1, user_id_2, user_1, user_2, confirmed }) => ({
        user1_id: user_id_1,
        user2_id: user_id_2,
        user1_first_name: user_1.first_name,
        user1_last_name: user_1.last_name,
        user1_email: user_1.email,
        user1_majeur: user_1.majeur,
        user2_first_name: user_2.first_name,
        user2_last_name: user_2.last_name,
        user2_email: user_2.email,
        user2_majeur: user_2.majeur,
        confirmed,
    }));
};

/**
 * Met à jour la confirmation(avec infos des 2 utilisateurs).
 */
export const toggleTentConfirmation = async (userId1: number, userId2: number, confirmed: boolean) => {
    if (userId1 === userId2) {
        throw new Error('Les deux utilisateurs doivent être différents.');
    }

    const { count } = await db.user_tent.updateMany({
        where: {
            OR: [
                { user_id_1: userId1, user_id_2: userId2 },
                { user_id_1: userId2, user_id_2: userId1 },
            ],
        },
        data: { confirmed },
    });

    if (count === 0) {
        throw new Error("La tente entre ces deux utilisateurs n'existe pas.");
    }

    return { success: true, message: confirmed ? 'Tente validée.' : 'Tente invalidée.' };
};
