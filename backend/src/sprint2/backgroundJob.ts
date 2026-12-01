export function startBackgroundJob(
  run: () => Promise<void>,
  errorMessage: string,
  interval = 60_000,
) {
  let timer: ReturnType<typeof setTimeout>;
  let running = Promise.resolve();
  let stopped = false;

  function tick() {
    running = run()
      .catch(() => console.error(errorMessage))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, interval).unref();
      });
  }
  timer = setTimeout(tick, 0).unref();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
