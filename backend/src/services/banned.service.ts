import { db } from '../prisma/db';

export const addBanned = async (email: string) => {
    const user = await db.users.findUnique({ where: { email }, select: { id: true } });

    if (user) {
        // Les autres tables liées à l'utilisateur sont supprimées en CASCADE
        // TODO: à simplifier une fois que tous les éléments en db seront en CASCADE
        await db.bus_attribution.deleteMany({ where: { user_id: user.id } });
        await db.challenge_validation.deleteMany({ where: { target_user_id: user.id } });
        await db.registration_tokens.deleteMany({ where: { user_id: user.id } });
        await db.users.delete({ where: { id: user.id } });
    }

    const [banned] = await db.banned_addresses.createManyAndReturn({ data: { email }, skipDuplicates: true });

    return banned ?? null;
};

export const removeBanned = async (id: number) => {
    const banned = await db.banned_addresses.findUnique({ where: { id } });
    if (!banned) return null;

    await db.banned_addresses.deleteMany({ where: { id } });
    return banned;
};

export const getAllBanned = async () => {
    return await db.banned_addresses.findMany();
};

export const getBannedByEmail = async (email: string) => {
    return await db.banned_addresses.findUnique({ where: { email } });
};
