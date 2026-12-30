import { Controller, Get } from '@nestjs/common';
import { Db } from '../database/db';
import { Public } from '../common/auth';
@Controller('health')
export class HealthController {
  constructor(private db: Db) {}
  @Public() @Get() live() {
    return { data: { status: 'ok' } };
  }
  @Public() @Get('ready') async ready() {
    await this.db.q('SELECT 1');
    return { data: { status: 'ready' } };
  }
}
