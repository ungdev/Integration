import * as dotenv from 'dotenv';
import { join } from 'node:path';
import { defineConfig } from 'prisma/config';

dotenv.config();

export default defineConfig({
    schema: join('prisma'),
    datasource: {
        url: process.env.OUTSIDE_DATABASE_URL ?? '',
    },
});
