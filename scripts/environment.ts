/** The scripts read the same .env.local as Next does. Imported for its effect, before anything else. */
import { existsSync } from 'node:fs';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
