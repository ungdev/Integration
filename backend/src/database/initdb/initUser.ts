import { db } from '../../prisma/db';
import { hashPassword } from '../../services/auth.service';
import { email_password } from '../../shared/secrets/secrets';

export const initUser = async () => {
    const existingUser = await db.users.findFirst();

    // Si il n'y a pas de ligne existante, insérer une nouvelle ligne
    if (!existingUser) {
        const hashedPassword = await hashPassword(email_password);

        await db.users.create({
            data: {
                first_name: 'Integration UTT',
                last_name: 'Integration UTT',
                email: 'integration@utt.fr',
                majeur: true,
                password: hashedPassword,
                permission: 'Admin',
            },
        });
    }
};
