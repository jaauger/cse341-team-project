import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import mongoose from 'mongoose';
import { closeDb, connectToDb, getDb } from '../src/db/connect.js';
import { initializeDatabase } from '../src/db/initialize.js';
import User from '../src/models/schemas/users.js';

const connectionString = inject('MONGODB_TEST_URI');
const databaseName = 'kizuna-rail-test';

beforeAll(async () => {
    await connectToDb({
        connectionString,
        databaseName
    });

    await mongoose.connect(connectionString, {
        dbName: databaseName
    });
});

beforeEach(async () => {
    const db = getDb();

    await db.dropDatabase();
    await initializeDatabase(db);

    // Recreate user schema indexes after resetting the database.
    await User.createIndexes();
});

afterAll(async () => {
    await mongoose.disconnect();
    await closeDb();
});