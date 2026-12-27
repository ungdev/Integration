import { db } from '../prisma/db';
import type { maker_battle_attribution as MakerBattleAttribution, Prisma } from '../prisma/build/client';

export interface UserWithTeamFaction {
    user_id: number;
    group: string;
    team_id: number;
    faction_id: number;
}

export interface TeamsWithGroup {
    maker_team_id: number;
    group: string;
}

export interface MakerBattleExport {
    maker_team_id: number;
    table: number;
}

const TEAM_SIZE = 6;
const MAX_PLACEMENT_ATTEMPTS = 20;

const groupBranchFilters: Record<string, Prisma.usersWhereInput> = {
    tc: { branch: { in: ['TC', 'IA_BACH'] } },
    ri: { branch: 'RI' },
    branch: { branch: { notIn: ['RI', 'TC', 'IA_BACH', 'MM'] } },
};

export const distributeGroups = async (group: string): Promise<void> => {
    if (!Object.keys(groupBranchFilters).includes(group)) {
        throw new Error(`Unknown group: ${group}`);
    }

    const users = await db.users.findMany({
        where: { permission: 'Nouveau', ...groupBranchFilters[group] },
        select: {
            id: true,
            user_teams: { select: { team: { select: { id: true, team_faction: { select: { faction_id: true } } } } } },
        },
    });

    const usersWithTeamsFactions: UserWithTeamFaction[] = users.flatMap((user) =>
        user.user_teams.flatMap(({ team }) =>
            team.team_faction.map(({ faction_id }) => ({ user_id: user.id, team_id: team.id, faction_id, group })),
        ),
    );

    if (usersWithTeamsFactions.length === 0) {
        return;
    }

    const usersByFaction = new Map<number, UserWithTeamFaction[]>();
    for (const user of usersWithTeamsFactions) {
        if (!usersByFaction.has(user.faction_id)) {
            usersByFaction.set(user.faction_id, []);
        }
        usersByFaction.get(user.faction_id)!.push(user);
    }

    let numberOfTeams = 0;
    for (const factionUsers of usersByFaction.values()) {
        const neededForThisFaction = Math.ceil(factionUsers.length / TEAM_SIZE);
        if (neededForThisFaction > numberOfTeams) {
            numberOfTeams = neededForThisFaction;
        }
    }

    if (numberOfTeams === 0) {
        return;
    }

    const allTeams: UserWithTeamFaction[][] = [];
    for (const [, factionUsers] of usersByFaction) {
        const teamsForFaction = generateTeamsWithRetry(factionUsers, numberOfTeams, MAX_PLACEMENT_ATTEMPTS);
        allTeams.push(...teamsForFaction);
    }

    const rows: MakerBattleAttribution[] = [];
    let globalTeamId = 1;

    for (const team of allTeams) {
        for (const user of team) {
            rows.push({
                user_id: user.user_id,
                maker_team_id: globalTeamId,
                table: null,
                faction_id: user.faction_id,
                group: user.group,
            });
        }
        globalTeamId++;
    }

    if (rows.length > 0) {
        // Remplace les attributions existantes de ces utilisateurs
        await db.$transaction([
            db.maker_battle_attribution.deleteMany({ where: { user_id: { in: rows.map((row) => row.user_id) } } }),
            db.maker_battle_attribution.createMany({ data: rows }),
        ]);
    }

    return;
};

const generateTeamsWithRetry = (
    users: UserWithTeamFaction[],
    numberOfTeams: number,
    maxAttempts = MAX_PLACEMENT_ATTEMPTS,
): UserWithTeamFaction[][] => {
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            const result = generateTeams(users, numberOfTeams);
            return result;
        } catch (err) {
            lastError = err;
        }
    }

    throw new Error(
        `Impossible de générer les équipes après ${maxAttempts} tentatives. ` +
            `Dernière erreur : ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
};

export const generateTeams = (users: UserWithTeamFaction[], numberOfTeams: number): UserWithTeamFaction[][] => {
    const numberOfSixTeams = users.length - numberOfTeams * 5;
    const capacities = [...Array(numberOfSixTeams).fill(6), ...Array(numberOfTeams - numberOfSixTeams).fill(5)];

    const shuffle = <T>(array: T[]): T[] => {
        const result = [...array];
        for (let i = result.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [result[i], result[j]] = [result[j], result[i]];
        }
        return result;
    };

    const usersByTeamId = new Map<number, UserWithTeamFaction[]>();
    for (const user of users) {
        if (!usersByTeamId.has(user.team_id)) {
            usersByTeamId.set(user.team_id, []);
        }
        usersByTeamId.get(user.team_id)!.push(user);
    }

    for (const [teamId, members] of usersByTeamId) {
        usersByTeamId.set(teamId, shuffle(members));
    }

    const teams: UserWithTeamFaction[][] = capacities.map(() => []);

    let placedAllUsers = false;
    let attemptCount = 0;
    const maxAttempts = 100;

    while (!placedAllUsers && attemptCount < maxAttempts) {
        attemptCount++;

        for (let i = 0; i < teams.length; i++) {
            teams[i] = [];
        }

        const allUsers = shuffle([...users]);

        let allPlaced = true;
        for (const user of allUsers) {
            let placed = false;

            const shuffledTeamIndices = shuffle([...Array(numberOfTeams).keys()]);

            for (const teamIndex of shuffledTeamIndices) {
                if (teams[teamIndex].length < capacities[teamIndex]) {
                    const hasSameTeam = teams[teamIndex].some((u) => u.team_id === user.team_id);
                    if (!hasSameTeam) {
                        teams[teamIndex].push(user);
                        placed = true;
                        break;
                    }
                }
            }

            if (!placed) {
                for (const teamIndex of shuffledTeamIndices) {
                    if (teams[teamIndex].length < capacities[teamIndex]) {
                        teams[teamIndex].push(user);
                        placed = true;
                        break;
                    }
                }
            }

            if (!placed) {
                allPlaced = false;
                break;
            }
        }

        if (allPlaced) {
            placedAllUsers = true;
        }
    }

    if (!placedAllUsers) {
        throw new Error(`Could not place all users after ${maxAttempts} attempts`);
    }

    return teams;
};

export const placeTeamsOnTables = async (groups: string[]): Promise<void> => {
    await db.maker_battle_attribution.updateMany({ where: { group: { in: groups } }, data: { table: null } });

    const teams = await db.maker_battle_attribution.findMany({
        where: { group: { in: groups } },
        select: { maker_team_id: true, group: true, faction_id: true },
        distinct: ['maker_team_id', 'group', 'faction_id'],
    });
    if (teams.length === 0) return;

    const groupsMap = new Map();
    for (const t of teams) {
        if (!groupsMap.has(t.group)) groupsMap.set(t.group, []);
        groupsMap.get(t.group).push(t);
    }

    const groupOrder = ['ri', 'branch', 'tc'];
    const sortedGroups = groups.sort((a, b) => {
        return groupOrder.indexOf(a) - groupOrder.indexOf(b);
    });

    const assignments = [];
    let tableNum = 0;

    for (const group of sortedGroups) {
        const groupTeams = groupsMap.get(group) || [];
        if (groupTeams.length === 0) continue;

        const factions = new Map();
        for (const t of groupTeams) {
            if (!factions.has(t.faction_id)) factions.set(t.faction_id, []);
            factions.get(t.faction_id).push(t);
        }

        const factionIds = Array.from(factions.keys());
        const maxLen = Math.max(...Array.from(factions.values()).map((arr) => arr.length));

        for (let i = 0; i < maxLen; i++) {
            for (const fid of factionIds) {
                const fTeams = factions.get(fid);
                if (i < fTeams.length) {
                    tableNum++;
                    assignments.push({
                        maker_team_id: fTeams[i].maker_team_id,
                        faction_id: fTeams[i].faction_id,
                        group,
                        table: tableNum,
                    });
                }
            }
        }
    }

    for (const assignment of assignments) {
        await db.maker_battle_attribution.updateMany({
            where: { maker_team_id: assignment.maker_team_id, group: assignment.group },
            data: { table: assignment.table },
        });
    }
};

export const getUserTeam = async (userId: number): Promise<{ team_id: number; table: number } | undefined> => {
    const attribution = await db.maker_battle_attribution.findUnique({ where: { user_id: userId } });

    return attribution ? { team_id: attribution.maker_team_id, table: attribution.table } : undefined;
};

export const exportGroups = async (group: string): Promise<MakerBattleExport[]> => {
    const attributions = await db.maker_battle_attribution.findMany({
        where: { group },
        include: { user: { select: { first_name: true, last_name: true } } },
    });

    return attributions.map(({ user, ...attribution }) => ({ ...user, ...attribution }));
};
