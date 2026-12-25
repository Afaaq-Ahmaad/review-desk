import './environment';
import { openFromEnvironment } from '../src/server/database';
import { migrate } from '../src/server/migrate';

const database = openFromEnvironment();
const names = await migrate(database);
console.log(names.length > 0 ? `Ran ${names.join(', ')}.` : 'Nothing to run: the database is current.');
await database.close();
