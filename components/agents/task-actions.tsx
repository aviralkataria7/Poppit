'use client';

import { createContext, useContext } from 'react';
import type { LoginRequest } from './computer-view';

// The user's actions on a task, provided once by the workspace and used wherever a task shows up
// (task board, roster and office popovers): "Login now" for a task waiting for the user, and
// "Retry" for a failed or expired one.

export type TaskActions = {
  login: (request: LoginRequest) => void;
  retry: (taskId: string) => void;
  /** Task id whose retry is in flight. */
  retrying: string | null;
};

export const TaskActionsContext = createContext<TaskActions | null>(null);

export const useTaskActions = () => useContext(TaskActionsContext);
