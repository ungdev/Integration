import { db } from '../../prisma/db';

export const initEvent = async () => {
    const existingEvent = await db.events.findFirst();

    // Si il n'y a pas de ligne existante, insérer une nouvelle ligne
    if (!existingEvent) {
        await db.events.create({
            data: {
                pre_registration_open: false,
                shotgun_open: false,
                sdi_open: false,
                wei_open: false,
                food_open: false,
                chall_open: false,
                maker_battle_group_open: false,
            },
        });
    }
};
