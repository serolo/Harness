// Renders the latest todo_update AgentEvent as a live checklist.

import { CheckCircle2, CircleDashed, LoaderCircle } from 'lucide-react';
import type { Todo } from '@shared/harness';

export interface TodoListProps {
  todos: Todo[];
}

type TodoStatus = NonNullable<Todo['status']>;

function todoStatus(todo: Todo): TodoStatus {
  if (todo.status) return todo.status;
  return todo.done ? 'completed' : 'pending';
}

export function TodoList({ todos }: TodoListProps): React.JSX.Element | null {
  if (todos.length === 0) return null;
  const completed = todos.filter(
    (todo) => todoStatus(todo) === 'completed',
  ).length;

  return (
    <section
      className="my-2 rounded-4 border border-border-1 bg-surface-panel px-4 py-3 shadow-sm"
      data-testid="todo-list"
      aria-label="Agent task checklist"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-fg-1">Tasks</h3>
        <span className="text-xs tabular-nums text-fg-3">
          {completed} of {todos.length} complete
        </span>
      </div>
      <ul className="space-y-1.5">
        {todos.map((todo) => {
          const status = todoStatus(todo);
          const isActive = status === 'in_progress';
          return (
            <li
              key={todo.id}
              className="flex min-w-0 items-start gap-2.5 rounded-2 px-1 py-1 text-base"
              data-done={status === 'completed'}
              data-status={status}
            >
              {status === 'completed' ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-ok"
                  aria-label="Completed"
                />
              ) : isActive ? (
                <LoaderCircle
                  className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-accent"
                  aria-label="In progress"
                />
              ) : (
                <CircleDashed
                  className="mt-0.5 h-4 w-4 shrink-0 text-fg-3"
                  aria-label="Pending"
                />
              )}
              <span
                className={
                  status === 'completed'
                    ? 'min-w-0 text-fg-3 line-through'
                    : isActive
                      ? 'min-w-0 font-medium text-fg-1'
                      : 'min-w-0 text-fg-2'
                }
              >
                {todo.body}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
