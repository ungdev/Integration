import { db } from '../prisma/db';

// 1. Ajouter un rôle à un utilisateur
export const assignRoleToUser = async (userId: number, roleId: number) => {
    await db.user_roles.createMany({ data: { user_id: userId, role_id: roleId }, skipDuplicates: true });
};

// 2. Supprimer un rôle d'un utilisateur
export const removeRoleFromUser = async (userId: number, roleId: number) => {
    await db.user_roles.deleteMany({ where: { user_id: userId, role_id: roleId } });
};

// 3. Récupérer les rôles d'un utilisateur
export const getUserRoles = async (userId: number) => {
    const userRoles = await db.user_roles.findMany({
        where: { user_id: userId },
        select: { role: { select: { id: true, name: true } } },
    });

    return userRoles.map(({ role }) => ({ roleId: role.id, roleName: role.name }));
};

// 4. Récupérer tous les utilisateurs avec leurs rôles
export const getUsersWithRoles = async () => {
    const userRoles = await db.user_roles.findMany({
        select: {
            user: { select: { id: true, first_name: true, last_name: true } },
            role: { select: { name: true } },
        },
    });

    return userRoles.map(({ user, role }) => ({
        userId: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        roleName: role.name,
    }));
};

// 5. Récupérer les utilisateurs par nom de rôle
export const getUsersByRoleName = async (roleName: string) => {
    const role = await db.roles.findUnique({
        where: { name: roleName },
        select: {
            name: true,
            user_preferences: {
                select: {
                    user: { select: { id: true, first_name: true, last_name: true, email: true, contact: true } },
                },
            },
        },
    });

    if (!role) throw new Error('Rôle non trouvé');

    return role.user_preferences.map(({ user }) => ({
        userId: user.id,
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        contact: user.contact,
        roleName: role.name,
    }));
};

// 6. Mettre à jour les préférences d'un utilisateur
export const updateUserPreferences = async (userId: number, roleIds: number[]) => {
    await db.$transaction([
        db.user_preferences.deleteMany({ where: { user_id: userId } }),
        db.user_preferences.createMany({ data: roleIds.map((roleId) => ({ user_id: userId, role_id: roleId })) }),
    ]);
};

// 7. Récupérer les préférences d'un utilisateur
export const getUserPreferences = async (userId: number) => {
    const preferences = await db.user_preferences.findMany({
        where: { user_id: userId },
        select: { role: { select: { id: true, name: true } } },
    });

    return preferences.map(({ role }) => ({ roleId: role.id, roleName: role.name }));
};

// 8. Récupérer tous les rôles disponibles
export const getAllRoles = async () => {
    const roles = await db.roles.findMany();

    return roles.map(({ id, name, description }) => ({ roleId: id, name, description }));
};

// 9. Ajouter des points à un rôle
export const addPointsToRole = async (roleId: number, pointsToAdd: number) => {
    const existing = await db.role_points.findUnique({ where: { role_id: roleId } });

    if (!existing) {
        await db.role_points.create({ data: { role_id: roleId, points: pointsToAdd } });
    } else {
        await db.role_points.update({
            where: { role_id: roleId },
            data: { points: existing.points + pointsToAdd },
        });
    }
};

// 10. Retirer des points à un rôle
export const removePointsFromRole = async (roleId: number, pointsToRemove: number) => {
    const existing = await db.role_points.findUnique({ where: { role_id: roleId } });

    if (!existing) {
        throw new Error('Rôle introuvable');
    }

    await db.role_points.update({
        where: { role_id: roleId },
        data: { points: Math.max(0, existing.points - pointsToRemove) },
    });
};

// 11. Récupérer les points de tous les rôles
export const getAllRolePoints = async () => {
    return await db.role_points.findMany();
};

// 12. Récupérer les points d'un rôle spécifique
export const getRolePoints = async (roleId: number) => {
    return await db.role_points.findUnique({ where: { role_id: roleId } });
};

// 13. Checker le role d'User
export const checkRoleUser = async (userId: number, roleId: number) => {
    return await db.user_roles.findMany({ where: { user_id: userId, role_id: roleId } });
};

// 13. Ajouter un role à l'User
export const insertUserRole = async (userId: number, roleId: number) => {
    await db.user_roles.create({ data: { user_id: userId, role_id: roleId } });
};

// 13. Recevoir tout les roles
export const getRoles = async () => {
    try {
        return await getAllRoles();
    } catch (error) {
        throw new Error('Erreur lors de la récupération des rôles : ' + error.message);
    }
};
