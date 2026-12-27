import { db } from '../prisma/db';
import { omitUndefined } from '../shared/utils/omitUndefined';
import * as user_service from '../services/user.service';
import type { StudentRow, TeamMemberRow, TeamRow, TeamAssignmentNotification } from '../types/team';
import sendEmailToNewAssignedStudents from './team/email.team';
import assignUsersToTeams from './team/assignation.team';

export const createTeam = async (teamName: string, members: number[]) => {
    const newTeam = await db.teams.create({
        data: { name: teamName, user_teams: { create: members.map((userId) => ({ user_id: userId })) } },
    });

    return [newTeam];
};

export const createTeamLight = async (teamName: string, factionId?: number) => {
    const newTeam = await db.teams.create({
        data: {
            ...omitUndefined({ name: teamName }),
            ...(factionId ? { team_faction: { create: { faction_id: factionId } } } : {}),
        },
    });

    return [{ teamId: newTeam.id }];
};

export const getUserTeam = async (userId: number) => {
    const userTeam = await db.user_teams.findFirst({ where: { user_id: userId } });

    return userTeam?.team_id;
};

export const getUserTeamDisplayInfos = async (userId: number) => {
    const teamFaction = await db.team_faction.findFirst({
        where: { team: { user_teams: { some: { user_id: userId } } } },
        include: { team: true, faction: true },
    });
    if (!teamFaction) return undefined;

    const { team, faction } = teamFaction;
    return {
        id: team.id,
        name: team.name,
        faction_id: faction.id,
        faction_name: faction.name,
        social_link: team.social_link,
    };
};

export const getTeams = async () => {
    const teams = await db.teams.findMany();

    return teams.map(({ id, name, description, type, social_link, ri_compatible }) => ({
        teamId: id,
        name,
        description,
        type,
        socialLink: social_link,
        riCompatible: ri_compatible,
    }));
};

export const getTeamsAll = async () => {
    const teams = await db.teams.findMany({ include: { team_faction: { select: { faction: true } } } });

    return teams.map(({ team_faction, ...team }) => {
        const faction = team_faction[0]?.faction;

        return {
            ...team,
            teamFaction: faction
                ? { factionId: faction.id, name: faction.name, description: faction.description }
                : undefined,
        };
    });
};

export const modifyTeam = async (
    teamID: number,
    teamMembers: number[],
    factionID: number,
    socialLink: string,
    name?: string,
    type?: string,
) => {
    // 1. Mise à jour des champs de l'équipe
    await db.teams.updateMany({
        where: { id: teamID },
        data: omitUndefined({ name, type, social_link: socialLink }),
    });

    // 2. Mise à jour des membres de l'équipe (remplace les anciens)
    await db.$transaction([
        db.user_teams.deleteMany({ where: { team_id: teamID } }),
        db.user_teams.createMany({ data: teamMembers.map((userID) => ({ user_id: userID, team_id: teamID })) }),
    ]);

    // 3. Mise à jour de la faction (remplace la relation précédente)
    if (factionID !== undefined) {
        await db.$transaction([
            // Supprimer l'ancienne relation
            db.team_faction.deleteMany({ where: { team_id: teamID } }),
            // Ajouter la nouvelle (sans factionID, l'équipe n'a plus de faction)
            ...(factionID ? [db.team_faction.create({ data: { team_id: teamID, faction_id: factionID } })] : []),
        ]);
    }

    // 4. Retour de la team modifiée
    return await db.teams.findUnique({ where: { id: teamID } });
};

export const getTeamUsers = async (teamId: number) => {
    const members = await db.user_teams.findMany({
        where: { team_id: teamId },
        select: {
            user: { select: { id: true, first_name: true, last_name: true, email: true, permission: true } },
        },
    });

    return members.map(({ user }) => ({
        userId: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        permission: user.permission,
    }));
};

export const getAllTeamsWithUsers = async () => {
    // Uniquement les équipes qui ont une faction et au moins un membre
    const teams = await db.teams.findMany({
        where: { user_teams: { some: {} }, team_faction: { some: {} } },
        include: {
            team_faction: { select: { faction: { select: { name: true } } } },
            user_teams: {
                select: {
                    user: {
                        select: { id: true, first_name: true, last_name: true, discord_id: true, permission: true },
                    },
                },
            },
        },
    });

    return teams.map((team) => ({
        id: team.id,
        name: team.name,
        type: team.type,
        faction: team.team_faction[0].faction.name,
        users: team.user_teams.map(({ user }) => ({
            id: user.id,
            firstName: user.first_name,
            lastName: user.last_name,
            discordId: user.discord_id,
            permission: user.permission,
        })),
    }));
};

export const getTeamFaction = async (teamId: number) => {
    const teamFaction = await db.team_faction.findFirst({ where: { team_id: teamId } });

    return teamFaction?.faction_id ?? 0;
};

export const deleteTeam = async (teamID: number) => {
    const team = await db.teams.findUnique({ where: { id: teamID } });

    // Si aucune équipe ne correspond, on retourne une erreur
    if (!team) {
        throw new Error('Équipe non trouvée.');
    }

    // Les relations avec les utilisateurs et la faction sont supprimées en CASCADE
    await db.$transaction([
        db.team_shotgun.deleteMany({ where: { team_id: teamID } }),
        db.teams.delete({ where: { id: teamID } }),
    ]);

    return team; // Retourne les informations de l'équipe supprimée
};

export const getUsersWithTeam = async () => {
    try {
        const userTeams = await db.user_teams.findMany();

        return userTeams.map(({ user_id, team_id }) => ({ userId: user_id, teamId: team_id }));
    } catch (err) {
        console.error('Erreur lors de la récupération des utilisateurs possédant une team ', err);
        throw new Error('Erreur de base de données');
    }
};

export const teamDistribution = async () => {
    const newStudents = (await user_service.getUsersbyPermission('Nouveau')) as StudentRow[];
    const userswithteams = ((await getUsersWithTeam()) as TeamMemberRow[]).map((entry) => entry.userId);
    const teams = (await getTeams()) as TeamRow[];

    // Filtrer les étudiants qui ne sont pas déjà assignés à une équipe
    const filteredStudents = newStudents.filter((student) => !userswithteams.includes(student.userId));

    // Filtrer les utilisateurs en fonction de la spécialité
    const tcStudents: StudentRow[] = filteredStudents
        .filter((student) => student.branch === 'TC' || student.branch === 'IA_BACH')
        .map((student) => ({
            userId: student.userId,
            email: student.email,
            branch: student.branch,
            male: student.male,
        }));

    const RIStudents: StudentRow[] = filteredStudents
        .filter((student) => student.branch === 'RI')
        .map((student) => ({
            userId: student.userId,
            email: student.email,
            branch: student.branch,
        }));

    const PMOMStudents: StudentRow[] = filteredStudents
        .filter((student) => student.branch == 'MM')
        .map((student) => ({
            userId: student.userId,
            email: student.email,
            branch: student.branch,
            male: student.male,
        }));

    const otherStudents: StudentRow[] = filteredStudents
        .filter(
            (student) =>
                student.branch !== 'TC' &&
                student.branch !== 'RI' &&
                student.branch !== 'MM' &&
                student.branch !== 'IA_BACH',
        )
        .map((student) => ({
            userId: student.userId,
            email: student.email,
            branch: student.branch,
            male: student.male,
        }));

    // Filtrer les équipes en fonction de leur type
    const tcTeams = teams.filter((team) => team.type === 'TC');
    const PMOMTeams = teams.filter((team) => team.type === 'MM');
    const otherTeams = teams.filter((team) => team.type !== 'TC' && team.type !== 'MM');
    const RICompatibleTeams = teams.filter((team) => team.riCompatible === true);

    const notificationsToSend: TeamAssignmentNotification[] = [];
    const addNotification = async (notification: TeamAssignmentNotification) => {
        notificationsToSend.push(notification);
    };

    // Assigner les utilisateurs TC aux équipes TC
    if (tcStudents && tcTeams) {
        await assignUsersToTeams(tcStudents, tcTeams, addNotification);
    }

    // Assigner les autres utilisateurs aux équipes non-TC
    if (otherStudents && otherTeams) {
        await assignUsersToTeams(otherStudents, otherTeams, addNotification);
    }

    // Assigner les utilisateurs RI aux équipes compatibles RI
    if (RIStudents && RICompatibleTeams) {
        await assignUsersToTeams(RIStudents, RICompatibleTeams, addNotification);
    }

    //Assigner les utilisateurs MM aux équipes MM
    if (PMOMStudents && PMOMTeams) {
        await assignUsersToTeams(PMOMStudents, PMOMTeams, addNotification);
    }

    sendEmailToNewAssignedStudents(notificationsToSend);
};
