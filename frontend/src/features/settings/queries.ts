import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/actions";

export const chatSettingsKey = ["settings", "chat"] as const;
export const modelCatalogKey = ["model-catalog"] as const;

export const useChatSettings = () =>
  useQuery({ queryKey: chatSettingsKey, queryFn: api.chatSettings });
