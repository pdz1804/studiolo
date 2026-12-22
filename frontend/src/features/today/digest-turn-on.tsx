import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { type AutomationsListOutput, api } from "../../api/actions";
import { toApiError } from "../../api/client";
import { Tag } from "../../ui/tag";
import {
  DIGEST_AUTOMATION,
  findWeeklyDigest,
  isWeeklyDigest,
} from "../automations/automation-logic";
import { automationKeys, refreshAutomations, useAutomations } from "../automations/queries";

/** Turns on the weekly digest once; shows On once it exists. */
export function DigestTurnOn() {
  const client = useQueryClient();
  const automations = useAutomations();
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const digest = findWeeklyDigest(automations.data?.automations ?? []);

  const save = useMutation({
    mutationFn: () => api.saveAutomation({ ...DIGEST_AUTOMATION }),
    onSuccess: async (saved) => {
      setError(null);
      client.setQueryData<AutomationsListOutput>(automationKeys.list, (current) =>
        current && !current.automations.some(isWeeklyDigest)
          ? { ...current, automations: [...current.automations, saved] }
          : current,
      );
      try {
        await refreshAutomations(client);
      } finally {
        saving.current = false;
      }
    },
    onError: (e) => {
      saving.current = false;
      setError(toApiError(e).message);
    },
  });

  function turnOn() {
    if (saving.current || digest) return;
    saving.current = true;
    setError(null);
    save.mutate();
  }

  if (automations.isPending) {
    return (
      <span className="muted sm" role="status">
        Loading weekly digest
      </span>
    );
  }
  if (automations.isError) {
    return (
      <p className="err digest-err" role="alert">
        {toApiError(automations.error).message}{" "}
        <button className="btn ghost sm" type="button" onClick={() => void automations.refetch()}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <fieldset className="digest-act" aria-label="Weekly digest">
      {digest ? (
        <Tag kind="ok">On</Tag>
      ) : (
        <button className="btn" type="button" disabled={save.isPending} onClick={turnOn}>
          Turn on weekly digest
        </button>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
