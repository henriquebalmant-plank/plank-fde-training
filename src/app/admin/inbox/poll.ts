/** Calls `run` every `ms` while the page is visible. Returns how to stop. */
export function pollWhileVisible(
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">,
  run: () => void,
  ms: number,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const start = () => {
    timer ??= setInterval(run, ms);
  };
  const onChange = () => {
    if (page.hidden) return stop();
    // Someone just came back to a page that stopped updating.
    run();
    start();
  };

  if (!page.hidden) start();
  page.addEventListener("visibilitychange", onChange);
  return () => {
    stop();
    page.removeEventListener("visibilitychange", onChange);
  };
}
