import { demoResetJobSchema, restoreDemoShop } from '@dokanflow/server';
import type { JobHandler } from '../context.js';

/**
 * Puts every demo shop back to its seeded state, once per time slot. Only shops owned
 * by a demo account and with a snapshot are considered; the database function that
 * clears a shop checks the owner again and refuses anything else.
 */
export const demoResetHandler: JobHandler = {
  async run({ db, storage, logger, now, settings }, data) {
    const slot = new Date(demoResetJobSchema.parse(data).slot);
    // A job left over from before demo mode was turned off must do nothing.
    if (settings.demoResetHours === null) return { skipped: 'demo mode is off' };

    let reset = 0;
    for (const tenantId of await db.demoShopIds()) {
      const files = await db.forShop(
        tenantId,
        async (tx) => {
          // Locks the snapshot, so two resets of one shop cannot overlap.
          const [snapshot] = await tx.$queryRaw<{ since: Date }[]>`
            SELECT COALESCE(last_reset_at, taken_at) AS since FROM demo_snapshots
            WHERE tenant_id = ${tenantId}::uuid FOR UPDATE`;
          if (!snapshot || snapshot.since >= slot) return null;
          return (await restoreDemoShop(tx, tenantId, now())).orphanedFiles;
        },
        { timeout: 120_000 },
      );
      if (!files) continue;
      reset += 1;
      for (const key of files) await storage.delete(key);
      logger.info({ tenantId, files: files.length }, 'Demo shop reset');
    }
    return { reset };
  },
};
