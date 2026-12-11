/** Small shared widgets plus promise-based dialogs and toasts. */
import { AnimatePresence, motion, type HTMLMotionProps } from "framer-motion";
import { useEffect, useState, type ReactNode } from "react";

const TONES = {
  emerald: "bg-emerald text-canvas shadow-[0_0_24px_-6px_#2CE59B]",
  coral: "bg-coral text-canvas shadow-[0_0_24px_-6px_#FF5773]",
  amethyst: "bg-amethyst text-canvas",
  ghost: "border border-line bg-raised text-ink hover:border-muted",
};

export function Button({ tone = "ghost", className = "", ...props }: HTMLMotionProps<"button"> & { tone?: keyof typeof TONES }) {
  return (
    <motion.button
      type="button"
      whileHover={props.disabled ? undefined : { y: -1 }}
      whileTap={props.disabled ? undefined : { scale: 0.95, y: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 22 }}
      className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 font-head font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${TONES[tone]} ${className}`}
      {...props}
    />
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${on ? "justify-end bg-emerald" : "justify-start bg-line"}`}
    >
      <motion.span layout transition={{ type: "spring", stiffness: 600, damping: 30 }} className="h-5 w-5 rounded-full bg-ink" />
    </button>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <span aria-label="Loading" className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
}

export function Modal({ children, onClose, wide }: { children: ReactNode; onClose?: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm">
      <motion.div
        role="dialog"
        aria-modal
        initial={{ scale: 0.94, y: 12 }}
        animate={{ scale: 1, y: 0 }}
        className={`glass max-h-full w-full overflow-auto p-5 ${wide ? "max-w-4xl" : "max-w-md"}`}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

interface Ask {
  title: string;
  body?: string;
  confirm?: string;
  danger?: boolean;
  /** When set, the dialog shows a text input with this initial value. */
  input?: string;
}

let openDialog: (ask: Ask, done: (v: string | null) => void) => void;
let pushToast: (text: string, error: boolean) => void;

/** Resolves true when confirmed. */
export const confirmDialog = (ask: Ask) => new Promise<boolean>((res) => openDialog(ask, (v) => res(v !== null)));
/** Resolves the typed text, or null when cancelled. */
export const promptDialog = (ask: Ask) => new Promise<string | null>((res) => openDialog({ input: "", ...ask }, res));
export const toast = (text: string) => pushToast(text, false);
export const toastError = (error: unknown) => pushToast(error instanceof Error ? error.message : String(error), true);

export function Overlays() {
  const [dialog, setDialog] = useState<{ ask: Ask; done: (v: string | null) => void } | null>(null);
  const [value, setValue] = useState("");
  const [toasts, setToasts] = useState<{ id: number; text: string; error: boolean }[]>([]);

  openDialog = (ask, done) => {
    setValue(ask.input ?? "");
    setDialog({ ask, done });
  };
  pushToast = (text, error) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 9000 : 4000);
  };

  const close = (v: string | null) => {
    dialog?.done(v);
    setDialog(null);
  };

  return (
    <>
      {dialog && (
        <Modal onClose={() => close(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              close(value);
            }}
          >
            <h2 className="text-lg">{dialog.ask.title}</h2>
            {dialog.ask.body && <p className="mt-2 text-muted">{dialog.ask.body}</p>}
            {dialog.ask.input !== undefined && <input autoFocus className="field mt-3" value={value} onChange={(e) => setValue(e.target.value)} />}
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => close(null)}>Cancel</Button>
              <Button type="submit" tone={dialog.ask.danger ? "coral" : "emerald"}>
                {dialog.ask.confirm ?? "OK"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-96 flex-col gap-2" aria-live="polite">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ x: 60, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 60, opacity: 0 }}
              className={`selectable pointer-events-auto rounded-xl border bg-card px-4 py-3 shadow-xl ${t.error ? "border-coral" : "border-emerald"}`}
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  );
}
