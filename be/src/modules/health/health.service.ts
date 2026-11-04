export function createHealthService() {
  let ready = false;
  return {
    isReady: () => ready,
    markReady: () => {
      ready = true;
    },
    markStopping: () => {
      ready = false;
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
