import { openUrl, signal, Text, View } from "nsh";
import { access, activate, BUY, daysLeft, deactivate, licenseKey, SHORT, TRIAL_DAYS } from "../store/license";
import { Button } from "../ui/button";
import { SettingRow, TextField } from "../ui/fields";
import { notify } from "../ui/overlays";

export const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

function status() {
  switch (access()) {
    case "trial":
      return { title: `${days(daysLeft())} left to try Hark`, help: "One payment, for up to 3 computers." };
    case "ended":
      return { title: "Your free week is over", help: `Recordings and files are limited to ${SHORT / 60} minutes, without the computer's audio.` };
    default:
      return { title: `Free for ${days(TRIAL_DAYS)}`, help: "It starts with your first recording or file." };
  }
}

export function LicenseSettings() {
  const key = signal("");
  const working = signal(false);
  const run = (work: () => Promise<unknown>) => {
    working.set(true);
    void work().catch(notify).then(() => working.set(false));
  };
  return (
    <If
      when={licenseKey()}
      else={
        <View>
          <SettingRow title={status().title} help={status().help}>
            <Button label="Buy a license" variant="primary" onPress={() => void openUrl(BUY).catch(notify)} />
          </SettingRow>
          <SettingRow wide title="License key" help="It comes by email.">
            <View class="flex-row gap-2">
              <TextField mono label="License key" placeholder="HARK-…" value={key()} onChange={key.set} class="min-w-0 flex-1" />
              <Button label={working() ? "Checking…" : "Activate"} disabled={working() || !key().trim()} onPress={() => run(() => activate(key()))} />
            </View>
          </SettingRow>
        </View>
      }
    >
      {(owned) => (
        <SettingRow title="Thank you for buying Hark." help={`Key ending in ${owned().slice(-6)}. Remove it to use it on another computer.`}>
          <Button label="Remove" disabled={working()} onPress={() => run(deactivate)} />
        </SettingRow>
      )}
    </If>
  );
}
