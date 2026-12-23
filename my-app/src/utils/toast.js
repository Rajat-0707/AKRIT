// A tiny global toast store. Call toast.success() / toast.error() from anywhere
// (components, plain functions, after navigate()); <Toaster /> in App renders them.

const listeners = new Set();
let nextId = 1;

function emit(type, message, options = {}) {
  const item = {
    id: nextId++,
    type,
    message: String(message ?? ""),
    // Errors stay longer: people need time to read what went wrong.
    duration: options.duration ?? (type === "error" ? 7000 : 4500),
  };
  listeners.forEach((fn) => fn({ kind: "add", item }));
  return item.id;
}

export const toast = {
  success: (message, options) => emit("success", message, options),
  error: (message, options) => emit("error", message, options),
  dismiss: (id) => listeners.forEach((fn) => fn({ kind: "remove", id })),
};

export function subscribeToasts(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
