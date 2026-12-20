import { Injectable } from '@nestjs/common';
import { Prisma, Task, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TasksRepository {
  constructor(private readonly prisma: PrismaService) {}

  findManyPaginated(params: {
    userId: number;
    status?: TaskStatus;
    page: number;
    limit: number;
  }): Promise<[Task[], number]> {
    const where: Prisma.TaskWhereInput = {
      userId: params.userId,
      ...(params.status ? { status: params.status } : {}),
    };
    const skip = (params.page - 1) * params.limit;

    return Promise.all([
      this.prisma.task.findMany({
        where,
        skip,
        take: params.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.task.count({ where }),
    ]);
  }

  findById(id: number): Promise<Task | null> {
    return this.prisma.task.findUnique({ where: { id } });
  }

  create(data: {
    title: string;
    description?: string;
    status?: TaskStatus;
    userId: number;
  }): Promise<Task> {
    return this.prisma.task.create({ data });
  }

  update(
    id: number,
    data: {
      title?: string;
      description?: string;
      status?: TaskStatus;
    },
  ): Promise<Task> {
    return this.prisma.task.update({ where: { id }, data });
  }

  delete(id: number): Promise<Task> {
    return this.prisma.task.delete({ where: { id } });
  }
}
