import { db } from '../prisma/db';

export const settingColumns = {
    preRegistration: 'pre_registration_open',
    shotgun: 'shotgun_open',
    sdi: 'sdi_open',
    wei: 'wei_open',
    food: 'food_open',
    challenge: 'chall_open',
    makerBattleGroup: 'chall_open', // FIXME: partage la colonne de `challenge`, comme avec Drizzle
} as const;

export type Setting = keyof typeof settingColumns;

type SettingDefinition = {
    key: Setting;
    label: string;
    column: (typeof settingColumns)[Setting];
    roles: string[];
};

export const settingDefinitions: SettingDefinition[] = [
    { key: 'preRegistration', label: 'Pré-inscription', column: 'pre_registration_open', roles: [] },
    { key: 'shotgun', label: 'Shotgun', column: 'shotgun_open', roles: [] },
    { key: 'sdi', label: 'SDI (Billetterie)', column: 'sdi_open', roles: [] },
    { key: 'wei', label: 'WEI (Billetterie + Tentes)', column: 'wei_open', roles: [] },
    { key: 'food', label: 'Nourriture (Billetterie)', column: 'food_open', roles: [] },
    { key: 'challenge', label: 'Challenges (Affichage des challenges)', column: 'chall_open', roles: [] },
    {
        key: 'makerBattleGroup',
        label: 'Groupes de défis TC & Branche (Affichage des groupes)',
        column: 'chall_open',
        roles: [],
    },
];

export const isSetting = (setting: string): setting is Setting => setting in settingColumns;

export const getSettingsStatus = async () => {
    return await db.events.findFirst();
};

export const getSettingStatus = async (setting: Setting) => {
    const settings = await getSettingsStatus();
    return settings ? Boolean(settings[settingColumns[setting] as keyof typeof settings]) : false;
};

const canAccessSetting = (definition: SettingDefinition, userPermission: string, userRoles: string[]) =>
    userPermission === 'Admin' ||
    definition.roles.length === 0 ||
    definition.roles.includes(userPermission) ||
    definition.roles.some((role) => userRoles.includes(role));

export const getAvailableSettings = async (userPermission: string, userRoles: string[]) => {
    const settings = await getSettingsStatus();

    return settingDefinitions
        .filter((definition) => canAccessSetting(definition, userPermission, userRoles))
        .map(({ key, label, roles, column }) => ({
            key,
            label,
            roles,
            open: settings ? Boolean(settings[column as keyof typeof settings]) : false,
        }));
};

export const getAllSettings = async () => getAvailableSettings('Admin', []);

export const validateShotgun = async (teamId: number) => {
    await db.team_shotgun.create({ data: { team_id: teamId } });
};

export const alreadyShotgun = async (teamId: number) => {
    const shotgunTeam = await db.team_shotgun.findFirst({ where: { team_id: teamId } });

    return shotgunTeam !== null;
};

export const updateSettingStatus = async (setting: Setting, open: boolean) => {
    return await db.events.updateManyAndReturn({ data: { [settingColumns[setting]]: open } });
};

export const getAllTeamShotguns = async () => {
    const shotguns = await db.team_shotgun.findMany({
        include: { team: { select: { name: true, type: true } } },
        orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
    });

    return shotguns.map(({ id, team_id, timestamp, team }) => ({
        id,
        teamId: team_id,
        timestamp,
        teamName: team?.name ?? null,
        teamType: team?.type ?? null,
    }));
};
