import { beforeAll, describe, expect, test } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { createUser, hashPassword } from '../src/models/users.js';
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