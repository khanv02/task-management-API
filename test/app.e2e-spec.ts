import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

function expectErrorShape(
  body: ErrorBody,
  expectedStatus: number,
  expectedPath: string,
) {
  expect(body).toEqual({
    statusCode: expectedStatus,
    error: expect.any(String),
    message: expect.anything(),
    path: expect.stringContaining(expectedPath),
    timestamp: expect.any(String),
  });
  expect(body.error.length).toBeGreaterThan(0);
  const hasMessage =
    (typeof body.message === 'string' && body.message.length > 0) ||
    (Array.isArray(body.message) && body.message.length > 0);
  expect(hasMessage).toBe(true);
  expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
}

describe('Task Management API (e2e)', () => {
  let app: INestApplication;

  const testDbFile = path.resolve(__dirname, '..', 'prisma', 'test.db');
  const testDbUrl = 'file:./test.db';

  const userA = {
    email: 'usera@example.com',
    password: 'Password123!',
    name: 'User A',
  };
  const userB = {
    email: 'userb@example.com',
    password: 'Password123!',
    name: 'User B',
  };

  let tokenA: string;
  let tokenB: string;
  let userAId: number;
  let userBId: number;

  beforeAll(async () => {
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      const target = `${testDbFile}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }

    process.env.DATABASE_URL = testDbUrl;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-test-jwt-secret';
    process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1d';

    execSync('npx prisma db push --skip-generate', {
      cwd: path.resolve(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: testDbUrl },
      stdio: 'pipe',
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);

    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      const target = `${testDbFile}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
  });

  describe('Authentication (/api/v1/auth)', () => {
    it('POST /auth/register -> 201 creates user without password or accessToken', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(userA)
        .expect(201);

      expect(res.body).toEqual({
        id: expect.any(Number),
        email: userA.email,
        name: userA.name,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      expect(res.body).not.toHaveProperty('password');
      expect(res.body).not.toHaveProperty('accessToken');
      userAId = res.body.id;
    });

    it('POST /auth/register -> 409 on duplicate email (case-insensitive)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ ...userA, email: '  USERA@EXAMPLE.COM  ' })
        .expect(409);

      expectErrorShape(res.body, 409, '/api/v1/auth/register');
    });

    it('POST /auth/register -> 400 on invalid email and short password', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: '123' })
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/auth/register');
    });

    it('POST /auth/login -> 200 returns accessToken and user', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userA.email, password: userA.password })
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        user: {
          id: userAId,
          email: userA.email,
          name: userA.name,
        },
      });
      expect(res.body.accessToken.length).toBeGreaterThan(0);
      expect(res.body.user).not.toHaveProperty('password');
      tokenA = res.body.accessToken;
    });

    it('POST /auth/login -> 200 accepts case-insensitive email', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'USERA@EXAMPLE.COM', password: userA.password })
        .expect(200);

      expect(res.body.user.id).toBe(userAId);
      expect(res.body.user.email).toBe(userA.email);
    });

    it('POST /auth/login -> 401 on wrong password', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userA.email, password: 'WrongPassword999!' })
        .expect(401);

      expectErrorShape(res.body, 401, '/api/v1/auth/login');
      expect(res.body).not.toHaveProperty('accessToken');
    });

    it('POST /auth/login -> 401 on unknown email', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'Password123!' })
        .expect(401);

      expectErrorShape(res.body, 401, '/api/v1/auth/login');
      expect(res.body).not.toHaveProperty('accessToken');
    });
  });

  describe('Auth Guard (/api/v1/tasks)', () => {
    it('GET /tasks -> 401 when Authorization header is missing', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .expect(401);

      expectErrorShape(res.body, 401, '/api/v1/tasks');
    });

    it('GET /tasks -> 401 when Bearer token is invalid', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set('Authorization', 'Bearer invalid.token.here')
        .expect(401);

      expectErrorShape(res.body, 401, '/api/v1/tasks');
    });
  });

  describe('Tasks CRUD, Pagination & Filtering (/api/v1/tasks)', () => {
    let createdTaskId: number;

    it('POST /tasks -> 201 creates a task owned by the user', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          title: 'Primary Task',
          description: 'Initial description',
          status: 'TODO',
        })
        .expect(201);

      expect(res.body).toEqual({
        id: expect.any(Number),
        title: 'Primary Task',
        description: 'Initial description',
        status: 'TODO',
        userId: userAId,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      createdTaskId = res.body.id;
    });

    it('GET /tasks -> 200 supports pagination and status filtering', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Task 2', status: 'IN_PROGRESS' })
        .expect(201);

      await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Task 3', status: 'DONE' })
        .expect(201);

      const pageRes = await request(app.getHttpServer())
        .get('/api/v1/tasks?page=1&limit=2')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(pageRes.body.data).toHaveLength(2);
      expect(pageRes.body.meta).toEqual({
        total: 3,
        page: 1,
        limit: 2,
        totalPages: 2,
      });

      const page2Res = await request(app.getHttpServer())
        .get('/api/v1/tasks?page=2&limit=2')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(page2Res.body.data).toHaveLength(1);
      expect(page2Res.body.meta).toEqual({
        total: 3,
        page: 2,
        limit: 2,
        totalPages: 2,
      });

      const filteredRes = await request(app.getHttpServer())
        .get('/api/v1/tasks?status=DONE')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(filteredRes.body.data).toHaveLength(1);
      expect(filteredRes.body.data[0].status).toBe('DONE');
      expect(filteredRes.body.meta).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });
    });

    it('GET /tasks/:id -> 200 returns task by id', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(res.body.id).toBe(createdTaskId);
      expect(res.body.title).toBe('Primary Task');
      expect(res.body.description).toBe('Initial description');
    });

    it('PATCH /tasks/:id -> 200 partially updates task', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Primary Task Updated', status: 'IN_PROGRESS' })
        .expect(200);

      expect(res.body.id).toBe(createdTaskId);
      expect(res.body.title).toBe('Primary Task Updated');
      expect(res.body.status).toBe('IN_PROGRESS');
      expect(res.body.description).toBe('Initial description');
    });

    it('DELETE /tasks/:id -> 204 and subsequent GET returns 404', async () => {
      const delRes = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(204);

      expect(delRes.text).toBe('');

      const getRes = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);

      expectErrorShape(getRes.body, 404, `/api/v1/tasks/${createdTaskId}`);
    });
  });

  describe('Validation (/api/v1/tasks)', () => {
    it('POST /tasks -> 400 when title is missing', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({})
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks');
    });

    it('POST /tasks -> 400 when title is whitespace only', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: '   ' })
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks');
    });

    it('PATCH /tasks/:id -> 400 on whitespace title or invalid status', async () => {
      const titleRes = await request(app.getHttpServer())
        .patch('/api/v1/tasks/1')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: '   ' })
        .expect(400);
      expectErrorShape(titleRes.body, 400, '/api/v1/tasks/1');

      const statusRes = await request(app.getHttpServer())
        .patch('/api/v1/tasks/1')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ status: 'INVALID' })
        .expect(400);
      expectErrorShape(statusRes.body, 400, '/api/v1/tasks/1');
    });

    it('POST /tasks -> 400 on invalid status enum', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Invalid enum', status: 'INVALID' })
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks');
    });

    it('POST /tasks -> 400 on unknown extra field (forbidNonWhitelisted)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'Extra field', extra: 123 })
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks');
    });

    it('GET /tasks/:id -> 400 on non-numeric id (ParseIntPipe)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks/abc')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks/abc');
    });

    it('GET /tasks?page=0 -> 400 on invalid pagination query', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks?page=0')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(400);

      expectErrorShape(res.body, 400, '/api/v1/tasks?page=0');
    });
  });

  describe('Cross-user Authorization & 404 (/api/v1/tasks)', () => {
    let userATaskId: number;
    let userBTaskId: number;

    beforeAll(async () => {
      const regB = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(userB)
        .expect(201);
      userBId = regB.body.id;

      const loginB = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: userB.email, password: userB.password })
        .expect(200);
      tokenB = loginB.body.accessToken;

      const taskA = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ title: 'User A Private Task' })
        .expect(201);
      userATaskId = taskA.body.id;

      const taskB = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ title: 'User B Private Task' })
        .expect(201);
      userBTaskId = taskB.body.id;
    });

    it('GET /tasks returns only tasks owned by the authenticated user', async () => {
      const listA = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect(listA.body.data.length).toBeGreaterThan(0);
      for (const task of listA.body.data) {
        expect(task.userId).toBe(userAId);
      }
      expect(listA.body.data.some((t: { id: number }) => t.id === userBTaskId)).toBe(false);

      const listB = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(200);

      expect(listB.body.data).toHaveLength(1);
      expect(listB.body.data[0].id).toBe(userBTaskId);
      expect(listB.body.data[0].userId).toBe(userBId);
    });

    it('GET /tasks/:id -> 403 when User B reads User A task', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${userATaskId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);

      expectErrorShape(res.body, 403, `/api/v1/tasks/${userATaskId}`);
    });

    it('PATCH /tasks/:id -> 403 when User B updates User A task', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${userATaskId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ title: 'Hijacked' })
        .expect(403);

      expectErrorShape(res.body, 403, `/api/v1/tasks/${userATaskId}`);
    });

    it('DELETE /tasks/:id -> 403 when User B deletes User A task', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${userATaskId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .expect(403);

      expectErrorShape(res.body, 403, `/api/v1/tasks/${userATaskId}`);

      const stillExists = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${userATaskId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);
      expect(stillExists.body.title).toBe('User A Private Task');
    });

    it('GET /tasks/999999 -> 404 for non-existent task', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks/999999')
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(404);

      expectErrorShape(res.body, 404, '/api/v1/tasks/999999');
    });
  });
});
