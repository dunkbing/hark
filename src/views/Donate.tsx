import { openUrl, Text, View } from "nsh";
import { asking, neverAsk } from "../store/donation";
import { Button, IconButton } from "../ui/button";
import { notify } from "../ui/overlays";
import { openSettings } from "./route";

/** The ways to donate. Who takes one is not asked again. */
export function DonateButtons() {
  const go = (url: string) => () => {
    neverAsk();
    void openUrl(url).catch(notify);
  };
  return (
    <View class="flex-row flex-wrap gap-2">
      <Button label="Sponsor" onPress={go("https://github.com/sponsors/dunkbing")} />
      <Button label="Ko-fi" onPress={go("https://ko-fi.com/dunkbing")} />
      <Button label="Buy me a coffee" onPress={go("https://buymeacoffee.com/dangbinh48a")} />
    </View>
  );
}

/** Asks under the list of notes, in no one's way. */
export function DonateCard() {
  return (
    <If when={asking()}>
      <View class="gap-2 border-t border-sidebar-border py-3 pl-4 pr-2">
        <View class="flex-row items-start gap-2">
          <Text class="min-w-0 flex-1 pt-1.5 text-[13px] leading-5 text-sidebar-foreground">
            TinyScribe is free. If it helps you, a donation helps keep it going.
          </Text>
          <IconButton icon="x" label="Not now" onPress={() => asking.set(false)} />
        </View>
        <View class="flex-row gap-2">
          <Button label="Donate" onPress={() => (asking.set(false), openSettings("about"))} />
          <Button variant="ghost" label="Don't ask again" onPress={neverAsk} />
        </View>
      </View>
    </If>
  );
}
