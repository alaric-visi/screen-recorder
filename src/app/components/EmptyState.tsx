import type { ReactNode } from "react";

interface EmptyStateProps {
  title: ReactNode;
  steps: string[];
  children: ReactNode;
}

export function EmptyState({ title, steps, children }: EmptyStateProps) {
  return (
    <div className="empty">
      <h2 className="empty-title">{title}</h2>
      <ol className="empty-steps">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="empty-actions">{children}</div>
    </div>
  );
}
