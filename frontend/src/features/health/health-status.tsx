import { useQuery } from "@tanstack/react-query";
import { fetchHealth } from "../../api/client";

/** Shows whether the local API answers, via the generated client. */
export function HealthStatus() {
  const { data, error, isPending } = useQuery({ queryKey: ["health"], queryFn: fetchHealth });

  if (isPending) return <p className="status">API: checking</p>;
  if (error) return <p className="status status-bad">API: unreachable</p>;
  return (
    <p className="status status-ok" data-testid="api-health">
      API: {data.status} <span className="mono">v{data.version}</span>
    </p>
  );
}
