import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

// Keys start with the prefix of the feature that refreshes them on live events:
// "recall" and "review" for library activity, "board" for tasks, "approvals" for the gate.
export const todayKeys = {
  dueReviews: ["recall", "due"] as const,
  week: ["recall", "week"] as const,
  tasksDue: (day: string) => ["board", "tasks", "due", day] as const,
  approvals: ["approvals", "pending"] as const,
};

export const useDueReviews = () =>
  useQuery({ queryKey: todayKeys.dueReviews, queryFn: api.dueReviews });

export type { WeekCountGoal, WeekGoals, WeekRatioGoal, WeekStripDay } from "../../api/actions";

export const useWeekCounts = () => useQuery({ queryKey: todayKeys.week, queryFn: api.weekCounts });

export const useDueTasks = (day: string) =>
  useQuery({
    queryKey: todayKeys.tasksDue(day),
    queryFn: () => api.tasks({ due_on_or_before: day, include_done: false, limit: 200 }),
  });

export const usePendingApprovals = () =>
  useQuery({ queryKey: todayKeys.approvals, queryFn: () => api.approvals("pending") });
