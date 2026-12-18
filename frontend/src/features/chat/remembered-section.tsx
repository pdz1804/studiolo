import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api/actions";

export function RememberedSection({ threadId }: { threadId: string }) {
  const { data, isPending, isError } = useQuery({
    queryKey: ["memory", "thread", threadId],
    queryFn: () => api.memoryFacts(threadId),
  });
  const facts = data?.facts ?? [];
  return (
    <section className="workspace-section" aria-labelledby="workspace-memory">
      <div className="workspace-section-heading">
        <h3 id="workspace-memory">Remembered</h3>
        <Link to="/settings/memory">Manage memory</Link>
      </div>
      {facts.length > 0 ? (
        <ul className="workspace-list workspace-memory">
          {facts.map((fact) => (
            <li key={fact.id} dir="auto">
              {fact.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="workspace-empty">
          {isPending
            ? "Loading remembered facts…"
            : isError
              ? "Could not load remembered facts."
              : "Facts used in this chat will appear here."}
        </p>
      )}
    </section>
  );
}
