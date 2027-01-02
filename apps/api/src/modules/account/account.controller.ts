import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { Me, Principal, Requires } from '../../common/auth';
import { audit } from '../../common/audit';
import { AppError } from '../../common/errors';
import { parse } from '../../common/validation';
import { Db } from '../../database/db';

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .regex(/^\+?[0-9]{10,13}$/)
    .nullable(),
});

/** A customer's own profile. Every query is keyed on the session user, never on client input. */
@Controller('account')
export class AccountController {
  constructor(private db: Db) {}

  @Requires('order.create')
  @Get('profile')
  async profile(@Me() me: Principal) {
    return {
      data: await this.db.one(
        `SELECT u.email,u."fullName",u.phone,
                EXISTS(SELECT 1 FROM user_identities i WHERE i."userId"=u.id) AS "googleLinked"
           FROM users u WHERE u.id=$1`,
        [me.userId],
      ),
    };
  }

  @Requires('order.create')
  @Put('profile')
  async update(@Me() me: Principal, @Body() b: unknown) {
    const x = parse(profileSchema, b);
    try {
      await this.db.q(`UPDATE users SET "fullName"=$2,phone=$3,"updatedAt"=now() WHERE id=$1`, [
        me.userId,
        x.fullName,
        x.phone,
      ]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new AppError(409, 'PHONE_IN_USE', 'That phone number is already in use');
      throw e;
    }
    await audit(this.db, {
      actorId: me.userId,
      action: 'user.profile.update',
      entityType: 'user',
      entityId: me.userId,
    });
    return { data: { saved: true } };
  }
}
