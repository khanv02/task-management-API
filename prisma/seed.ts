import { PrismaClient, TaskStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function seedUserTasks(
  userId: number,
  tasks: Array<{ title: string; description: string; status: TaskStatus }>,
) {
  const existingCount = await prisma.task.count({ where: { userId } });
  if (existingCount > 0) {
    return 0;
  }

  await prisma.task.createMany({
    data: tasks.map((task) => ({ ...task, userId })),
  });
  return tasks.length;
}

async function main() {
  const hashedPassword = await bcrypt.hash('Password123!', 10);

  const alice = await prisma.user.upsert({
    where: { email: 'alice@example.com' },
    update: {},
    create: {
      email: 'alice@example.com',
      password: hashedPassword,
      name: 'Alice Nguyen',
    },
  });

  const bob = await prisma.user.upsert({
    where: { email: 'bob@example.com' },
    update: {},
    create: {
      email: 'bob@example.com',
      password: hashedPassword,
      name: 'Bob Tran',
    },
  });

  const aliceCreated = await seedUserTasks(alice.id, [
    {
      title: 'Explore Postman request structure',
      description: 'Inspect headers, query params, and JSON body payloads',
      status: TaskStatus.TODO,
    },
    {
      title: 'Practice JWT login flow',
      description: 'Save accessToken from /auth/login into environment',
      status: TaskStatus.TODO,
    },
    {
      title: 'Test pagination and filtering',
      description: 'Query GET /tasks with page, limit, and status',
      status: TaskStatus.IN_PROGRESS,
    },
    {
      title: 'Review API validation errors',
      description: 'Verify 400 responses on invalid DTO inputs',
      status: TaskStatus.DONE,
    },
  ]);

  const bobCreated = await seedUserTasks(bob.id, [
    {
      title: 'Verify task ownership isolation',
      description: 'Ensure Alice receives 403 when accessing Bob tasks',
      status: TaskStatus.TODO,
    },
    {
      title: 'Check Bob completed task',
      description: 'Seeded DONE task for filtering tests',
      status: TaskStatus.DONE,
    },
  ]);

  console.log(
    `Seeded users (alice=${alice.id}, bob=${bob.id}) and created tasks (alice=${aliceCreated}, bob=${bobCreated})`,
  );
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
