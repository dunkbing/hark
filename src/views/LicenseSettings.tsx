import { openUrl, signal, Text, View } from "nsh";
import { access, activate, BUY, daysLeft, deactivate, licenseKey, SHORT, TRIAL_DAYS } from "../store/license";
import { Button } from "../ui/button";
import { SettingRow, TextField } from "../ui/fields";
import { notify } from "../ui/overlays";

export const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);

export function licenseHelp() {
  switch (access()) {
    case "licensed":
      return "Thank you for buying Hark.";
    case "unused":
      return `Everything is free for ${days(TRIAL_DAYS)}, from your first recording.`;
    case "trial":
      return `Everything is free for ${days(daysLeft())} more.`;
    case "ended":
      return `Your free week is over. Recordings now end after ${SHORT / 60} minutes and leave out the computer's audio. You can still read, search and export every note.`;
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
          <SettingRow title="Buy a license" help="One payment, for up to 3 computers. The key comes by email.">
            <Button label="Buy…" variant="primary" onPress={() => void openUrl(BUY).catch(notify)} />
          </SettingRow>
          <SettingRow wide title="License key" help="Only the key is sent to Polar, the shop, to check it. Your notes never are.">
            <View class="flex-row gap-2">
              <TextField mono label="License key" placeholder="HARK-…" value={key()} onChange={key.set} class="min-w-0 flex-1" />
              <Button label={working() ? "Checking…" : "Activate"} disabled={working() || !key().trim()} onPress={() => run(() => activate(key()))} />
            </View>
          </SettingRow>
        </View>
      }
    >
      {(owned) => (
        <SettingRow title="License" help={`Key ending in ${owned().slice(-6)}. Remove it to use it on another computer.`}>
          <Button label="Remove" disabled={working()} onPress={() => run(deactivate)} />
        </SettingRow>
      )}
    </If>
  );
}
