import { beforeAll, describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import {
    createUser,
    hashPassword,
    verifyPassword
} from '../src/models/users.js';
import User from '../src/models/schemas/users.js';
import Role from '../src/models/schemas/roles.js';

const TEST_PASSWORD = 'TestPassword123!';

let passwordHash;

beforeAll(async () => {
    passwordHash = await hashPassword(TEST_PASSWORD);
});

const seedUser = async ({
    username,
    roleName = 'customer',
    email = `${username.toLowerCase()}@example.com`,
    displayName = `Test ${username}`
}) => {
    const role = await Role.findOne({ name: roleName });

    return await createUser({
        displayName,
        username,
        email,
        passwordHash,
        role: role._id
    });
};

const loginAs = async (roleName, username = roleName) => {
    const user = await seedUser({
        username,
        roleName
    });

    const agent = request.agent(app);

    const response = await agent
        .post('/api/auth/login')
        .send({
            email: user.email,
            password: TEST_PASSWORD
        });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe(roleName);

    return { agent, user };
};

describe('POST /api/auth/register - User creation', () => {
    test('registers a customer and stores a hashed password', async () => {
        const response = await request(app)
            .post('/api/auth/register')
            .send({
                displayName: 'New Customer',
                username: 'new-customer',
                email: 'new-customer@example.com',
                password: TEST_PASSWORD
            });

        expect(response.status).toBe(201);
        expect(response.body.message).toBe('Registration successful.');
        expect(response.body.user).toMatchObject({
            displayName: 'New Customer',
            username: 'new-customer',
            email: 'new-customer@example.com',
            role: 'customer'
        });
        expect(Object.keys(response.body.user).sort()).toEqual([
            'displayName',
            'email',
            'id',
            'role',
            'username'
        ]);
        expect(response.body.user).not.toHaveProperty('password');
        expect(response.body.user).not.toHaveProperty('passwordHash');

        const storedUser = await User.findOne({
            username: 'new-customer'
        });
        const customerRole = await Role.findOne({ name: 'customer' });

        expect(storedUser).not.toBeNull();
        expect(response.body.user.id).toBe(storedUser._id.toString());
        expect(storedUser.displayName).toBe('New Customer');
        expect(storedUser.email).toBe('new-customer@example.com');
        expect(storedUser.role.toString())
            .toBe(customerRole._id.toString());
        expect(storedUser.passwordHash).not.toBe(TEST_PASSWORD);
        expect(await verifyPassword(
            TEST_PASSWORD,
            storedUser.passwordHash
        )).toBe(true);
    });

    test.each([
        [
            'display name',
            {
                username: 'new-customer',
                email: 'new-customer@example.com',
                password: TEST_PASSWORD
            }
        ],
        [
            'username',
            {
                displayName: 'New Customer',
                email: 'new-customer@example.com',
                password: TEST_PASSWORD
            }
        ],
        [
            'email',
            {
                displayName: 'New Customer',
                username: 'new-customer',
                password: TEST_PASSWORD
            }
        ],
        [
            'a password shorter than eight characters',
            {
                displayName: 'New Customer',
                username: 'new-customer',
                email: 'new-customer@example.com',
                password: 'short'
            }
        ]
    ])('rejects registration with missing or invalid %s', async (_case, body) => {
        const response = await request(app)
            .post('/api/auth/register')
            .send(body);

        expect(response.status).toBe(400);
        expect(await User.countDocuments()).toBe(0);
    });

    test.each([
        [
            'email',
            {
                username: 'another-customer',
                email: 'existing-customer@example.com'
            }
        ],
        [
            'username',
            {
                username: 'existing-customer',
                email: 'another-customer@example.com'
            }
        ]
    ])('rejects registration with an existing %s', async (_field, values) => {
        await seedUser({
            username: 'existing-customer',
            email: 'existing-customer@example.com'
        });

        const response = await request(app)
            .post('/api/auth/register')
            .send({
                displayName: 'Duplicate Customer',
                password: TEST_PASSWORD,
                ...values
            });

        expect(response.status).toBe(409);
        expect(await User.countDocuments()).toBe(1);
    });
});

describe('GET /api/users - Authentication and authorization', () => {
    test('rejects unauthenticated requests', async () => {
        const response = await request(app)
            .get('/api/users');

        expect(response.status).toBe(401);
    });

    test('allows administrators to retrieve all users', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(3);
        expect(response.body.pagination.totalItems).toBe(3);

        expect(response.body.users.map(user => user.username))
            .toEqual(['admin', 'customer-one', 'customer-two']);
    });

    test('allows customers to retrieve only their own account', async () => {
        const { agent, user } = await loginAs('customer');

        await seedUser({ username: 'another-customer' });
        await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(response.body.users[0].id).toBe(user._id.toString());
        expect(response.body.pagination.totalItems).toBe(1);
        expect(response.body.pagination.totalPages).toBe(1);
        expect(response.body.pagination.hasNextPage).toBe(false);
        expect(response.body.pagination.hasPreviousPage).toBe(false);
    });

    test('does not expose other accounts on subsequent customer pages', async () => {
        const { agent } = await loginAs('customer');

        await seedUser({ username: 'another-customer' });

        const response = await agent
            .get('/api/users?page=2&limit=1');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);
        expect(response.body.pagination.totalItems).toBe(1);
        expect(response.body.pagination.totalPages).toBe(1);
        expect(response.body.pagination.currentPage).toBe(2);
        expect(response.body.pagination.hasNextPage).toBe(false);
        expect(response.body.pagination.hasPreviousPage).toBe(true);
    });

    test('returns only approved public user fields', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(2);

        for (const user of response.body.users) {
            expect(Object.keys(user).sort()).toEqual([
                'displayName',
                'email',
                'id',
                'role',
                'username'
            ]);

            expect(user).not.toHaveProperty('passwordHash');
            expect(user).not.toHaveProperty('password');
        }
    });
});

describe('GET /api/users/:id - Authentication and authorization', () => {
    test('rejects unauthenticated requests', async () => {
        const user = await seedUser({ username: 'customer-one' });

        const response = await request(app)
            .get(`/api/users/${user._id}`);

        expect(response.status).toBe(401);
    });

    test('allows administrators to retrieve any user without private fields', async () => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({
            username: 'customer-one',
            displayName: 'Customer One'
        });

        const response = await agent
            .get(`/api/users/${user._id}`);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            id: user._id.toString(),
            displayName: 'Customer One',
            username: 'customer-one',
            email: 'customer-one@example.com',
            role: 'customer'
        });
    });

    test('allows customers to retrieve only their own public account', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .get(`/api/users/${user._id}`);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            id: user._id.toString(),
            displayName: user.displayName,
            username: user.username,
            email: user.email,
            role: 'customer'
        });
    });

    test('returns not found when a customer requests another user', async () => {
        const { agent } = await loginAs('customer');
        const otherUser = await seedUser({
            username: 'another-customer'
        });

        const response = await agent
            .get(`/api/users/${otherUser._id}`);

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('User not found.');
    });
});

describe('User management mutation authorization', () => {
    test('rejects unauthenticated role updates', async () => {
        const user = await seedUser({ username: 'customer-one' });

        const response = await request(app)
            .put(`/api/users/${user._id}`)
            .send({ role: 'admin' });

        expect(response.status).toBe(401);
    });

    test('rejects unauthenticated user deletions', async () => {
        const user = await seedUser({ username: 'customer-one' });

        const response = await request(app)
            .delete(`/api/users/${user._id}`);

        expect(response.status).toBe(401);
    });

    test('prevents customers from changing their own role', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ role: 'admin' });

        expect(response.status).toBe(403);
    });

    test('prevents customers from changing another user role', async () => {
        const { agent } = await loginAs('customer');

        const otherUser = await seedUser({
            username: 'another-customer'
        });

        const response = await agent
            .put(`/api/users/${otherUser._id}`)
            .send({ role: 'admin' });

        expect(response.status).toBe(403);
    });

    test('prevents customers from deleting their own account', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .delete(`/api/users/${user._id}`);

        expect(response.status).toBe(403);
    });

    test('prevents customers from deleting another account', async () => {
        const { agent } = await loginAs('customer');

        const otherUser = await seedUser({
            username: 'another-customer'
        });

        const response = await agent
            .delete(`/api/users/${otherUser._id}`);

        expect(response.status).toBe(403);
    });
});

describe('PUT /api/users/:id - Customer display name updates', () => {
    test('allows a customer to update and persist their own display name', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ displayName: '  Updated Customer  ' });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            id: user._id.toString(),
            displayName: 'Updated Customer',
            username: user.username,
            email: user.email,
            role: 'customer'
        });

        const storedUser = await User.findById(user._id);
        expect(storedUser.displayName).toBe('Updated Customer');
    });

    test('prevents a customer from changing another user display name', async () => {
        const { agent } = await loginAs('customer');
        const otherUser = await seedUser({
            username: 'another-customer',
            displayName: 'Original Name'
        });

        const response = await agent
            .put(`/api/users/${otherUser._id}`)
            .send({ displayName: 'Attempted Change' });

        expect(response.status).toBe(403);

        const unchangedUser = await User.findById(otherUser._id);
        expect(unchangedUser.displayName).toBe('Original Name');
    });

    test('prevents a customer from changing fields other than display name', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({
                displayName: 'Attempted Change',
                username: 'changed-username',
                email: 'changed-email@example.com',
                role: 'admin'
            });

        expect(response.status).toBe(403);

        const unchangedUser = await User.findById(user._id);
        expect(unchangedUser.displayName).toBe(user.displayName);
        expect(unchangedUser.username).toBe(user.username);
        expect(unchangedUser.email).toBe(user.email);
        expect(unchangedUser.role.toString()).toBe(user.role.toString());
    });

    test('rejects an empty display name without changing the user', async () => {
        const { agent, user } = await loginAs('customer');

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ displayName: '   ' });

        expect(response.status).toBe(400);

        const unchangedUser = await User.findById(user._id);
        expect(unchangedUser.displayName).toBe(user.displayName);
    });
});

describe('GET /api/users - Pagination', () => {
    const seedMultipleUsers = async (count) => {
        for (let index = 1; index <= count; index++) {
            await seedUser({
                username: `user-${String(index).padStart(2, '0')}`
            });
        }
    };

    test('uses default pagination of 10 users per page', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(14);

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(10);

        expect(response.body.pagination).toEqual({
            totalItems: 15,
            totalPages: 2,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: true,
            hasPreviousPage: false
        });

        expect(response.body.query).toEqual({
            search: '',
            filters: {
                role: null
            },
            sortBy: 'username',
            sortOrder: 'asc'
        });

    });

    test('returns the remaining users on the second page', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(14);

        const response = await agent.get('/api/users?page=2');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(5);

        expect(response.body.pagination).toEqual({
            totalItems: 15,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: true
        });

        expect(response.body.users.map(user => user.username))
            .toEqual([
                'user-10',
                'user-11',
                'user-12',
                'user-13',
                'user-14'
            ]);
    });

    test('supports a custom page size', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(11);

        const response = await agent.get('/api/users?limit=5');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(5);

        expect(response.body.pagination).toEqual({
            totalItems: 12,
            totalPages: 3,
            currentPage: 1,
            itemsPerPage: 5,
            hasNextPage: true,
            hasPreviousPage: false
        });
    });

    test('supports a custom page and page size together', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(11);

        const response = await agent
            .get('/api/users?page=2&limit=5');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual([
                'user-05',
                'user-06',
                'user-07',
                'user-08',
                'user-09'
            ]);

        expect(response.body.pagination).toEqual({
            totalItems: 12,
            totalPages: 3,
            currentPage: 2,
            itemsPerPage: 5,
            hasNextPage: true,
            hasPreviousPage: true
        });
    });

    test('does not duplicate users across consecutive pages', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(14);

        const firstPage = await agent
            .get('/api/users?page=1');

        const secondPage = await agent
            .get('/api/users?page=2');

        expect(firstPage.status).toBe(200);
        expect(secondPage.status).toBe(200);

        const allIds = [
            ...firstPage.body.users.map(user => user.id),
            ...secondPage.body.users.map(user => user.id)
        ];

        expect(allIds).toHaveLength(15);
        expect(new Set(allIds).size).toBe(15);
    });

    test('supports a minimum page size of one', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(2);

        const response = await agent.get('/api/users?limit=1');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);

        expect(response.body.pagination).toEqual({
            totalItems: 3,
            totalPages: 3,
            currentPage: 1,
            itemsPerPage: 1,
            hasNextPage: true,
            hasPreviousPage: false
        });
    });

    test('supports the maximum page size of 50', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(51);

        const response = await agent.get('/api/users?limit=50');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(50);

        expect(response.body.pagination).toEqual({
            totalItems: 52,
            totalPages: 2,
            currentPage: 1,
            itemsPerPage: 50,
            hasNextPage: true,
            hasPreviousPage: false
        });
    });

    test('returns correct metadata for an exact page boundary', async () => {
        const { agent } = await loginAs('admin');

        await seedMultipleUsers(19);

        const response = await agent.get('/api/users?page=2');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(10);

        expect(response.body.pagination).toEqual({
            totalItems: 20,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: true
        });
    });
});

describe('GET /api/users - Sorting', () => {
        test('sorts usernames in ascending order by default', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'zulu' });
        await seedUser({ username: 'charlie' });
        await seedUser({ username: 'bravo' });

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['admin', 'bravo', 'charlie', 'zulu']);

        expect(response.body.query).toEqual({
            search: '',
            filters: {
                role: null
            },
            sortBy: 'username',
            sortOrder: 'asc'
        });
    });

    test('supports explicit ascending username sorting', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'charlie' });
        await seedUser({ username: 'bravo' });

        const response = await agent
            .get('/api/users?sortBy=username&sortOrder=asc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['admin', 'bravo', 'charlie']);
    });

    test('supports descending username sorting', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'bravo' });
        await seedUser({ username: 'zulu' });
        await seedUser({ username: 'charlie' });

        const response = await agent
            .get('/api/users?sortBy=username&sortOrder=desc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['zulu', 'charlie', 'bravo', 'admin']);

        expect(response.body.query).toEqual({
            search: '',
            filters: {
                role: null
            },
            sortBy: 'username',
            sortOrder: 'desc'
        });
    });

    test('sorts mixed-case usernames in case-insensitive ascending order', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'Zulu' });
        await seedUser({ username: 'charlie' });
        await seedUser({ username: 'Bravo' });
        await seedUser({ username: 'delta' });

        const response = await agent
            .get('/api/users?sortOrder=asc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual([
                'admin',
                'Bravo',
                'charlie',
                'delta',
                'Zulu'
            ]);
    });

    test('sorts mixed-case usernames in case-insensitive descending order', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'Zulu' });
        await seedUser({ username: 'charlie' });
        await seedUser({ username: 'Bravo' });
        await seedUser({ username: 'delta' });

        const response = await agent
            .get('/api/users?sortOrder=desc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual([
                'Zulu',
                'delta',
                'charlie',
                'Bravo',
                'admin'
            ]);
    });

    test('applies sorting before pagination', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'echo' });
        await seedUser({ username: 'bravo' });
        await seedUser({ username: 'delta' });
        await seedUser({ username: 'charlie' });

        const response = await agent
            .get('/api/users?page=2&limit=2&sortOrder=desc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['charlie', 'bravo']);

        expect(response.body.pagination).toEqual({
            totalItems: 5,
            totalPages: 3,
            currentPage: 2,
            itemsPerPage: 2,
            hasNextPage: true,
            hasPreviousPage: true
        });
    });

    test.each(['asc', 'desc'])(
        'uses stable secondary ID sorting for equivalent usernames in %s order',
        async (sortOrder) => {
            const { agent } = await loginAs('admin');

            const firstUser = await seedUser({
                username: 'Bravo',
                email: 'bravo-one@example.com'
            });

            const secondUser = await seedUser({
                username: 'bravo',
                email: 'bravo-two@example.com'
            });

            const thirdUser = await seedUser({
                username: 'BRAVO',
                email: 'bravo-three@example.com'
            });

            const expectedIds = [
                firstUser._id.toString(),
                secondUser._id.toString(),
                thirdUser._id.toString()
            ].sort();

            const response = await agent
                .get(`/api/users?sortOrder=${sortOrder}`);

            expect(response.status).toBe(200);

            const matchingUsers = response.body.users.filter(
                user => user.username.toLowerCase() === 'bravo'
            );

            expect(matchingUsers.map(user => user.id))
                .toEqual(expectedIds);
        }
    );

    test('maintains consistent ordering across repeated requests', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'Zulu' });
        await seedUser({ username: 'bravo' });
        await seedUser({ username: 'Charlie' });
        await seedUser({ username: 'delta' });

        const firstResponse = await agent
            .get('/api/users?page=2&limit=2&sortOrder=asc');

        const secondResponse = await agent
            .get('/api/users?page=2&limit=2&sortOrder=asc');

        expect(firstResponse.status).toBe(200);
        expect(secondResponse.status).toBe(200);

        expect(secondResponse.body).toEqual(firstResponse.body);
    });
});

describe('GET /api/users - Invalid query parameters', () => {
    test.each([
        ['zero page', 'page=0'],
        ['negative page', 'page=-1'],
        ['decimal page', 'page=1.5'],
        ['non-numeric page', 'page=abc'],
        ['empty page', 'page='],
        ['page with leading zero', 'page=01'],
        ['repeated page', 'page=1&page=2'],
        ['unsafe page integer', 'page=9007199254740992'],
        ['zero limit', 'limit=0'],
        ['negative limit', 'limit=-1'],
        ['decimal limit', 'limit=2.5'],
        ['non-numeric limit', 'limit=abc'],
        ['empty limit', 'limit='],
        ['limit with leading zero', 'limit=01'],
        ['repeated limit', 'limit=10&limit=20'],
        ['limit above maximum', 'limit=51'],
        ['unsafe limit integer', 'limit=9007199254740992'],
        ['unsafe calculated skip', 'page=9007199254740991&limit=50'],
        ['unsupported sort field', 'sortBy=email'],
        ['empty sort field', 'sortBy='],
        ['repeated sort field', 'sortBy=username&sortBy=email'],
        ['unsupported sort order', 'sortOrder=random'],
        ['uppercase sort order', 'sortOrder=ASC'],
        ['empty sort order', 'sortOrder='],
        ['repeated sort order', 'sortOrder=asc&sortOrder=desc']
    ])('rejects %s', async (_description, query) => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get(`/api/users?${query}`);

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('identifies the allowed sort fields in the error response', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?sortBy=passwordHash');

        expect(response.status).toBe(400);

        expect(response.body).toEqual({
            error: 'Invalid sort field.',
            allowedFields: ['username']
        });
    });

    test('rejects invalid pagination parameters for customers', async () => {
        const { agent } = await loginAs('customer');

        const response = await agent
            .get('/api/users?page=0');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
    });

    test('rejects invalid sorting parameters for customers', async () => {
        const { agent } = await loginAs('customer');

        const response = await agent
            .get('/api/users?sortOrder=invalid');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
    });
});

describe('GET /api/users - Empty and out-of-range results', () => {
    test('returns an empty array for an out-of-range administrator page', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent
            .get('/api/users?page=5&limit=2');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 3,
            totalPages: 2,
            currentPage: 5,
            itemsPerPage: 2,
            hasNextPage: false,
            hasPreviousPage: true
        });
    });

    test('preserves sorting metadata for an empty page', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?page=10&sortOrder=desc');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.query).toEqual({
            search: '',
            filters: {
                role: null
            },
            sortBy: 'username',
            sortOrder: 'desc'
        });
    });

    test('returns empty results when no user records exist', async () => {
        const { agent, user } = await loginAs('admin');

        const deleteResponse = await agent
            .delete(`/api/users/${user._id}`);

        expect(deleteResponse.status).toBe(204);

        const response = await agent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });
    });

    test('returns empty results when a customer account no longer exists', async () => {
        const { agent: customerAgent, user } =
            await loginAs('customer');

        const { agent: adminAgent } = await loginAs('admin');

        const deleteResponse = await adminAgent
            .delete(`/api/users/${user._id}`);

        expect(deleteResponse.status).toBe(204);

        const response = await customerAgent.get('/api/users');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });
    });

    test('returns an empty page without exposing unrelated customer accounts', async () => {
        const { agent } = await loginAs('customer');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent
            .get('/api/users?page=100&limit=50&sortOrder=desc');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 1,
            totalPages: 1,
            currentPage: 100,
            itemsPerPage: 50,
            hasNextPage: false,
            hasPreviousPage: true
        });
    });
});

describe('User management - Administrator mutations', () => {
    test('allows an administrator to promote a customer', async () => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({ username: 'customer-one' });

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ role: 'admin' });

        expect(response.status).toBe(200);
        expect(response.body.id).toBe(user._id.toString());
        expect(response.body.role).toBe('admin');
        expect(response.body).not.toHaveProperty('passwordHash');

        const listResponse = await agent.get('/api/users');

        expect(listResponse.status).toBe(200);

        const updatedUser = listResponse.body.users.find(
            item => item.id === user._id.toString()
        );

        expect(updatedUser.role).toBe('admin');
    });

    test('allows an administrator to demote another administrator', async () => {
        const { agent } = await loginAs('admin');

        const user = await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ role: 'customer' });

        expect(response.status).toBe(200);
        expect(response.body.role).toBe('customer');

        const listResponse = await agent.get('/api/users');

        expect(listResponse.status).toBe(200);

        const updatedUser = listResponse.body.users.find(
            item => item.id === user._id.toString()
        );

        expect(updatedUser.role).toBe('customer');
    });

    test('returns only public fields after a role update', async () => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({ username: 'customer-one' });

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send({ role: 'admin' });

        expect(response.status).toBe(200);

        expect(Object.keys(response.body).sort()).toEqual([
            'displayName',
            'email',
            'id',
            'role',
            'username'
        ]);
    });

    test.each([
        ['unsupported role', { role: 'superadmin' }],
        ['empty role', { role: '' }],
        ['uppercase role', { role: 'ADMIN' }],
        ['missing role', {}],
        ['null role', { role: null }],
        ['numeric role', { role: 123 }],
        ['array role', { role: ['admin'] }]
    ])('rejects a role update with %s', async (_description, body) => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({ username: 'customer-one' });

        const response = await agent
            .put(`/api/users/${user._id}`)
            .send(body);

        expect(response.status).toBe(400);
        expect(response.body.message)
            .toBe('Role must be customer or admin.');

        const listResponse = await agent.get('/api/users');

        expect(listResponse.status).toBe(200);

        const unchangedUser = listResponse.body.users.find(
            item => item.id === user._id.toString()
        );

        expect(unchangedUser.role).toBe('customer');
    });

    test('returns 404 when updating a nonexistent user', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .put('/api/users/000000000000000000000000')
            .send({ role: 'admin' });

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('User not found.');
    });

    test('returns 404 when updating an invalid user ID', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .put('/api/users/invalid-id')
            .send({ role: 'admin' });

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('User not found.');
    });

    test('allows an administrator to delete a user', async () => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({ username: 'customer-one' });

        const response = await agent
            .delete(`/api/users/${user._id}`);

        expect(response.status).toBe(204);
        expect(response.text).toBe('');

        const listResponse = await agent.get('/api/users');

        expect(listResponse.status).toBe(200);
        expect(listResponse.body.users).toHaveLength(1);
        expect(listResponse.body.pagination.totalItems).toBe(1);

        expect(listResponse.body.users.some(
            item => item.id === user._id.toString()
        )).toBe(false);
    });

    test('updates pagination totals after deleting a user', async () => {
        const { agent } = await loginAs('admin');

        for (let index = 1; index <= 10; index++) {
            await seedUser({
                username: `user-${String(index).padStart(2, '0')}`
            });
        }

        const beforeResponse = await agent.get('/api/users?page=2');

        expect(beforeResponse.status).toBe(200);
        expect(beforeResponse.body.users).toHaveLength(1);
        expect(beforeResponse.body.pagination.totalItems).toBe(11);
        expect(beforeResponse.body.pagination.totalPages).toBe(2);

        const userId = beforeResponse.body.users[0].id;

        const deleteResponse = await agent
            .delete(`/api/users/${userId}`);

        expect(deleteResponse.status).toBe(204);

        const afterResponse = await agent.get('/api/users?page=1');

        expect(afterResponse.status).toBe(200);
        expect(afterResponse.body.users).toHaveLength(10);

        expect(afterResponse.body.pagination).toEqual({
            totalItems: 10,
            totalPages: 1,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });
    });

    test('returns 404 when deleting a nonexistent user', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .delete('/api/users/000000000000000000000000');

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('User not found.');
    });

    test('returns 404 when deleting an invalid user ID', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .delete('/api/users/invalid-id');

        expect(response.status).toBe(404);
        expect(response.body.message).toBe('User not found.');
    });

    test('returns 404 when attempting to delete the same user twice', async () => {
        const { agent } = await loginAs('admin');
        const user = await seedUser({ username: 'customer-one' });

        const firstResponse = await agent
            .delete(`/api/users/${user._id}`);

        expect(firstResponse.status).toBe(204);

        const secondResponse = await agent
            .delete(`/api/users/${user._id}`);

        expect(secondResponse.status).toBe(404);
        expect(secondResponse.body.message).toBe('User not found.');
    });
});

describe('GET /api/users - Search and filtering', () => {
    test('finds users by display name', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'user-one',
            displayName: 'Alexander Morgan'
        });

        await seedUser({
            username: 'user-two',
            displayName: 'Benjamin Wilson'
        });

        const response = await agent
            .get('/api/users?search=Alexander');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);

        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());

        expect(response.body.pagination).toEqual({
            totalItems: 1,
            totalPages: 1,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });

        expect(response.body.query).toEqual({
            search: 'Alexander',
            filters: {
                role: null
            },
            sortBy: 'username',
            sortOrder: 'asc'
        });
    });
        test('finds users by username', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'railoperator',
            displayName: 'James Wilson',
            email: 'james@example.com'
        });

        await seedUser({
            username: 'anotheruser'
        });

        const response = await agent
            .get('/api/users?search=railoperator');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());
        expect(response.body.pagination.totalItems).toBe(1);
    });

    test('finds users by email', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'user-one',
            displayName: 'James Wilson',
            email: 'railoperator@example.com'
        });

        await seedUser({
            username: 'user-two'
        });

        const response = await agent
            .get('/api/users?search=railoperator');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());
        expect(response.body.pagination.totalItems).toBe(1);
    });

    test('returns multiple users matching a search term', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({
            username: 'bravo',
            displayName: 'James Morgan'
        });

        await seedUser({
            username: 'charlie',
            displayName: 'Sarah Morgan'
        });

        await seedUser({
            username: 'delta',
            displayName: 'Benjamin Wilson'
        });

        const response = await agent
            .get('/api/users?search=Morgan');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['bravo', 'charlie']);

        expect(response.body.pagination.totalItems).toBe(2);
    });

    test('returns empty results when no users match the search', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });

        const response = await agent
            .get('/api/users?search=nonexistentkeyword');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });

        expect(response.body.query.search)
            .toBe('nonexistentkeyword');
    });

    test('matches search terms case-insensitively', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'user-one',
            displayName: 'Alexander Morgan'
        });

        const response = await agent
            .get('/api/users?search=ALEXANDER');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());
    });

    test('trims whitespace around search terms', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'user-one',
            displayName: 'Alexander Morgan'
        });

        const response = await agent
            .get('/api/users')
            .query({ search: '  Alexander  ' });

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);
        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());

        expect(response.body.query.search)
            .toBe('Alexander');
    });

    test('treats an empty search as no search filter', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent
            .get('/api/users?search=');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(3);
        expect(response.body.pagination.totalItems).toBe(3);
        expect(response.body.query.search).toBe('');
    });

    test('treats a whitespace-only search as no search filter', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent
            .get('/api/users')
            .query({ search: '   ' });

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(3);
        expect(response.body.pagination.totalItems).toBe(3);
        expect(response.body.query.search).toBe('');
    });

        test('accepts a search term of exactly 50 characters', async () => {
        const { agent } = await loginAs('admin');
        const search = 'a'.repeat(50);

        const response = await agent
            .get('/api/users')
            .query({ search });

        expect(response.status).toBe(200);
        expect(response.body.query.search).toBe(search);
        expect(response.body.users).toEqual([]);
        expect(response.body.pagination.totalItems).toBe(0);
    });

    test('rejects a search term longer than 50 characters', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users')
            .query({ search: 'a'.repeat(51) });

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('rejects repeated search parameters', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?search=Alexander&search=Morgan');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('rejects repeated identical search parameters', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?search=Alexander&search=Alexander');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('rejects an unsupported role filter', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?role=superadmin');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body.allowedRoles)
            .toEqual(['customer', 'admin']);

        expect(response.body).not.toHaveProperty('users');
    });

    test('rejects repeated role parameters', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?role=customer&role=admin');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('rejects repeated identical role parameters', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?role=customer&role=customer');

        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(response.body).not.toHaveProperty('users');
    });

    test('treats an empty role as no role filter', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        const response = await agent
            .get('/api/users?role=');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(3);
        expect(response.body.pagination.totalItems).toBe(3);
        expect(response.body.query.filters.role).toBeNull();
    });

        test('filters users by customer role', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });
        await seedUser({ username: 'customer-two' });

        await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?role=customer');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['customer-one', 'customer-two']);

        expect(response.body.users.every(
            user => user.role === 'customer'
        )).toBe(true);

        expect(response.body.pagination.totalItems).toBe(2);
        expect(response.body.pagination.totalPages).toBe(1);
        expect(response.body.query.filters.role).toBe('customer');
    });

    test('filters users by administrator role', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({ username: 'customer-one' });

        await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?role=admin');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['admin', 'another-admin']);

        expect(response.body.users.every(
            user => user.role === 'admin'
        )).toBe(true);

        expect(response.body.pagination.totalItems).toBe(2);
        expect(response.body.query.filters.role).toBe('admin');
    });

    test('returns empty results when no users match the role filter', async () => {
        const { agent } = await loginAs('admin');

        const response = await agent
            .get('/api/users?role=customer');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });

        expect(response.body.query.filters.role).toBe('customer');
    });

    test('combines keyword search with role filtering', async () => {
        const { agent } = await loginAs('admin');

        const matchingUser = await seedUser({
            username: 'customer-one',
            displayName: 'Alexander Morgan'
        });

        await seedUser({
            username: 'customer-two',
            displayName: 'Benjamin Wilson'
        });

        await seedUser({
            username: 'another-admin',
            displayName: 'Sarah Morgan',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?search=Morgan&role=customer');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);

        expect(response.body.users[0].id)
            .toBe(matchingUser._id.toString());

        expect(response.body.users[0].role).toBe('customer');
        expect(response.body.pagination.totalItems).toBe(1);

        expect(response.body.query).toEqual({
            search: 'Morgan',
            filters: {
                role: 'customer'
            },
            sortBy: 'username',
            sortOrder: 'asc'
        });
    });

    test('returns empty results when combined filters have no matches', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({
            username: 'customer-one',
            displayName: 'Benjamin Wilson'
        });

        await seedUser({
            username: 'another-admin',
            displayName: 'Alexander Morgan',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?search=Morgan&role=customer');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });

        expect(response.body.query.search).toBe('Morgan');
        expect(response.body.query.filters.role).toBe('customer');
    });

        test('calculates pagination totals using filtered results', async () => {
        const { agent } = await loginAs('admin');

        for (let index = 1; index <= 12; index++) {
            await seedUser({
                username: `customer-${String(index).padStart(2, '0')}`
            });
        }

        await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?role=customer&limit=5');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(5);

        expect(response.body.users.map(user => user.username))
            .toEqual([
                'customer-01',
                'customer-02',
                'customer-03',
                'customer-04',
                'customer-05'
            ]);

        expect(response.body.pagination).toEqual({
            totalItems: 12,
            totalPages: 3,
            currentPage: 1,
            itemsPerPage: 5,
            hasNextPage: true,
            hasPreviousPage: false
        });
    });

    test('does not duplicate filtered users across consecutive pages', async () => {
        const { agent } = await loginAs('admin');

        for (let index = 1; index <= 7; index++) {
            await seedUser({
                username: `customer-${String(index).padStart(2, '0')}`,
                displayName: `Morgan User ${index}`
            });
        }

        await seedUser({
            username: 'unrelated-customer',
            displayName: 'Benjamin Wilson'
        });

        await seedUser({
            username: 'another-admin',
            displayName: 'Alexander Morgan',
            roleName: 'admin'
        });

        const firstPage = await agent
            .get('/api/users?search=Morgan&role=customer&page=1&limit=4');

        const secondPage = await agent
            .get('/api/users?search=Morgan&role=customer&page=2&limit=4');

        expect(firstPage.status).toBe(200);
        expect(secondPage.status).toBe(200);

        expect(firstPage.body.users).toHaveLength(4);
        expect(secondPage.body.users).toHaveLength(3);

        const allIds = [
            ...firstPage.body.users.map(user => user.id),
            ...secondPage.body.users.map(user => user.id)
        ];

        expect(allIds).toHaveLength(7);
        expect(new Set(allIds).size).toBe(7);

        expect(firstPage.body.pagination.totalItems).toBe(7);
        expect(secondPage.body.pagination.totalItems).toBe(7);
        expect(secondPage.body.pagination.hasNextPage).toBe(false);
        expect(secondPage.body.pagination.hasPreviousPage).toBe(true);
    });

    test('returns an empty page when filtered pagination is out of range', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({
            username: 'customer-one',
            displayName: 'Alexander Morgan'
        });

        await seedUser({
            username: 'customer-two',
            displayName: 'Sarah Morgan'
        });

        const response = await agent
            .get('/api/users?search=Morgan&role=customer&page=3&limit=1');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 2,
            totalPages: 2,
            currentPage: 3,
            itemsPerPage: 1,
            hasNextPage: false,
            hasPreviousPage: true
        });

        expect(response.body.query.search).toBe('Morgan');
        expect(response.body.query.filters.role).toBe('customer');
    });

    test('sorts filtered results in case-insensitive ascending order', async () => {
        const { agent } = await loginAs('admin');

        await seedUser({
            username: 'Zulu',
            displayName: 'James Morgan'
        });

        await seedUser({
            username: 'charlie',
            displayName: 'Sarah Morgan'
        });

        await seedUser({
            username: 'Bravo',
            displayName: 'Alexander Morgan'
        });

        await seedUser({
            username: 'alpha',
            displayName: 'Benjamin Wilson'
        });

        const response = await agent
            .get('/api/users?search=Morgan&role=customer&sortOrder=asc');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['Bravo', 'charlie', 'Zulu']);

        expect(response.body.pagination.totalItems).toBe(3);
        expect(response.body.query.sortOrder).toBe('asc');
    });

    test('applies descending sorting to filtered results before pagination', async () => {
        const { agent } = await loginAs('admin');

        for (const username of ['Bravo', 'charlie', 'delta', 'Zulu']) {
            await seedUser({
                username,
                displayName: 'Morgan User'
            });
        }

        await seedUser({
            username: 'echo',
            displayName: 'Benjamin Wilson'
        });

        const response = await agent
            .get('/api/users?search=Morgan&role=customer&sortOrder=desc&page=2&limit=2');

        expect(response.status).toBe(200);

        expect(response.body.users.map(user => user.username))
            .toEqual(['charlie', 'Bravo']);

        expect(response.body.pagination).toEqual({
            totalItems: 4,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 2,
            hasNextPage: false,
            hasPreviousPage: true
        });

        expect(response.body.query.sortOrder).toBe('desc');
    });

        test('allows customers to search for their own account', async () => {
        const { agent, user } = await loginAs('customer', 'railcustomer');

        await seedUser({
            username: 'another-customer',
            displayName: 'Railcustomer Morgan'
        });

        const response = await agent
            .get('/api/users?search=railcustomer');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);

        expect(response.body.users[0].id)
            .toBe(user._id.toString());

        expect(response.body.pagination.totalItems).toBe(1);
    });

    test('prevents customers from searching for another user account', async () => {
        const { agent } = await loginAs('customer');

        await seedUser({
            username: 'another-customer',
            displayName: 'Alexander Morgan'
        });

        const response = await agent
            .get('/api/users?search=Alexander');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);

        expect(response.body.pagination).toEqual({
            totalItems: 0,
            totalPages: 0,
            currentPage: 1,
            itemsPerPage: 10,
            hasNextPage: false,
            hasPreviousPage: false
        });
    });

    test('prevents customers from retrieving administrator accounts using role filters', async () => {
        const { agent } = await loginAs('customer');

        await seedUser({
            username: 'another-admin',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?role=admin');

        expect(response.status).toBe(200);
        expect(response.body.users).toEqual([]);
        expect(response.body.pagination.totalItems).toBe(0);
        expect(response.body.pagination.totalPages).toBe(0);
        expect(response.body.query.filters.role).toBe('admin');
    });

    test('restricts combined search and role filters to the authenticated customer', async () => {
        const { agent, user } = await loginAs('customer', 'railcustomer');

        await seedUser({
            username: 'another-customer',
            displayName: 'Railcustomer Morgan'
        });

        await seedUser({
            username: 'another-admin',
            displayName: 'Railcustomer Wilson',
            roleName: 'admin'
        });

        const response = await agent
            .get('/api/users?search=railcustomer&role=customer&limit=50');

        expect(response.status).toBe(200);
        expect(response.body.users).toHaveLength(1);

        expect(response.body.users[0].id)
            .toBe(user._id.toString());

        expect(response.body.pagination.totalItems).toBe(1);
        expect(response.body.pagination.totalPages).toBe(1);

        expect(response.body.query).toEqual({
            search: 'railcustomer',
            filters: {
                role: 'customer'
            },
            sortBy: 'username',
            sortOrder: 'asc'
        });
    });

        test('updates filtered results after a user role changes', async () => {
        const { agent } = await loginAs('admin');

        const promotedUser = await seedUser({
            username: 'customer-one',
            displayName: 'Alexander Morgan'
        });

        const remainingUser = await seedUser({
            username: 'customer-two',
            displayName: 'Sarah Morgan'
        });

        const beforeResponse = await agent
            .get('/api/users?search=Morgan&role=customer');

        expect(beforeResponse.status).toBe(200);
        expect(beforeResponse.body.users).toHaveLength(2);
        expect(beforeResponse.body.pagination.totalItems).toBe(2);

        const updateResponse = await agent
            .put(`/api/users/${promotedUser._id}`)
            .send({ role: 'admin' });

        expect(updateResponse.status).toBe(200);
        expect(updateResponse.body.role).toBe('admin');

        const customerResponse = await agent
            .get('/api/users?search=Morgan&role=customer');

        expect(customerResponse.status).toBe(200);
        expect(customerResponse.body.users).toHaveLength(1);
        expect(customerResponse.body.pagination.totalItems).toBe(1);

        expect(customerResponse.body.users[0].id)
            .toBe(remainingUser._id.toString());

        const adminResponse = await agent
            .get('/api/users?search=Morgan&role=admin');

        expect(adminResponse.status).toBe(200);
        expect(adminResponse.body.users).toHaveLength(1);
        expect(adminResponse.body.pagination.totalItems).toBe(1);

        expect(adminResponse.body.users[0].id)
            .toBe(promotedUser._id.toString());
    });

    test('updates filtered pagination totals after deleting a user', async () => {
        const { agent } = await loginAs('admin');

        for (let index = 1; index <= 6; index++) {
            await seedUser({
                username: `customer-${String(index).padStart(2, '0')}`,
                displayName: `Morgan User ${index}`
            });
        }

        await seedUser({
            username: 'unrelated-customer',
            displayName: 'Benjamin Wilson'
        });

        const beforeResponse = await agent
            .get('/api/users?search=Morgan&role=customer&page=2&limit=5');

        expect(beforeResponse.status).toBe(200);
        expect(beforeResponse.body.users).toHaveLength(1);

        expect(beforeResponse.body.pagination).toEqual({
            totalItems: 6,
            totalPages: 2,
            currentPage: 2,
            itemsPerPage: 5,
            hasNextPage: false,
            hasPreviousPage: true
        });

        const userId = beforeResponse.body.users[0].id;

        const deleteResponse = await agent
            .delete(`/api/users/${userId}`);

        expect(deleteResponse.status).toBe(204);

        const afterResponse = await agent
            .get('/api/users?search=Morgan&role=customer&page=1&limit=5');

        expect(afterResponse.status).toBe(200);
        expect(afterResponse.body.users).toHaveLength(5);

        expect(afterResponse.body.pagination).toEqual({
            totalItems: 5,
            totalPages: 1,
            currentPage: 1,
            itemsPerPage: 5,
            hasNextPage: false,
            hasPreviousPage: false
        });

        expect(afterResponse.body.users.some(
            user => user.id === userId
        )).toBe(false);

        const previousPageResponse = await agent
            .get('/api/users?search=Morgan&role=customer&page=2&limit=5');

        expect(previousPageResponse.status).toBe(200);
        expect(previousPageResponse.body.users).toEqual([]);
        expect(previousPageResponse.body.pagination.totalItems).toBe(5);
        expect(previousPageResponse.body.pagination.totalPages).toBe(1);
    });
});