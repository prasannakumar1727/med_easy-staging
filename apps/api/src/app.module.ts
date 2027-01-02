import {
  Module,
  MiddlewareConsumer,
  NestModule,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import IORedis from 'ioredis';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { Db } from './database/db';
import { Env, loadEnv } from './config/env';
import { AllExceptionsFilter } from './common/errors';
import { AuthGuard, TenantContextInterceptor } from './common/auth';
import { AuthController } from './modules/auth/auth.controller';
import { GoogleAuthController } from './modules/auth/google.controller';
import { GoogleAuthService } from './modules/auth/google.service';
import { AccountController } from './modules/account/account.controller';
import { LocationController } from './modules/location/location.controller';
import { AuthService } from './modules/auth/auth.service';
import { OrdersService } from './modules/orders/orders.service';
import { PaymentsService } from './modules/payments/payments.service';
import { WhatsappService } from './modules/whatsapp/whatsapp.service';
import { PrescriptionsService } from './modules/prescriptions/prescriptions.service';
import { RefillsService } from './modules/refills/refills.service';
import { SettlementsService } from './modules/settlements/settlements.service';
import { SettlementsController } from './modules/settlements/settlements.controller';
import { PilotService } from './modules/pilot/pilot.service';
import { PilotController } from './modules/pilot/pilot.controller';
import * as C from './modules/controllers';
import { HealthController } from './health/health.controller';
import { RedisThrottlerStorage } from './infrastructure/redis-throttler.storage';
import type { Request, Response, NextFunction } from 'express';

export function buildModule(env: Env = loadEnv()) {
  const throttleRedis = new IORedis(env.REDIS_URL, {
    connectTimeout: 5000,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => (attempt > 5 ? null : Math.min(attempt * 200, 1000)),
  });
  const throttleStorage = new RedisThrottlerStorage(
    (script, keyCount, ...args) => throttleRedis.eval(script, keyCount, ...args),
    `medeasy:${env.NODE_ENV}:rate-limit`,
  );
  @Module({
    imports: [
      ThrottlerModule.forRoot({
        throttlers: [{ ttl: 60_000, limit: 300 }],
        storage: throttleStorage,
      }),
    ],
    controllers: [
      AuthController,
      GoogleAuthController,
      AccountController,
      LocationController,
      HealthController,
      C.CatalogueController,
      C.SystemController,
      C.AddressController,
      C.CartController,
      C.OrdersController,
      C.PaymentsController,
      C.PharmacyController,
      C.WhatsappController,
      C.PrescriptionsController,
      C.RefillsController,
      C.DeliveryController,
      C.AdminController,
      SettlementsController,
      PilotController,
    ],
    providers: [
      { provide: Env, useValue: env },
      { provide: Db, useValue: new Db(new Pool({ connectionString: env.DATABASE_URL, max: 20 })) },
      AuthService,
      GoogleAuthService,
      OrdersService,
      PaymentsService,
      WhatsappService,
      PrescriptionsService,
      RefillsService,
      SettlementsService,
      PilotService,
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      { provide: APP_GUARD, useClass: AuthGuard },
      { provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  })
  class AppModule implements NestModule, OnModuleInit, OnModuleDestroy {
    async onModuleInit() {
      await throttleRedis.ping();
    }

    onModuleDestroy() {
      throttleRedis.disconnect();
    }

    configure(consumer: MiddlewareConsumer) {
      consumer
        .apply((req: Request & { id?: string }, res: Response, next: NextFunction) => {
          req.id = req.header('x-request-id')?.slice(0, 64) || randomUUID();
          res.setHeader('x-request-id', req.id);
          next();
        })
        .forRoutes('*');
    }
  }
  return AppModule;
}
