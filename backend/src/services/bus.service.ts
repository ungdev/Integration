import fs from 'fs';
import Papa from 'papaparse';
import { db } from '../prisma/db';
import { toNumber } from '../shared/utils/toNumber';

export interface BusAttribution {
    userId: number;
    firstName: string | null;
    lastName: string | null;
    email: string;
    bus: number;
    departure_time: string;
}

type CsvBus = {
    user_id: string;
    bus: string;
    departure_time: string;
};

const busAttributionSelect = {
    bus: true,
    departure_time: true,
    user: { select: { id: true, first_name: true, last_name: true, email: true } },
} as const;

const toBusAttribution = ({
    user,
    bus,
    departure_time,
}: {
    bus: number;
    departure_time: string;
    user: { id: number; first_name: string | null; last_name: string | null; email: string | null };
}): BusAttribution => ({
    userId: user.id,
    firstName: user.first_name,
    lastName: user.last_name,
    email: user.email,
    bus,
    departure_time,
});

// Récupérer toutes les attributions bus + user
export const getAllBusAttributions = async (): Promise<BusAttribution[]> => {
    const attributions = await db.bus_attribution.findMany({ select: busAttributionSelect });

    return attributions.map(toBusAttribution);
};

// Récupérer une attribution précise par userId
export const getBusAttributionByUserId = async (userId: number): Promise<BusAttribution | null> => {
    const attribution = await db.bus_attribution.findUnique({
        where: { user_id: userId },
        select: busAttributionSelect,
    });

    return attribution ? toBusAttribution(attribution) : null;
};

export const importBusFromCSV = async (filePath: string): Promise<void> => {
    const fileContent = fs.readFileSync(filePath, 'utf8');

    const { data, errors } = Papa.parse<CsvBus>(fileContent, {
        header: true,
        skipEmptyLines: true,
    });

    if (errors.length > 0) {
        console.error('CSV parsing errors:', errors);
        throw new Error('Erreur lors du parsing du CSV.');
    }

    // Le CSV ne contient que des chaînes, et Prisma ne convertit pas les types
    const parsedData = data.map((r) => ({
        user_id: toNumber(r.user_id),
        bus: toNumber(r.bus),
        departure_time: r.departure_time,
    }));

    await db.bus_attribution.createMany({ data: parsedData });
};
