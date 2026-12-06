import { useEffect, useRef } from "react";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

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
      role="status"
      className={`fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-lg border bg-white px-4 py-3 text-sm ${tone === "success" ? "border-emerald-200 text-emerald-800" : "border-red-200 text-red-800"}`}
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
