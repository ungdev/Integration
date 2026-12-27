import { db } from '../prisma/db';
import type { news as News } from '../prisma/build/client';
import { omitUndefined } from '../shared/utils/omitUndefined';

// Créer une actu
export const createNews = async (
    title: string,
    description: string,
    type: string,
    published: boolean,
    target: string,
    image_url?: string,
) => {
    return await db.news.create({
        data: omitUndefined({ title, description, type, published, target, image_url }),
    });
};

// Lister les actus
export const getAllNews = async () => {
    return await db.news.findMany({ orderBy: { created_at: 'desc' } });
};

// Lister les actus publiées (pour l'onglet côté utilisateur)
export const getPublishedNews = async () => {
    return await db.news.findMany({ where: { published: true }, orderBy: { created_at: 'desc' } });
};

// Filtrer par type
export const getPublishedNewsByType = async (type: string) => {
    return await db.news.findMany({
        where: { published: true, type: { equals: type } },
        orderBy: { created_at: 'desc' },
    });
};

// Publier une actu
export const publishNews = async (id: number) => {
    await db.news.updateMany({ where: { id }, data: { published: true } });
};

export const deleteNews = async (newsId: number) => {
    await db.news.deleteMany({ where: { id: newsId } });
};

export const updateNews = async (id: number, updates: Partial<News>) => {
    const [updated] = await db.news.updateManyAndReturn({ where: { id }, data: omitUndefined(updates) });

    return updated ?? null;
};

export const getNewsById = async (id: number) => {
    return await db.news.findUnique({ where: { id } });
};
