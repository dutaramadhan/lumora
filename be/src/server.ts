import { ConfigurationError, loadConfig } from './config/environment.js';
import { startServer } from './lifecycle.js';
import { loadDatabaseUrl } from './database/config.js';
import { createDatabase } from './database/pool.js';
import { loadAuthConfig } from './modules/auth/auth.config.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAdminRouter } from './modules/auth/auth.controller.js';
import { createCatalogService } from './modules/catalog/catalog.service.js';
import { createBusinessConfigService } from './modules/catalog/business-config.service.js';
import {
  createBusinessConfigRouter,
  createPublicQuoteRouter,
} from './modules/catalog/business-config.controller.js';
import { createMediaService } from './modules/media/media.service.js';
import { createAvailabilityService } from './modules/availability/availability.service.js';
import { createAvailabilityRouter } from './modules/availability/availability.controller.js';
import { createInventoryService } from './modules/inventory/inventory.service.js';
import { createInventoryRouter } from './modules/inventory/inventory.controller.js';
import { createCheckoutService } from './modules/reservations/checkout.service.js';
import { createCheckoutRouter } from './modules/reservations/checkout.controller.js';
import { createBookingService } from './modules/reservations/booking.service.js';
import { createBookingRouter } from './modules/reservations/booking.controller.js';
import { loadMidtransSandboxConfig } from './modules/payments/midtrans.config.js';
import { createMidtransSandboxAdapter } from './modules/payments/midtrans.adapter.js';
import { createSnapService } from './modules/payments/snap.service.js';
import { createNotificationService } from './modules/payments/notification.service.js';
import { createMidtransNotificationRouter } from './modules/payments/notification.controller.js';
import { createReconciliationService } from './modules/payments/reconciliation.service.js';
import { startReconciliationWorker } from './modules/payments/reconciliation.worker.js';
import { createFinalService } from './modules/payments/final.service.js';
import { createFinalRouter } from './modules/payments/final.controller.js';
import { createManualFinanceService } from './modules/payments/manual.service.js';
import { createManualFinanceRouter } from './modules/payments/manual.controller.js';
import { createReviewService } from './modules/payments/review.service.js';
import { createReviewRouter } from './modules/payments/review.controller.js';
import {
  createAdminMediaRouter,
  createPublicMediaRouter,
} from './modules/media/media.controller.js';
import {
  createAdminCatalogRouter,
  createPublicCatalogRouter,
} from './modules/catalog/catalog.controller.js';

let database: ReturnType<typeof createDatabase> | undefined;
let paymentWorker: ReturnType<typeof startReconciliationWorker> | undefined;

try {
  const config = loadConfig(process.env);
  const authConfig = loadAuthConfig(process.env);
  database = createDatabase(loadDatabaseUrl(process.env));
  if (!(await database.checkReady())) throw new Error('DATABASE_UNAVAILABLE');
  const auth = await createAuthService(database.pool, authConfig);
  const businessConfig = await createBusinessConfigService(database.pool);
  const catalog = await createCatalogService(database.pool, businessConfig);
  const media = await createMediaService(database.pool);
  const availability = await createAvailabilityService(database.pool);
  const inventory = await createInventoryService(database.pool);
  const midtransConfig = loadMidtransSandboxConfig(process.env);
  const midtrans = midtransConfig
    ? createMidtransSandboxAdapter(
        midtransConfig,
        fetch,
        5000,
        new URL('/booking', authConfig.publicOrigin).href,
      )
    : undefined;
  const snap =
    midtransConfig && midtrans
      ? await createSnapService(database.pool, midtransConfig, midtrans)
      : undefined;
  const reconciliation =
    midtransConfig && midtrans
      ? await createReconciliationService(
          database.pool,
          midtransConfig,
          midtrans,
        )
      : undefined;
  // Credentials alone never approve scheduling or expose an unverified payment
  // workflow. #12/#45 gates still apply; no test allocator in bootstrap.
  const checkout = await createCheckoutService(database.pool, undefined, snap);
  const booking = await createBookingService(database.pool, authConfig);
  const finalPayment =
    midtransConfig && midtrans
      ? await createFinalService(database.pool, midtransConfig, midtrans)
      : undefined;
  const admin = createAdminRouter(auth, authConfig);
  const manualFinance = await createManualFinanceService(
    database.pool,
    midtransConfig ?? undefined,
    midtrans,
  );
  admin.use(createManualFinanceRouter(manualFinance));
  admin.use(
    createReviewRouter(
      await createReviewService(
        database.pool,
        midtransConfig ?? undefined,
        midtrans,
      ),
    ),
  );
  admin.use('/products', createAdminCatalogRouter(catalog));
  admin.use('/media', createAdminMediaRouter(media));
  admin.use('/settings', createBusinessConfigRouter(businessConfig));
  admin.use('/inventory', createInventoryRouter(inventory));
  const publicCatalog = createPublicCatalogRouter(catalog);
  publicCatalog.use(createPublicQuoteRouter(businessConfig));
  const runtime = await startServer(
    config,
    async () => {
      await paymentWorker?.stop();
      await database!.close();
    },
    database.checkReady,
    admin,
    publicCatalog,
    createPublicMediaRouter(media),
    createAvailabilityRouter(availability),
    createCheckoutRouter(checkout, authConfig),
    createBookingRouter(booking, authConfig),
    midtransConfig && midtrans
      ? createMidtransNotificationRouter(
          createNotificationService(database.pool, midtransConfig, midtrans),
        )
      : undefined,
    createFinalRouter(finalPayment, auth, booking, authConfig),
  );
  if (reconciliation) paymentWorker = startReconciliationWorker(reconciliation);
  console.info(JSON.stringify({ event: 'server_listening' }));

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void runtime.shutdown().then(
      () => {
        console.info(JSON.stringify({ event: 'server_stopped' }));
      },
      () => {
        console.error(JSON.stringify({ event: 'shutdown_failed' }));
        // A failed/blocked resource cleanup must not keep the process alive forever.
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  await paymentWorker?.stop();
  await database?.close().catch(() => {});
  const message =
    error instanceof ConfigurationError
      ? { event: 'configuration_invalid', fields: error.fields }
      : { event: 'startup_failed' };
  console.error(JSON.stringify(message));
  process.exitCode = 1;
}
