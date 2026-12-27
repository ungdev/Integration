import fs from 'fs';
import Papa from 'papaparse';
import type { ConcurrentPermanencesEmailData, PermanenceEmailData } from '../types/email';
import type { ConcurrentPermanenceNotification, CsvPermanence, Notification } from '../types/permanence';
import { db } from '../prisma/db';
import {
    AlreadyRegisteredError,
    PermanenceClosedError,
    PermanenceFullError,
    PermanenceNotFoundError,
    RegisterDeadlineError,
    UnauthorizedError,
    UnregisterDeadlineError,
} from '../errors/permanence.error';
import { Prisma } from '../prisma/build/client';
import { email_from } from '../shared/secrets/secrets';
import { omitUndefined } from '../shared/utils/omitUndefined';
import { generateEmailHtml, sendEmail } from './email.service';

// Attente et durée max des transactions qui verrouillent une table : au-delà des valeurs par défaut de Prisma
// (2s / 5s), pour que les inscriptions simultanées fassent la queue au lieu d'échouer.
const lockingTransactionOptions = { maxWait: 30_000, timeout: 60_000 };

const userSelect = { id: true, first_name: true, last_name: true, email: true } as const;

export const getPermanenceById = async (permId: number) => {
    const permanence = await db.permanences.findUnique({ where: { id: permId } });
    if (!permanence) throw new PermanenceNotFoundError('Permanence introuvable');
    return permanence;
};

// ➕ S'inscrire à une permanence
export const registerUserToPermanence = async (userId: number, permId: number) => {
    try {
        // Vérifications légères (sans verrouillage)
        const user = await db.users.findUnique({ where: { id: userId } });
        if (!user || (user.permission !== 'Student' && user.permission !== 'Admin')) {
            throw new UnauthorizedError('Unauthorized');
        }

        const permanence = await getPermanenceById(permId);

        if (!permanence.is_open) throw new PermanenceClosedError('Permanence not open');

        const limitDate = new Date(String(permanence.start_at).replace(/Z$/, ''));
        const now = new Date();

        if (now > limitDate) {
            throw new RegisterDeadlineError('Too late to register');
        }

        if (permanence.capacity == 0) {
            throw new PermanenceFullError('Permanence full');
        }

        // Transaction avec verrouillage de table complet
        await db.$transaction(async (tx) => {
            // 1. VERROUILLAGE COMPLET de la table permanences
            await tx.$executeRaw`LOCK TABLE permanences IN EXCLUSIVE MODE`;

            // 2. UPDATE atomique avec condition - décrémente seulement si capacity > 0
            const { count } = await tx.permanences.updateMany({
                where: { id: permId, capacity: { gt: 0 } },
                data: { capacity: { decrement: 1 } },
            });

            // 3. Si aucune ligne modifiée = pas de place disponible
            if (count === 0) {
                throw new PermanenceFullError('Permanence full');
            }

            // 4. Insérer l'utilisateur (seulement si l'UPDATE a réussi)
            await tx.user_permanences.create({ data: { user_id: userId, permanence_id: permId } });
        }, lockingTransactionOptions);
    } catch (error) {
        // P2002 : violation d'une contrainte d'unicité, l'utilisateur est déjà inscrit
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new AlreadyRegisteredError('Already registered');
        }
        // Re-lancer les autres erreurs
        throw error;
    }
};

// ❌ Se désinscrire d'une permanence
export const unregisterUserFromPermanence = async (userId: number, permId: number) => {
    const permanence = await getPermanenceById(permId);
    const now = new Date();
    const limitDate = new Date(permanence.start_at);
    limitDate.setDate(limitDate.getDate() - 1);

    if (now > limitDate) throw new UnregisterDeadlineError('Too late to unregister');

    // Désinscrire l'utilisateur
    await db.user_permanences.deleteMany({ where: { user_id: userId, permanence_id: permId } });

    await modifyPermCap(permId, 1);
};

// 🔎 Voir toutes les permanences ouvertes
export const listOpenPermanences = async () => {
    return await db.permanences.findMany({ where: { is_open: true }, orderBy: { start_at: 'asc' } });
};

// ➕ Créer une permanence
export const createPermanence = async (
    name: string,
    description: string,
    location: string,
    start_at: Date,
    end_at: Date,
    capacity: number,
    difficulty: number,
    respoId: number,
) => {
    // Étape 1 : Création de la permanence
    const newPermanence = await db.permanences.create({
        data: omitUndefined({
            name,
            description,
            location,
            start_at,
            end_at,
            capacity,
            is_open: false,
            difficulty,
        }),
    });

    // Étape 2 : Ajout du responsable
    if (respoId) {
        await db.respo_permanences.create({ data: { user_id: respoId, permanence_id: newPermanence.id } });
    }
};

export const deletePermanence = async (permId: number) => {
    // Les inscriptions et les responsables associés sont supprimés en CASCADE
    await db.permanences.deleteMany({ where: { id: permId } });
};

export const updatePermanence = async (
    permId: number,
    name: string,
    description: string,
    location: string,
    start_at: Date,
    end_at: Date,
    capacity: number,
    difficulty: number,
    respoId: number,
) => {
    // Étape 1 : Mise à jour de la permanence
    await db.permanences.updateMany({
        where: { id: permId },
        data: { name, description, location, start_at, end_at, capacity, is_open: false, difficulty },
    });

    // Étape 2 : Suppression des anciens responsables (si nécessaire)
    await db.respo_permanences.deleteMany({ where: { permanence_id: permId } });

    // Étape 3 : Ajout du nouveau responsable
    if (respoId) {
        await db.respo_permanences.create({ data: { user_id: respoId, permanence_id: permId } });
    }
};

// Ouvrir une permanence (Admin action)
export const openPermanence = async (permId: number) => {
    await db.permanences.updateMany({ where: { id: permId }, data: { is_open: true } });
};

// Fermer une permanence (Admin action)
export const closePermanence = async (permId: number) => {
    await db.permanences.updateMany({ where: { id: permId }, data: { is_open: false } });
};

// Modifier la capacité de la permanence
export const modifyPermCap = async (permId: number, factor: number) => {
    const perm = await getPermanenceById(permId);
    const newPermCap = Number(perm.capacity) + factor;

    if (newPermCap < 0) throw new Error('Invalid capacity');

    await db.permanences.updateMany({ where: { id: permId }, data: { capacity: newPermCap } });
};

// Voir ses permanences
export const getMyPermanences = async (userId: number) => {
    const userPerms = await db.user_permanences.findMany({
        where: { user_id: userId },
        select: {
            permanence: {
                select: {
                    id: true,
                    name: true,
                    start_at: true,
                    end_at: true,
                    location: true,
                    respo_permanences: { select: { user: { select: userSelect } } },
                },
            },
        },
    });

    return userPerms.map(({ permanence: { respo_permanences, ...perm } }) => {
        const respo = respo_permanences[0]?.user;

        return {
            ...perm,
            respo: respo
                ? { id: respo.id, firstName: respo.first_name, lastName: respo.last_name, email: respo.email }
                : null,
        };
    });
};

export const getAllPermanences = async () => {
    const perms = await db.permanences.findMany({
        include: { respo_permanences: { select: { user: { select: userSelect } } } },
    });

    return perms.map(({ respo_permanences, ...perm }) => {
        const respo = respo_permanences[0]?.user;

        return {
            ...perm,
            respo: respo
                ? { userId: respo.id, firstName: respo.first_name, lastName: respo.last_name, email: respo.email }
                : null,
        };
    });
};

export const getUsersInPermanence = async (permId: number) => {
    const registrations = await db.user_permanences.findMany({
        where: { permanence_id: permId },
        select: { claimed: true, user: { select: userSelect } },
    });

    return registrations.map(({ claimed, user }) => ({
        userId: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        claimed,
    }));
};

export const addUserToPermanence = async (userId: number, permId: number) => {
    await db.user_permanences.create({ data: { user_id: userId, permanence_id: permId } });

    await modifyPermCap(permId, -1);
};

export const removeUserToPermanence = async (userId: number, permId: number) => {
    await db.user_permanences.deleteMany({ where: { user_id: userId, permanence_id: permId } });

    await modifyPermCap(permId, 1);
};

export const getAllPermanencesWithUsers = async () => {
    const permanences = await getAllPermanences();
    const registrations = await db.user_permanences.findMany({
        select: { permanence_id: true, claimed: true, user: { select: userSelect } },
    });

    return permanences.map((permanence) => ({
        ...permanence,
        users: registrations
            .filter((registration) => registration.permanence_id === permanence.id)
            .map(({ claimed, user }) => ({ ...user, claimed })),
    }));
};

export const importPermanencesFromCSV = async (filePath: string): Promise<void> => {
    const fileContent = fs.readFileSync(filePath, 'utf8');

    const { data, errors } = Papa.parse<CsvPermanence>(fileContent, {
        header: true,
        skipEmptyLines: true,
    });

    if (errors.length > 0) {
        console.error('CSV parsing errors:', errors);
        throw new Error('Erreur lors du parsing du CSV.');
    }

    const parsedData = data.map((r) => ({
        name: r.name,
        description: r.description,
        location: r.location,
        start_at: new Date(r.start_at),
        end_at: new Date(r.end_at),
        capacity: parseInt(r.capacity, 10),
        difficulty: parseInt(r.difficulty, 10),
        is_open: false,
    }));

    await db.permanences.createMany({ data: parsedData });
};

export const isUserRespoOfPermanence = async (userId: number): Promise<boolean> => {
    const respo = await db.respo_permanences.findFirst({ where: { user_id: userId } });

    return respo !== null;
};

export const getPermanenceDetailsForRespo = async (respoId: number) => {
    // Permanences dont il est respo, avec leurs membres
    const permanences = await db.permanences.findMany({
        where: { respo_permanences: { some: { user_id: respoId } } },
        include: { user_permanences: { select: { claimed: true, user: { select: userSelect } } } },
    });

    if (permanences.length === 0) throw new Error('Pas de permanences');

    return permanences.map(({ user_permanences, ...permanence }) => ({
        permanence,
        members: user_permanences.map(({ claimed, user }) => ({ ...user, claimed })),
    }));
};

export const claimMember = async (userId: number, permId: number, claimed: boolean) => {
    await db.user_permanences.updateMany({ where: { user_id: userId, permanence_id: permId }, data: { claimed } });
};

const getPermanencesWithMembers = async (permanenceIds: number[]): Promise<Notification[]> => {
    const permanences = await db.permanences.findMany({
        where: { id: { in: permanenceIds } },
        include: { user_permanences: { select: { user: { select: userSelect } } } },
        orderBy: { start_at: 'asc' },
    });

    return permanences.map(({ user_permanences, ...permanence }) => ({
        permanence,
        members: user_permanences.map(({ user }) => ({
            id: user.id,
            firstName: user.first_name,
            lastName: user.last_name,
            email: user.email,
        })),
    }));
};

export const getDailyNotifications = async (): Promise<Notification[]> => {
    const permanences = await db.$queryRaw<{ id: number }[]>`
        SELECT id FROM permanences
        WHERE start_at >= CURRENT_DATE + INTERVAL '1 day'
            AND start_at < CURRENT_DATE + INTERVAL '2 day'
    `;

    return getPermanencesWithMembers(permanences.map(({ id }) => id));
};

export const getHourlyNotifications = async (): Promise<Notification[]> => {
    const permanences = await db.$queryRaw<{ id: number }[]>`
        SELECT id FROM permanences
        WHERE start_at >= now() + INTERVAL '1 hour'
            AND start_at < now() + INTERVAL '1 hour 5 minutes'
    `;

    return getPermanencesWithMembers(permanences.map(({ id }) => id));
};

const findConcurrentItems = <T>(
    items: T[],
    getStartAt: (item: T) => Date | null,
    getEndAt: (item: T) => Date | null,
): T[] => {
    const concurrentItems = new Set<T>();

    for (let firstIndex = 0; firstIndex < items.length; firstIndex += 1) {
        const first = items[firstIndex];
        const firstStartAt = getStartAt(first);
        const firstEndAt = getEndAt(first);
        if (!firstStartAt || !firstEndAt) continue;

        for (let secondIndex = firstIndex + 1; secondIndex < items.length; secondIndex += 1) {
            const second = items[secondIndex];
            const secondStartAt = getStartAt(second);
            const secondEndAt = getEndAt(second);
            if (!secondStartAt || !secondEndAt) continue;

            if (firstStartAt < secondEndAt && secondStartAt < firstEndAt) {
                concurrentItems.add(first);
                concurrentItems.add(second);
            }
        }
    }

    return items.filter((item) => concurrentItems.has(item));
};

export const getConcurrentPermanenceNotifications = async (): Promise<ConcurrentPermanenceNotification[]> => {
    const users = await db.users.findMany({
        where: { user_permanences: { some: {} } },
        select: { id: true, email: true, user_permanences: { select: { permanence: true } } },
    });

    return users.flatMap(({ id: userId, email, user_permanences }) => {
        if (!email) return [];

        const permanences = user_permanences.map(({ permanence }) => permanence);
        const concurrentPermanences = findConcurrentItems(
            permanences,
            (permanence) => permanence.start_at,
            (permanence) => permanence.end_at,
        );
        return concurrentPermanences.length > 0 ? [{ userId, email, permanences: concurrentPermanences }] : [];
    });
};

export const getConcurrentPermanencesStatus = async (userId: number) => {
    const permanences = await db.permanences.findMany({
        where: { user_permanences: { some: { user_id: userId } } },
    });

    const concurrentPermanences = findConcurrentItems(
        permanences,
        (permanence) => permanence.start_at,
        (permanence) => permanence.end_at,
    );

    return {
        concurrentPermanences: concurrentPermanences.length > 0,
        permanences: concurrentPermanences,
    };
};

export const purgeConcurrentPermanences = async () => {
    return db.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE user_permanences IN EXCLUSIVE MODE`;

        const registrations = await tx.user_permanences.findMany({
            include: { permanence: { select: { start_at: true, end_at: true, difficulty: true } } },
        });

        const registrationsByUser = new Map<number, typeof registrations>();
        for (const registration of registrations) {
            const userRegistrations = registrationsByUser.get(registration.user_id) ?? [];
            userRegistrations.push(registration);
            registrationsByUser.set(registration.user_id, userRegistrations);
        }

        let removedRegistrations = 0;
        let affectedUsers = 0;

        for (const [userId, userRegistrations] of registrationsByUser) {
            let removedForUser = false;

            while (true) {
                const conflictingRegistrations = findConcurrentItems(
                    userRegistrations,
                    (registration) => registration.permanence.start_at,
                    (registration) => registration.permanence.end_at,
                );

                if (conflictingRegistrations.length === 0) break;

                const lowestDifficulty = Math.min(
                    ...conflictingRegistrations.map((registration) => registration.permanence.difficulty ?? 0),
                );
                const lowestDifficultyRegistrations = conflictingRegistrations.filter(
                    (registration) => (registration.permanence.difficulty ?? 0) === lowestDifficulty,
                );
                const permanenceToRemove =
                    lowestDifficultyRegistrations[Math.floor(Math.random() * lowestDifficultyRegistrations.length)];

                await tx.user_permanences.deleteMany({
                    where: { user_id: userId, permanence_id: permanenceToRemove.permanence_id },
                });
                await tx.permanences.updateMany({
                    where: { id: permanenceToRemove.permanence_id },
                    data: { capacity: { increment: 1 } },
                });

                const registrationIndex = userRegistrations.indexOf(permanenceToRemove);
                userRegistrations.splice(registrationIndex, 1);
                removedRegistrations += 1;
                removedForUser = true;
            }

            if (removedForUser) affectedUsers += 1;
        }

        return { removedRegistrations, affectedUsers };
    }, lockingTransactionOptions);
};

export const sendNotifications = async (notifications: Notification[]) => {
    for (const notification of notifications) {
        const permanenceEmailData: PermanenceEmailData = {
            permName: notification.permanence.name,
            permBeginDate: new Intl.DateTimeFormat('fr-FR', {
                day: '2-digit',
                month: 'long',
            }).format(new Date(notification.permanence.start_at.getTime() + 2 * 3600000)),
            permBeginHour: new Intl.DateTimeFormat('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
            }).format(new Date(notification.permanence.start_at.getTime() + 2 * 3600000)),
            permEndDate: new Intl.DateTimeFormat('fr-FR', {
                day: '2-digit',
                month: 'long',
            }).format(new Date(notification.permanence.end_at.getTime() + 2 * 3600000)),
            permEndHour: new Intl.DateTimeFormat('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
            }).format(new Date(notification.permanence.end_at.getTime() + 2 * 3600000)),
            permLocation: notification.permanence.location,
            permDescription: notification.permanence.description,
        };
        const subject = `[RAPPEL] Permanence - ${notification.permanence.name}`;

        const htmlEmail = generateEmailHtml('templateNotifyPermanenceReminder', permanenceEmailData);

        for (const member of notification.members) {
            try {
                const emailOptions = {
                    from: email_from,
                    to: [member.email],
                    subject: subject,
                    text: '',
                    html: htmlEmail,
                };

                await sendEmail(emailOptions);
            } catch (err) {
                console.error(err);
            }
        }
    }
};

export const sendConcurrentPermanenceNotifications = async (notifications: ConcurrentPermanenceNotification[]) => {
    for (const notification of notifications) {
        try {
            const permanenceEmailData: ConcurrentPermanencesEmailData = {
                permanences: notification.permanences.map((permanence) => ({
                    name: permanence.name,
                    startAt: new Intl.DateTimeFormat('fr-FR', {
                        day: '2-digit',
                        month: 'long',
                        hour: '2-digit',
                        minute: '2-digit',
                    }).format(new Date(permanence.start_at.getTime() + 2 * 3600000)),
                    endAt: new Intl.DateTimeFormat('fr-FR', {
                        day: '2-digit',
                        month: 'long',
                        hour: '2-digit',
                        minute: '2-digit',
                    }).format(new Date(permanence.end_at.getTime() + 2 * 3600000)),
                    location: permanence.location,
                })),
            };

            await sendEmail({
                from: email_from,
                to: [notification.email],
                subject: '[ATTENTION] Permanences concurrentes',
                text: 'Certaines de vos permanences se chevauchent.',
                html: generateEmailHtml('templateNotifyConcurrentPermanences', permanenceEmailData),
            });
        } catch (error) {
            console.error(`Erreur lors de l'envoi du conflit de permanences a ${notification.email}`, error);
        }
    }
};
