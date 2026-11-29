import * as React from "react";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "w-full bg-surface text-text rounded-md border border-text/10 p-md flex flex-col items-center justify-center text-center gap-3 py-10",
        className
      )}
    >
      {icon && (
        <div className="flex items-center justify-center text-text/50 mb-1">
          {icon}
        </div>
      )}
      <div className="flex flex-col gap-1 max-w-sm">
        <h4 className="font-base text-base font-bold text-text">{title}</h4>
        {description && (
          <p className="text-sm text-text/70 leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="mt-2 flex items-center justify-center">{action}</div>}
    </div>
  );
}
