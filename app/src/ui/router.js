/* Minimal view router shared by the view modules. app.js installs the implementation. */
export const router = {
  current: "executions",
  setView: () => {},
  isActive(view) { return router.current === view; }
};
