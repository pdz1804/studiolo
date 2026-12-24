import { ModelsSettings } from "./models-settings";
import { SettingsLayout } from "./settings-layout";

/** Models: providers and keys, who does what, how much it thinks, and showing it. */
export function SettingsPage() {
  return (
    <SettingsLayout>
      <ModelsSettings />
    </SettingsLayout>
  );
}
