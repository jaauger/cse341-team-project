import { describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';

const EXPECTED_RELATIONSHIPS = [
    {
        testId: 'ST-REL01',
        tripId: 'alpine-panorama',
        tripName: 'Alpine Panorama Express',
        origin: {
            id: 'nagoya',
            name: 'Nagoya Station'
        },
        destination: {
            id: 'toyama',
            name: 'Toyama Station'
        }
    },
    {
        testId: 'ST-REL02',
        tripId: 'coastal-breeze',
        tripName: 'Coastal Breeze Line',
        origin: {
            id: 'aomori',
            name: 'Aomori Station'
        },
        destination: {
            id: 'akita',
            name: 'Akita Station'
        }
    },
    {
        testId: 'ST-REL03',
        tripId: 'sakura-valley',
        tripName: 'Sakura Valley Limited',
        origin: {
            id: 'osaka',
            name: 'Osaka Station'
        },
        destination: {
            id: 'wakayama',
            name: 'Wakayama Station'
        }
    },
    {
        testId: 'ST-REL04',
        tripId: 'gorge-explorer',
        tripName: 'Kurobe Gorge Explorer',
        origin: {
            id: 'unazuki',
            name: 'Unazuki Onsen Station'
        },
        destination: {
            id: 'keyakidaira',
            name: 'Keyakidaira Station'
        }
    },
    {
        testId: 'ST-REL05',
        tripId: 'winter-wetlands',
        tripName: 'Winter Wetlands Steam Train',
        origin: {
            id: 'kushiro',
            name: 'Kushiro Station'
        },
        destination: {
            id: 'shibecha',
            name: 'Shibecha Station'
        }
    },
    {
        testId: 'ST-REL06',
        tripId: 'romantic-gorge',
        tripName: 'Sagano Romantic Train',
        origin: {
            id: 'arashiyama',
            name: 'Arashiyama Station'
        },
        destination: {
            id: 'kameoka',
            name: 'Kameoka Station'
        }
    }
];

describe('Trip and station relationships', () => {
    test.each(EXPECTED_RELATIONSHIPS)(
        '$testId: $tripName references the correct origin and destination stations',
        async ({ tripId, tripName, origin, destination }) => {
            // Retrieve the selected trip.
            const tripResponse = await request(app)
                .get(`/api/trips/${tripId}`);

            expect(tripResponse.status).toBe(200);
            expect(tripResponse.headers['content-type']).toMatch(/json/);

            expect(tripResponse.body).toMatchObject({
                id: tripId,
                name: tripName,
                startStation: origin.id,
                endStation: destination.id
            });

            // Retrieve the origin station using the trip's actual reference.
            const originResponse = await request(app)
                .get(`/api/stations/${tripResponse.body.startStation}`);

            expect(originResponse.status).toBe(200);
            expect(originResponse.headers['content-type']).toMatch(/json/);

            expect(originResponse.body).toMatchObject({
                id: origin.id,
                name: origin.name
            });

            // Retrieve the destination station using the trip's actual reference.
            const destinationResponse = await request(app)
                .get(`/api/stations/${tripResponse.body.endStation}`);

            expect(destinationResponse.status).toBe(200);
            expect(destinationResponse.headers['content-type']).toMatch(/json/);

            expect(destinationResponse.body).toMatchObject({
                id: destination.id,
                name: destination.name
            });
        }
    );
});