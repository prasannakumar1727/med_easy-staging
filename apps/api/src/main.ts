import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { json } from 'express';
import type { IncomingMessage } from 'http';
import { buildModule } from './app.module';
import { RefillsService } from './modules/refills/refills.service';
import { OrdersService } from './modules/orders/orders.service';
import { loadEnv } from './config/env';

export async function createApp(env = loadEnv()) {
  const app = await NestFactory.create<NestExpressApplication>(buildModule(env), {
    rawBody: true,
    logger: env.NODE_ENV === 'test' ? false : ['error', 'warn', 'log'],
    bodyParser: false,
  });
  // Raw body is kept for webhook signature verification. Only upload routes may exceed 100 kB.
  const keepRaw = (req: IncomingMessage, _res: unknown, buf: Buffer) => {
    (req as IncomingMessage & { rawBody?: Buffer }).rawBody = buf;
  };
  app.use('/api/v1/prescriptions', json({ limit: '8mb', verify: keepRaw }));
  app.use(/^\/api\/v1\/orders\/[^/]+\/payment-proof$/, json({ limit: '8mb', verify: keepRaw }));
  app.use(json({ limit: '100kb', verify: keepRaw }));
  app.setGlobalPrefix('api/v1');
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: [env.APPLICATION_URL],
    credentials: true,
    allowedHeaders: ['content-type', 'x-csrf-token', 'idempotency-key', 'x-request-id'],
  });
  app.set('trust proxy', 1);
  app.enableShutdownHooks();
  if (env.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Med Easy API')
        .setVersion('0.1.0')
        .addCookieAuth('me_session')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
  return app;
}
if (require.main === module) {
  const env = loadEnv();
  createApp(env)
    .then(async (a) => {
      if (env.NODE_ENV !== 'test') {
        const { startScheduler } = await import('./infrastructure/scheduler');
        await startScheduler(
          env.REDIS_URL,
          a.get(RefillsService),
          a.get(OrdersService),
          env.PENDING_PAYMENT_EXPIRY_MINUTES,
        );
      }
      return a.listen(env.API_PORT);
    })
    .then(() => console.log(`API on :${env.API_PORT}`))
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
