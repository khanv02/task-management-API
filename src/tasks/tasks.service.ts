import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Task } from '@prisma/client';
import { CreateTaskDto } from './dto/create-task.dto';
import { QueryTasksDto } from './dto/query-tasks.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { TasksRepository } from './tasks.repository';

@Injectable()
export class TasksService {
  constructor(private readonly tasksRepository: TasksRepository) {}

  async findAll(userId: number, query: QueryTasksDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const [data, total] = await this.tasksRepository.findManyPaginated({
      userId,
      status: query.status,
      page,
      limit,
    });

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  create(userId: number, dto: CreateTaskDto): Promise<Task> {
    return this.tasksRepository.create({
      ...dto,
      userId,
    });
  }

  findOne(id: number, userId: number): Promise<Task> {
    return this.findOwnedTask(id, userId);
  }

  async update(id: number, userId: number, dto: UpdateTaskDto): Promise<Task> {
    await this.findOwnedTask(id, userId);
    return this.tasksRepository.update(id, dto);
  }

  async remove(id: number, userId: number): Promise<void> {
    await this.findOwnedTask(id, userId);
    await this.tasksRepository.delete(id);
  }

  private async findOwnedTask(id: number, userId: number): Promise<Task> {
    const task = await this.tasksRepository.findById(id);
    if (!task) {
      throw new NotFoundException('Task not found');
    }
    if (task.userId !== userId) {
      throw new ForbiddenException(
        'You do not have permission to access this task',
      );
    }
    return task;
  }
}
