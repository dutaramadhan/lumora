export function createHealthService(
  checkDependency: () => Promise<boolean> = async () => true,
) {
  let ready = false;
  return {
    isReady: () => ready,
    async checkReadiness(): Promise<boolean> {
      if (!ready) return false;
      try {
        return (await checkDependency()) && ready;
      } catch {
        return false;
      }
    },
    markReady: () => {
      ready = true;
    },
    markStopping: () => {
      ready = false;
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
