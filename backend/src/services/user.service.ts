import bcrypt from 'bcryptjs';
import * as randomstring from 'randomstring';
import { db } from '../prisma/db';
import { Prisma, type users as User } from '../prisma/build/client';
import type { AdminCreateUserBody, CreateUserContactInformationBody, VssSubmissionPayload } from '../dto/user.dto';
import * as auth_service from '../services/auth.service';
import * as SIEP_Utils from '../shared/integrations/siep';
import * as Banned_Service from './banned.service';
import { createRegistrationToken } from './auth.service';
import { addUserToRespondentStudentsList } from '../shared/integrations/billetweb';
import { generateEmailHtml, sendEmail } from './email.service';
import { email_from } from '../shared/secrets/secrets';
import { omitUndefined } from '../shared/utils/omitUndefined';

// Fonction pour récupérer un utilisateur par email
export const getUserByEmail = async (email: string) => {
    // L'email vient souvent tel quel du corps de la requête
    if (typeof email !== 'string') return null;

    try {
        return await db.users.findUnique({ where: { email } });
    } catch (err) {
        console.error("Erreur lors de la récupération de l'utilisateur par email:", err);
        throw new Error('Erreur de base de données');
    }
};

export const getUserById = async (userId: number) => {
    try {
        const user = await db.users.findUnique({ where: { id: userId } });
        if (!user) return undefined;

        return {
            userId: user.id,
            firstName: user.first_name,
            lastName: user.last_name,
            email: user.email,
            majeur: user.majeur,
            branch: user.branch,
            contact: user.contact,
            permission: user.permission,
            discord_id: user.discord_id,
            vss_form: user.vss_form,
        };
    } catch (err) {
        console.error("Erreur lors de la récupération de l'utilisateur par email:", err);
        throw new Error('Erreur de base de données');
    }
};

export const syncNewStudents = async (data: string) => {
    const token = await SIEP_Utils.getTokenUTTAPI();

    const newStudents = await SIEP_Utils.getNewStudentsFromUTTAPI_NOPAGE(token, data);

    const noSyncEmails = await Banned_Service.getAllBanned().then((bannedList) =>
        bannedList.map((banned) => banned.email),
    );

    const filteredStudents = newStudents.filter((student: any) => !noSyncEmails.includes(student.email));

    for (const student of filteredStudents) {
        const userInDb = await getUserByEmail(student.email.toLowerCase());

        if (!userInDb) {
            const tmpPassword = randomstring.generate(48);

            const newUser = await createUser(
                student.prenom,
                student.nom,
                student.email.toLowerCase(),
                student.Majeur,
                'Nouveau',
                student.diplome === 'MA' ? 'Master' : student.specialite,
                tmpPassword,
            );

            await auth_service.createRegistrationToken(newUser.id);
        }
    }

    return filteredStudents.length;
};

// Fonction pour enregistrer un nouvel utilisateur
export const createUser = async (
    firstName: string,
    lastName: string,
    email: string,
    majeur: boolean,
    permission: string,
    branch: string,
    password: string,
) => {
    try {
        // Hacher le mot de passe
        const hashedPassword = await bcrypt.hash(password, 10);

        const newUser = {
            first_name: firstName,
            last_name: lastName,
            email: email,
            branch: branch === 'CV_ING' ? 'RI' : branch,
            majeur: majeur,
            password: hashedPassword,
            permission: permission,
        };
        // Insérer un nouvel utilisateur dans la base de données
        return await db.users.create({ data: omitUndefined(newUser) });
    } catch (err) {
        console.error("Erreur lors de la création de l'utilisateur:", err);
        throw new Error('Erreur de base de données');
    }
};

// Fonction pour comparer les mots de passe (utilisée lors de la connexion)
export const comparePassword = async (enteredPassword: string, storedPassword: string) => {
    return await bcrypt.compare(enteredPassword, storedPassword);
};

export const updateUserStudent = async (firstName: string, lastName: string, email: string) => {
    try {
        await db.users.updateMany({
            where: { email: { equals: email } },
            data: { first_name: firstName, last_name: lastName },
        });
    } catch (err) {
        console.error("Erreur lors de la récupération et de l'update de l'utilisateur par email:", err);
        throw new Error('Erreur de base de données');
    }
};

export const adminCreateUser = async (data: AdminCreateUserBody) => {
    const email = data.email.toLowerCase();

    const userInDb = await getUserByEmail(email);

    if (userInDb) {
        throw new Error('Utilisateur déjà existant');
    }

    const isBanned = await Banned_Service.getBannedByEmail(email);

    if (isBanned) {
        throw new Error('Adresse email bannie. Rendez vous dans la page Admin/Bannis.');
    }

    const tmpPassword = randomstring.generate(48);

    const newUser = await createUser(
        data.firstName,
        data.lastName,
        email,
        data.major,
        'Nouveau',
        data.branch === 'MA' ? 'Master' : data.branch,
        tmpPassword,
    );

    const registrationToken = await createRegistrationToken(newUser.id);

    if (data.withNotification) {
        const htmlEmail = generateEmailHtml('templateWelcome', {
            token: registrationToken,
        });

        const emailOptions = {
            from: email_from,
            to: [email],
            cc: [],
            bcc: [],
            subject: `[EN BELOW] Bienvenue à l'UTT !`,
            text: ``,
            html: htmlEmail || '',
        };

        await sendEmail(emailOptions);
    }

    return newUser;
};

export const getUsersAdmin = async () => {
    try {
        const users = await db.users.findMany({ include: { maker_battle_attribution: true } });

        return users.map((user) => ({
            userId: user.id,
            firstName: user.first_name,
            lastName: user.last_name,
            email: user.email,
            majeur: user.majeur,
            branch: user.branch,
            contact: user.contact,
            permission: user.permission,
            discord_id: user.discord_id,
            maker_battle_table: user.maker_battle_attribution?.table ?? null,
            maker_battle_team: user.maker_battle_attribution?.maker_team_id ?? null,
        }));
    } catch (err) {
        console.error('Erreur lors de la récupération des utilisateurs ', err);
        throw new Error('Erreur de base de données');
    }
};

export const getUsers = async () => {
    try {
        const users = await db.users.findMany({
            select: { id: true, first_name: true, last_name: true, permission: true, email: true },
        });

        return users.map(({ id, first_name, last_name, permission, email }) => ({
            userId: id,
            firstName: first_name,
            lastName: last_name,
            permission,
            email,
        }));
    } catch (err) {
        console.error('Erreur lors de la récupération des utilisateurs ', err);
        throw new Error('Erreur de base de données');
    }
};

export const getUserContactInformation = async (userId: number) => {
    try {
        const contact = await db.user_informations.findUnique({ where: { user_id: userId } });
        if (!contact) return undefined;

        const { user_id, ...emergencyContact } = contact;
        return { userId: user_id, ...emergencyContact };
    } catch (err) {
        console.error("Erreur lors de la récupération des informations de contact de l'utilisateur ", err);
        throw new Error('Erreur de base de données');
    }
};

export const createUserContactInformation = async (userId: number, contact: CreateUserContactInformationBody) => {
    try {
        if (!contact.emergency_contact_name || !contact.emergency_contact_phone) {
            throw new Error("Le nom et le numéro de téléphone du contact d'urgence sont requis.");
        }

        if (!/^\+?(\s?\d){9,15}$/.test(contact.emergency_contact_phone)) {
            throw new Error("Le numéro de téléphone du contact d'urgence n'est pas valide.");
        }

        const contactInfo = {
            emergency_contact_name: contact.emergency_contact_name,
            emergency_contact_phone: contact.emergency_contact_phone,
        };

        return await db.user_informations.upsert({
            where: { user_id: userId },
            create: { user_id: userId, ...contactInfo },
            update: contactInfo,
        });
    } catch (err) {
        console.error("Erreur lors de la création des informations de contact de l'utilisateur:", err);
        throw new Error('Erreur de base de données');
    }
};

export const getCurrentUserOnboardingStatus = async (userId: number) => {
    try {
        const user = await db.users.findUnique({
            where: { id: userId },
            select: { vss_form: true, permission: true, user_informations: { select: { user_id: true } } },
        });

        if (user.permission != 'Nouveau') {
            return {
                hasemergencyContactInformation: true,
                vss_form: 'validated',
                needsVssForm: false,
            };
        }

        const vssForm = user.vss_form ?? 'pending';

        return {
            hasemergencyContactInformation: Boolean(user.user_informations),
            vss_form: vssForm,
            needsVssForm: vssForm === 'pending' || vssForm === 'toretry',
        };
    } catch (err) {
        console.error("Erreur lors de la récupération du statut d'onboarding:", err);
        throw new Error('Erreur de base de données');
    }
};

export const getVssQuestionnaire = async () => {
    try {
        const questions = await db.vssqcmquestion.findMany({
            include: { answers: { orderBy: { id: 'asc' } } },
            orderBy: { id: 'asc' },
        });

        return questions.map((question) => ({
            id: question.id,
            question: question.question,
            questionEn: question.question_en ?? undefined,
            points: question.points,
            type: question.type,
            answers: question.answers.map((answer) => ({
                id: answer.id,
                answer: answer.answer,
                answerEn: answer.answer_en ?? undefined,
            })),
        }));
    } catch (err) {
        console.error('Erreur lors de la récupération du questionnaire VSS:', err);
        throw new Error('Erreur de base de données');
    }
};

export const submitVssQuestionnaire = async (userId: number, payload: VssSubmissionPayload) => {
    try {
        const user = await db.users.findUnique({ where: { id: userId }, select: { vss_form: true } });

        if (!user) {
            throw new Error('Utilisateur introuvable');
        }

        if (user.vss_form === 'validated' || user.vss_form === 'rejected') {
            return {
                score: 0,
                maxScore: 0,
                status: user.vss_form,
            };
        }

        const questions = await db.vssqcmquestion.findMany({ include: { answers: true } });

        const responsesByQuestion = new Map<number, Set<number>>();
        for (const response of payload.answers ?? []) {
            responsesByQuestion.set(response.questionId, new Set(response.answerIds));
        }

        for (const question of questions) {
            const response = responsesByQuestion.get(question.id);
            if (!response || response.size === 0) {
                throw new Error('Toutes les questions doivent recevoir une réponse.');
            }
        }

        let score = 0;
        const maxScore = questions.reduce((total, question) => total + question.points, 0);

        for (const question of questions) {
            const correctAnswerIds = question.answers.filter((answer) => answer.is_correct).map((answer) => answer.id);
            const selectedAnswerIds = Array.from(responsesByQuestion.get(question.id) ?? []);

            const isCorrect =
                selectedAnswerIds.length === correctAnswerIds.length &&
                selectedAnswerIds.every((answerId) => correctAnswerIds.includes(answerId));

            if (isCorrect) {
                score += question.points;
            }
        }

        let status: 'pending' | 'toretry' | 'validated' | 'rejected' = 'validated';
        if (score < Math.ceil(maxScore / 2)) {
            status = user.vss_form === 'toretry' ? 'rejected' : 'toretry';
        }

        const updatedUser = await db.users.update({ where: { id: userId }, data: { vss_form: status } });

        if (status == 'validated') {
            addUserToRespondentStudentsList({
                email: updatedUser.email,
                firstName: updatedUser.first_name,
                lastName: updatedUser.last_name,
            });
        }
        return {
            score,
            maxScore,
            status: updatedUser.vss_form,
        };
    } catch (err) {
        console.error('Erreur lors de la soumission du questionnaire VSS:', err);
        throw new Error('Erreur de base de données');
    }
};

export const getUsersAll = async () => {
    try {
        const users = await db.users.findMany({
            include: {
                user_roles: { select: { role: { select: { id: true, name: true } } } },
                user_teams: { select: { team: { include: { team_faction: { select: { faction: true } } } } } },
            },
        });

        return users.map(({ user_roles, user_teams, ...user }) => {
            const team = user_teams[0]?.team;
            const faction = team?.team_faction[0]?.faction;

            return {
                ...user,
                teamId: team?.id ?? null,
                teamName: team?.name ?? null,
                // 0 : l'utilisateur a une équipe, mais elle n'a pas de faction
                factionId: team ? (faction?.id ?? 0) : null,
                factionName: faction?.name ?? null,
                roles: user_roles.map(({ role }) => ({ roleId: role.id, roleName: role.name })),
            };
        });
    } catch (err) {
        console.error('Erreur lors de la récupération des utilisateurs ', err);
        throw new Error('Erreur de base de données');
    }
};

export const getUsersbyPermission = async (permission: string) => {
    try {
        const users = await db.users.findMany({
            where: { permission },
            select: { id: true, first_name: true, last_name: true, email: true, branch: true },
        });

        return users.map(({ id, first_name, last_name, email, branch }) => ({
            userId: id,
            firstName: first_name,
            lastName: last_name,
            email,
            branch,
        }));
    } catch (err) {
        console.error('Erreur lors de la récupération des utilisateurs ', err);
        throw new Error('Erreur de base de données');
    }
};

export const updateUserPassword = async (userId: number, password: string) => {
    try {
        await db.users.updateMany({ where: { id: userId }, data: { password } });
    } catch (err) {
        console.error("Erreur lors de la récupération et de l'update de l'utilisateur par email:", err);
        throw new Error('Erreur de base de données');
    }
};

export const updateUserInfoByUserId = async (userId: number, branch?: string, contact?: string) => {
    try {
        return await db.users.updateMany({ where: { id: userId }, data: omitUndefined({ branch, contact }) });
    } catch (err) {
        console.error('Erreur lors de la mise à jour des infos utilisateur:', err);
        throw new Error('Erreur de base de données');
    }
};

export const updateUserByAdmin = async (userId: number, updates: Partial<User>) => {
    try {
        // Le front envoie tout son formulaire, et Prisma rejette les champs qui ne sont pas des colonnes
        const userFields = Object.keys(Prisma.UsersScalarFieldEnum);
        const data = Object.fromEntries(Object.entries(updates).filter(([field]) => userFields.includes(field)));

        if (Object.keys(data).length === 0) {
            throw new Error('Aucune donnée à mettre à jour');
        }

        return await db.users.updateMany({ where: { id: userId }, data });
    } catch (err) {
        console.error("Erreur lors de la mise à jour par l'admin:", err);
        throw new Error('Erreur de base de données');
    }
};

export const deleteUserById = async (userId: number) => {
    try {
        await db.registration_tokens.deleteMany({ where: { user_id: userId } });

        return await db.users.deleteMany({ where: { id: userId } });
    } catch (err) {
        console.error("Erreur lors de la suppression de l'utilisateur:", err);
        throw new Error('Erreur de base de données');
    }
};
