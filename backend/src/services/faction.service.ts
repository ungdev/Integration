import { db } from '../prisma/db';

export const getFactions = async () => {
    const factions = await db.factions.findMany();

    return factions.map(({ id, name, description }) => ({ factionId: id, name, description }));
};

export const getFaction = async (factionId: number) => {
    const faction = await db.factions.findUnique({ where: { id: factionId } });
    if (!faction) return undefined;

    return { factionId: faction.id, name: faction.name, description: faction.description };
};

export const createFaction = async (factionName: string) => {
    return await db.factions.create({ data: { name: factionName } });
};

export const deleteFaction = async (factionId: number) => {
    await db.factions.deleteMany({ where: { id: factionId } });
};
