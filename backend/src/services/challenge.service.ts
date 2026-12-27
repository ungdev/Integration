import { db } from '../prisma/db';
import { omitUndefined } from '../shared/utils/omitUndefined';
import * as team_service from './team.service';

// 1. Créer un challenge
export const createChallenge = async (
    title: string,
    description: string,
    category: string,
    points: number,
    created_by: number,
) => {
    return await db.challenges.create({ data: { title, description, category, points, created_by } });
};

// 2. Supprimer un challenge
export const deleteChallenge = async (challengeId: number) => {
    // Récupère le challenge depuis la base de données
    const challenge = await db.challenges.findUnique({ where: { id: challengeId } });
    if (!challenge) throw new Error('Challenge introuvable');

    await db.$transaction([
        // Supprime les validations et les points associés à ce challenge
        db.challenge_validation.deleteMany({ where: { challenge_id: challengeId } }),
        // Supprime le challenge de la base de données
        db.challenges.delete({ where: { id: challengeId } }),
    ]);

    return { message: `Challenge avec ID ${challengeId} supprimé` };
};

// 3. Récupérer tous les challenges sauf le free
export const getAllChallenges = async () => {
    return await db.challenges.findMany({ where: { id: { not: 1 } } });
};

// 4. Valider un challenge et attribuer des points
export const validateChallenge = async ({
    challengeId,
    type,
    targetId,
    validatedBy,
}: {
    challengeId: number;
    type: 'user' | 'team' | 'faction';
    targetId: number;
    validatedBy: number;
}) => {
    // 1. Récupérer le challenge
    const challenge = await db.challenges.findUnique({ where: { id: challengeId } });
    if (!challenge) throw new Error('Challenge introuvable');

    // 2. Déterminer le team_id et faction_id en fonction du type
    let target_team_id: number | null = null;
    let target_faction_id: number | null = null;

    switch (type) {
        case 'user':
            target_team_id = (await team_service.getUserTeam(targetId)) ?? null;
            target_faction_id = target_team_id ? await team_service.getTeamFaction(target_team_id) : 0;
            break;
        case 'team':
            target_faction_id = await team_service.getTeamFaction(targetId);
            if (target_faction_id === 0) throw new Error("Il n'y a pas de faction associée");
            break;
        case 'faction':
            target_faction_id = targetId;
            break;
        default:
            throw new Error('Type de challenge non valide');
    }

    // 3. Vérifier si ce challenge a déjà été validé pour cette cible
    const target =
        type === 'user'
            ? { target_user_id: targetId }
            : type === 'team'
              ? { target_team_id: targetId }
              : { target_faction_id: targetId };

    const existingValidation = await db.challenge_validation.findFirst({
        where: { challenge_id: challengeId, ...target },
    });

    if (existingValidation) {
        throw new Error('Ce challenge a déjà été validé pour cette cible');
    }

    // 4. Insérer la validation du challenge dans la base de données
    return await db.challenge_validation.create({
        data: {
            challenge_id: challengeId,
            validated_by_admin_id: validatedBy,
            validated_at: new Date(),
            points: challenge.points,
            added_by_admin_id: validatedBy,
            target_user_id: type === 'user' ? targetId : null,
            target_team_id: target_team_id ? target_team_id : type === 'team' ? targetId : null,
            target_faction_id: target_faction_id,
        },
    });
};

// 5. Ajouter ou retirer des points manuellement
export const modifyFactionPoints = async ({
    title,
    factionId,
    points,
    reason,
    adminId,
}: {
    title: string;
    factionId: number;
    points: number;
    reason: string;
    adminId: number;
    challengeId?: number; // Optional, lié au challenge pour ajouter des points à une faction spécifique
}) => {
    const newchall = await createChallenge(title, reason, 'Free', points, adminId);

    // Insérer la validation du challenge dans la base de données
    return await db.challenge_validation.create({
        data: {
            challenge_id: newchall.id,
            validated_by_admin_id: adminId,
            validated_at: new Date(),
            points: points,
            added_by_admin_id: adminId,
            target_faction_id: factionId,
        },
    });
};

export const modifyChallenge = async ({
    challengeId,
    title,
    description,
    category,
    points,
}: {
    challengeId: number;
    title?: string;
    description?: string;
    category?: string;
    points?: number;
}) => {
    // 1. Récupérer le challenge à modifier
    const challenge = await db.challenges.findUnique({ where: { id: challengeId } });
    if (!challenge) throw new Error('Challenge introuvable');

    // 2. Mettre à jour uniquement les champs renseignés
    return await db.challenges.update({
        where: { id: challengeId },
        data: omitUndefined({
            title: title || undefined,
            description: description || undefined,
            category: category || undefined,
            points,
        }),
    });
};

export const unvalidateChallenge = async ({
    challengeId,
    factionId,
    teamId,
    userId,
}: {
    challengeId: number;
    factionId: number;
    teamId?: number;
    userId?: number;
}) => {
    const validation = await db.challenge_validation.findFirst({
        where: {
            challenge_id: challengeId,
            target_faction_id: factionId,
            // Vérification de la présence de teamId et userId avant de les ajouter à la requête
            ...(teamId ? { target_team_id: teamId } : {}),
            ...(userId ? { target_user_id: userId } : {}),
        },
    });

    if (validation) {
        await db.challenge_validation.deleteMany({ where: { id: validation.id } });
    }
};

export const getValidatedChallenges = async () => {
    try {
        const validations = await db.challenge_validation.findMany({
            include: {
                challenge: { select: { title: true, category: true, description: true } },
                target_user: { select: { first_name: true, last_name: true } },
                target_team: { select: { name: true } },
                target_faction: { select: { name: true } },
            },
            orderBy: { validated_at: 'desc' },
        });

        return validations.map((validation) => ({
            challenge_id: validation.challenge_id,
            challenge_name: validation.challenge.title,
            challenge_categorie: validation.challenge.category,
            challenge_description: validation.challenge.description,
            points: validation.points,
            validated_at: validation.validated_at,
            target_user_id: validation.target_user_id,
            target_team_id: validation.target_team_id,
            target_faction_id: validation.target_faction_id,
            target_user_firstname: validation.target_user?.first_name ?? null,
            target_user_lastname: validation.target_user?.last_name ?? null,
            target_team_name: validation.target_team?.name ?? null,
            target_faction_name: validation.target_faction?.name ?? null,
        }));
    } catch (error) {
        console.error('Error retrieving validated challenges:', error);
        throw new Error('Error retrieving validated challenges');
    }
};

export const getTotalFactionPoints = async (factionId: number): Promise<number> => {
    try {
        const { _sum } = await db.challenge_validation.aggregate({
            where: { target_faction_id: factionId },
            _sum: { points: true },
        });

        return _sum.points ?? 0;
    } catch (error) {
        console.error('Erreur lors de la récupération des points de la faction:', error);
        throw new Error('Impossible de récupérer les points de la faction');
    }
};
