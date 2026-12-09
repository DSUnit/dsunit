import { useEffect, useId, useRef } from "react";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode, RefObject } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet";
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonProps) {
  const variants = {
    primary: "bg-[#163A70] text-white hover:bg-[#102A54] disabled:bg-slate-300",
    secondary: "border border-[#DCE4F0] bg-white text-slate-700 hover:bg-slate-50",
    quiet: "text-slate-600 hover:bg-slate-100",
  };
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

const badgeStyles: Record<string, string> = {
  online: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  success: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  pending: "bg-amber-50 text-amber-700 ring-amber-200",
  warning: "bg-amber-50 text-amber-700 ring-amber-200",
  offline: "bg-slate-100 text-slate-600 ring-slate-200",
  error: "bg-red-50 text-red-700 ring-red-200",
  danger: "bg-red-50 text-red-700 ring-red-200",
};

export function StatusBadge({
  status,
  children,
}: {
  status: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${badgeStyles[status] ?? badgeStyles.offline}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

export function Card({
  className = "",
  ...props
}: HTMLAttributes<HTMLElement>) {
  return (
    <section
      className={`rounded-lg border border-[#DCE4F0] bg-white ${className}`}
      {...props}
    />
  );
}

export function TableContainer({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-[#DCE4F0] bg-white">
      {children}
    </div>
  );
}

export function Toast({
  message,
  onDismiss,
  tone = "error",
}: {
  message: string;
  onDismiss: () => void;
  tone?: "success" | "error";
}) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    const timer = window.setTimeout(() => dismissRef.current(), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      aria-atomic="true"
      className={`fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-lg border bg-white px-4 py-3 text-sm shadow-sm ${tone === "success" ? "border-emerald-200 text-emerald-800" : "border-red-200 text-red-800"}`}
    >
      <span>{message}</span>
      <button
        type="button"
        className="ml-auto text-lg leading-none text-slate-400 hover:text-slate-700"
        aria-label="关闭提示"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

/**
 * Progressive-enhancement light-dismiss helper for native <dialog closedby="any">
 * on browsers where HTMLDialogElement.prototype.closedBy is not yet implemented.
 */
export function useDialogLightDismissFallback(
  dialogRef: RefObject<HTMLDialogElement | null>,
  enabled: boolean
) {
  useEffect(() => {
    if (!enabled) return;
    if (typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype) {
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) return;

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close("");
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [dialogRef, enabled]);
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "danger",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const callbacksRef = useRef({ onConfirm, onCancel });
  useEffect(() => {
    callbacksRef.current = { onConfirm, onCancel };
  }, [onConfirm, onCancel]);

  useDialogLightDismissFallback(dialogRef, open);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close("");
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className="ds-dialog m-auto w-[calc(100%-2rem)] max-w-md"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(event) => {
        const dialog = event.currentTarget;
        const chosen = dialog.returnValue;
        dialog.returnValue = "";
        if (chosen === "confirm") {
          callbacksRef.current.onConfirm();
        } else {
          callbacksRef.current.onCancel();
        }
      }}
    >
      <div className="overflow-hidden rounded-xl border border-[#DCE4F0] bg-white shadow-xl">
        <div className="border-b border-[#EDF2F8] bg-[#F6F8FC] px-5 py-4">
          <h1 id={titleId} className="text-base font-semibold text-slate-900">
            {title}
          </h1>
        </div>
        <div className="px-5 py-4">
          <p id={descId} className="text-sm leading-relaxed text-slate-600">
            {description}
          </p>
          <form method="dialog" className="mt-5 flex items-center justify-end gap-2.5">
            <Button
              type="submit"
              value="cancel"
              variant="secondary"
              autoFocus
              className="px-3.5 py-1.5 text-xs"
            >
              {cancelLabel}
            </Button>
            <button
              type="submit"
              value="confirm"
              className={`inline-flex items-center justify-center rounded-md px-3.5 py-1.5 text-xs font-medium text-white transition-colors ${
                tone === "danger"
                  ? "bg-[#C83737] hover:bg-[#A82B2B]"
                  : "bg-[#163A70] hover:bg-[#102A54]"
              }`}
            >
              {confirmLabel}
            </button>
          </form>
        </div>
      </div>
    </dialog>
  );
}

export function FormDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useDialogLightDismissFallback(dialogRef, open);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close("");
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="ds-dialog m-auto w-[calc(100%-2rem)] max-w-md"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(event) => {
        event.currentTarget.returnValue = "";
        onCloseRef.current();
      }}
    >
      <div className="overflow-hidden rounded-xl border border-[#DCE4F0] bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#EDF2F8] bg-[#F6F8FC] px-5 py-4">
          <div className="min-w-0">
            <h1 id={titleId} className="text-base font-semibold text-slate-900">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            className="rounded-md px-2 py-1 text-base leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            onClick={() => dialogRef.current?.close("close")}
          >
            ×
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </dialog>
  );
}
