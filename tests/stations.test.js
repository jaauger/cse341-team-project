import { describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { getDb } from '../src/db/connect.js';

const EXPECTED_STATION_IDS = [
    'nagoya',
    'toyama',
    'aomori',
    'akita',
    'osaka',
    'wakayama',
    'unazuki',
    'keyakidaira',
    'kushiro',
    'shibecha',
    'arashiyama',
    'kameoka'
];

const EXPECTED_STATIONS = {
    nagoya: {
        id: 'nagoya',
        name: 'Nagoya Station',
        prefecture: 'Aichi',
        region: 'central',
        facilities: [
            'restaurant',
            'shop',
            'restroom',
            'lockers',
            'tourist_info'
        ],
        description: 'Major transportation hub in central Japan.'
    },
    keyakidaira: {
        id: 'keyakidaira',
        name: 'Keyakidaira Station',
        prefecture: 'Toyama',
        region: 'central',
        facilities: [
            'restroom',
            'observation_deck'
        ],
        description: 'Mountain station with hiking trails.'
    },
    osaka: {
        id: 'osaka',
        name: 'Osaka Station',
        prefecture: 'Osaka',
        region: 'kansai',
        facilities: [
            'restaurant',
            'shop',
            'restroom',
            'lockers',
            'tourist_info',
            'hotel'
        ],
        description: 'Major western Japan hub known for food culture.'
    }
};

const TEST_STATION = {
    id: 'test-station-001',
    name: 'Integration Test Station',
    prefecture: 'Tokyo',
    region: 'central',
    facilities: [
        'restroom',
        'shop'
    ],
    description: 'Temporary station created for integration testing.'
};

function getTestDb() {
    const db = getDb();

    if (db.databaseName !== 'kizuna-rail-test') {
        throw new Error(
            'Station tests must only modify the kizuna-rail-test database.'
        );
    }

    return db;
}

describe('GET /api/stations', () => {
    test('ST-R01: returns HTTP 200 and a JSON array', async () => {
        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(Array.isArray(response.body)).toBe(true);
    });

    test('ST-R02: returns all 12 seeded stations with correct IDs', async () => {
        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);
        expect(response.body).toHaveLength(EXPECTED_STATION_IDS.length);

        const actualIds = response.body.map(station => station.id);

        expect(actualIds.sort()).toEqual(
            [...EXPECTED_STATION_IDS].sort()
        );
    });

    test('ST-R03: returns required fields and data types for every station', async () => {
        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);
        expect(response.body).toHaveLength(EXPECTED_STATION_IDS.length);

        for (const station of response.body) {
            expect(station).toMatchObject({
                id: expect.any(String),
                name: expect.any(String),
                prefecture: expect.any(String),
                region: expect.any(String),
                facilities: expect.any(Array),
                description: expect.any(String)
            });

            for (const facility of station.facilities) {
                expect(typeof facility).toBe('string');
            }
        }
    });

    test('ST-R04: returns correct seeded station information', async () => {
        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);

        for (const expectedStation of Object.values(EXPECTED_STATIONS)) {
            const actualStation = response.body.find(
                station => station.id === expectedStation.id
            );

            expect(actualStation).toMatchObject(expectedStation);
        }
    });

    test('ST-R09: returns a newly inserted station in the collection', async () => {
        const db = getTestDb();

        await db.collection('stations').insertOne({
            ...TEST_STATION
        });

        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);
        expect(response.body).toHaveLength(
            EXPECTED_STATION_IDS.length + 1
        );

        const actualStation = response.body.find(
            station => station.id === TEST_STATION.id
        );

        expect(actualStation).toMatchObject(TEST_STATION);

        const actualIds = response.body.map(station => station.id);

        expect(actualIds.sort()).toEqual(
            [...EXPECTED_STATION_IDS, TEST_STATION.id].sort()
        );
    });

    test('ST-R11: returns HTTP 200 and an empty array when no stations exist', async () => {
        const db = getTestDb();

        await db.collection('stations').deleteMany({});

        const stationCount = await db.collection('stations').countDocuments({});

        expect(stationCount).toBe(0);

        const response = await request(app)
            .get('/api/stations');

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toEqual([]);
    });
});

describe('GET /api/stations/:id', () => {
    test('ST-R05: returns HTTP 200 and the correct Nagoya Station record', async () => {
        const response = await request(app)
            .get('/api/stations/nagoya');

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toMatchObject(EXPECTED_STATIONS.nagoya);
    });

    test('ST-R06: returns HTTP 200 and the correct Keyakidaira Station record', async () => {
        const response = await request(app)
            .get('/api/stations/keyakidaira');

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toMatchObject(EXPECTED_STATIONS.keyakidaira);
    });

    test('ST-R07: returns HTTP 200 and the correct Osaka Station record', async () => {
        const response = await request(app)
            .get('/api/stations/osaka');

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toMatchObject(EXPECTED_STATIONS.osaka);
    });

    test('ST-R08: returns HTTP 404 for a nonexistent station', async () => {
        const response = await request(app)
            .get('/api/stations/nonexistent-station');

        expect(response.status).toBe(404);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toEqual({
            message: 'Station not found'
        });
    });

    test('ST-R10: returns a newly inserted station by its ID', async () => {
        const db = getTestDb();

        await db.collection('stations').insertOne({
            ...TEST_STATION
        });

        const response = await request(app)
            .get(`/api/stations/${TEST_STATION.id}`);

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toMatch(/json/);
        expect(response.body).toMatchObject(TEST_STATION);
    });
});